import { fetchBatchPrices } from '../services/screenerPrice.service.js';
import {
    YAHOO_SECTORS,
    getYahooAuth,
    fetchYahooQuotesBatch,
    runYahooNseScreener,
    normalizeEquityQuote,
    classifyCapTier,
} from '../services/yahooScreener.service.js';

let overviewCache = { data: null, ts: 0 };
const OVERVIEW_CACHE_TTL_MS = 2 * 60 * 1000; // Short 2m server cache; bypassed via ?force=1

const TV_SECTOR_COLUMNS = [
    'name',
    'description',
    'sector',
    'close',
    'change',
    'volume',
    'relative_volume_10d_calc',
    'market_cap_basic',
    'price_earnings_ttm',
    'price_52_week_high',
    'price_52_week_low',
    'SMA50',
    'SMA200',
];

const numOrNull = (val, digits = 2) => {
    if (val == null || isNaN(Number(val))) return null;
    return Number(Number(val).toFixed(digits));
};

async function fetchTradingViewOverviewUniverse() {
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
                { left: 'market_cap_basic', operation: 'greater', right: 5000000000 }, // >= ₹500 Cr
            ],
            options: { lang: 'en' },
            symbols: { query: { types: [] }, tickers: [] },
            columns: TV_SECTOR_COLUMNS,
            sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' },
            range: [0, 900],
        }),
        signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const json = await res.json();
    const rows = json?.data || [];
    const out = [];

    for (const row of rows) {
        const d = row?.d;
        if (!Array.isArray(d) || !d[0]) continue;
        const symbol = String(d[0]).toUpperCase().trim();
        if (!symbol || symbol.includes('-')) continue;
        const price = Number(d[3]);
        if (!Number.isFinite(price) || price <= 0) continue;

        const pctChg = numOrNull(d[4], 2) ?? 0;
        const denom = 100 + pctChg;
        const change = denom !== 0 ? Number(((price * pctChg) / denom).toFixed(2)) : 0;
        const volume = Math.round(Number(d[5] || 0));
        const volRatio = numOrNull(d[6], 2);
        const mcapInr = Number(d[7] || 0);
        const marketCapCr = mcapInr > 0 ? Math.round(mcapInr / 1e7) : 0;
        const high52 = numOrNull(d[9], 2);
        const low52 = numOrNull(d[10], 2);
        const ma50 = numOrNull(d[11], 2);
        const ma200 = numOrNull(d[12], 2);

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
            trailingPE: numOrNull(d[8], 2),
        });
    }
    return out;
}

function summarizeSectorBucket(list) {
    if (!list || list.length === 0) return null;
    let totalMarketCapCr = 0;
    let weightedSum = 0;
    let weightBase = 0;
    let pctSum = 0;
    let advances = 0;
    let declines = 0;
    let unchanged = 0;

    for (const s of list) {
        const mcap = Number(s.marketCapCr) || 0;
        const chg = Number(s.percentChange) || 0;
        const weight = mcap > 0 ? mcap : 1;
        totalMarketCapCr += mcap;
        weightedSum += chg * weight;
        weightBase += weight;
        pctSum += chg;
        if (chg > 0) advances += 1;
        else if (chg < 0) declines += 1;
        else unchanged += 1;
    }

    const sortedByChg = [...list].sort((a, b) => (b.percentChange || 0) - (a.percentChange || 0));
    const topGainer = sortedByChg[0]?.percentChange > 0
        ? { symbol: sortedByChg[0].symbol, name: sortedByChg[0].name, price: sortedByChg[0].price, percentChange: sortedByChg[0].percentChange }
        : null;
    const worst = sortedByChg[sortedByChg.length - 1];
    const topLoser = worst?.percentChange < 0
        ? { symbol: worst.symbol, name: worst.name, price: worst.price, percentChange: worst.percentChange }
        : null;

    return {
        stockCount: list.length,
        totalMarketCapCr,
        weightedChangePct: Number((weightBase > 0 ? weightedSum / weightBase : 0).toFixed(2)),
        avgChangePct: Number((pctSum / list.length).toFixed(2)),
        advances,
        declines,
        unchanged,
        advancePct: Math.round((advances / list.length) * 100),
        topGainer,
        topLoser,
    };
}

