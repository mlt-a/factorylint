import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { run } from '../src/commands/init.js';
import { parseConfig } from '../src/config.js';
import { setup } from './helpers.js';

function init(dir) {
  const log = console.log;
  console.log = () => {};
  try {
    return run([], dir);
  } finally {
    console.log = log;
  }
}

const read = (dir, file) => readFileSync(join(dir, file), 'utf8');

test('init writes config, workflow and AGENTS.md section, valid and idempotent', () => {
  const { work } = setup();
  assert.equal(init(work), 0);
  assert.equal(parseConfig(read(work, '.factorylint.json')).severity, 'warn');
  assert.match(read(work, '.github/workflows/factorylint.yml'), /branches: \[main\]/);
  assert.match(read(work, 'AGENTS.md'), /npx factorylint status/);
  assert.equal(existsSync(join(work, 'CLAUDE.md')), false);
  const files = ['.factorylint.json', '.github/workflows/factorylint.yml', 'AGENTS.md'];
  const before = files.map((f) => read(work, f));
  init(work);
  assert.deepEqual(files.map((f) => read(work, f)), before);
  assert.equal(read(work, 'AGENTS.md').match(/factorylint:start/g).length, 1);
});

test('init keeps an existing config and workflow, and the rest of AGENTS.md', () => {
  const { work } = setup();
  writeFileSync(join(work, '.factorylint.json'), '{"severity":"error"}\n');
  mkdirSync(join(work, '.github/workflows'), { recursive: true });
  writeFileSync(join(work, '.github/workflows/factorylint.yml'), 'custom\n');
  writeFileSync(join(work, 'AGENTS.md'), '# Mine\n\nKeep me.\n');
  init(work);
  assert.equal(read(work, '.factorylint.json'), '{"severity":"error"}\n');
  assert.equal(read(work, '.github/workflows/factorylint.yml'), 'custom\n');
  assert.match(read(work, 'AGENTS.md'), /^# Mine\n\nKeep me\.\n\n<!-- factorylint:start -->/);
});

test('init replaces a stale AGENTS.md section in place', () => {
  const { work } = setup();
  writeFileSync(join(work, 'AGENTS.md'), 'top\n\n<!-- factorylint:start -->\nold\n<!-- factorylint:end -->\n\nbottom\n');
  init(work);
  const text = read(work, 'AGENTS.md');
  assert.doesNotMatch(text, /old/);
  assert.match(text, /^top\n\n<!-- factorylint:start -->[\s\S]*<!-- factorylint:end -->\n\nbottom\n$/);
});

test('init adds the AGENTS.md import to CLAUDE.md once', () => {
  const { work } = setup();
  writeFileSync(join(work, 'CLAUDE.md'), '# Claude\n');
  init(work);
  init(work);
  assert.equal(read(work, 'CLAUDE.md'), '# Claude\n\n@AGENTS.md\n');
});
