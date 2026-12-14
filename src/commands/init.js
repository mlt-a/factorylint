import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CONFIG_FILE, DEFAULTS } from '../config.js';
import { repoRoot, tryGit } from '../git.js';

export const USAGE = `Usage: factorylint init

Write ${CONFIG_FILE}, the GitHub workflow and the AGENTS.md section. Existing config and workflow are kept.`;

const WORKFLOW_FILE = '.github/workflows/factorylint.yml';
const START = '<!-- factorylint:start -->';
const END = '<!-- factorylint:end -->';
const IMPORT = '@AGENTS.md';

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
  if (!existsSync(path)) {
    writeFileSync(path, `${section}\n`);
    return 'wrote AGENTS.md';
  }
  const text = readFileSync(path, 'utf8');
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  let next;
  if (start !== -1 && end > start) {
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
  const text = readFileSync(path, 'utf8');
  if (/(^|\s)@AGENTS\.md(\s|$)/.test(text)) return 'kept CLAUDE.md (already imports AGENTS.md)';
  writeFileSync(path, `${text.trimEnd()}\n\n${IMPORT}\n`);
  return `updated CLAUDE.md (added ${IMPORT})`;
}

export function run(argv, cwd) {
  const root = repoRoot(cwd);
  const config = `${JSON.stringify({ $schema: "https://raw.githubusercontent.com/mlt-a/factorylint/main/schema/factorylint.schema.json", ...DEFAULTS }, null, 2)}\n`;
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
