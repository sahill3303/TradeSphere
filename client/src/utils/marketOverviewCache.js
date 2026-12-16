const CACHE_PREFIX = 'ts_market_overview_v1_';
const memoryMap = new Map();

export function resolveMarketCacheKey(user) {
    const raw = user?.id ?? user?._id ?? user?.email;
    return raw ? String(raw) : 'anon';
}

export function getMarketOverviewCache(userKey) {
    const k = String(userKey || 'anon');
    if (memoryMap.has(k)) {
        return memoryMap.get(k);
    }
    try {
        const raw = sessionStorage.getItem(`${CACHE_PREFIX}${k}`);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.data) {
            memoryMap.set(k, parsed);
            return parsed;
        }
    } catch {
        // Ignore storage errors
    }
    return null;
}

export function setMarketOverviewCache(userKey, data, reloadedAt = Date.now()) {
    const k = String(userKey || 'anon');
    const entry = { data, reloadedAt };
    memoryMap.set(k, entry);
    try {
        sessionStorage.setItem(`${CACHE_PREFIX}${k}`, JSON.stringify(entry));
    } catch {
        // Ignore storage quota errors
    }
    return entry;
}

export function clearMarketOverviewCache() {
    memoryMap.clear();
    try {
        Object.keys(sessionStorage).forEach((key) => {
            if (key.startsWith(CACHE_PREFIX)) sessionStorage.removeItem(key);
        });
    } catch {
        // Ignore
    }
}
