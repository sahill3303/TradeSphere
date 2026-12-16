import { fetchBatchPrices } from '../services/screenerPrice.service.js';

const COMMON_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

let yahooAuth = { cookie: '', crumb: '', ts: 0 };
const YAHOO_AUTH_TTL_MS = 25 * 60 * 1000;

let overviewCache = { data: null, ts: 0 };
const OVERVIEW_CACHE_TTL_MS = 2 * 60 * 1000; // Short 2m server cache; bypassed via ?force=1

const INDIAN_INDEX_DEFS = [
    { yahoo: '^NSEI', symbol: 'NIFTY 50', label: 'NIFTY 50', category: 'Benchmark', chartSymbol: 'NIFTY 50' },
    { yahoo: '^BSESN', symbol: 'SENSEX', label: 'BSE SENSEX', category: 'Benchmark', chartSymbol: 'SENSEX' },
    { yahoo: '^NSEBANK', symbol: 'BANKNIFTY', label: 'NIFTY BANK', category: 'Sector', chartSymbol: 'BANKNIFTY' },
    { yahoo: '^CNXIT', symbol: 'NIFTY IT', label: 'NIFTY IT', category: 'Sector', chartSymbol: 'NIFTY IT' },
    { yahoo: 'NIFTY_MIDCAP_100.NS', symbol: 'NIFTY MIDCAP 100', label: 'NIFTY MIDCAP 100', category: 'Cap', chartSymbol: null },
    { yahoo: '^CNXSC', symbol: 'NIFTY SMALLCAP 100', label: 'NIFTY SMALLCAP 100', category: 'Cap', chartSymbol: null },
    { yahoo: '^NSMIDCP', symbol: 'NIFTY NEXT 50', label: 'NIFTY NEXT 50', category: 'Benchmark', chartSymbol: null },
    { yahoo: '^CNXAUTO', symbol: 'NIFTY AUTO', label: 'NIFTY AUTO', category: 'Sector', chartSymbol: null },
    { yahoo: '^CNXPHARMA', symbol: 'NIFTY PHARMA', label: 'NIFTY PHARMA', category: 'Sector', chartSymbol: null },
    { yahoo: '^CNXMETAL', symbol: 'NIFTY METAL', label: 'NIFTY METAL', category: 'Sector', chartSymbol: null },
    { yahoo: '^CNXFMCG', symbol: 'NIFTY FMCG', label: 'NIFTY FMCG', category: 'Sector', chartSymbol: null },
    { yahoo: '^CNXENERGY', symbol: 'NIFTY ENERGY', label: 'NIFTY ENERGY', category: 'Sector', chartSymbol: null },
    { yahoo: '^CNXPSUBANK', symbol: 'NIFTY PSU BANK', label: 'NIFTY PSU BANK', category: 'Sector', chartSymbol: null },
    { yahoo: '^INDIAVIX', symbol: 'INDIA VIX', label: 'INDIA VIX', category: 'Volatility', chartSymbol: null },
];

const GLOBAL_INDEX_DEFS = [
    { yahoo: 'GC=F', symbol: 'XAU/USD', label: 'XAU / USD (Gold)', category: 'Commodity', currency: '$' },
    { yahoo: 'BZ=F', symbol: 'BRENT', label: 'Brent Crude Oil', category: 'Commodity', currency: '$' },
    { yahoo: 'CL=F', symbol: 'WTI', label: 'WTI Crude Oil', category: 'Commodity', currency: '$' },
    { yahoo: '^IXIC', symbol: 'NASDAQ', label: 'NASDAQ Composite', category: 'US Index', currency: '' },
    { yahoo: '^GSPC', symbol: 'S&P 500', label: 'S&P 500', category: 'US Index', currency: '' },
    { yahoo: '^DJI', symbol: 'DOW', label: 'Dow Jones', category: 'US Index', currency: '' },
    { yahoo: 'SI=F', symbol: 'XAG/USD', label: 'Silver (XAG/USD)', category: 'Commodity', currency: '$' },
    { yahoo: 'INR=X', symbol: 'USD/INR', label: 'USD / INR', category: 'Forex', currency: '₹' },
    { yahoo: '^N225', symbol: 'NIKKEI', label: 'Nikkei 225', category: 'Asia', currency: '' },
    { yahoo: '^HSI', symbol: 'HANG SENG', label: 'Hang Seng', category: 'Asia', currency: '' },
    { yahoo: 'BTC-USD', symbol: 'BTC/USD', label: 'Bitcoin (USD)', category: 'Crypto', currency: '$' },
];

