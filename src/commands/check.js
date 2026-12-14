import { appendFileSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { missingSteps, readAttestations } from '../attestation.js';
import { loadConfig } from '../config.js';
import { createClient } from '../github.js';
import * as git from '../git.js';

export const USAGE = `Usage: factorylint check [--remote origin]

Run in GitHub Actions. Reads the event from GITHUB_EVENT_NAME and GITHUB_EVENT_PATH.
Checks that a ready pull request, or a push to the default branch, was attested by a factory.`;

const NULL_SHA = /^0+$/;

function escapeData(text) {
  return text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function short(sha) {
  return sha.slice(0, 7);
}

function describe(cwd, sha) {
  return `${short(sha)} "${git.subject(cwd, sha)}"`;
}

// Why `sha` is not accepted, or null when it is attested with every required step.
function attestationProblem(cwd, sha, config, remote) {
  const attestations = readAttestations(cwd, sha, { remote });
  if (attestations.length === 0) return 'is not attested by any factory';
  const missing = missingSteps(config.require, attestations);
  if (missing.length > 0) return `is attested but misses required steps: ${missing.join(', ')}`;
  return null;
}

// Walks the first-parent chain from the PR head. A merge of the base branch that changed
// nothing beyond the merge itself (Update branch) is skipped.
function checkPullRequest(cwd, head, baseRef, config, remote) {
  let sha = head;
  for (;;) {
    const problem = attestationProblem(cwd, sha, config, remote);
    if (problem === null) return [];
    if (git.isAncestor(cwd, sha, baseRef)) return [`${describe(cwd, sha)} ${problem}`];
    const [first, second, ...others] = git.parents(cwd, sha);
    const baseMerge = second !== undefined && others.length === 0 && git.isAncestor(cwd, second, baseRef);
    if (!baseMerge) return [`${describe(cwd, sha)} ${problem}`];
    const clean = git.mergeTree(cwd, first, second);
    if (clean === null || clean !== git.treeOf(cwd, sha)) {
      return [
        `${describe(cwd, sha)} merges the base branch but changed files while doing so (for example to resolve a conflict), and ${problem}`,
      ];
    }
    sha = first;
  }
}

async function checkPush(cwd, payload, config, remote, github) {
  const { before, after } = payload;
  const hasBefore = before && !NULL_SHA.test(before) && git.revParse(cwd, before);
  const commits = hasBefore ? git.revList(cwd, `${before}..${after}`) : [after];
  const bad = [];
  for (const sha of commits) {
    const problem = attestationProblem(cwd, sha, config, remote);
    if (problem === null) continue;
    if (await github.hasMergedPull(sha)) continue;
    bad.push(`${describe(cwd, sha)} ${problem} and does not come from a merged pull request`);
  }
  return bad;
}

function failureMessage(subject, lines, config, kind) {
  const exits =
    kind === 'pull_request'
      ? [
          `1. Run your team's AI factory on this branch, then push again. Your AI agent can do it: \`npx factorylint status\` tells it what is missing.`,
          `2. If skipping the factory is intended, ask a maintainer to add the "${config.bypassLabel}" label to this pull request.`,
        ]
      : [
          `Next time, open a pull request, or run your team's AI factory before pushing. Your AI agent can check with \`npx factorylint status\`.`,
        ];
  return [
    subject,
    '',
    ...lines.map((l) => `- ${l}`),
    '',
    kind === 'pull_request' ? 'Two ways out:' : 'What to do:',
    ...exits,
  ].join('\n');
}

export async function run(argv, cwd, { env = process.env, github, log = console.log } = {}) {
  const { values } = parseArgs({
    args: argv,
    options: { remote: { type: 'string', default: 'origin' } },
  });
  const eventName = env.GITHUB_EVENT_NAME;
  if (eventName !== 'pull_request' && eventName !== 'push') return 0;

  const root = git.repoRoot(cwd);
  const config = loadConfig(root);
  const remote = git.hasRemote(root, values.remote) ? values.remote : undefined;
  const payload = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const client =
    github ??
    createClient({
      token: env.GITHUB_TOKEN,
      repository: env.GITHUB_REPOSITORY,
      apiUrl: env.GITHUB_API_URL,
    });

  let subject;
  let problems;
  if (eventName === 'pull_request') {
    const pr = payload.pull_request;
    if (pr.draft) {
      log('factorylint: skipped: draft');
      return 0;
    }
    if (pr.labels?.some((l) => l.name === config.bypassLabel)) {
      let actor = null;
      try {
        actor = await client.labelActor(pr.number, config.bypassLabel);
      } catch {
        // The label is enough to pass; the author is only informative.
      }
      log(
        `::notice::${escapeData(`factorylint: bypassed by label ${config.bypassLabel}, added by ${actor ? `@${actor}` : 'unknown'}`)}`,
      );
      return 0;
    }
    problems = checkPullRequest(root, pr.head.sha, `origin/${pr.base.ref}`, config, remote);
    subject = 'This pull request has not been through your team\'s AI factory.';
  } else {
    if (payload.ref !== `refs/heads/${payload.repository?.default_branch}`) return 0;
    problems = await checkPush(root, payload, config, remote, client);
    subject = 'Some commits reached the default branch without review by your team\'s AI factory.';
  }

  if (problems.length === 0) {
    log('factorylint: OK');
    return 0;
  }

  const message = failureMessage(subject, problems, config, eventName);
  const level = config.severity === 'error' ? 'error' : 'warning';
  log(`::${level}::${escapeData(message)}`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${message}\n`);
  return config.severity === 'error' ? 1 : 0;
}
