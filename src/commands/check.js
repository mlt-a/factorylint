import { appendFileSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { chainProblems, evaluate, fetchAttestations } from '../attestation.js';
import { loadConfig } from '../config.js';
import { annotate, createClient } from '../github.js';
import * as git from '../git.js';
import { describe, problem } from '../messages.js';

export const USAGE = `Usage: factorylint check [--remote origin]

Run in GitHub Actions. Reads the event from GITHUB_EVENT_NAME and GITHUB_EVENT_PATH.
Checks that a ready pull request, or a push to the default branch, was attested by a factory.`;

const NULL_SHA = /^0+$/;

async function pullRequestProblems({ cwd, payload, config, remote, client }) {
  const pr = payload.pull_request;
  if (pr.draft) return { skip: 'factorylint: skipped: draft' };
  if (pr.labels?.some((l) => l.name === config.bypassLabel)) {
    let actor = null;
    try {
      actor = await client.labelActor(pr.number, config.bypassLabel);
    } catch {
      // The label is enough to pass; the author is only informative.
    }
    return {
      skip: annotate(
        'notice',
        `factorylint: bypassed by label ${config.bypassLabel}, added by ${actor ? `@${actor}` : 'unknown'}`,
      ),
    };
  }
  const baseRef = `${remote ?? 'origin'}/${pr.base.ref}`;
  fetchAttestations(cwd, remote, git.firstParentChain(cwd, baseRef, pr.head.sha));
  return { problems: chainProblems(cwd, pr.head.sha, baseRef, config) };
}

async function pushProblems({ cwd, payload, config, remote, client }) {
  const { before, after } = payload;
  if (payload.ref !== `refs/heads/${payload.repository?.default_branch}`) return { skip: null };
  const hasBefore = before && !NULL_SHA.test(before) && git.revParse(cwd, before);
  const commits = hasBefore ? git.revList(cwd, `${before}..${after}`) : [after];
  fetchAttestations(cwd, remote, commits);
  const results = commits.map((sha) => ({ sha, result: evaluate(cwd, sha, config) }));
  const failing = results.filter(({ result }) => !result.compliant);
  const merged = await Promise.all(failing.map(({ sha }) => client.hasMergedPull(sha, payload.repository?.default_branch)));
  // A conforming commit covers its ancestors in the push: a merge or a squash commit vouches for
  // the commits of its pull request.
  const conforming = [
    ...results.filter(({ result }) => result.compliant).map(({ sha }) => sha),
    ...failing.filter((_, i) => merged[i]).map(({ sha }) => sha),
  ];
  const covered = new Set(hasBefore && conforming.length > 0 ? git.reachableFrom(cwd, conforming, before) : []);
  return {
    problems: failing
      .filter(({ sha }, i) => !merged[i] && !covered.has(sha))
      .map(({ sha, result }) => {
        const { subject } = git.commitInfo(cwd, sha);
        return `${describe(sha, subject)} ${problem(result)} and does not come from a merged pull request`;
      }),
  };
}

const EVENTS = {
  pull_request: {
    handler: pullRequestProblems,
    subject: "This pull request has not been through your team's AI factory.",
    heading: 'Two ways out:',
    exits: (config) => [
      `1. Run your team's AI factory on this branch, then re-run this check. Your AI agent can do it: \`npx factorylint status\` tells it what is missing.`,
      `2. If skipping the factory is intended, ask a maintainer to add the "${config.bypassLabel}" label to this pull request.`,
    ],
  },
  push: {
    handler: pushProblems,
    subject: "Some commits reached the default branch without review by your team's AI factory.",
    heading: 'What to do:',
    exits: () => [
      `Next time, open a pull request, or run your team's AI factory before pushing. Your AI agent can check with \`npx factorylint status\`.`,
    ],
  },
};

function failureMessage(event, problems, config) {
  return [
    event.subject,
    '',
    ...problems.map((p) => `- ${p}`),
    '',
    event.heading,
    ...event.exits(config),
  ].join('\n');
}

export async function run(argv, cwd, { env = process.env, github, log = console.log } = {}) {
  const { values } = parseArgs({
    args: argv,
    options: { remote: git.REMOTE_OPTION },
  });
  if (!Object.hasOwn(EVENTS, env.GITHUB_EVENT_NAME)) return 0;
  const event = EVENTS[env.GITHUB_EVENT_NAME];

  const root = git.repoRoot(cwd);
  const config = loadConfig(root);
  const warnOnly = config.severity !== 'error';

  let outcome;
  try {
    const remote = git.resolveRemote(root, values.remote);
    const payload = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    const client =
      github ??
      createClient({
        token: env.GITHUB_TOKEN,
        repository: env.GITHUB_REPOSITORY,
        apiUrl: env.GITHUB_API_URL,
      });
    outcome = await event.handler({ cwd: root, payload, config, remote, client });
  } catch (e) {
    if (!warnOnly) throw e;
    log(annotate('warning', `factorylint: the check could not run: ${e.message}`));
    return 0;
  }

  const { skip, problems } = outcome;
  if (problems === undefined) {
    if (skip) log(skip);
    return 0;
  }
  if (problems.length === 0) {
    log('factorylint: OK');
    return 0;
  }

  const message = failureMessage(event, problems, config);
  log(annotate(warnOnly ? 'warning' : 'error', message));
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${message}\n`);
  return warnOnly ? 0 : 1;
}
