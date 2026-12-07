const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { javaExecutableName, javaHomeExecutable, systemJavaRoots, systemJavaCandidate } = require('../electron/java-platform.cjs');
test('selects the platform-specific executable under JAVA_HOME', () => {
  assert.equal(javaExecutableName('win32'), 'java.exe');
  for (const platform of ['darwin', 'linux']) assert.equal(javaExecutableName(platform), 'java');
  assert.equal(javaHomeExecutable('/jvm', 'linux'), path.join('/jvm', 'bin', 'java'));
  assert.equal(javaHomeExecutable('C:/Java', 'win32'), path.join('C:/Java', 'bin', 'java.exe'));
  assert.equal(javaHomeExecutable('', 'linux'), null);
});
test('finds standard Linux and macOS JVM layouts without accepting path traversal', () => {
  assert.ok(systemJavaRoots('linux').includes('/usr/lib/jvm'));
  assert.ok(systemJavaRoots('darwin', '/user').includes(path.join('/user', 'Library', 'Java', 'JavaVirtualMachines')));
  assert.equal(systemJavaCandidate('/jvms', 'jdk', 'linux'), path.join('/jvms', 'jdk', 'bin', 'java'));
  assert.equal(systemJavaCandidate('/jvms', 'jdk', 'darwin'), path.join('/jvms', 'jdk', 'Contents', 'Home', 'bin', 'java'));
  assert.equal(systemJavaCandidate('/jvms', '../other', 'linux'), null);
  assert.deepEqual(systemJavaRoots('win32'), []);
});
