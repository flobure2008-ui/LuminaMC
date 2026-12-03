// Wait for the process to actually start, not only for spawn() to return an object.
function waitForGameSpawn(child) {
  return new Promise((resolve, reject) => {
    const onSpawn = () => {
      child.removeListener('error', onError);
      resolve();
    };
    const onError = (error) => {
      child.removeListener('spawn', onSpawn);
      reject(error);
    };
    child.once('spawn', onSpawn);
    child.once('error', onError);
  });
}

function requestGameStop(child, requestedStops) {
  if (requestedStops.has(child)) return true;
  requestedStops.add(child);
  try {
    if (child.kill()) return true;
    requestedStops.delete(child);
    return false;
  } catch (error) {
    requestedStops.delete(child);
    throw error;
  }
}

function gameCloseState(instanceId, code, requestedStop) {
  return !requestedStop && code !== 0
    ? { instanceId, status: 'error', code, message: `Minecraft s'est arrêté de manière inattendue (code ${code ?? 'inconnu'}). Consultez la console pour plus de détails.` }
    : { instanceId, status: 'stopped', code };
}

module.exports = { waitForGameSpawn, requestGameStop, gameCloseState };
