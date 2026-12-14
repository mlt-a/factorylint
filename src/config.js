import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isValidStep } from './attestation.js';

export const CONFIG_FILE = '.factorylint.json';

export const DEFAULTS = Object.freeze({
  severity: 'warn',
  require: ['review'],
  bypassLabel: 'factorylint:skip',
});

function fail(message) {
  throw new Error(`${CONFIG_FILE}: ${message}`);
}

// Each validator returns the normalized value of its key.
const VALIDATORS = {
  severity(value) {
    if (value !== 'warn' && value !== 'error') fail('severity must be "warn" or "error"');
    return value;
  },
  require(value) {
    if (!Array.isArray(value)) fail('require must be an array');
    for (const step of value) if (!isValidStep(step)) fail(`invalid step "${step}"`);
    return [...new Set(value)];
  },
  bypassLabel(value) {
    if (typeof value !== 'string' || value === '') fail('bypassLabel must be a non-empty string');
    return value;
  },
};

export function parseConfig(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`${CONFIG_FILE} is not valid JSON: ${e.message}`);
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${CONFIG_FILE} must be a JSON object`);
  }
  const config = { ...DEFAULTS, require: [...DEFAULTS.require] };
  for (const [key, value] of Object.entries(raw)) {
    if (key === '$schema') continue;
    if (!Object.hasOwn(VALIDATORS, key)) fail(`unknown key "${key}"`);
    config[key] = VALIDATORS[key](value);
  }
  return config;
}

// A missing file means defaults.
export function loadConfig(root) {
  let text;
  try {
    text = readFileSync(join(root, CONFIG_FILE), 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    text = '{}';
  }
  return parseConfig(text);
}
