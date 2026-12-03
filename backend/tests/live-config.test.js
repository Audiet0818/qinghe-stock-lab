import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLiveConfig } from '../live/config.js';

test('config: local file remains persistent by default', () => {
  assert.equal(resolveLiveConfig({}, {}).persistent, true);
});
test('config: Render free disk is explicitly temporary without disabling scheduler', () => {
  const config = resolveLiveConfig({}, { QINGHE_STORAGE_PERSISTENT: '0' });
  assert.equal(config.persistent, false);
  assert.equal(config.schedulerEnabledByEnv, true);
  assert.equal(config.serverless, false);
});
test('config: memory and serverless storage remain temporary', () => {
  assert.equal(resolveLiveConfig({ dbPath: ':memory:' }, {}).persistent, false);
  assert.equal(resolveLiveConfig({}, { VERCEL: '1' }).persistent, false);
});
test('config: explicit persistence override takes priority', () => {
  assert.equal(resolveLiveConfig({ persistent: true }, { QINGHE_STORAGE_PERSISTENT: '0' }).persistent, true);
});
