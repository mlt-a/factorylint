import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isValidStep } from './attestation.js';

export const CONFIG_FILE = '.factorylint.json';

export const DEFAULTS = Object.freeze({
  severity: 'warn',
  require: ['review'],
  bypassLabel: 'factorylint:skip',
});

const KNOWN_KEYS = new Set(['$schema', ...Object.keys(DEFAULTS)]);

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
  for (const key of Object.keys(raw)) {
    if (!KNOWN_KEYS.has(key)) throw new Error(`${CONFIG_FILE}: unknown key "${key}"`);
  }
  const config = { ...DEFAULTS, require: [...DEFAULTS.require] };
  if ('severity' in raw) {
    if (raw.severity !== 'warn' && raw.severity !== 'error') {
      throw new Error(`${CONFIG_FILE}: severity must be "warn" or "error"`);
    }
    config.severity = raw.severity;
  }
  if ('require' in raw) {
    if (!Array.isArray(raw.require)) throw new Error(`${CONFIG_FILE}: require must be an array`);
    for (const step of raw.require) {
      if (!isValidStep(step)) throw new Error(`${CONFIG_FILE}: invalid step "${step}"`);
    }
    config.require = [...new Set(raw.require)];
  }
  if ('bypassLabel' in raw) {
    if (typeof raw.bypassLabel !== 'string' || raw.bypassLabel === '') {
      throw new Error(`${CONFIG_FILE}: bypassLabel must be a non-empty string`);
    }
    config.bypassLabel = raw.bypassLabel;
  }
  return config;
}

// A missing file means defaults.
export function loadConfig(root) {
  let text;
  try {
    text = readFileSync(join(root, CONFIG_FILE), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { ...DEFAULTS, require: [...DEFAULTS.require] };
    throw e;
  }
  return parseConfig(text);
}
