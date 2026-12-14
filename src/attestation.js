import * as git from './git.js';
import { describe, problem } from './messages.js';
import { version } from './version.js';

export const PROTOCOL = 1;
export const STANDARD_STEPS = ['review', 'simplify', 'verify', 'test'];

const FACTORY_RE = /^[a-z0-9][a-z0-9-]*$/;
const FREE_STEP_RE = /^[a-z0-9-]+:[a-z0-9-]+$/;

export function isValidFactory(name) {
  return typeof name === 'string' && FACTORY_RE.test(name);
}

export function isValidStep(step) {
  return typeof step === 'string' && (STANDARD_STEPS.includes(step) || FREE_STEP_RE.test(step));
}

const refPrefix = (sha) => `refs/factorylint/${sha}/`;

export function refName(sha, factory) {
  return `${refPrefix(sha)}${factory}`;
}

// Parses "a, b,a" into ["a", "b"]. Throws on an empty list or an invalid step.
export function parseSteps(text) {
  const steps = [...new Set(String(text).split(',').map((s) => s.trim()).filter(Boolean))];
  if (steps.length === 0) throw new Error('at least one step is required');
  for (const step of steps) {
    if (!isValidStep(step)) {
      throw new Error(
        `invalid step "${step}": use ${STANDARD_STEPS.join('|')} or <factory>:<step> (lowercase, digits, dashes)`,
      );
    }
  }
  return steps;
}

export function tagContent(sha, factory, steps, tagger) {
  const message = JSON.stringify({
    protocol: PROTOCOL,
    tool: `factorylint@${version}`,
    factory,
    steps,
  });
  return `object ${sha}\ntype commit\ntag factorylint/${factory}\ntagger ${tagger}\n\n${message}\n`;
}

// Writes the attestation object and its local ref. The factory's steps already attested on this
// commit, locally or on `remote`, are kept: re-attesting adds steps.
export function createAttestation(cwd, sha, factory, steps, remote) {
  if (!isValidFactory(factory)) {
    throw new Error(`invalid factory "${factory}": use lowercase letters, digits and dashes`);
  }
  const stepsOf = () => readAttestations(cwd, sha).find((a) => a.factory === factory)?.steps ?? [];
  const local = stepsOf();
  fetchAttestations(cwd, remote, [sha]);
  const united = [...new Set([...local, ...stepsOf(), ...steps])];
  const tag = git.mktag(cwd, tagContent(sha, factory, united, git.committerIdent(cwd)));
  const ref = refName(sha, factory);
  git.updateRef(cwd, ref, tag);
  return { ref, tag, steps: united };
}

// The ref is force-pushed: re-attesting replaces this factory's ref only.
export function pushAttestation(cwd, remote, ref) {
  git.push(cwd, remote, `+${ref}:${ref}`);
}

function parseTag(tag, sha) {
  if (tag.type !== 'tag' || tag.target !== sha || tag.targetType !== 'commit') return null;
  let body;
  try {
    body = JSON.parse(tag.message);
  } catch {
    return null;
  }
  if (body?.protocol !== PROTOCOL || !Array.isArray(body.steps) || !body.steps.every(isValidStep)) {
    return null;
  }
  return { steps: body.steps, tool: body.tool };
}

// Refspecs per `git fetch`: a long list overflows the argument size limit (E2BIG).
const FETCH_BATCH = 200;

// Fetches the attestations of several commits, FETCH_BATCH commits per git call. Throws when the
// remote cannot be reached. The remote's refs replace the local ones, except with `keepLocal`:
// git would overwrite a newer local attestation even without `+`, so only absent refs are fetched.
export function fetchAttestations(cwd, remote, shas, { keepLocal = false } = {}) {
  if (!remote) return;
  for (let i = 0; i < shas.length; i += FETCH_BATCH) {
    const batch = shas.slice(i, i + FETCH_BATCH);
    if (!keepLocal) {
      git.fetch(cwd, remote, batch.map((sha) => `+${refPrefix(sha)}*:${refPrefix(sha)}*`));
      continue;
    }
    const absent = git
      .remoteRefs(cwd, remote, batch.map((sha) => `${refPrefix(sha)}*`))
      .filter((ref) => !git.hasRef(cwd, ref));
    if (absent.length > 0) git.fetch(cwd, remote, absent.map((ref) => `${ref}:${ref}`));
  }
}

// Local attestations of a commit.
export function readAttestations(cwd, sha) {
  const prefix = refPrefix(sha);
  const found = [];
  for (const tag of git.listTags(cwd, prefix)) {
    const factory = tag.ref.slice(prefix.length);
    const parsed = isValidFactory(factory) && parseTag(tag, sha);
    if (parsed) found.push({ factory, ref: tag.ref, ...parsed });
  }
  return found;
}

export function coveredSteps(attestations) {
  return [...new Set(attestations.flatMap((a) => a.steps))];
}

export function missingSteps(required, steps) {
  return required.filter((step) => !steps.includes(step));
}

// Where a local commit stands against the required steps.
export function evaluate(cwd, sha, config) {
  const attestations = readAttestations(cwd, sha);
  const steps = coveredSteps(attestations);
  const missing = missingSteps(config.require, steps);
  const attested = attestations.length > 0;
  return { attestations, steps, missing, attested, compliant: attested && missing.length === 0 };
}

// Walks the first-parent chain from `head`. A merge of the base branch that changed nothing
// beyond the merge itself (Update branch) is skipped. Returns the problems found, empty when
// the chain reaches a compliant commit.
export function chainProblems(cwd, head, baseRef, config) {
  let sha = head;
  for (;;) {
    const result = evaluate(cwd, sha, config);
    if (result.compliant) return [];
    const { parents, subject, tree } = git.commitInfo(cwd, sha);
    const [first, second, ...others] = parents;
    const isBaseMerge =
      !git.isAncestor(cwd, sha, baseRef) &&
      second !== undefined &&
      others.length === 0 &&
      git.isAncestor(cwd, second, baseRef);
    const why = problem(result);
    if (!isBaseMerge) return [`${describe(sha, subject)} ${why}`];
    const clean = git.mergeTree(cwd, first, second);
    if (clean === null || clean !== tree) {
      return [
        `${describe(sha, subject)} merges the base branch but changed files while doing so (for example to resolve a conflict), and ${why}`,
      ];
    }
    sha = first;
  }
}
