#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const COMMANDS = {
  init: () => import('../src/commands/init.js'),
  attest: () => import('../src/commands/attest.js'),
  status: () => import('../src/commands/status.js'),
  check: () => import('../src/commands/check.js'),
};

const HELP = `factorylint: ESLint for your AI factory

Usage: factorylint <command> [options]

Commands:
  init           Write the config, the GitHub workflow and the AGENTS.md section.
  attest --by <factory> --steps <a,b> [--remote origin] [--no-push]
                 Attest HEAD and push the attestation.
  status [--json] [--remote origin]
                 Tell whether HEAD is attested. Exit 0 if so, 1 if not.
  check [--remote origin]
                 Run in GitHub Actions: fail a ready PR or a push to the default
                 branch whose HEAD is not attested.

Options:
  -h, --help     Show this help
  -v, --version  Show the version
`;

const [command, ...rest] = process.argv.slice(2);

if (command === undefined || command === '-h' || command === '--help' || command === 'help') {
  console.log(HELP);
  process.exit(0);
}
if (command === '-v' || command === '--version') {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  console.log(pkg.version);
  process.exit(0);
}
if (!(command in COMMANDS)) {
  console.error(`factorylint: unknown command "${command}"\n\n${HELP}`);
  process.exit(2);
}

try {
  const mod = await COMMANDS[command]();
  if (rest.includes('-h') || rest.includes('--help')) {
    console.log(mod.USAGE);
    process.exit(0);
  }
  process.exitCode = await mod.run(rest, process.cwd());
} catch (e) {
  console.error(`factorylint: ${e.message}`);
  process.exitCode = 2;
}
