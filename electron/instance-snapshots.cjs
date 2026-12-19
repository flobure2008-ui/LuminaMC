const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { instanceKey, instanceDirectory } = require('./instance-boundary.cjs');
const { backupInstanceDirectory, copyOptions } = require('./instance-backup.cjs');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reasons = new Set(['manual', 'configuration-change', 'before-rollback']);

function snapshotRoot(root, id) {
  return path.join(root, instanceKey(id));
}

async function createSnapshot(instances, root, id, reason = 'manual') {
  if (!reasons.has(reason)) throw new Error('Motif de sauvegarde invalide.');
  instanceDirectory(instances, id);
  const parent = snapshotRoot(root, id);
  await fs.mkdir(parent, { recursive: true });
  const staging = await fs.mkdtemp(path.join(parent, '.pending-'));
  const snapshot = { id: randomUUID(), instanceId: id, createdAt: new Date().toISOString(), reason };
  try {
    const copy = await backupInstanceDirectory(instances, id, staging);
    await fs.rename(copy, path.join(staging, 'instance'));
    await fs.writeFile(path.join(staging, 'snapshot.json'), JSON.stringify(snapshot, null, 2), 'utf8');
    await fs.rename(staging, path.join(parent, snapshot.id));
    return snapshot;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

async function listSnapshots(root, id) {
  const parent = snapshotRoot(root, id);
  let entries;
  try { entries = await fs.readdir(parent, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const snapshots = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !uuid.test(entry.name)) continue;
    try {
      const meta = JSON.parse(await fs.readFile(path.join(parent, entry.name, 'snapshot.json'), 'utf8'));
      if (meta.id === entry.name && meta.instanceId === id && reasons.has(meta.reason) &&
          Number.isFinite(Date.parse(meta.createdAt))) snapshots.push(meta);
    } catch { /* An incomplete snapshot cannot be restored. */ }
  }
  return snapshots.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

async function rollbackSnapshot(instances, root, id, snapshotId) {
  if (typeof snapshotId !== 'string' || !uuid.test(snapshotId)) throw new Error('Sauvegarde introuvable.');
  const current = instanceDirectory(instances, id);
  const snapshot = (await listSnapshots(root, id)).find(s => s.id === snapshotId);
  if (!snapshot) throw new Error('Sauvegarde introuvable.');
  const source = path.join(snapshotRoot(root, id), snapshotId, 'instance');
  const staging = await fs.mkdtemp(path.join(path.dirname(instances), '.luminamc-rollback-'));
  const staged = path.join(staging, 'instance');
  const previous = path.join(staging, 'previous');
  let keepStaging = false;
  try {
    await fs.cp(source, staged, copyOptions);
    const metaFile = path.join(staged, 'instance.json');
    const meta = JSON.parse(await fs.readFile(metaFile, 'utf8'));
    if (meta.id !== id || typeof meta.name !== 'string' || !meta.name.trim()) throw new Error('Sauvegarde invalide.');
    meta.rolledBackAt = new Date().toISOString();
    await fs.writeFile(metaFile, JSON.stringify(meta, null, 2), 'utf8');
    // Keep a recoverable copy of the current instance before replacing it.
    await createSnapshot(instances, root, id, 'before-rollback');
    await fs.rename(current, previous);
    try { await fs.rename(staged, current); }
    catch (error) {
      try { await fs.rename(previous, current); }
      catch { keepStaging = true; throw new Error('Restauration interrompue. Copie précédente conservée dans : ' + previous); }
      throw error;
    }
    return snapshot;
  } finally {
    if (!keepStaging) await fs.rm(staging, { recursive: true, force: true });
  }
}

module.exports = { createSnapshot, listSnapshots, rollbackSnapshot };