async function getYahooAuth(force = false) {
    if (!force && yahooAuth.crumb && Date.now() - yahooAuth.ts < YAHOO_AUTH_TTL_MS) {
        return yahooAuth;
    }
    const cRes = await fetch('https://fc.yahoo.com', {
        headers: { 'User-Agent': COMMON_UA },
        signal: AbortSignal.timeout(5000),
    });
    const setCookie = cRes.headers.get('set-cookie') || '';
    const cookie = setCookie.split(';')[0];

    const crumbRes = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', {
        headers: { 'User-Agent': COMMON_UA, Cookie: cookie },
        signal: AbortSignal.timeout(5000),
    });
    if (!crumbRes.ok) throw new Error('Failed to acquire Yahoo Finance session');
    const crumb = (await crumbRes.text()).trim();
    yahooAuth = { cookie, crumb, ts: Date.now() };
    return yahooAuth;
}

async function fetchYahooQuotesBatch(symbols, auth) {
    const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbols.join(','))}&crumb=${encodeURIComponent(auth.crumb)}`;
    const res = await fetch(url, {
        headers: { 'User-Agent': COMMON_UA, Cookie: auth.cookie, Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const json = await res.json();
    return json?.quoteResponse?.result || [];
}

async function runYahooNseScreener({ sortField, sortType, minMcap, maxMcap = null, size = 35 }, auth) {
    const operands = [
        { operator: 'eq', operands: ['region', 'in'] },
        { operator: 'eq', operands: ['exchange', 'NSI'] },
        { operator: 'gt', operands: ['dayvolume', 25000] },
        { operator: 'gt', operands: ['intradaymarketcap', minMcap] },
    ];
    if (maxMcap != null) {
        operands.push({ operator: 'lt', operands: ['intradaymarketcap', maxMcap] });
    }

    const res = await fetch(
        `https://query1.finance.yahoo.com/v1/finance/screener?crumb=${encodeURIComponent(auth.crumb)}`,
        {
            method: 'POST',
            headers: {
                'User-Agent': COMMON_UA,
                Cookie: auth.cookie,
                'Content-Type': 'application/json',
                Accept: 'application/json',
            },
            body: JSON.stringify({
                size,
                offset: 0,
                sortField,
                sortType,
                quoteType: 'EQUITY',
                query: { operator: 'and', operands },
            }),
            signal: AbortSignal.timeout(7500),
        }
    );
    if (!res.ok) return [];
    const json = await res.json();
    return json?.finance?.result?.[0]?.quotes || [];
}

function classifyCapTier(marketCapInr) {
    const cr = (Number(marketCapInr) || 0) / 1e7;
    if (cr >= 20000) return 'Large';
    if (cr >= 5000) return 'Mid';
    return 'Small';
}

