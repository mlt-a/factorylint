import { parseArgs } from 'node:util';
import { chainProblems, evaluate, fetchAttestations } from '../attestation.js';
import { loadConfig } from '../config.js';
import { REMOTE_OPTION, RemoteUnreachable, firstParentChain, headSha, repoRoot, resolveRemote, revParse, short } from '../git.js';
import { problem } from '../messages.js';

export const USAGE = `Usage: factorylint status [--json] [--remote origin]

Tell whether HEAD is attested and the required steps are covered. Exit 0 if so, 1 if not.`;

export function run(argv, cwd, { log = console.log } = {}) {
  const { values } = parseArgs({
    args: argv,
    options: {
      json: { type: 'boolean', default: false },
      remote: REMOTE_OPTION,
    },
  });
  const root = repoRoot(cwd);
  const config = loadConfig(root);
  const sha = headSha(root);

  const remote = resolveRemote(root, values.remote);
  // The base is the remote's default branch, when known: it lets Update branch merges pass.
  const base = remote && revParse(root, `${remote}/HEAD`);
  const baseRef = base ? `${remote}/HEAD` : null;
  const shas = baseRef ? firstParentChain(root, baseRef, sha) : [sha];
  let remoteReachable = remote ? true : undefined;
  try {
    fetchAttestations(root, remote, shas, { keepLocal: true });
  } catch (e) {
    if (!(e instanceof RemoteUnreachable)) throw e;
    remoteReachable = false;
    if (!values.json) log(`factorylint: could not fetch from ${remote}, using local attestations only.`);
  }
  const result = evaluate(root, sha, config);
  const { attestations, steps, missing, attested } = result;
  const viaBaseMerge = !result.compliant && baseRef !== null && chainProblems(root, sha, baseRef, config).length === 0;
  const compliant = result.compliant || viaBaseMerge;

  if (values.json) {
    log(
      JSON.stringify({
        sha,
        attested,
        compliant,
        severity: config.severity,
        factories: attestations.map((a) => a.factory),
        steps,
        required: config.require,
        missing,
        remoteReachable,
      }),
    );
    return compliant ? 0 : 1;
  }

  if (viaBaseMerge) {
    log(`factorylint: OK. ${short(sha)} only adds merges of the base branch to an attested commit.`);
    return 0;
  }
  if (compliant) {
    const by = attestations.map((a) => a.factory).join(', ');
    log(`factorylint: OK. ${short(sha)} is attested by ${by} (steps: ${steps.join(', ')}).`);
    return 0;
  }
  log(`factorylint: NOT OK. ${short(sha)} ${problem(result)}.`);
  log(
    `Run your team's factory on this commit, or attest it: factorylint attest --by <factory> --steps ${(missing.length > 0 ? missing : config.require).join(',') || '<steps>'}`,
  );
  log(`Bypass: a maintainer can add the "${config.bypassLabel}" label to the pull request.`);
  return 1;
}
