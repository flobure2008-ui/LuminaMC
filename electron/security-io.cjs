const fs = require('node:fs');
const path = require('node:path');

// Stage in a private directory on the same volume so readers never see partial data.
function publishFileSync(target, data, { mode = 0o600, createOnly = false } = {}) {
  const tempDir = fs.mkdtempSync(path.join(path.dirname(target), '.lumina-write-'));
  const temp = path.join(tempDir, 'data');
  try {
    fs.writeFileSync(temp, data, { flag: 'wx', mode });
    if (!createOnly) {
      fs.renameSync(temp, target);
      return true;
    }
    try {
      fs.linkSync(temp, target);
      return true;
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      throw error;
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function writeJsonSync(target, value, options) {
  return publishFileSync(target, JSON.stringify(value, null, 2), options);
}

function publicVersion(value) {
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._+\-]{0,79}$/.test(value) ||
    value.includes('..')
  ) {
    throw new Error('Invalid Minecraft or loader version identifier');
  }
  return value;
}

function requestUrl(value, requiredOrigin) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password ||
      (requiredOrigin && url.origin !== requiredOrigin)) {
    throw new Error('Unexpected origin or protocol for launcher request');
  }
  return url;
}

module.exports = { publishFileSync, writeJsonSync, publicVersion, requestUrl };
