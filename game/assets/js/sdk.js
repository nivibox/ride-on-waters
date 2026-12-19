const VALID_RIDERS = ['brock', 'marcus', 'maya'];

const DEFAULT_SAVE = {
  schema: 1,
  bestScore: 0,
  bestDistance: 0,
  bestAir: 0,
  gamesPlayed: 0,
  riderId: 'brock'
};

let memoryFallback = { ...DEFAULT_SAVE };

function normalizeSave(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SAVE };
  }
  return {
    schema: 1,
    bestScore: Number.isFinite(raw.bestScore) ? Math.max(0, Math.floor(raw.bestScore)) : 0,
    bestDistance: Number.isFinite(raw.bestDistance) ? Math.max(0, Math.floor(raw.bestDistance)) : 0,
    bestAir: Number.isFinite(raw.bestAir) ? Math.max(0, Math.round(raw.bestAir * 10) / 10) : 0,
    gamesPlayed: Number.isFinite(raw.gamesPlayed) ? Math.max(0, Math.floor(raw.gamesPlayed)) : 0,
    riderId: VALID_RIDERS.includes(raw.riderId) ? raw.riderId : 'brock'
  };
}

export async function initSdk() {
  const sdk = typeof window !== 'undefined' ? window.NiviPlay : null;
  if (!sdk || !sdk.ready) {
    return { available: false, mode: 'single', signedIn: false, saveData: { ...memoryFallback } };
  }
  try {
    const info = await sdk.ready;
    let loaded = null;
    try {
      loaded = await sdk.load();
    } catch {
      loaded = null;
    }
    const saveData = normalizeSave(loaded);
    memoryFallback = { ...saveData };
    return {
      available: true,
      mode: info?.mode || 'single',
      signedIn: Boolean(info?.signedIn),
      saveData
    };
  } catch {
    return { available: false, mode: 'single', signedIn: false, saveData: { ...memoryFallback } };
  }
}

export async function saveProgress(nextSave) {
  const normalized = normalizeSave(nextSave);
  memoryFallback = { ...normalized };
  const sdk = typeof window !== 'undefined' ? window.NiviPlay : null;
  if (!sdk || typeof sdk.save !== 'function') return;
  try {
    await sdk.save(normalized);
  } catch {
    // Save failures must never interrupt gameplay.
  }
}
