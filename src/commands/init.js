import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CONFIG_FILE, DEFAULTS } from '../config.js';
import { repoRoot, tryGit } from '../git.js';

export const USAGE = `Usage: factorylint init

Write ${CONFIG_FILE}, the GitHub workflow and the AGENTS.md section. Existing config and workflow are kept.`;

const WORKFLOW_FILE = '.github/workflows/factorylint.yml';
const START = '<!-- factorylint:start -->';
const END = '<!-- factorylint:end -->';
const IMPORT = '@AGENTS.md';
const IMPORT_RE = new RegExp(`(^|\\s)${IMPORT.replace(/\W/g, '\\$&')}(\\s|$)`);
const SCHEMA_URL = 'https://raw.githubusercontent.com/mlt-a/factorylint/main/schema/factorylint.schema.json';

const template = (name) => readFileSync(new URL(`../../templates/${name}`, import.meta.url), 'utf8');

function defaultBranch(root) {
  const ref = tryGit(root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  return ref ? ref.replace(/^origin\//, '') : 'main';
}

function writeIfMissing(root, file, content) {
  const path = join(root, file);
  if (existsSync(path)) return `kept ${file} (already exists)`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return `wrote ${file}`;
}

function updateAgents(root) {
  const path = join(root, 'AGENTS.md');
  const section = template('agents-section.md').trimEnd();
  if (!existsSync(path)) return writeIfMissing(root, 'AGENTS.md', `${section}\n`);
  const text = readFileSync(path, 'utf8');
  // The last START before the first END: an orphan START must not swallow user text.
  const end = text.indexOf(END);
  const start = end === -1 ? -1 : text.lastIndexOf(START, end);
  let next;
  if (start !== -1) {
    next = text.slice(0, start) + section + text.slice(end + END.length);
  } else {
    next = `${text.trimEnd()}\n\n${section}\n`;
  }
  if (next === text) return 'kept AGENTS.md (section up to date)';
  writeFileSync(path, next);
  return 'updated AGENTS.md (factorylint section)';
}

function updateClaude(root) {
  const path = join(root, 'CLAUDE.md');
  if (!existsSync(path)) return null;
  // A symlink to AGENTS.md already is AGENTS.md: importing it would make the file import itself.
  if (realpathSync(path) === realpathSync(join(root, 'AGENTS.md'))) return 'kept CLAUDE.md (same file as AGENTS.md)';
  const text = readFileSync(path, 'utf8');
  if (IMPORT_RE.test(text)) return 'kept CLAUDE.md (already imports AGENTS.md)';
  writeFileSync(path, `${text.trimEnd()}\n\n${IMPORT}\n`);
  return `updated CLAUDE.md (added ${IMPORT})`;
}

export function run(argv, cwd) {
  const root = repoRoot(cwd);
  const config = `${JSON.stringify({ $schema: SCHEMA_URL, ...DEFAULTS }, null, 2)}\n`;
  const workflow = template('workflow.yml').replace('__DEFAULT_BRANCH__', defaultBranch(root));
  const lines = [
    writeIfMissing(root, CONFIG_FILE, config),
    writeIfMissing(root, WORKFLOW_FILE, workflow),
    updateAgents(root),
    updateClaude(root),
  ];
  for (const line of lines) if (line) console.log(line);
  return 0;
}
