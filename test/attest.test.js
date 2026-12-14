import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { coveredSteps, fetchAttestations, readAttestations } from '../src/attestation.js';
import { git } from '../src/git.js';
import { advanceMain, binCli, breakRemote, cli, clone, commit, setup, sh } from './helpers.js';

test('attest writes a commit on an empty tree, child of HEAD, with the protocol JSON', () => {
  const { work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  const r = binCli(work, 'attest', '--by', 'atelier', '--steps', 'review,atelier:grill');
  assert.equal(r.code, 0, r.err);

  const ref = `refs/factorylint/${sha}/atelier`;
  assert.equal(sh(work, 'cat-file', '-t', ref), 'commit');
  assert.equal(sh(work, 'rev-parse', `${ref}^@`), sha);
  assert.equal(sh(work, 'ls-tree', ref), '');
  assert.equal(sh(work, 'tag', '--list'), '');
  assert.equal(sh(work, 'log', '-1', '--format=%an <%ae>|%cn <%ce>', ref), 'Test User <test@example.com>|Test User <test@example.com>');

  const body = JSON.parse(sh(work, 'log', '-1', '--format=%B', ref));
  assert.deepEqual(
    { ...body, tool: undefined },
    { protocol: 1, tool: undefined, factory: 'atelier', steps: ['review', 'atelier:grill'] },
  );
  assert.match(body.tool, /^factorylint@\d+\.\d+\.\d+/);
});

test('a ref whose commit is not a child of the path SHA is ignored', () => {
  const { work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  const other = commit(work);
  const message = JSON.stringify({ protocol: 1, tool: 'manual', factory: 'atelier', steps: ['review'] });
  const emptyTree = git(work, ['mktree'], '');
  const forged = sh(work, 'commit-tree', emptyTree, '-p', other, '-m', message);
  sh(work, 'update-ref', `refs/factorylint/${sha}/atelier`, forged);
  assert.deepEqual(readAttestations(work, sha), []);

  const genuine = sh(work, 'commit-tree', emptyTree, '-p', sha, '-m', message);
  sh(work, 'update-ref', `refs/factorylint/${sha}/atelier`, genuine);
  assert.deepEqual(readAttestations(work, sha).map((a) => a.factory), ['atelier']);
});

test('an attestation pushed from one clone is read from another', () => {
  const { remote, work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  assert.equal(cli(work, 'attest', '--by', 'atelier', '--steps', 'review').code, 0);

  const other = clone(remote);
  assert.deepEqual(readAttestations(other, sha), []);
  fetchAttestations(other, 'origin', [sha]);
  const found = readAttestations(other, sha);
  assert.deepEqual(found.map((a) => [a.factory, a.steps]), [['atelier', ['review']]]);

  const status = cli(other, 'status');
  assert.equal(status.code, 0, status.out);
});

test('attestation of an unpushed commit carries the commit to the remote', () => {
  const { remote, work } = setup();
  const sha = commit(work);
  assert.equal(cli(work, 'attest', '--by', 'atelier', '--steps', 'review').code, 0);
  sh(remote, 'cat-file', '-e', sha);
});

test('two factories on one SHA: steps are united', () => {
  const { remote, work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  cli(work, 'attest', '--by', 'ci-bot', '--steps', 'verify,test');
  const other = clone(remote);
  fetchAttestations(other, 'origin', [sha]);
  const found = readAttestations(other, sha);
  assert.equal(found.length, 2);
  assert.deepEqual(coveredSteps(found).sort(), ['review', 'test', 'verify']);
});

test('re-attesting the same factory adds to its steps, also on the remote', () => {
  const { remote, work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  const r = cli(work, 'attest', '--by', 'atelier', '--steps', 'verify');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\(review, verify\)/);
  const other = clone(remote);
  fetchAttestations(other, 'origin', [sha]);
  const found = readAttestations(other, sha);
  assert.deepEqual(found.map((a) => a.steps), [['review', 'verify']]);
});

test('re-attesting keeps the steps attested only locally', () => {
  const { work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review', '--no-push');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'verify', '--no-push');
  assert.deepEqual(readAttestations(work, sha).map((a) => a.steps), [['review', 'verify']]);
});

test('re-attesting keeps the steps another clone pushed for the same factory', () => {
  const { remote, work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  const other = clone(remote);
  cli(other, 'attest', '--by', 'atelier', '--steps', 'review');
  assert.equal(cli(work, 'attest', '--by', 'atelier', '--steps', 'verify').code, 0);
  const third = clone(remote);
  fetchAttestations(third, 'origin', [sha]);
  assert.deepEqual(readAttestations(third, sha).map((a) => a.steps), [['review', 'verify']]);
});

test('fetchAttestations batches its refspecs: a long list does not overflow the arguments', () => {
  const { remote, work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  const fillers = Array.from({ length: 20000 }, (_, i) => i.toString(16).padStart(40, '0'));
  const other = clone(remote);
  fetchAttestations(other, 'origin', [...fillers, sha]);
  assert.equal(readAttestations(other, sha).length, 1);
});

test('status does not replace a newer local attestation with the remote one', () => {
  const { remote, work } = setup();
  writeFileSync(join(work, '.factorylint.json'), JSON.stringify({ require: ['review', 'verify'] }));
  const other = clone(remote);
  cli(other, 'attest', '--by', 'atelier', '--steps', 'review');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review,verify', '--no-push');
  const r = cli(work, 'status');
  assert.equal(r.code, 0, r.out);
});

test('status --json has no remoteReachable without a remote', () => {
  const { work } = setup();
  sh(work, 'remote', 'remove', 'origin');
  assert.equal('remoteReachable' in JSON.parse(cli(work, 'status', '--json').out), false);
});

test('status tolerates an Update branch merge when the remote default branch is known', () => {
  const { remote, work } = setup();
  sh(work, 'switch', '-c', 'feature');
  commit(work, 'feature.txt');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  advanceMain(remote, 'upstream.txt');
  sh(work, 'fetch', 'origin');
  sh(work, 'merge', '--no-ff', '-m', 'Merge main', 'origin/main');
  sh(work, 'remote', 'set-head', 'origin', '--delete');
  assert.equal(cli(work, 'status').code, 1);
  sh(work, 'remote', 'set-head', 'origin', 'main');
  const r = cli(work, 'status', '--json');
  assert.equal(r.code, 0, r.out);
  assert.equal(JSON.parse(r.out).compliant, true);
});

test('invalid factory or step is refused and nothing is written', () => {
  const { work } = setup();
  for (const args of [
    ['--by', 'Atelier', '--steps', 'review'],
    ['--by', 'a/b', '--steps', 'review'],
    ['--by', 'atelier', '--steps', 'lint'],
    ['--by', 'atelier', '--steps', 'review,Atelier:Grill'],
    ['--by', 'atelier', '--steps', ','],
  ]) {
    const r = cli(work, 'attest', ...args);
    assert.equal(r.code, 2, args.join(' '));
  }
  assert.equal(sh(work, 'for-each-ref', 'refs/factorylint'), '');
});

test('--no-push keeps the attestation local', () => {
  const { remote, work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  assert.equal(cli(work, 'attest', '--by', 'atelier', '--steps', 'review', '--no-push').code, 0);
  assert.equal(sh(remote, 'for-each-ref', 'refs/factorylint'), '');
  assert.equal(readAttestations(work, sha).length, 1);
});

test('--no-push works with an unreachable remote', () => {
  const { work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  breakRemote(work);
  const r = cli(work, 'attest', '--by', 'atelier', '--steps', 'review', '--no-push');
  assert.equal(r.code, 0, r.err);
  assert.equal(readAttestations(work, sha).length, 1);
});

test('status is not compliant when a required step is missing', () => {
  const { work } = setup();
  writeFileSync(join(work, '.factorylint.json'), JSON.stringify({ require: ['review', 'verify'] }));
  const sha = sh(work, 'rev-parse', 'HEAD');

  let r = cli(work, 'status', '--json');
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.out).attested, false);

  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  r = cli(work, 'status', '--json');
  assert.equal(r.code, 1);
  assert.deepEqual(JSON.parse(r.out), {
    sha,
    attested: true,
    compliant: false,
    severity: 'warn',
    factories: ['atelier'],
    steps: ['review'],
    required: ['review', 'verify'],
    missing: ['verify'],
    remoteReachable: true,
  });

  cli(work, 'attest', '--by', 'ci-bot', '--steps', 'verify');
  r = cli(work, 'status');
  assert.equal(r.code, 0, r.out);
});

test('an attestation does not cover a commit added afterwards', () => {
  const { work } = setup();
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  commit(work);
  assert.equal(cli(work, 'status').code, 1);
});

test('an unreachable remote makes fetchAttestations throw and status say so', () => {
  const { work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  breakRemote(work);
  assert.throws(() => fetchAttestations(work, 'origin', [sha]));
  assert.throws(() => fetchAttestations(work, 'origin', [sha], { keepLocal: true }));

  const json = JSON.parse(cli(work, 'status', '--json').out);
  assert.equal(json.remoteReachable, false);

  const r = cli(work, 'status');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /could not fetch from origin, using local attestations only/);
});

test('attest with an unreachable remote keeps the attestation local and exits 2', () => {
  const { work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review', '--no-push');
  breakRemote(work);
  const r = cli(work, 'attest', '--by', 'atelier', '--steps', 'verify');
  assert.equal(r.code, 2);
  assert.match(r.err, /the attestation is kept local/);
  assert.deepEqual(readAttestations(work, sha)[0].steps, ['review', 'verify']);
});
