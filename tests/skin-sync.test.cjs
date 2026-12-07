const test = require('node:test');
const assert = require('node:assert/strict');
const { syncMinecraftSkin } = require('../electron/skin-sync.cjs');
const png = 'data:image/png;base64,' + Buffer.from([137,80,78,71,13,10,26,10,1,2,3]).toString('base64');
test('uploads PNG bytes and model using multipart to the fixed Minecraft endpoint', async () => {
  let captured;
  await syncMinecraftSkin({ skinUrl: png, variant: 'slim', accessToken: 'test-token' }, async (url, opts) => { captured = { url, opts }; return { ok: true }; });
  assert.equal(captured.url, 'https://api.minecraftservices.com/minecraft/profile/skins');
  assert.equal(captured.opts.redirect, 'error');
  assert.equal(captured.opts.body.get('variant'), 'slim');
  assert.equal(captured.opts.body.get('file').type, 'image/png');
  assert.deepEqual(Buffer.from(await captured.opts.body.get('file').arrayBuffer()), Buffer.from([137,80,78,71,13,10,26,10,1,2,3]));
});
test('rejects invalid PNG and fails on service error', async () => {
  await assert.rejects(syncMinecraftSkin({ skinUrl: 'data:image/png;base64,YQ==', variant: 'classic', accessToken: 'x' }), /PNG/);
  await assert.rejects(syncMinecraftSkin({ skinUrl: png, variant: 'classic', accessToken: 'x' }, async () => ({ ok: false, status: 401 })), /401/);
});
test('rejects untrusted URLs before sending a token', async () => {
  let called = false;
  await assert.rejects(syncMinecraftSkin({ skinUrl: 'https://evil.example/skin', variant: 'classic', accessToken: 'x' }, async () => { called = true; }), /prise en charge/);
  assert.equal(called, false);
});
test('sends a trusted texture URL in JSON', async () => {
  let body;
  await syncMinecraftSkin({ skinUrl: 'http://textures.minecraft.net/texture/abc', variant: 'classic', accessToken: 'x' }, async (_, options) => { body = JSON.parse(options.body); return { ok: true }; });
  assert.equal(body.url, 'http://textures.minecraft.net/texture/abc');
  assert.equal(body.variant, 'classic');
});
