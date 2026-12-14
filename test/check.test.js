import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { run } from '../src/commands/check.js';
import { createClient } from '../src/github.js';
import { advanceMain, breakRemote, cli, commit, setup, sh } from './helpers.js';

const NULL_SHA = '0'.repeat(40);

function fixtureDir() {
  return mkdtempSync(join(tmpdir(), 'factorylint-event-'));
}

function fakeGithub({ actor = 'octocat', merged = [] } = {}) {
  return {
    labelActor: async () => actor,
    hasMergedPull: async (sha) => merged.includes(sha),
  };
}

// Runs `check` on a payload and returns its exit code and printed lines.
async function check(cwd, eventName, payload, { github = fakeGithub(), summary } = {}) {
  const dir = fixtureDir();
  const eventPath = join(dir, 'event.json');
  writeFileSync(eventPath, JSON.stringify(payload));
  const env = { GITHUB_EVENT_NAME: eventName, GITHUB_EVENT_PATH: eventPath };
  if (summary) env.GITHUB_STEP_SUMMARY = summary;
  const lines = [];
  const code = await run([], cwd, { env, github, log: (l) => lines.push(l) });
  return { code, out: lines.join('\n') };
}

function pullRequest(work, overrides = {}) {
  return {
    pull_request: {
      number: 7,
      draft: false,
      labels: [],
      head: { sha: sh(work, 'rev-parse', 'HEAD') },
      base: { ref: 'main' },
      ...overrides,
    },
  };
}

function config(work, severity) {
  writeFileSync(join(work, '.factorylint.json'), JSON.stringify({ severity }));
}

// A feature branch with one commit, on top of a pushed main.
function feature() {
  const { remote, work } = setup();
  sh(work, 'switch', '-c', 'feature');
  commit(work, 'feature.txt');
  return { remote, work };
}

// Advances origin/main on the remote, then fetches it into `work`.
function fetchedAdvance(remote, work, file) {
  advanceMain(remote, file);
  sh(work, 'fetch', 'origin');
}

test('ready PR: attested passes, not attested fails in error and only warns in warn', async () => {
  const { work } = feature();
  config(work, 'error');
  const bad = await check(work, 'pull_request', pullRequest(work));
  assert.equal(bad.code, 1);
  assert.match(bad.out, /^::error::/);
  assert.match(bad.out, /not attested/);
  assert.match(bad.out, /factorylint:skip/);
  assert.match(bad.out, /then re-run this check/);

  config(work, 'warn');
  const warn = await check(work, 'pull_request', pullRequest(work));
  assert.equal(warn.code, 0);
  assert.match(warn.out, /^::warning::/);

  config(work, 'error');
  assert.equal(cli(work, 'attest', '--by', 'atelier', '--steps', 'review').code, 0);
  const ok = await check(work, 'pull_request', pullRequest(work));
  assert.equal(ok.code, 0);
  assert.doesNotMatch(ok.out, /::/);
});

test('an attestation without the required steps fails', async () => {
  const { work } = feature();
  config(work, 'error');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'verify');
  const r = await check(work, 'pull_request', pullRequest(work));
  assert.equal(r.code, 1);
  assert.match(r.out, /misses required steps: review/);
});

test('failure message is copied to the step summary', async () => {
  const { work } = feature();
  config(work, 'error');
  const summary = join(fixtureDir(), 'summary.md');
  await check(work, 'pull_request', pullRequest(work), { summary });
  assert.match(readFileSync(summary, 'utf8'), /Two ways out/);
});

test('draft PR is skipped', async () => {
  const { work } = feature();
  config(work, 'error');
  const r = await check(work, 'pull_request', pullRequest(work, { draft: true }));
  assert.equal(r.code, 0);
  assert.match(r.out, /skipped: draft/);
});