function normalizeEquityQuote(q) {
    if (!q || !q.symbol) return null;
    const rawSym = String(q.symbol).toUpperCase();
    // Exclude non-standard series (-BL block deal, -BE trade-to-trade, -SM SME)
    if (rawSym.includes('-')) return null;
    const sym = rawSym.replace(/\.(NS|BO)$/i, '');
    const price = Number(q.regularMarketPrice);
    if (!Number.isFinite(price) || price <= 0) return null;

    const prevClose = Number(q.regularMarketPreviousClose ?? q.previousClose ?? price);
    const change = Number.isFinite(Number(q.regularMarketChange))
        ? Number(q.regularMarketChange)
        : (price - prevClose);
    const percentChange = Number.isFinite(Number(q.regularMarketChangePercent))
        ? Number(q.regularMarketChangePercent)
        : (prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0);

    const marketCapInr = Number(q.marketCap || 0);
    const marketCapCr = marketCapInr > 0 ? Math.round(marketCapInr / 1e7) : 0;
    const volume = Number(q.regularMarketVolume || 0);
    const avgVolume = Number(q.averageDailyVolume3Month || q.averageDailyVolume10Day || 0);
    const volRatio = avgVolume > 0 && volume > 0 ? Number((volume / avgVolume).toFixed(2)) : null;

    const high52 = Number(q.fiftyTwoWeekHigh || 0) || null;
    const low52 = Number(q.fiftyTwoWeekLow || 0) || null;
    const pctFrom52High = high52 && high52 > 0
        ? Number((((price - high52) / high52) * 100).toFixed(2))
        : null;
    const pctFrom52Low = low52 && low52 > 0
        ? Number((((price - low52) / low52) * 100).toFixed(2))
        : null;

    return {
        symbol: sym,
        name: q.shortName || q.longName || sym,
        price: Number(price.toFixed(2)),
        change: Number(change.toFixed(2)),
        percentChange: Number(percentChange.toFixed(2)),
        capTier: classifyCapTier(marketCapInr),
        marketCapCr,
        volume: Math.round(volume),
        avgVolume: Math.round(avgVolume),
        volRatio,
        high52: high52 != null ? Number(high52.toFixed(2)) : null,
        low52: low52 != null ? Number(low52.toFixed(2)) : null,
        pctFrom52High,
        pctFrom52Low,
        dayHigh: q.regularMarketDayHigh != null ? Number(Number(q.regularMarketDayHigh).toFixed(2)) : null,
        dayLow: q.regularMarketDayLow != null ? Number(Number(q.regularMarketDayLow).toFixed(2)) : null,
        trailingPE: q.trailingPE != null && Number.isFinite(Number(q.trailingPE))
            ? Number(Number(q.trailingPE).toFixed(2))
            : null,
    };
}

function mapIndexQuotes(defs, quoteByYahooSym) {
    return defs.map(def => {
        const q = quoteByYahooSym.get(def.yahoo);
        if (!q || q.regularMarketPrice == null) return null;
        const price = Number(q.regularMarketPrice);
        const change = Number(q.regularMarketChange ?? 0);
        const percentChange = Number(q.regularMarketChangePercent ?? 0);
        return {
            symbol: def.symbol,
            label: def.label,
            category: def.category,
            currency: def.currency ?? '₹',
            chartSymbol: def.chartSymbol || null,
            price: Number(price.toFixed(price < 100 ? 2 : 2)),
            change: Number(change.toFixed(2)),
            percentChange: Number(percentChange.toFixed(2)),
            high52: q.fiftyTwoWeekHigh != null ? Number(Number(q.fiftyTwoWeekHigh).toFixed(2)) : null,
            low52: q.fiftyTwoWeekLow != null ? Number(Number(q.fiftyTwoWeekLow).toFixed(2)) : null,
        };
    }).filter(Boolean);
}

