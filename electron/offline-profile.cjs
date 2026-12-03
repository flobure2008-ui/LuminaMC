const { createHash } = require('node:crypto');

function normalizeOfflineUsername(value) {
  return typeof value === 'string'
    ? value.trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'Player'
    : 'Player';
}

// Minecraft Java offline mode derives its public player ID with
// UUID.nameUUIDFromBytes("OfflinePlayer:" + name). This is an identifier,
// never a password hash, integrity check, token, or proof of account ownership.
function generateOfflineUUID(username) {
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_]{1,16}$/.test(username)) {
    throw new TypeError('Expected a public offline Minecraft player name');
  }
  const bytes = createHash('md5').update('OfflinePlayer:' + username, 'utf8').digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x30;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = bytes.toString('hex');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
}

function gameAccessToken(account) {
  return account?.type === 'microsoft' && typeof account.accessToken === 'string' && account.accessToken
    ? account.accessToken
    : '0';
}

module.exports = { normalizeOfflineUsername, generateOfflineUUID, gameAccessToken };
