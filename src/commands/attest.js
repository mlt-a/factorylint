import { parseArgs } from 'node:util';
import { createAttestation, parseSteps, pushAttestation } from '../attestation.js';
import { REMOTE_OPTION, headSha, repoRoot, resolveRemote, short } from '../git.js';

export const USAGE = `Usage: factorylint attest --by <factory> --steps <a,b> [--remote origin] [--no-push]

Attest HEAD: record that <factory> ran the given steps on this commit, and push the attestation.`;

export function run(argv, cwd, { log = console.log } = {}) {
  const { values } = parseArgs({
    args: argv,
    options: {
      by: { type: 'string' },
      steps: { type: 'string' },
      remote: REMOTE_OPTION,
      'no-push': { type: 'boolean', default: false },
    },
  });
  if (!values.by || !values.steps) {
    console.error(USAGE);
    return 2;
  }
  const steps = parseSteps(values.steps);
  const root = repoRoot(cwd);
  const sha = headSha(root);

  const remote = resolveRemote(root, values.remote);
  // --no-push works offline: the union then covers local attestations only.
  const { ref, steps: attested } = createAttestation(root, sha, values.by, steps, values['no-push'] ? undefined : remote);
  log(`factorylint: attested ${short(sha)} by ${values.by} (${attested.join(', ')})`);

  if (values['no-push']) return 0;
  if (!remote) {
    log(`factorylint: no remote "${values.remote}", attestation kept local`);
    return 0;
  }
  pushAttestation(root, remote, ref);
  log(`factorylint: pushed ${ref} to ${remote}`);
  return 0;
}
