'use strict';
const path = require('node:path');
function javaExecutableName(platform) { return platform === 'win32' ? 'java.exe' : 'java'; }
function javaHomeExecutable(javaHome, platform) { return javaHome ? path.join(javaHome, 'bin', javaExecutableName(platform)) : null; }
function systemJavaRoots(platform, userHome) {
  if (platform === 'linux') return ['/usr/lib/jvm', '/usr/java', '/opt/java'];
  if (platform === 'darwin') return ['/Library/Java/JavaVirtualMachines', ...(userHome ? [path.join(userHome, 'Library', 'Java', 'JavaVirtualMachines')] : [])];
  return [];
}
function systemJavaCandidate(root, entry, platform) {
  if (!entry || entry === '.' || entry === '..' || entry.includes('/') || entry.includes('\\')) return null;
  return platform === 'darwin' ? path.join(root, entry, 'Contents', 'Home', 'bin', 'java') : path.join(root, entry, 'bin', javaExecutableName(platform));
}
module.exports = { javaExecutableName, javaHomeExecutable, systemJavaRoots, systemJavaCandidate };
