const CACHE_PREFIX = 'ts_dashboard_cache_';
const DIRTY_BROADCAST_KEY = 'ts_dashboard_dirty_signal';

const memoryCache = new Map();
let bootSyncedDashboardForUser = new Set();
let bootSyncedNewsForUser = new Set();

function decodeTokenUserKey() {
    try {
        const token = localStorage.getItem('token');
        if (!token) return null;
        const parts = token.split('.');
        if (parts.length < 2) return null;
        const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const payload = JSON.parse(atob(base64));
        const raw = payload?.id ?? payload?.userId ?? payload?.sub ?? payload?.email;
        return raw ? String(raw) : null;
    } catch {
        return null;
    }
}

export function resolveDashboardUserKey(user) {
    const raw = user?.id ?? user?._id ?? user?.email ?? decodeTokenUserKey();
    return raw ? String(raw) : null;
}

function storageKey(userKey) {
    return `${CACHE_PREFIX}${userKey}`;
}

export function getDashboardCache(userKey) {
    if (!userKey) return null;
    if (memoryCache.has(userKey)) {
        return memoryCache.get(userKey);
    }
    try {
        const raw = localStorage.getItem(storageKey(userKey));
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
            memoryCache.set(userKey, parsed);
            return parsed;
        }
    } catch {
        // Ignore corrupt local cache
    }
    return null;
}

export function setDashboardCache(userKey, patch) {
    if (!userKey) return null;
    const prev = getDashboardCache(userKey) || {};
    const next = {
        ...prev,
        ...patch,
        updatedAt: Date.now(),
    };
    memoryCache.set(userKey, next);
    try {
        localStorage.setItem(storageKey(userKey), JSON.stringify(next));
    } catch {
        // Ignore storage quota errors
    }
    return next;
}

export function hasDashboardBootSynced(userKey, scope = 'dashboard') {
    if (!userKey) return false;
    return scope === 'news'
        ? bootSyncedNewsForUser.has(userKey)
        : bootSyncedDashboardForUser.has(userKey);
}

export function markDashboardBootSynced(userKey, scope = 'dashboard') {
    if (!userKey) return;
    if (scope === 'news') {
        bootSyncedNewsForUser.add(userKey);
    } else {
        bootSyncedDashboardForUser.add(userKey);
    }
}

export function markDashboardDirty({ dashboard = false, news = false } = {}) {
    if (!dashboard && !news) return;

    // Update all in-memory entries
    for (const [key, entry] of memoryCache.entries()) {
        const updated = {
            ...entry,
            ...(dashboard ? { dirtyDashboard: true } : {}),
            ...(news ? { dirtyNews: true } : {}),
        };
        memoryCache.set(key, updated);
    }

    // Persist dirty flags across all cached user keys & broadcast across tabs
    try {
        Object.keys(localStorage).forEach((k) => {
            if (!k.startsWith(CACHE_PREFIX)) return;
            try {
                const parsed = JSON.parse(localStorage.getItem(k) || '{}');
                const updated = {
                    ...parsed,
                    ...(dashboard ? { dirtyDashboard: true } : {}),
                    ...(news ? { dirtyNews: true } : {}),
                };
                localStorage.setItem(k, JSON.stringify(updated));
                const uk = k.slice(CACHE_PREFIX.length);
                memoryCache.set(uk, updated);
            } catch {
                localStorage.removeItem(k);
            }
        });
        localStorage.setItem(
            DIRTY_BROADCAST_KEY,
            JSON.stringify({ dashboard, news, ts: Date.now() })
        );
    } catch {
        // Ignore storage failures
    }
}

export function clearDashboardCache(userKey = null) {
    if (userKey) {
        memoryCache.delete(userKey);
        bootSyncedDashboardForUser.delete(userKey);
        bootSyncedNewsForUser.delete(userKey);
        try {
            localStorage.removeItem(storageKey(userKey));
        } catch {
            // Ignore storage failures
        }
        return;
    }

    memoryCache.clear();
    bootSyncedDashboardForUser.clear();
    bootSyncedNewsForUser.clear();
    try {
        Object.keys(localStorage).forEach((k) => {
            if (k.startsWith(CACHE_PREFIX) || k === DIRTY_BROADCAST_KEY) {
                localStorage.removeItem(k);
            }
        });
    } catch {
        // Ignore storage failures
    }
}

export function isSamePayload(a, b) {
    if (a === b) return true;
    try {
        return JSON.stringify(a) === JSON.stringify(b);
    } catch {
        return false;
    }
}

export const DASHBOARD_DIRTY_EVENT_KEY = DIRTY_BROADCAST_KEY;
