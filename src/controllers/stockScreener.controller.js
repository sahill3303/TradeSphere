import {
    YAHOO_SECTORS,
    getYahooAuth,
    runYahooNseScreener,
    normalizeEquityQuote,
    classifyCapTier,
} from '../services/yahooScreener.service.js';

let universeCache = { data: null, ts: 0 };
const UNIVERSE_CACHE_TTL_MS = 3 * 60 * 1000;

const TV_COLUMNS = [
    'name',                              // 0
    'description',                       // 1
    'sector',                            // 2
    'close',                             // 3
    'change',                            // 4 (%)
    'volume',                            // 5
    'relative_volume_10d_calc',          // 6
    'market_cap_basic',                  // 7
    'price_earnings_ttm',                // 8
    'price_book_fq',                     // 9
    'dividends_yield_current',           // 10
    'total_revenue_yoy_growth_ttm',      // 11
    'total_revenue_yoy_growth_fq',       // 12
    'total_revenue_qoq_growth_fq',       // 13
    'ebitda_yoy_growth_ttm',             // 14
    'ebitda_qoq_growth_fq',              // 15
    'net_income_yoy_growth_ttm',         // 16
    'net_income_yoy_growth_fq',          // 17
    'net_income_qoq_growth_fq',          // 18
    'ebitda_margin_ttm',                 // 19
    'operating_margin_ttm',              // 20
    'net_margin_ttm',                    // 21
    'return_on_equity',                  // 22
    'debt_to_equity_fq',                 // 23
    'basic_eps_net_income',              // 24
    'SMA50',                             // 25
    'SMA200',                            // 26
    'RSI',                               // 27
    'price_52_week_high',                // 28
    'price_52_week_low',                 // 29
    'Perf.Y',                            // 30
];

const numOrNull = (val, digits = 2) => {
    if (val == null || isNaN(Number(val))) return null;
    return Number(Number(val).toFixed(digits));
};

async function fetchTradingViewIndiaScreener() {
    const res = await fetch('https://scanner.tradingview.com/india/scan', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        body: JSON.stringify({
            filter: [
                { left: 'exchange', operation: 'equal', right: 'NSE' },
                { left: 'type', operation: 'in_range', right: ['stock', 'dr'] },
                { left: 'market_cap_basic', operation: 'greater', right: 5000000000 }, // ≥ ₹500 Cr
            ],
            options: { lang: 'en' },
            symbols: { query: { types: [] }, tickers: [] },
            columns: TV_COLUMNS,
            sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' },
            range: [0, 1000],
        }),
        signal: AbortSignal.timeout(8500),
    });
    if (!res.ok) throw new Error(`TradingView screener HTTP ${res.status}`);
    const json = await res.json();
    const rawRows = json?.data || [];
    if (rawRows.length === 0) return [];

    const out = [];
    for (const row of rawRows) {
        const d = row?.d;
        if (!Array.isArray(d) || !d[0]) continue;
        const symbol = String(d[0]).toUpperCase().trim();
        if (!symbol || symbol.includes('-')) continue;
        const price = Number(d[3]);
        if (!Number.isFinite(price) || price <= 0) continue;

        const pctChg = numOrNull(d[4], 2) ?? 0;
        const change = Number(((price * pctChg) / (100 + pctChg || 100)).toFixed(2));
        const volume = Math.round(Number(d[5] || 0));
        const volRatio = numOrNull(d[6], 2);
        const mcapInr = Number(d[7] || 0);
        const marketCapCr = mcapInr > 0 ? Math.round(mcapInr / 1e7) : 0;

        const ma50 = numOrNull(d[25], 2);
        const ma200 = numOrNull(d[26], 2);
        const high52 = numOrNull(d[28], 2);
        const low52 = numOrNull(d[29], 2);

        const yoySalesTtm = numOrNull(d[11], 2);
        const yoySalesFq = numOrNull(d[12], 2);
        const yoySalesGrowth = yoySalesTtm ?? yoySalesFq;
        const qoqSalesGrowth = numOrNull(d[13], 2);

        const ebitdaYoyGrowth = numOrNull(d[14], 2);
        const ebitdaQoqGrowth = numOrNull(d[15], 2);

        const patYoyTtm = numOrNull(d[16], 2);
        const patYoyFq = numOrNull(d[17], 2);
        const patYoyGrowth = patYoyTtm ?? patYoyFq;
        const patQoqGrowth = numOrNull(d[18], 2);

        out.push({
            symbol,
            name: d[1] || symbol,
            sector: d[2] || null,
            price: Number(price.toFixed(2)),
            change,
            percentChange: pctChg,
            capTier: classifyCapTier(mcapInr),
            marketCapCr,
            volume,
            avgVolume: volRatio && volRatio > 0 ? Math.round(volume / volRatio) : 0,
            volRatio,
            high52,
            low52,
            pctFrom52High: high52 && high52 > 0 ? Number((((price - high52) / high52) * 100).toFixed(2)) : null,
            pctFrom52Low: low52 && low52 > 0 ? Number((((price - low52) / low52) * 100).toFixed(2)) : null,
            ma50,
            ma200,
            pctAboveMa50: ma50 && ma50 > 0 ? Number((((price - ma50) / ma50) * 100).toFixed(2)) : null,
            pctAboveMa200: ma200 && ma200 > 0 ? Number((((price - ma200) / ma200) * 100).toFixed(2)) : null,
            goldenCross: Boolean(ma50 && ma200 && ma50 > ma200),
            rsi14: numOrNull(d[27], 1),
            trailingPE: numOrNull(d[8], 2),
            priceToBook: numOrNull(d[9], 2),
            dividendYieldPct: numOrNull(d[10], 2) ?? 0,
            yoySalesGrowth,
            yoySalesGrowthFq: yoySalesFq,
            qoqSalesGrowth,
            ebitdaYoyGrowth,
            ebitdaQoqGrowth,
            patYoyGrowth,
            patYoyGrowthFq: patYoyFq,
            patQoqGrowth,
            ebitdaMarginPct: numOrNull(d[19], 2),
            operatingMarginPct: numOrNull(d[20], 2),
            patMarginPct: numOrNull(d[21], 2),
            roePct: numOrNull(d[22], 2),
            debtToEquity: numOrNull(d[23], 2),
            eps: numOrNull(d[24], 2),
            yearChangePct: numOrNull(d[30], 2),
        });
    }
    return out;
}

