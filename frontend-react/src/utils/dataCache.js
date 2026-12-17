// Fast local cache for page data. Pages show cached data at once, then refresh in the background.

const PREFIX = 'rr_data_';
const MAX_AGE_MS = 24 * 60 * 60 * 1000; // cached copies older than 1 day are ignored

function getUserId() {
  try {
    const u = JSON.parse(localStorage.getItem('user') || 'null');
    return u?._id || u?.uid || 'guest';
  } catch {
    return 'guest';
  }
}

function cacheKey(key) {
  return `${PREFIX}${getUserId()}_${key}`;
}

export function readDataCache(key) {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(cacheKey(key));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.data === undefined) return null;
    if (parsed.at && Date.now() - parsed.at > MAX_AGE_MS) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export function writeDataCache(key, data) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(cacheKey(key), JSON.stringify({ at: Date.now(), data }));
  } catch {
    // storage may be full or unavailable; the page still works without cache
  }
}
