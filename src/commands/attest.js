import { parseArgs } from 'node:util';
import { createAttestation, parseSteps, pushAttestation } from '../attestation.js';
import { hasRemote, revParse } from '../git.js';

export const USAGE = `Usage: factorylint attest --by <factory> --steps <a,b> [--remote origin] [--no-push]

Attest HEAD: record that <factory> ran the given steps on this commit, and push the attestation.`;

export function run(argv, cwd) {
  const { values } = parseArgs({
    args: argv,
    options: {
      by: { type: 'string' },
      steps: { type: 'string' },
      remote: { type: 'string', default: 'origin' },
      'no-push': { type: 'boolean', default: false },
    },
  });
  if (!values.by || !values.steps) {
    console.error(USAGE);
    return 2;
  }
  const steps = parseSteps(values.steps);
  const sha = revParse(cwd, 'HEAD');
  if (!sha) throw new Error('no commit to attest: HEAD does not exist');

  const { ref } = createAttestation(cwd, sha, values.by, steps);
  console.log(`factorylint: attested ${sha.slice(0, 7)} by ${values.by} (${steps.join(', ')})`);

  if (values['no-push']) return 0;
  if (!hasRemote(cwd, values.remote)) {
    console.log(`factorylint: no remote "${values.remote}", attestation kept local`);
    return 0;
  }
  pushAttestation(cwd, values.remote, ref);
  console.log(`factorylint: pushed ${ref} to ${values.remote}`);
  return 0;
}