async function fetchYahooFallbackUniverse() {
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
    for (const bucket of sectorResults) {
        for (const q of bucket.quotes) {
            const item = normalizeEquityQuote(q, bucket.sector);
            if (!item) continue;
            if (!stockMap.has(item.symbol)) stockMap.set(item.symbol, item);
            else if (!stockMap.get(item.symbol).sector) stockMap.get(item.symbol).sector = bucket.sector;
        }
    }
    for (const page of topResults) {
        for (const q of page) {
            const item = normalizeEquityQuote(q);
            if (!item) continue;
            if (!stockMap.has(item.symbol)) stockMap.set(item.symbol, item);
        }
    }
    return Array.from(stockMap.values()).sort((a, b) => b.marketCapCr - a.marketCapCr);
}

/**
 * GET /api/screener/stocks?force=1
 * Fetches up to 1,000 liquid NSE equities (>= ₹500 Cr MCap) enriched with Growth (YoY/QoQ Sales,
 * EBITDA Growth, PAT Growth), Margins (EBITDA %, Operating %, PAT %), ROE, D/E, Valuation,
 * Technicals (50/200 DMA, RSI), 52W Range & Volume Spike ratios.
 */
export const getScreenerStocks = async (req, res) => {
    try {
        const forceRefresh = req.query.force === '1' || req.query.force === 'true';
        if (!forceRefresh && universeCache.data && Date.now() - universeCache.ts < UNIVERSE_CACHE_TTL_MS) {
            return res.json({ success: true, cached: true, data: universeCache.data });
        }

        let stocks = [];
        try {
            stocks = await fetchTradingViewIndiaScreener();
        } catch (tvErr) {
            console.warn('TradingView India scanner fallback to Yahoo:', tvErr.message);
        }

        if (stocks.length === 0) {
            stocks = await fetchYahooFallbackUniverse();
        }

        const sectors = Array.from(new Set(stocks.map(s => s.sector).filter(Boolean))).sort();

        const payload = {
            schemaVersion: 2,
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
