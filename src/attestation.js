import { readFileSync } from 'node:fs';
import * as git from './git.js';

export const PROTOCOL = 1;
export const STANDARD_STEPS = ['review', 'simplify', 'verify', 'test'];

const FACTORY_RE = /^[a-z0-9][a-z0-9-]*$/;
const FREE_STEP_RE = /^[a-z0-9-]+:[a-z0-9-]+$/;

const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

export function isValidFactory(name) {
  return typeof name === 'string' && FACTORY_RE.test(name);
}

export function isValidStep(step) {
  return typeof step === 'string' && (STANDARD_STEPS.includes(step) || FREE_STEP_RE.test(step));
}

export function refName(sha, factory) {
  return `refs/factorylint/${sha}/${factory}`;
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

// Writes the attestation object and its local ref. Replaces the same factory's previous ref.
export function createAttestation(cwd, sha, factory, steps) {
  if (!isValidFactory(factory)) {
    throw new Error(`invalid factory "${factory}": use lowercase letters, digits and dashes`);
  }
  const tag = git.mktag(cwd, tagContent(sha, factory, steps, git.committerIdent(cwd)));
  const ref = refName(sha, factory);
  git.updateRef(cwd, ref, tag);
  return { ref, tag };
}

// The ref is force-pushed: re-attesting replaces this factory's ref only.
export function pushAttestation(cwd, remote, ref) {
  git.push(cwd, remote, `+${ref}:${ref}`);
}

function parseTag(text, sha) {
  const sep = text.indexOf('\n\n');
  if (sep === -1) return null;
  const headers = text.slice(0, sep).split('\n');
  if (headers[0] !== `object ${sha}` || headers[1] !== 'type commit') return null;
  const tagger = headers.find((h) => h.startsWith('tagger '))?.slice(7) ?? '';
  let body;
  try {
    body = JSON.parse(text.slice(sep + 2));
  } catch {
    return null;
  }
  if (body?.protocol !== PROTOCOL || !Array.isArray(body.steps) || !body.steps.every(isValidStep)) {
    return null;
  }
  return { steps: body.steps, tool: body.tool, tagger };
}

// Attestations of a commit. With `remote`, fetches them first; a failed fetch means none there.
export function readAttestations(cwd, sha, { remote } = {}) {
  const prefix = `refs/factorylint/${sha}/`;
  if (remote) git.fetch(cwd, remote, `+${prefix}*:${prefix}*`);
  const found = [];
  for (const [ref, type] of git.listRefs(cwd, prefix)) {
    const factory = ref.slice(prefix.length);
    if (type !== 'tag' || !isValidFactory(factory)) continue;
    const tag = parseTag(git.catFile(cwd, ref), sha);
    if (tag) found.push({ factory, ref, ...tag });
  }
  return found;
}

export function coveredSteps(attestations) {
  return [...new Set(attestations.flatMap((a) => a.steps))];
}

export function missingSteps(required, attestations) {
  const covered = new Set(coveredSteps(attestations));
  return required.filter((step) => !covered.has(step));
}
