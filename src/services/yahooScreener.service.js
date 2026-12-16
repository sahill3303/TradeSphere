const COMMON_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

let yahooAuth = { cookie: '', crumb: '', ts: 0 };
const YAHOO_AUTH_TTL_MS = 25 * 60 * 1000;

export const YAHOO_SECTORS = [
    'Technology',
    'Financial Services',
    'Healthcare',
    'Industrials',
    'Consumer Cyclical',
    'Consumer Defensive',
    'Basic Materials',
    'Energy',
    'Utilities',
    'Communication Services',
    'Real Estate',
];

export async function getYahooAuth(force = false) {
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

export async function fetchYahooQuotesBatch(symbols, auth) {
    const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbols.join(','))}&crumb=${encodeURIComponent(auth.crumb)}`;
    const res = await fetch(url, {
        headers: { 'User-Agent': COMMON_UA, Cookie: auth.cookie, Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const json = await res.json();
    return json?.quoteResponse?.result || [];
}

export async function runYahooNseScreener({
    sortField = 'intradaymarketcap',
    sortType = 'DESC',
    minMcap = 5e9,
    maxMcap = null,
    minVol = 25000,
    sector = null,
    size = 35,
    offset = 0,
}, auth) {
    const operands = [
        { operator: 'eq', operands: ['region', 'in'] },
        { operator: 'eq', operands: ['exchange', 'NSI'] },
    ];
    if (minVol != null) operands.push({ operator: 'gt', operands: ['dayvolume', minVol] });
    if (minMcap != null) operands.push({ operator: 'gt', operands: ['intradaymarketcap', minMcap] });
    if (maxMcap != null) operands.push({ operator: 'lt', operands: ['intradaymarketcap', maxMcap] });
    if (sector) operands.push({ operator: 'eq', operands: ['sector', sector] });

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
                offset,
                sortField,
                sortType,
                quoteType: 'EQUITY',
                query: { operator: 'and', operands },
            }),
            signal: AbortSignal.timeout(8000),
        }
    );
    if (!res.ok) return [];
    const json = await res.json();
    return json?.finance?.result?.[0]?.quotes || [];
}

export function classifyCapTier(marketCapInr) {
    const cr = (Number(marketCapInr) || 0) / 1e7;
    if (cr >= 20000) return 'Large';
    if (cr >= 5000) return 'Mid';
    return 'Small';
}

export function normalizeEquityQuote(q, sectorOverride = null) {
    if (!q || !q.symbol) return null;
    const rawSym = String(q.symbol).toUpperCase();
    // Exclude block-deal / trade-to-trade / SME series suffixes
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

    const ma50 = Number(q.fiftyDayAverage || 0) || null;
    const ma200 = Number(q.twoHundredDayAverage || 0) || null;
    const pctAboveMa50 = ma50 && ma50 > 0
        ? Number((((price - ma50) / ma50) * 100).toFixed(2))
        : null;
    const pctAboveMa200 = ma200 && ma200 > 0
        ? Number((((price - ma200) / ma200) * 100).toFixed(2))
        : null;

    const rawYield = q.trailingAnnualDividendYield != null && Number(q.trailingAnnualDividendYield) > 0
        ? Number(q.trailingAnnualDividendYield) * 100
        : (q.dividendRate != null && Number(q.dividendRate) > 0
            ? (Number(q.dividendRate) / price) * 100
            : 0);

    const raw1Y = q.fiftyTwoWeekChangePercent != null && Number.isFinite(Number(q.fiftyTwoWeekChangePercent))
        ? Number(Number(q.fiftyTwoWeekChangePercent).toFixed(2))
        : null;

    return {
        symbol: sym,
        name: q.shortName || q.longName || sym,
        sector: sectorOverride || q.sector || null,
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
        ma50: ma50 != null ? Number(ma50.toFixed(2)) : null,
        ma200: ma200 != null ? Number(ma200.toFixed(2)) : null,
        pctAboveMa50,
        pctAboveMa200,
        goldenCross: Boolean(ma50 && ma200 && ma50 > ma200),
        dayHigh: q.regularMarketDayHigh != null ? Number(Number(q.regularMarketDayHigh).toFixed(2)) : null,
        dayLow: q.regularMarketDayLow != null ? Number(Number(q.regularMarketDayLow).toFixed(2)) : null,
        trailingPE: q.trailingPE != null && Number.isFinite(Number(q.trailingPE))
            ? Number(Number(q.trailingPE).toFixed(2))
            : null,
        priceToBook: q.priceToBook != null && Number.isFinite(Number(q.priceToBook))
            ? Number(Number(q.priceToBook).toFixed(2))
            : null,
        eps: q.epsTrailingTwelveMonths != null && Number.isFinite(Number(q.epsTrailingTwelveMonths))
            ? Number(Number(q.epsTrailingTwelveMonths).toFixed(2))
            : null,
        dividendYieldPct: Number(rawYield.toFixed(2)),
        yearChangePct: raw1Y,
    };
}
