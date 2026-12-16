const OVERVIEW_PREFIX = 'ts_market_overview_v1_';
const SCREENER_PREFIX = 'ts_stock_screener_v1_';
const memoryMap = new Map();

export function resolveMarketCacheKey(user) {
    const raw = user?.id ?? user?._id ?? user?.email;
    return raw ? String(raw) : 'anon';
}

function getScopedCache(prefix, userKey) {
    const fullKey = `${prefix}${String(userKey || 'anon')}`;
    if (memoryMap.has(fullKey)) {
        return memoryMap.get(fullKey);
    }
    try {
        const raw = sessionStorage.getItem(fullKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.data) {
            memoryMap.set(fullKey, parsed);
            return parsed;
        }
    } catch {
        // Ignore storage errors
    }
    return null;
}

function setScopedCache(prefix, userKey, data, reloadedAt = Date.now()) {
    const fullKey = `${prefix}${String(userKey || 'anon')}`;
    const entry = { data, reloadedAt };
    memoryMap.set(fullKey, entry);
    try {
        sessionStorage.setItem(fullKey, JSON.stringify(entry));
    } catch {
        // Ignore storage quota errors
    }
    return entry;
}

export const getMarketOverviewCache = (userKey) => getScopedCache(OVERVIEW_PREFIX, userKey);
export const setMarketOverviewCache = (userKey, data, ts) => setScopedCache(OVERVIEW_PREFIX, userKey, data, ts);

export const getScreenerCache = (userKey) => getScopedCache(SCREENER_PREFIX, userKey);
export const setScreenerCache = (userKey, data, ts) => setScopedCache(SCREENER_PREFIX, userKey, data, ts);

export function clearMarketOverviewCache() {
    memoryMap.clear();
    try {
        Object.keys(sessionStorage).forEach((key) => {
            if (key.startsWith(OVERVIEW_PREFIX) || key.startsWith(SCREENER_PREFIX)) {
                sessionStorage.removeItem(key);
            }
        });
    } catch {
        // Ignore
    }
}
