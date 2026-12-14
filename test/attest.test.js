import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readAttestations, coveredSteps } from '../src/attestation.js';
import { cli, clone, commit, setup, sh } from './helpers.js';

test('attest writes an annotated tag on HEAD with the protocol JSON', () => {
  const { work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  const r = cli(work, 'attest', '--by', 'atelier', '--steps', 'review,atelier:grill');
  assert.equal(r.code, 0, r.err);

  const ref = `refs/factorylint/${sha}/atelier`;
  assert.equal(sh(work, 'cat-file', '-t', ref), 'tag');
  assert.equal(sh(work, 'rev-parse', `${ref}^{}`), sha);
  assert.equal(sh(work, 'tag', '--list'), '');

  const raw = sh(work, 'cat-file', 'tag', ref);
  const [headers, message] = raw.split('\n\n');
  assert.match(headers, new RegExp(`^object ${sha}\ntype commit\ntag factorylint/atelier\ntagger Test User <test@example.com> \\d+ [+-]\\d{4}$`));
  const body = JSON.parse(message);
  assert.deepEqual(
    { ...body, tool: undefined },
    { protocol: 1, tool: undefined, factory: 'atelier', steps: ['review', 'atelier:grill'] },
  );
  assert.match(body.tool, /^factorylint@\d+\.\d+\.\d+/);
});

test('an attestation pushed from one clone is read from another', () => {
  const { remote, work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  assert.equal(cli(work, 'attest', '--by', 'atelier', '--steps', 'review').code, 0);

  const other = clone(remote);
  assert.deepEqual(readAttestations(other, sha), []);
  const found = readAttestations(other, sha, { remote: 'origin' });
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
  const found = readAttestations(other, sha, { remote: 'origin' });
  assert.equal(found.length, 2);
  assert.deepEqual(coveredSteps(found).sort(), ['review', 'test', 'verify']);
});

test('re-attesting the same factory replaces its ref, also on the remote', () => {
  const { remote, work } = setup();
  const sha = sh(work, 'rev-parse', 'HEAD');
  cli(work, 'attest', '--by', 'atelier', '--steps', 'review');
  const r = cli(work, 'attest', '--by', 'atelier', '--steps', 'verify');
  assert.equal(r.code, 0, r.err);
  const found = readAttestations(clone(remote), sha, { remote: 'origin' });
  assert.deepEqual(found.map((a) => a.steps), [['verify']]);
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
