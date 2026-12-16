import {
    YAHOO_SECTORS,
    getYahooAuth,
    runYahooNseScreener,
    normalizeEquityQuote,
} from '../services/yahooScreener.service.js';

let universeCache = { data: null, ts: 0 };
const UNIVERSE_CACHE_TTL_MS = 3 * 60 * 1000;

/**
 * GET /api/screener/stocks?force=1
 * Fetches the top ~750-1000 liquid NSE equities (>= ₹500 Cr MCap) enriched with Sector,
 * Valuation (PE, P/B, Dividend Yield, EPS), Technicals (50 DMA, 200 DMA, Golden Cross),
 * 52W Range, 1Y Return, and Volume Spike ratios.
 */
export const getScreenerStocks = async (req, res) => {
    try {
        const forceRefresh = req.query.force === '1' || req.query.force === 'true';
        if (!forceRefresh && universeCache.data && Date.now() - universeCache.ts < UNIVERSE_CACHE_TTL_MS) {
            return res.json({ success: true, cached: true, data: universeCache.data });
        }

        let auth = await getYahooAuth();

        const fetchUniverse = async (currentAuth) => {
            const topPages = Promise.all([
                runYahooNseScreener({ sortField: 'intradaymarketcap', sortType: 'DESC', minMcap: 5e9, minVol: 5000, size: 250, offset: 0 }, currentAuth).catch(() => []),
                runYahooNseScreener({ sortField: 'intradaymarketcap', sortType: 'DESC', minMcap: 5e9, minVol: 5000, size: 250, offset: 250 }, currentAuth).catch(() => []),
                runYahooNseScreener({ sortField: 'intradaymarketcap', sortType: 'DESC', minMcap: 5e9, minVol: 5000, size: 250, offset: 500 }, currentAuth).catch(() => []),
            ]);
            const sectorPages = Promise.all(
                YAHOO_SECTORS.map(sec =>
                    runYahooNseScreener(
                        { sortField: 'intradaymarketcap', sortType: 'DESC', minMcap: 5e9, minVol: 5000, sector: sec, size: 110, offset: 0 },
                        currentAuth
                    ).then(quotes => ({ sector: sec, quotes })).catch(() => ({ sector: sec, quotes: [] }))
                )
            );
            return Promise.all([topPages, sectorPages]);
        };

        let [topResults, sectorResults] = await fetchUniverse(auth);
        if (topResults.every(arr => arr.length === 0)) {
            auth = await getYahooAuth(true);
            [topResults, sectorResults] = await fetchUniverse(auth);
        }

        const stockMap = new Map();

        // First ingest sector buckets so every stock gets its exact Yahoo Sector tag
        for (const bucket of sectorResults) {
            for (const q of bucket.quotes) {
                const item = normalizeEquityQuote(q, bucket.sector);
                if (!item) continue;
                if (!stockMap.has(item.symbol)) {
                    stockMap.set(item.symbol, item);
                } else if (!stockMap.get(item.symbol).sector) {
                    stockMap.get(item.symbol).sector = bucket.sector;
                }
            }
        }

        // Fill remaining top 750 NSE stocks by Market Cap
        for (const page of topResults) {
            for (const q of page) {
                const item = normalizeEquityQuote(q);
                if (!item) continue;
                if (!stockMap.has(item.symbol)) {
                    stockMap.set(item.symbol, item);
                }
            }
        }

        const stocks = Array.from(stockMap.values()).sort((a, b) => b.marketCapCr - a.marketCapCr);
        const sectors = Array.from(new Set(stocks.map(s => s.sector).filter(Boolean))).sort();

        const payload = {
            fetchedAt: new Date().toISOString(),
            totalCount: stocks.length,
            sectors,
            stocks,
        };

        universeCache = { data: payload, ts: Date.now() };
        res.json({ success: true, cached: false, data: payload });
    } catch (err) {
        console.error('Stock Screener fetch error:', err.message);
        res.status(500).json({ success: false, message: 'Failed to load Screener stocks' });
    }
};
