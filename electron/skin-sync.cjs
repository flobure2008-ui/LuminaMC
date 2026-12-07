'use strict';
const SKIN_ENDPOINT = 'https://api.minecraftservices.com/minecraft/profile/skins';
async function syncMinecraftSkin({ skinUrl, variant, accessToken }, request = fetch) {
  if (!accessToken) throw new Error('Reconnectez votre compte Microsoft avant de modifier votre skin.');
  if (!['classic', 'slim'].includes(variant)) throw new Error('Modèle de skin invalide.');
  const headers = { Authorization: `Bearer ${accessToken}` };
  let body;
  if (typeof skinUrl === 'string' && skinUrl.startsWith('data:image/png;base64,')) {
    const encoded = skinUrl.slice('data:image/png;base64,'.length);
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded) || encoded.length > 1398104) throw new Error('Fichier PNG invalide ou trop volumineux.');
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length > 1024 * 1024 || !bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error('Fichier PNG invalide ou trop volumineux.');
    body = new FormData();
    body.set('variant', variant);
    body.set('file', new Blob([bytes], { type: 'image/png' }), 'skin.png');
  } else {
    let url;
    try { url = new URL(skinUrl); } catch { throw new Error('Adresse du skin invalide.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.hostname !== 'textures.minecraft.net' || url.username || url.password || url.port) throw new Error('Adresse du skin non prise en charge.');
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({ variant, url: url.href });
  }
  const response = await request(SKIN_ENDPOINT, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Impossible de synchroniser le skin avec Minecraft (HTTP ${response.status}).`);
}
module.exports = { syncMinecraftSkin };