test('bypass label passes and names who added it', async () => {
  const { work } = feature();
  config(work, 'error');
  const labels = [{ name: 'factorylint:skip' }];
  const r = await check(work, 'pull_request', pullRequest(work, { labels }));
  assert.equal(r.code, 0);
  assert.match(r.out, /^::notice::.*bypassed by label factorylint:skip, added by @octocat/);

  const failing = { ...fakeGithub(), labelActor: async () => { throw new Error('API down'); } };
  const unknown = await check(work, 'pull_request', pullRequest(work, { labels }), { github: failing });
  assert.equal(unknown.code, 0);
  assert.match(unknown.out, /added by unknown/);
});

test('a commit pushed after the attestation fails', async () => {
  const { work } = feature();
  config(work, 'error');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  commit(work, 'later.txt');
  const r = await check(work, 'pull_request', pullRequest(work));
  assert.equal(r.code, 1);
  assert.match(r.out, /later\.txt/);
});

test('Update branch: a clean merge of the base after the attestation passes', async () => {
  const { remote, work } = feature();
  config(work, 'error');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  fetchedAdvance(remote, work, 'upstream.txt');
  sh(work, 'merge', '--no-ff', '-m', 'Merge main', 'origin/main');
  const r = await check(work, 'pull_request', pullRequest(work));
  assert.equal(r.code, 0, r.out);
});

test('Update branch: a merge whose conflict was resolved by hand fails', async () => {
  const { remote, work } = setup();
  sh(work, 'switch', '-c', 'feature');
  commit(work, 'file.txt');
  config(work, 'error');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  fetchedAdvance(remote, work, 'file.txt');
  assert.throws(() => sh(work, 'merge', '--no-ff', 'origin/main'));
  writeFileSync(join(work, 'file.txt'), 'resolved by hand\n');
  sh(work, 'add', 'file.txt');
  sh(work, 'commit', '--no-edit');
  const r = await check(work, 'pull_request', pullRequest(work));
  assert.equal(r.code, 1);
  assert.match(r.out, /changed files/);
});

test('Update branch: a clean merge with extra edits fails', async () => {
  const { remote, work } = feature();
  config(work, 'error');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  fetchedAdvance(remote, work, 'upstream.txt');
  sh(work, 'merge', '--no-ff', '--no-commit', 'origin/main');
  writeFileSync(join(work, 'sneaky.txt'), 'not reviewed\n');
  sh(work, 'add', 'sneaky.txt');
  sh(work, 'commit', '--no-edit');
  const r = await check(work, 'pull_request', pullRequest(work));
  assert.equal(r.code, 1);
});

test('push to the default branch: merged-PR commit passes, direct unattested commit fails', async () => {
  const { work } = setup();
  config(work, 'error');
  const before = sh(work, 'rev-parse', 'HEAD');
  const viaPr = commit(work, 'from-pr.txt');
  const direct = commit(work, 'direct.txt');
  const payload = {
    ref: 'refs/heads/main',
    before,
    after: direct,
    repository: { default_branch: 'main' },
  };

  const r = await check(work, 'push', payload, { github: fakeGithub({ merged: [viaPr] }) });
  assert.equal(r.code, 1);
  assert.match(r.out, /direct\.txt/);
  assert.doesNotMatch(r.out, /from-pr\.txt/);

  const allMerged = await check(work, 'push', payload, { github: fakeGithub({ merged: [viaPr, direct] }) });
  assert.equal(allMerged.code, 0);
});

test('push: an attested commit passes, and a new branch (null before) checks only the tip', async () => {
  const { work } = setup();
  config(work, 'error');
  const tip = commit(work, 'tip.txt');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  const payload = { ref: 'refs/heads/main', before: NULL_SHA, after: tip, repository: { default_branch: 'main' } };
  assert.equal((await check(work, 'push', payload)).code, 0);
});

test('push to another branch and other events are ignored', async () => {
  const { work } = setup();
  config(work, 'error');
  const after = commit(work, 'x.txt');
  const other = { ref: 'refs/heads/dev', before: NULL_SHA, after, repository: { default_branch: 'main' } };
  assert.equal((await check(work, 'push', other)).code, 0);
  assert.equal((await check(work, 'issues', {})).code, 0);
});

