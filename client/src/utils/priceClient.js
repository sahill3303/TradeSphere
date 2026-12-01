import api from '../api/axios';

const quoteCache = new Map();       // cleanSymbol -> { quote, ts }
const inFlightSymbols = new Map();  // cleanSymbol -> Promise

const MARKET_OPEN_TTL_MS = 50 * 1000;        // 50s cache during live trading
const MARKET_CLOSED_TTL_MS = 15 * 60 * 1000; // 15m cache after market close / weekends

/**
 * Normalizes a stock symbol to match backend key conventions.
 */
export function normalizeClientSymbol(raw) {
    if (!raw) return '';
    let sym = String(raw).trim().toUpperCase();
    if (sym.includes(':') && !['NIFTY 50', 'BANK NIFTY', 'NIFTY IT'].includes(sym)) {
        sym = sym.split(':').pop().trim();
    }
    return sym.replace(/\.(NS|BO)$/i, '').trim();
}

/**
 * Checks whether Indian equity markets (NSE/BSE) are currently open in IST.
 * Window: Monday–Friday, 09:10 AM to 03:40 PM IST (gives buffer around 9:15–15:30).
 */
export function isMarketActiveIST() {
    try {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: 'Asia/Kolkata',
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        }).formatToParts(new Date());

        const map = {};
        for (const p of parts) {
            map[p.type] = p.value;
        }
        if (map.weekday === 'Sat' || map.weekday === 'Sun') {
            return false;
        }
        const hour = parseInt(map.hour, 10) % 24;
        const minute = parseInt(map.minute, 10);
        const totalMinutes = hour * 60 + minute;
        return totalMinutes >= 9 * 60 + 10 && totalMinutes <= 15 * 60 + 40;
    } catch (_) {
        return true;
    }
}

export function getClientCacheTTL() {
    return isMarketActiveIST() ? MARKET_OPEN_TTL_MS : MARKET_CLOSED_TTL_MS;
}

/**
 * Fetches live or closing quotes with shared client-side caching and in-flight deduplication.
 * Prevents TickerBar, PaperTrade, TradesList, and Portfolio from firing duplicate API calls.
 */
export async function fetchBatchPricesCached(symbolsInput, { force = false } = {}) {
    const rawList = Array.isArray(symbolsInput)
        ? symbolsInput
        : String(symbolsInput || '').split(',').map(s => s.trim()).filter(Boolean);

    if (rawList.length === 0) return {};

    const ttl = getClientCacheTTL();
    const now = Date.now();
    const result = {};
    const missingCleanToRaw = new Map();
    const pendingToAwait = new Map();

    for (const rawSym of rawList) {
        const clean = normalizeClientSymbol(rawSym);
        if (!clean) continue;

        const cached = !force ? quoteCache.get(clean) : null;
        if (cached && now - cached.ts < ttl) {
            result[rawSym] = cached.quote;
            result[clean] = cached.quote;
        } else if (!force && inFlightSymbols.has(clean)) {
            pendingToAwait.set(clean, { rawSym, promise: inFlightSymbols.get(clean) });
        } else if (!missingCleanToRaw.has(clean)) {
            missingCleanToRaw.set(clean, rawSym);
        }
    }

    // Await any symbols currently being fetched by another mounted component (e.g., TickerBar)
    if (pendingToAwait.size > 0) {
        await Promise.allSettled(Array.from(pendingToAwait.values()).map(p => p.promise));
        for (const [clean, { rawSym }] of pendingToAwait.entries()) {
            const afterWait = quoteCache.get(clean);
            if (afterWait) {
                result[rawSym] = afterWait.quote;
                result[clean] = afterWait.quote;
            }
        }
    }

    // Fetch only truly missing/stale symbols
    if (missingCleanToRaw.size > 0) {
        const symbolsToFetch = Array.from(missingCleanToRaw.values());
        const batchPromise = (async () => {
            try {
                const symbolsParam = symbolsToFetch.join(',');
                const { data } = await api.get(`/watchlist/prices?symbols=${encodeURIComponent(symbolsParam)}`);
                if (data?.success && data.data) {
                    const fetchTs = Date.now();
                    for (const [k, v] of Object.entries(data.data)) {
                        if (v && typeof v === 'object' && v.price != null) {
                            const clean = normalizeClientSymbol(k);
                            quoteCache.set(clean, { quote: v, ts: fetchTs });
                        }
                    }
                    return data.data;
                }
            } catch (err) {
                console.error('Failed to fetch batch quotes:', err);
            }
            return {};
        })();

        for (const clean of missingCleanToRaw.keys()) {
            inFlightSymbols.set(clean, batchPromise);
        }

        try {
            const freshMap = await batchPromise;
            for (const rawSym of rawList) {
                const clean = normalizeClientSymbol(rawSym);
                const cached = quoteCache.get(clean);
                const quote = freshMap[rawSym] || freshMap[clean] || cached?.quote;
                if (quote) {
                    result[rawSym] = quote;
                    result[clean] = quote;
                }
            }
        } finally {
            for (const clean of missingCleanToRaw.keys()) {
                inFlightSymbols.delete(clean);
            }
        }
    }

    return result;
}

/**
 * Starts a poller that:
 * 1) Fetches ONCE immediately on mount (even outside market hours, so closing prices show up).
 * 2) Schedules periodic refreshes ONLY while NSE/BSE is open AND the browser tab is visible.
 * 3) Automatically refreshes when returning to a hidden tab during market hours.
 */
export function startMarketAwarePolling(fetchFn, intervalMs = 60000) {
    let active = true;

    const safeRun = () => {
        if (!active) return;
        fetchFn();
    };

    // Initial load fetch (always runs once)
    safeRun();

    const intervalId = setInterval(() => {
        if (!active) return;
        if (document.hidden || !isMarketActiveIST()) {
            return;
        }
        safeRun();
    }, intervalMs);

    const handleVisibilityChange = () => {
        if (!active || document.hidden) return;
        if (isMarketActiveIST()) {
            safeRun();
        }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
        active = false;
        clearInterval(intervalId);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
}
