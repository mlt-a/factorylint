import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULTS, parseConfig } from '../src/config.js';

test('config defaults apply to missing keys', () => {
  assert.deepEqual(parseConfig('{"$schema":"x"}'), DEFAULTS);
  assert.equal(parseConfig('{"severity":"error"}').require[0], 'review');
});

test('config rejects bad severity, steps and unknown keys', () => {
  assert.throws(() => parseConfig('{"severity":"fatal"}'), /severity/);
  assert.throws(() => parseConfig('{"require":["lint"]}'), /invalid step/);
  assert.throws(() => parseConfig('{"severty":"error"}'), /unknown key/);
  assert.throws(() => parseConfig('{"bypassLabel":""}'), /bypassLabel/);
  assert.throws(() => parseConfig('[]'), /must be a JSON object/);
  assert.throws(() => parseConfig('nope'), /not valid JSON/);
});
