const assert = require('node:assert/strict');
const test = require('node:test');
const { normalizeOfflineUsername, generateOfflineUUID, gameAccessToken } = require('../electron/offline-profile.cjs');

test('offline identifiers match Java Edition type-3 UUIDs, including case', () => {
  for (const [name, uuid] of [
    ['Player', 'a01e3843-e521-3998-958a-f459800e4d11'],
    ['AetherPlayer', '90c314e6-5531-34c5-a76a-6f9dc473c74a'],
    ['Steve', '5627dd98-e6be-3c21-b8a8-e92344183641'],
    ['steve', '53909932-f794-33c0-9329-948045a4c1ce'],
    ['Test_123', 'ab30f0e0-3d19-3943-9f17-e3df1930663a'],
  ]) assert.equal(generateOfflineUUID(name), uuid);
});

test('only normalized public Minecraft names are accepted by the UUID helper', () => {
  assert.equal(normalizeOfflineUsername('  Test_123  '), 'Test_123');
  assert.equal(normalizeOfflineUsername(null), 'Player');
  assert.throws(() => generateOfflineUUID({ username: 'Player' }), TypeError);
  assert.throws(() => generateOfflineUUID('a name with spaces'), TypeError);
});

test('offline identity always launches without a real access token', () => {
  assert.equal(gameAccessToken({ type: 'offline' }), '0');
  assert.equal(gameAccessToken({ type: 'offline', accessToken: 'example' }), '0');
  assert.equal(gameAccessToken({ type: 'microsoft', accessToken: 'example' }), 'example');
});
