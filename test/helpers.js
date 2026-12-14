import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as attest from '../src/commands/attest.js';
import * as status from '../src/commands/status.js';
import { git } from '../src/git.js';

const BIN = new URL('../bin/factorylint.js', import.meta.url).pathname;

// Identity and signing come from the environment: no per-repo `git config`.
Object.assign(process.env, {
  GIT_AUTHOR_NAME: 'Test User',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test User',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'commit.gpgsign',
  GIT_CONFIG_VALUE_0: 'false',
});

export const sh = (cwd, ...args) => git(cwd, args);

function tmp(prefix) {
  return mkdtempSync(join(tmpdir(), `factorylint-${prefix}-`));
}

export function commit(dir, name = 'file.txt') {
  writeFileSync(join(dir, name), `${Math.random()}\n`);
  sh(dir, 'add', '.');
  sh(dir, 'commit', '-m', `add ${name}`);
  return sh(dir, 'rev-parse', 'HEAD');
}

function buildSetup() {
  const remote = tmp('remote');
  sh(remote, 'init', '--bare', '--initial-branch=main');
  const work = tmp('work');
  sh(work, 'init', '--initial-branch=main');
  sh(work, 'remote', 'add', 'origin', remote);
  commit(work);
  sh(work, 'push', 'origin', 'main');
  return { remote, work };
}

let template;

// A bare remote plus a clone of it holding one commit that is already pushed.
// Built once per process, then copied.
export function setup() {
  template ??= buildSetup();
  const remote = tmp('remote');
  const work = tmp('work');
  cpSync(template.remote, remote, { recursive: true });
  cpSync(template.work, work, { recursive: true });
  sh(work, 'remote', 'set-url', 'origin', remote);
  return { remote, work };
}

// Points `origin` at a path that does not exist.
export function breakRemote(work) {
  sh(work, 'remote', 'set-url', 'origin', join(work, 'missing'));
}

export function clone(remote) {
  const dir = tmp('clone');
  sh(dir, 'clone', remote, '.');
  return dir;
}

// Adds a commit with `file` to the remote's main without a working tree.
export function advanceMain(remote, file) {
  const parent = sh(remote, 'rev-parse', 'main');
  const blob = git(remote, ['hash-object', '-w', '--stdin'], `${Math.random()}\n`);
  const entries = sh(remote, 'ls-tree', parent)
    .split('\n')
    .filter((line) => line.split('\t')[1] !== file);
  const tree = git(remote, ['mktree'], `${[...entries, `100644 blob ${blob}\t${file}`].join('\n')}\n`);
  sh(remote, 'update-ref', 'refs/heads/main', sh(remote, 'commit-tree', tree, '-p', parent, '-m', `add ${file}`));
}

const COMMANDS = { attest, status };

// Runs `attest` or `status` in-process, as bin/factorylint.js would: a thrown error exits 2.
export function cli(cwd, command, ...args) {
  const lines = [];
  try {
    const code = COMMANDS[command].run(args, cwd, { log: (line) => lines.push(line) });
    return { code, out: lines.join('\n'), err: '' };
  } catch (e) {
    return { code: 2, out: lines.join('\n'), err: e.message };
  }
}

// The real executable, for the one test that covers the bin path.
export function binCli(cwd, ...args) {
  const r = spawnSync('node', [BIN, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
