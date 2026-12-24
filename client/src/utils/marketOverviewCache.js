const OVERVIEW_PREFIX = 'ts_market_overview_v2_';
const LEGACY_OVERVIEW_PREFIX = 'ts_market_overview_v1_';
const SCREENER_PREFIX = 'ts_stock_screener_v2_';
const LEGACY_SCREENER_PREFIX = 'ts_stock_screener_v1_';
const memoryMap = new Map();

export function resolveMarketCacheKey(user) {
    const raw = user?.id ?? user?._id ?? user?.email;
    return raw ? String(raw) : 'anon';
}

function getScopedCache(prefix, userKey, validator = null) {
    const fullKey = `${prefix}${String(userKey || 'anon')}`;
    if (memoryMap.has(fullKey)) {
        const mem = memoryMap.get(fullKey);
        if (!validator || validator(mem.data)) return mem;
        memoryMap.delete(fullKey);
    }
    try {
        const raw = sessionStorage.getItem(fullKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.data && (!validator || validator(parsed.data))) {
            memoryMap.set(fullKey, parsed);
            return parsed;
        }
        sessionStorage.removeItem(fullKey);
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

const hasValidOverviewSchema = (d) =>
    Boolean(d && Array.isArray(d.sectorHeatmap));

export const getMarketOverviewCache = (userKey) => {
    try { sessionStorage.removeItem(`${LEGACY_OVERVIEW_PREFIX}${String(userKey || 'anon')}`); } catch { /* ignore */ }
    return getScopedCache(OVERVIEW_PREFIX, userKey, hasValidOverviewSchema);
};
export const setMarketOverviewCache = (userKey, data, ts) => setScopedCache(OVERVIEW_PREFIX, userKey, data, ts);

const hasValidScreenerSchema = (d) =>
    Boolean(d && d.schemaVersion >= 2 && Array.isArray(d.stocks) && d.stocks.some(s => s.yoySalesGrowth != null));

export const getScreenerCache = (userKey) => {
    try { sessionStorage.removeItem(`${LEGACY_SCREENER_PREFIX}${String(userKey || 'anon')}`); } catch { /* ignore */ }
    return getScopedCache(SCREENER_PREFIX, userKey, hasValidScreenerSchema);
};
export const setScreenerCache = (userKey, data, ts) => setScopedCache(SCREENER_PREFIX, userKey, data, ts);

export function clearMarketOverviewCache() {
    memoryMap.clear();
    try {
        Object.keys(sessionStorage).forEach((key) => {
            if (key.startsWith(OVERVIEW_PREFIX) || key.startsWith(LEGACY_OVERVIEW_PREFIX) || key.startsWith(SCREENER_PREFIX) || key.startsWith(LEGACY_SCREENER_PREFIX)) {
                sessionStorage.removeItem(key);
            }
        });
    } catch {
        // Ignore
    }
}
