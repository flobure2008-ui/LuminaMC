const path = require('path');

/** Resolve an untrusted relative path and ensure it stays inside its root. */
function resolveContainedPath(root, untrustedPath) {
  if (typeof untrustedPath !== 'string' || untrustedPath.length === 0 || untrustedPath.includes('\0')) {
    throw new Error('Chemin de fichier invalide.');
  }

  // ZIP and provider paths are portable paths. Normalize Windows separators too,
  // even when the launcher is running on another platform.
  const portablePath = untrustedPath.replace(/\\/g, '/');
  if (portablePath.startsWith('/') || /^[a-zA-Z]:/.test(portablePath)) {
    throw new Error('Un chemin absolu est interdit.');
  }

  const segments = portablePath.split('/');
  if (segments.some((segment) => segment === '..' || segment.includes(':'))) {
    throw new Error('Le chemin sort du dossier autorisé.');
  }

  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(resolvedRoot, ...segments.filter((segment) => segment && segment !== '.'));
  const relativePath = path.relative(resolvedRoot, resolvedTarget);
  if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
    throw new Error('Le chemin sort du dossier autorisé.');
  }

  return resolvedTarget;
}

module.exports = { resolveContainedPath };