test('a pull request merged into another branch does not cover a push to the default branch', async () => {
  const pulls = [{ merged_at: '2026-01-01T00:00:00Z', base: { ref: 'feature' } }];
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(url);
    return { ok: true, json: async () => pulls };
  };
  try {
    const client = createClient({ token: 't', repository: 'o/r' });
    assert.equal(await client.hasMergedPull('abc', 'main'), false);
    pulls.push({ merged_at: '2026-01-01T00:00:00Z', base: { ref: 'main' } });
    assert.equal(await client.hasMergedPull('abc', 'main'), true);
  } finally {
    globalThis.fetch = original;
  }
});

test('warn: an error while checking becomes a warning and exits 0, error keeps failing', async () => {
  const { work } = setup();
  const sha = commit(work, 'x.txt');
  const payload = { ref: 'refs/heads/main', before: NULL_SHA, after: sha, repository: { default_branch: 'main' } };
  const broken = { ...fakeGithub(), hasMergedPull: async () => { throw new Error('GITHUB_TOKEN is not set'); } };

  config(work, 'warn');
  const warn = await check(work, 'push', payload, { github: broken });
  assert.equal(warn.code, 0);
  assert.match(warn.out, /^::warning::.*GITHUB_TOKEN is not set/);

  config(work, 'error');
  await assert.rejects(check(work, 'push', payload, { github: broken }), /GITHUB_TOKEN/);
});

test('push: a conforming tip covers the unattested commits below it, not the ones above', async () => {
  const { work } = setup();
  config(work, 'error');
  const before = sh(work, 'rev-parse', 'HEAD');
  commit(work, 'below.txt');
  const tip = commit(work, 'tip.txt');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  const above = commit(work, 'above.txt');
  const payload = (after) => ({ ref: 'refs/heads/main', before, after, repository: { default_branch: 'main' } });

  assert.equal((await check(work, 'push', payload(tip))).code, 0);

  const r = await check(work, 'push', payload(above));
  assert.equal(r.code, 1);
  assert.match(r.out, /above\.txt/);
  assert.doesNotMatch(r.out, /below\.txt|tip\.txt/);

  const merged = await check(work, 'push', payload(above), { github: fakeGithub({ merged: [above] }) });
  assert.equal(merged.code, 0, merged.out);
});

test('an unreachable remote is an error of the check, not an absence of attestations', async () => {
  const { work } = feature();
  breakRemote(work);

  config(work, 'warn');
  const warn = await check(work, 'pull_request', pullRequest(work));
  assert.equal(warn.code, 0);
  assert.match(warn.out, /^::warning::factorylint: the check could not run/);

  config(work, 'error');
  await assert.rejects(check(work, 'pull_request', pullRequest(work)));
});

test('push: merged-pull lookups go newest first, 8 at a time, and skip commits a merge covers', async () => {
  const { work } = setup();
  config(work, 'error');
  const before = sh(work, 'rev-parse', 'HEAD');
  const commits = Array.from({ length: 20 }, (_, i) => commit(work, `c${i}.txt`));
  const tip = commits.at(-1);
  const payload = { ref: 'refs/heads/main', before, after: tip, repository: { default_branch: 'main' } };

  const lookups = (merged) => {
    const stats = { calls: [], inFlight: 0, peak: 0 };
    const github = {
      hasMergedPull: async (sha) => {
        stats.calls.push(sha);
        stats.peak = Math.max(stats.peak, ++stats.inFlight);
        await new Promise((resolve) => setImmediate(resolve));
        stats.inFlight--;
        return merged.includes(sha);
      },
    };
    return { stats, github };
  };

  const covered = lookups([tip]);
  assert.equal((await check(work, 'push', payload, { github: covered.github })).code, 0);
  assert.deepEqual(covered.stats.calls, commits.slice(12).reverse());
  assert.equal(covered.stats.peak, 8);

  const none = lookups([]);
  assert.equal((await check(work, 'push', payload, { github: none.github })).code, 1);
  assert.equal(none.stats.calls.length, 20);
  assert.equal(none.stats.calls[0], tip);
  assert.equal(none.stats.peak, 8);
});