function buildSectorHeatmap(stocks) {
    const groups = new Map();
    for (const s of stocks) {
        const sec = String(s?.sector || '').trim();
        if (!sec || sec === '—') continue;
        if (!groups.has(sec)) groups.set(sec, []);
        groups.get(sec).push(s);
    }

    const sectors = [];
    for (const [sector, list] of groups.entries()) {
        if (list.length < 2) continue;
        const stats = summarizeSectorBucket(list);
        if (!stats) continue;

        const byMcap = [...list].sort((a, b) => (b.marketCapCr || 0) - (a.marketCapCr || 0));
        // Ensure representative Large, Mid & Small cap stocks are available in constituent drilldown
        const topLarge = byMcap.filter(x => x.capTier === 'Large').slice(0, 14);
        const topMid = byMcap.filter(x => x.capTier === 'Mid').slice(0, 12);
        const topSmall = byMcap.filter(x => x.capTier === 'Small').slice(0, 10);
        const mergedMap = new Map();
        for (const item of [...topLarge, ...topMid, ...topSmall, ...byMcap]) {
            if (mergedMap.size >= 36) break;
            if (!mergedMap.has(item.symbol)) mergedMap.set(item.symbol, item);
        }

        const constituents = Array.from(mergedMap.values())
            .sort((a, b) => (b.marketCapCr || 0) - (a.marketCapCr || 0))
            .map(s => ({
                symbol: s.symbol,
                name: s.name,
                price: s.price,
                percentChange: s.percentChange,
                marketCapCr: s.marketCapCr,
                capTier: s.capTier,
                volume: s.volume,
                volRatio: s.volRatio,
            }));

        const byCap = {};
        for (const tier of ['Large', 'Mid', 'Small']) {
            const sub = list.filter(x => x.capTier === tier);
            const subStats = summarizeSectorBucket(sub);
            if (subStats) byCap[tier] = subStats;
        }

        sectors.push({
            sector,
            ...stats,
            byCap,
            stocks: constituents,
        });
    }

    return sectors.sort((a, b) => b.totalMarketCapCr - a.totalMarketCapCr);
}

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
            price: Number(price.toFixed(2)),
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

        const runBatches = async (currentAuth) => Promise.all([
            fetchYahooQuotesBatch(allIndexTickers, currentAuth).catch(() => []),
            fetchBatchPrices(['SENSEX']).catch(() => ({})),
            runYahooNseScreener({ sortField: 'percentchange', sortType: 'DESC', minMcap: 200e9, size: 30 }, currentAuth).catch(() => []),
            runYahooNseScreener({ sortField: 'percentchange', sortType: 'ASC', minMcap: 200e9, size: 30 }, currentAuth).catch(() => []),
            runYahooNseScreener({ sortField: 'percentchange', sortType: 'DESC', minMcap: 50e9, maxMcap: 200e9, size: 30 }, currentAuth).catch(() => []),
            runYahooNseScreener({ sortField: 'percentchange', sortType: 'ASC', minMcap: 50e9, maxMcap: 200e9, size: 30 }, currentAuth).catch(() => []),
            runYahooNseScreener({ sortField: 'percentchange', sortType: 'DESC', minMcap: 5e9, maxMcap: 50e9, size: 30 }, currentAuth).catch(() => []),
            runYahooNseScreener({ sortField: 'percentchange', sortType: 'ASC', minMcap: 5e9, maxMcap: 50e9, size: 30 }, currentAuth).catch(() => []),
            runYahooNseScreener({ sortField: 'dayvolume', sortType: 'DESC', minMcap: 5e9, size: 65 }, currentAuth).catch(() => []),
            runYahooNseScreener({ sortField: 'intradaymarketcap', sortType: 'DESC', minMcap: 50e9, size: 65 }, currentAuth).catch(() => []),
            fetchTradingViewOverviewUniverse().catch(() => []),
        ]);

        let results = await runBatches(auth);
        if (results[0].length === 0 && results[9].length === 0) {
            auth = await getYahooAuth(true);
            results = await runBatches(auth);
        }

        const [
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
            tvUniverseRaw,
        ] = results;

        const indexMap = new Map();
        for (const iq of indexQuotesRaw) {
            if (iq?.symbol) indexMap.set(iq.symbol, iq);
        }

        const indianIndices = mapIndexQuotes(INDIAN_INDEX_DEFS, indexMap);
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

        // Sector universe: prefer TradingView NSE scan, fallback to Yahoo per-sector buckets
        let sectorSource = tvUniverseRaw;
        if (!Array.isArray(sectorSource) || sectorSource.length === 0) {
            const sectorBuckets = await Promise.all(
                YAHOO_SECTORS.map(sec =>
                    runYahooNseScreener(
                        { sortField: 'intradaymarketcap', sortType: 'DESC', minMcap: 5e9, minVol: 10000, sector: sec, size: 40 },
                        auth
                    )
                        .then(quotes => quotes.map(q => normalizeEquityQuote(q, sec)).filter(Boolean))
                        .catch(() => [])
                )
            );
            sectorSource = sectorBuckets.flat();
        }

        // Cross-enrich poolMap with sector info & feed live Yahoo quotes into sector universe
        const sectorMap = new Map();
        for (const item of sectorSource) {
            if (!item?.symbol) continue;
            const existing = poolMap.get(item.symbol);
            if (existing) {
                if (!existing.sector && item.sector) existing.sector = item.sector;
                sectorMap.set(item.symbol, { ...item, ...existing, sector: item.sector || existing.sector });
            } else {
                sectorMap.set(item.symbol, item);
                if (poolMap.size < 450) {
                    poolMap.set(item.symbol, item);
                }
            }
        }

        const sectorHeatmap = buildSectorHeatmap(Array.from(sectorMap.values()));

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
            sectorHeatmap,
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
