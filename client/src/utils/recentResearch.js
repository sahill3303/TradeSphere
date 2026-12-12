const LEGACY_RECENT_RESEARCH_KEY = 'ts_recent_research_symbols';

export function getRecentResearchStorageKey(userId) {
    return userId ? `${LEGACY_RECENT_RESEARCH_KEY}_${userId}` : null;
}

export function readUserRecentResearch(userId) {
    if (!userId) return [];
    try {
        const raw = localStorage.getItem(getRecentResearchStorageKey(userId));
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function saveUserRecentResearch(userId, sym, name, limit = 6) {
    const clean = String(sym || '').trim().toUpperCase();
    if (!userId || !clean) return [];
    const current = readUserRecentResearch(userId);
    const next = [
        { symbol: clean, name: name || clean },
        ...current.filter((x) => x.symbol !== clean),
    ].slice(0, limit);
    try {
        localStorage.setItem(getRecentResearchStorageKey(userId), JSON.stringify(next));
    } catch {
        // Ignore storage errors
    }
    return next;
}

export function clearUserRecentResearch(userId) {
    try {
        localStorage.removeItem(LEGACY_RECENT_RESEARCH_KEY);
        if (userId) {
            localStorage.removeItem(getRecentResearchStorageKey(userId));
        }
    } catch {
        // Ignore storage errors
    }
}

export function clearLegacyRecentResearch() {
    try {
        localStorage.removeItem(LEGACY_RECENT_RESEARCH_KEY);
    } catch {
        // Ignore storage errors
    }
}
