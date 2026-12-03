const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { spawn } = require('node:child_process');
const { waitForGameSpawn, requestGameStop, gameCloseState } = require('../electron/game-process.cjs');

test('launch waits for the spawned event instead of reporting a false success', async () => {
  const child = new EventEmitter();
  let started = false;
  const result = waitForGameSpawn(child).then(() => { started = true; });
  await Promise.resolve();
  assert.equal(started, false);
  child.emit('spawn');
  await result;
  assert.equal(started, true);
});

test('spawn errors reject the launch and remove the readiness listener', async () => {
  const child = new EventEmitter();
  const result = waitForGameSpawn(child);
  child.emit('error', new Error('Java could not start'));
  await assert.rejects(result, /Java could not start/);
  assert.equal(child.listenerCount('spawn'), 0);
});

test('failed stop is not tracked as an intentional exit and can be retried', () => {
  const requested = new WeakSet();
  const child = { kill: () => false };
  assert.equal(requestGameStop(child, requested), false);
  assert.equal(requested.has(child), false);
  child.kill = () => { throw new Error('Could not send Stop'); };
  assert.throws(() => requestGameStop(child, requested), /Could not send Stop/);
  assert.equal(requested.has(child), false);
  let kills = 0;
  child.kill = () => { kills += 1; return true; };
  assert.equal(requestGameStop(child, requested), true);
  assert.equal(requestGameStop(child, requested), true);
  assert.equal(kills, 1);
});

test('real child closes after stop request; deliberate and unexpected exits remain distinct', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 250)'], { windowsHide: true });
  const closed = once(child, 'close');
  await waitForGameSpawn(child);
  const requested = new WeakSet();
  assert.equal(requestGameStop(child, requested), true);
  const [code] = await closed;
  assert.equal(gameCloseState('fixture', code, requested.delete(child)).status, 'stopped');
  assert.equal(gameCloseState('fixture', 1, false).status, 'error');
  assert.equal(gameCloseState('fixture', 0, false).status, 'stopped');
});
