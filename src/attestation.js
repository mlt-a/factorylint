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

const ROOT = 'refs/factorylint/';
const refPrefix = (sha) => `${ROOT}${sha}/`;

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

// The attestation is a commit, not an annotated tag: GitHub refuses annotated tags outside
// refs/tags, and refs/tags would be followed on fetch and listed by `git tag`.
export function attestationMessage(factory, steps) {
  return JSON.stringify({
    protocol: PROTOCOL,
    tool: `factorylint@${version}`,
    factory,
    steps,
  });
}

// Writes the attestation object and its local ref. The factory's steps already attested on this
// commit, locally or on `remote`, are kept: re-attesting adds steps.
export function createAttestation(cwd, sha, factory, steps, remote) {
  if (!isValidFactory(factory)) {
    throw new Error(`invalid factory "${factory}": use lowercase letters, digits and dashes`);
  }
  const stepsOf = () => readAttestations(cwd, sha).find((a) => a.factory === factory)?.steps ?? [];
  const local = stepsOf();
  try {
    fetchAttestations(cwd, remote, [sha]);
  } catch (e) {
    // Offline or broken remote: attest from the local steps. The push reports the failure.
    if (!(e instanceof git.RemoteUnreachable)) throw e;
  }
  const united = [...new Set([...local, ...stepsOf(), ...steps])];
  const object = git.commitOnEmptyTree(cwd, sha, attestationMessage(factory, united));
  const ref = refName(sha, factory);
  git.updateRef(cwd, ref, object);
  return { ref, object, steps: united };
}

// The ref is force-pushed: re-attesting replaces this factory's ref only.
export function pushAttestation(cwd, remote, ref) {
  git.push(cwd, remote, `+${ref}:${ref}`);
}

function parseAttestation(object, sha, factory) {
  if (object.type !== 'commit' || object.parents.length !== 1 || object.parents[0] !== sha) return null;
  let body;
  try {
    body = JSON.parse(object.message);
  } catch {
    return null;
  }
  if (body?.protocol !== PROTOCOL || body.factory !== factory || !Array.isArray(body.steps) || !body.steps.every(isValidStep)) {
    return null;
  }
  return { steps: body.steps, tool: body.tool };
}

// Refspecs per `git fetch`: a long list overflows the argument size limit (E2BIG).
const FETCH_BATCH = 200;

// Fetches the attestations of several commits, FETCH_BATCH commits per git call. Throws
// RemoteUnreachable when the remote cannot be reached: callers decide whether that is fatal.
// The remote's refs replace the local ones, except with `keepLocal`: git would overwrite a newer
// local attestation even without `+`, so only absent refs are fetched.
export function fetchAttestations(cwd, remote, shas, { keepLocal = false } = {}) {
  if (!remote) return;
  const local = keepLocal ? new Set(git.refNames(cwd, ROOT)) : null;
  for (let i = 0; i < shas.length; i += FETCH_BATCH) {
    const batch = shas.slice(i, i + FETCH_BATCH);
    if (!local) {
      git.fetch(cwd, remote, batch.map((sha) => `+${refPrefix(sha)}*:${refPrefix(sha)}*`));
      continue;
    }
    const absent = git.remoteRefs(cwd, remote, batch.map((sha) => `${refPrefix(sha)}*`)).filter((ref) => !local.has(ref));
    if (absent.length > 0) git.fetch(cwd, remote, absent.map((ref) => `${ref}:${ref}`));
  }
}

// Local attestations of several commits, by commit: one git call whatever their number.
function readAttestationsOf(cwd, shas) {
  const found = new Map(shas.map((sha) => [sha, []]));
  // One commit: list its own refs only, not every attestation the clone ever collected.
  const scope = shas.length === 1 ? refPrefix(shas[0]) : ROOT;
  for (const object of git.listRefs(cwd, scope)) {
    const rest = object.ref.slice(ROOT.length);
    const slash = rest.indexOf('/');
    const sha = rest.slice(0, slash);
    const factory = rest.slice(slash + 1);
    const parsed = found.has(sha) && isValidFactory(factory) && parseAttestation(object, sha, factory);
    if (parsed) found.get(sha).push({ factory, ref: object.ref, ...parsed });
  }
  return found;
}

// Local attestations of a commit.
export function readAttestations(cwd, sha) {
  return readAttestationsOf(cwd, [sha]).get(sha);
}

export function coveredSteps(attestations) {
  return [...new Set(attestations.flatMap((a) => a.steps))];
}

export function missingSteps(required, steps) {
  return required.filter((step) => !steps.includes(step));
}

function standing(attestations, config) {
  const steps = coveredSteps(attestations);
  const missing = missingSteps(config.require, steps);
  const attested = attestations.length > 0;
  return { attestations, steps, missing, attested, compliant: attested && missing.length === 0 };
}

// Where a local commit stands against the required steps.
export function evaluate(cwd, sha, config) {
  return standing(readAttestations(cwd, sha), config);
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

// Merged-pull-request lookups in flight at once.
const MERGE_LOOKUPS = 8;

// Problems of the pushed `commits`: those that are neither conforming nor an ancestor of a
// conforming commit of the push. A commit is conforming when it is compliant or `isMerged(sha)`
// says a merged pull request vouches for it. `before` is null when the push has no known base.
export async function uncoveredCommits(cwd, commits, before, config, isMerged) {
  const attestations = readAttestationsOf(cwd, commits);
  const results = commits.map((sha) => ({ sha, result: standing(attestations.get(sha), config) }));
  const coveredBy = (tips) =>
    new Set(before && tips.length > 0 ? git.revList(cwd, ['--stdin'], `${tips.join('\n')}\n^${before}\n`) : []);

  const covered = coveredBy(results.filter(({ result }) => result.compliant).map(({ sha }) => sha));
  const open = results.filter(({ sha, result }) => !result.compliant && !covered.has(sha));
  if (open.length === 0) return [];
  // Newest first, a few lookups at a time: a merged pull request covers the commits below it,
  // which then need no API call.
  const uncovered = [];
  const coveredByMerged = new Set();
  for (let i = 0; i < open.length; i += MERGE_LOOKUPS) {
    const batch = open.slice(i, i + MERGE_LOOKUPS).filter(({ sha }) => !coveredByMerged.has(sha));
    const merged = (await Promise.all(batch.map(async ({ sha }) => ((await isMerged(sha)) ? sha : null)))).filter(Boolean);
    for (const sha of coveredBy(merged)) coveredByMerged.add(sha);
    uncovered.push(...batch.filter(({ sha }) => !coveredByMerged.has(sha)));
  }
  return uncovered.map(({ sha, result }) => {
    const { subject } = git.commitInfo(cwd, sha);
    return `${describe(sha, subject)} ${problem(result)} and does not come from a merged pull request`;
  });
}
