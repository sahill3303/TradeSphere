import { fetchBatchPrices } from '../services/screenerPrice.service.js';
import {
    getYahooAuth,
    fetchYahooQuotesBatch,
    runYahooNseScreener,
    normalizeEquityQuote,
} from '../services/yahooScreener.service.js';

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
