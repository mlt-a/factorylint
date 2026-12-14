import { parseArgs } from 'node:util';
import { coveredSteps, missingSteps, readAttestations } from '../attestation.js';
import { loadConfig } from '../config.js';
import { hasRemote, repoRoot, revParse } from '../git.js';

export const USAGE = `Usage: factorylint status [--json] [--remote origin]

Tell whether HEAD is attested and the required steps are covered. Exit 0 if so, 1 if not.`;

export function run(argv, cwd) {
  const { values } = parseArgs({
    args: argv,
    options: {
      json: { type: 'boolean', default: false },
      remote: { type: 'string', default: 'origin' },
    },
  });
  const root = repoRoot(cwd);
  const config = loadConfig(root);
  const sha = revParse(root, 'HEAD');
  if (!sha) throw new Error('no commit to check: HEAD does not exist');

  const remote = hasRemote(root, values.remote) ? values.remote : undefined;
  const attestations = readAttestations(root, sha, { remote });
  const steps = coveredSteps(attestations);
  const missing = missingSteps(config.require, attestations);
  const attested = attestations.length > 0;
  const compliant = attested && missing.length === 0;

  if (values.json) {
    console.log(
      JSON.stringify({
        sha,
        attested,
        compliant,
        severity: config.severity,
        factories: attestations.map((a) => a.factory),
        steps,
        required: config.require,
        missing,
      }),
    );
    return compliant ? 0 : 1;
  }

  const short = sha.slice(0, 7);
  if (compliant) {
    const by = attestations.map((a) => a.factory).join(', ');
    console.log(`factorylint: OK. ${short} is attested by ${by} (steps: ${steps.join(', ')}).`);
    return 0;
  }
  console.log(
    attested
      ? `factorylint: NOT OK. ${short} is attested but misses required steps: ${missing.join(', ')}.`
      : `factorylint: NOT OK. ${short} is not attested by any factory.`,
  );
  console.log(
    `Run your team's factory on this commit, or attest it: factorylint attest --by <factory> --steps ${missing.join(',')}`,
  );
  console.log(`Bypass: a maintainer can add the "${config.bypassLabel}" label to the pull request.`);
  return 1;
}