export const getMarketOverview = async (req, res) => {
    try {
        const forceRefresh = req.query.force === '1' || req.query.force === 'true';
        if (!forceRefresh && overviewCache.data && Date.now() - overviewCache.ts < OVERVIEW_CACHE_TTL_MS) {
            return res.json({ success: true, cached: true, data: overviewCache.data });
        }

        let auth = await getYahooAuth();
        const allIndexTickers = [
            ...INDIAN_INDEX_DEFS.map(d => d.yahoo),
            ...GLOBAL_INDEX_DEFS.map(d => d.yahoo),
        ];

        // Fetch indices, live SENSEX quote fallback, and 8 dynamic NSE screener buckets in parallel
        let [
            indexQuotesRaw,
            sensexFallbackMap,
            largeGainersRaw,
            largeLosersRaw,
            midGainersRaw,
            midLosersRaw,
            smallGainersRaw,
            smallLosersRaw,
            topVolumeRaw,
            topMcapRaw,
        ] = await Promise.all([
            fetchYahooQuotesBatch(allIndexTickers, auth).catch(() => []),
            fetchBatchPrices(['SENSEX']).catch(() => ({})),
            runYahooNseScreener({ sortField: 'percentchange', sortType: 'DESC', minMcap: 200e9, size: 30 }, auth).catch(() => []),
            runYahooNseScreener({ sortField: 'percentchange', sortType: 'ASC', minMcap: 200e9, size: 30 }, auth).catch(() => []),
            runYahooNseScreener({ sortField: 'percentchange', sortType: 'DESC', minMcap: 50e9, maxMcap: 200e9, size: 30 }, auth).catch(() => []),
            runYahooNseScreener({ sortField: 'percentchange', sortType: 'ASC', minMcap: 50e9, maxMcap: 200e9, size: 30 }, auth).catch(() => []),
            runYahooNseScreener({ sortField: 'percentchange', sortType: 'DESC', minMcap: 5e9, maxMcap: 50e9, size: 30 }, auth).catch(() => []),
            runYahooNseScreener({ sortField: 'percentchange', sortType: 'ASC', minMcap: 5e9, maxMcap: 50e9, size: 30 }, auth).catch(() => []),
            runYahooNseScreener({ sortField: 'dayvolume', sortType: 'DESC', minMcap: 5e9, size: 65 }, auth).catch(() => []),
            runYahooNseScreener({ sortField: 'intradaymarketcap', sortType: 'DESC', minMcap: 50e9, size: 65 }, auth).catch(() => []),
        ]);

        // Retry once with fresh crumb if auth expired unexpectedly
        if (indexQuotesRaw.length === 0 && topMcapRaw.length === 0) {
            auth = await getYahooAuth(true);
            [
                indexQuotesRaw,
                largeGainersRaw,
                largeLosersRaw,
                midGainersRaw,
                midLosersRaw,
                smallGainersRaw,
                smallLosersRaw,
                topVolumeRaw,
                topMcapRaw,
            ] = await Promise.all([
                fetchYahooQuotesBatch(allIndexTickers, auth).catch(() => []),
                runYahooNseScreener({ sortField: 'percentchange', sortType: 'DESC', minMcap: 200e9, size: 30 }, auth).catch(() => []),
                runYahooNseScreener({ sortField: 'percentchange', sortType: 'ASC', minMcap: 200e9, size: 30 }, auth).catch(() => []),
                runYahooNseScreener({ sortField: 'percentchange', sortType: 'DESC', minMcap: 50e9, maxMcap: 200e9, size: 30 }, auth).catch(() => []),
                runYahooNseScreener({ sortField: 'percentchange', sortType: 'ASC', minMcap: 50e9, maxMcap: 200e9, size: 30 }, auth).catch(() => []),
                runYahooNseScreener({ sortField: 'percentchange', sortType: 'DESC', minMcap: 5e9, maxMcap: 50e9, size: 30 }, auth).catch(() => []),
                runYahooNseScreener({ sortField: 'percentchange', sortType: 'ASC', minMcap: 5e9, maxMcap: 50e9, size: 30 }, auth).catch(() => []),
                runYahooNseScreener({ sortField: 'dayvolume', sortType: 'DESC', minMcap: 5e9, size: 65 }, auth).catch(() => []),
                runYahooNseScreener({ sortField: 'intradaymarketcap', sortType: 'DESC', minMcap: 50e9, size: 65 }, auth).catch(() => []),
            ]);
        }

        const indexMap = new Map();
        for (const iq of indexQuotesRaw) {
            if (iq?.symbol) indexMap.set(iq.symbol, iq);
        }

        const indianIndices = mapIndexQuotes(INDIAN_INDEX_DEFS, indexMap);
        // Patch SENSEX with accurate live quote if Yahoo ^BSESN reported flat 0.00%
        const sensexLive = sensexFallbackMap?.SENSEX;
        if (sensexLive?.price) {
            const idx = indianIndices.findIndex(i => i.symbol === 'SENSEX');
            const patched = {
                symbol: 'SENSEX',
                label: 'BSE SENSEX',
                category: 'Benchmark',
                currency: '₹',
                chartSymbol: 'SENSEX',
                price: Number(Number(sensexLive.price).toFixed(2)),
                change: Number(Number(sensexLive.change || 0).toFixed(2)),
                percentChange: Number(Number(sensexLive.percentChange || 0).toFixed(2)),
                high52: idx >= 0 ? indianIndices[idx].high52 : null,
                low52: idx >= 0 ? indianIndices[idx].low52 : null,
            };
            if (idx >= 0) indianIndices[idx] = patched;
            else indianIndices.splice(1, 0, patched);
        }

        const globalIndices = mapIndexQuotes(GLOBAL_INDEX_DEFS, indexMap);

        // Build deduplicated live NSE screener pool
        const poolMap = new Map();
        const ingestBucket = (arr) => {
            const normalized = [];
            for (const q of arr) {
                const item = normalizeEquityQuote(q);
                if (!item) continue;
                if (!poolMap.has(item.symbol)) poolMap.set(item.symbol, item);
                normalized.push(item);
            }
            return normalized;
        };

        const largeGainers = ingestBucket(largeGainersRaw);
        const largeLosers = ingestBucket(largeLosersRaw);
        const midGainers = ingestBucket(midGainersRaw);
        const midLosers = ingestBucket(midLosersRaw);
        const smallGainers = ingestBucket(smallGainersRaw);
        const smallLosers = ingestBucket(smallLosersRaw);
        ingestBucket(topVolumeRaw);
        ingestBucket(topMcapRaw);

        const screenerPool = Array.from(poolMap.values());

        const allGainers = [...screenerPool]
            .filter(s => s.percentChange > 0)
            .sort((a, b) => b.percentChange - a.percentChange)
            .slice(0, 25);

        const allLosers = [...screenerPool]
            .filter(s => s.percentChange < 0)
            .sort((a, b) => a.percentChange - b.percentChange)
            .slice(0, 25);

        const high52 = [...screenerPool]
            .filter(s => s.high52 && s.pctFrom52High != null && s.pctFrom52High >= -12)
            .sort((a, b) => b.pctFrom52High - a.pctFrom52High)
            .slice(0, 25);

        const low52 = [...screenerPool]
            .filter(s => s.low52 && s.pctFrom52Low != null && s.pctFrom52Low <= 15)
            .sort((a, b) => a.pctFrom52Low - b.pctFrom52Low)
            .slice(0, 25);

        const volumeLeaders = [...screenerPool]
            .filter(s => s.volume > 0)
            .sort((a, b) => b.volume - a.volume)
            .slice(0, 25);

        const volumeShockers = [...screenerPool]
            .filter(s => s.volRatio != null && s.volRatio >= 1.4 && s.volume >= 100000)
            .sort((a, b) => b.volRatio - a.volRatio)
            .slice(0, 25);

        const payload = {
            fetchedAt: new Date().toISOString(),
            indianIndices,
            globalIndices,
            gainers: {
                all: allGainers,
                large: largeGainers.filter(s => s.percentChange > 0).slice(0, 20),
                mid: midGainers.filter(s => s.percentChange > 0).slice(0, 20),
                small: smallGainers.filter(s => s.percentChange > 0).slice(0, 20),
            },
            losers: {
                all: allLosers,
                large: largeLosers.filter(s => s.percentChange < 0).slice(0, 20),
                mid: midLosers.filter(s => s.percentChange < 0).slice(0, 20),
                small: smallLosers.filter(s => s.percentChange < 0).slice(0, 20),
            },
            high52,
            low52,
            volumeLeaders,
            volumeShockers,
            screenerPool,
        };

        overviewCache = { data: payload, ts: Date.now() };
        res.json({ success: true, cached: false, data: payload });
    } catch (err) {
        console.error('Market Overview fetch error:', err.message);
        res.status(500).json({ success: false, message: 'Failed to load Market Overview data' });
    }
};
