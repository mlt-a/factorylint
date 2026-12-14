import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BIN = new URL('../bin/factorylint.js', import.meta.url).pathname;

export function sh(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

function tmp(prefix) {
  return mkdtempSync(join(tmpdir(), `factorylint-${prefix}-`));
}

export function configureRepo(dir) {
  sh(dir, 'config', 'user.name', 'Test User');
  sh(dir, 'config', 'user.email', 'test@example.com');
  sh(dir, 'config', 'commit.gpgsign', 'false');
}

export function commit(dir, name = 'file.txt') {
  writeFileSync(join(dir, name), `${Math.random()}\n`);
  sh(dir, 'add', '.');
  sh(dir, 'commit', '-m', `add ${name}`);
  return sh(dir, 'rev-parse', 'HEAD');
}

// A bare remote plus a clone of it holding one commit that is already pushed.
export function setup() {
  const remote = tmp('remote');
  sh(remote, 'init', '--bare', '--initial-branch=main');
  const work = tmp('work');
  sh(work, 'init', '--initial-branch=main');
  configureRepo(work);
  sh(work, 'remote', 'add', 'origin', remote);
  commit(work);
  sh(work, 'push', 'origin', 'main');
  return { remote, work };
}

export function clone(remote) {
  const dir = tmp('clone');
  sh(dir, 'clone', remote, '.');
  configureRepo(dir);
  return dir;
}

export function cli(cwd, ...args) {
  const r = spawnSync('node', [BIN, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
