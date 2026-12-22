/**
 * screenerPrice.service.js
 * Centralized live market & closing price service for TradeSphere.
 * Provides real-time and closing prices, point changes, and percentage changes.
 */

import * as cheerio from 'cheerio';

const SYMBOL_MAP = {
    'NIFTY 50': { symbol: 'NIFTY_50', exchange: 'INDEXNSE' },
    'NIFTY': { symbol: 'NIFTY_50', exchange: 'INDEXNSE' },
    'NIFTY50': { symbol: 'NIFTY_50', exchange: 'INDEXNSE' },
    'NSE:NIFTY': { symbol: 'NIFTY_50', exchange: 'INDEXNSE' },
    '%5ENSEI': { symbol: 'NIFTY_50', exchange: 'INDEXNSE' },
    '^NSEI': { symbol: 'NIFTY_50', exchange: 'INDEXNSE' },
    'SENSEX': { symbol: 'SENSEX', exchange: 'INDEXBOM' },
    'BSE:SENSEX': { symbol: 'SENSEX', exchange: 'INDEXBOM' },
    '%5EBSESN': { symbol: 'SENSEX', exchange: 'INDEXBOM' },
    '^BSESN': { symbol: 'SENSEX', exchange: 'INDEXBOM' },
    'BANK NIFTY': { symbol: 'NIFTY_BANK', exchange: 'INDEXNSE' },
    'BANKNIFTY': { symbol: 'NIFTY_BANK', exchange: 'INDEXNSE' },
    'NSE:BANKNIFTY': { symbol: 'NIFTY_BANK', exchange: 'INDEXNSE' },
    'NIFTY IT': { symbol: 'NIFTY_IT', exchange: 'INDEXNSE' },
    'CNXIT': { symbol: 'NIFTY_IT', exchange: 'INDEXNSE' },
    'GOLD': { symbol: 'GOLDBEES', exchange: 'NSE' },
};

const priceCache = new Map();     // cleanSymbol -> { data, timestamp }
const chartCache = new Map();     // `${cleanSymbol}_${range}` -> { data, timestamp }
const screenerIdCache = new Map(); // cleanSymbol -> screener company id | null
const screenerSeriesCache = new Map(); // cleanSymbol -> { points, timestamp }
const lastKnownPrice = new Map(); // cleanSymbol -> quote (persistent memory cache)
const inFlightFetches = new Map(); // cleanSymbol -> Promise (request coalescing)

const MARKET_OPEN_CACHE_TTL_MS = 60 * 1000;       // 60 seconds during live market hours
const MARKET_CLOSED_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes when market is closed

/**
 * Checks if Indian equity markets (NSE/BSE) are active in IST (Mon–Fri, 09:00–15:45 IST).
 */
export function isIndianMarketActiveIST() {
    try {
        const now = new Date();
        const istString = now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' });
        const istDate = new Date(istString);
        const day = istDate.getDay(); // 0 = Sun, 6 = Sat
        if (day === 0 || day === 6) return false;
        const minutes = istDate.getHours() * 60 + istDate.getMinutes();
        return minutes >= 9 * 60 && minutes <= 15 * 60 + 45;
    } catch (_) {
        return true;
    }
}

export function getCacheTTL() {
    return isIndianMarketActiveIST() ? MARKET_OPEN_CACHE_TTL_MS : MARKET_CLOSED_CACHE_TTL_MS;
}

/**
 * Normalizes symbols by stripping prefixes (NSE:, BSE:) and suffixes (.NS, .BO).
 */
export function normalizeSymbol(rawSymbol) {
    if (!rawSymbol) return '';
    let sym = String(rawSymbol).trim();
    try {
        sym = decodeURIComponent(sym);
    } catch (_) { }
    sym = sym.toUpperCase();

    if (SYMBOL_MAP[sym]) return sym;

    sym = sym.replace(/^[A-Z0-9]+:/, '');
    sym = sym.replace(/\.(NS|BO)$/i, '');
    sym = sym.trim();

    return sym;
}

/**
 * Fetches quote from Google Finance
 */
async function fetchFromGoogleFinance(sym) {
    let targetSym = sym;
    let targetExchange = 'NSE';

    if (SYMBOL_MAP[sym]) {
        targetSym = SYMBOL_MAP[sym].symbol;
        targetExchange = SYMBOL_MAP[sym].exchange;
    }

    const parsePage = async (exchange) => {
        const url = `https://www.google.com/finance/quote/${encodeURIComponent(targetSym)}:${encodeURIComponent(exchange)}`;
        const res = await fetch(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept-Language': 'en-US,en;q=0.9',
            },
            signal: AbortSignal.timeout(5000),
        });

        if (!res.ok) return null;

        const html = await res.text();
        // Slice strictly around the quote hero box to avoid parsing ~1.5MB of full Google Finance HTML with Cheerio
        let targetHtml = html;
        for (const marker of ['class="ujg0He', 'class="zhtAvb', 'class="LhDNu', 'data-last-price="']) {
            const idx = html.indexOf(marker);
            if (idx !== -1) {
                targetHtml = html.slice(Math.max(0, idx - 300), Math.min(html.length, idx + 4500));
                break;
            }
        }
        const $ = cheerio.load(targetHtml);

        // Locate the hero container specific to this stock's quote
        const hero = $('.ujg0He, .zhtAvb, .LhDNu, [data-last-price]').first();
        if (!hero.length) return null;

        // Extract price strictly from hero or data-last-price
        let priceText = hero.attr('data-last-price') || hero.find('[data-last-price]').attr('data-last-price');
        if (!priceText) {
            priceText = hero.find('.YMlKec.fxKbKc, [data-last-price]').first().text().replace(/[₹$,\s]/g, '').trim();
        }
        if (!priceText) {
            priceText = $('.YMlKec.fxKbKc, div[data-last-price]').first().text().replace(/[₹$,\s]/g, '').trim();
        }
        if (!priceText) {
            const m = hero.text().match(/₹\s*([\d,]+\.?\d*)/);
            if (m) priceText = m[1].replace(/,/g, '');
        }

        if (!priceText) return null;
        const finalPrice = parseFloat(priceText);
        if (isNaN(finalPrice) || finalPrice <= 0) return null;

        // Change and Percent Change strictly scoped to the stock's hero container (avoids matching global market index carousels)
        const heroText = hero.text();
        const isDown = hero.find('i:contains("arrow_downward"), .p22krf').length > 0 || heroText.includes('arrow_downward');
        const isUp = hero.find('i:contains("arrow_upward"), .g5qRyc').length > 0 || heroText.includes('arrow_upward');

        let pctVal = 0;
        const pctMatch = heroText.match(/([+-]?\d+(?:\.\d+)?)\s*%/);
        if (pctMatch) {
            pctVal = Math.abs(parseFloat(pctMatch[1]));
        }

        let chgVal = 0;
        const chgMatch = heroText.match(/\(\s*([+-]?\s*\d+(?:\.\d+)?)\s*\)/) || heroText.match(/([+-]?\d+(?:\.\d+)?)\s*Today/);
        if (chgMatch) {
            chgVal = Math.abs(parseFloat(chgMatch[1].replace(/\s+/g, '')));
        }

        const isNegative = isDown || (!isUp && heroText.includes('-'));
        const finalPct = isNegative ? -pctVal : pctVal;
        const finalChg = isNegative ? -chgVal : chgVal;
        const prevClose = finalPrice - finalChg;

        const nameText = $('.zzDege').first().text().trim() || sym;

        return {
            symbol: sym,
            name: nameText,
            price: finalPrice.toFixed(2),
            change: finalChg.toFixed(2),
            percentChange: finalPct.toFixed(2),
            previousClose: prevClose.toFixed(2),
        };
    };

    try {
        let quote = await parsePage(targetExchange);
        if (!quote && targetExchange === 'NSE') {
            quote = await parsePage('BOM');
        }
        return quote;
    } catch (_) {
        return null;
    }
}

function resolveYahooTickers(sym) {
    let yahooTicker = sym;
    const upper = sym.toUpperCase();
    if (upper === 'NIFTY_50' || upper === 'NIFTY' || upper === 'NIFTY 50' || upper === 'NIFTY50' || upper === 'NSE:NIFTY' || upper === '%5ENSEI' || upper === '^NSEI') {
        yahooTicker = '^NSEI';
    } else if (upper === 'SENSEX' || upper === 'BSE:SENSEX' || upper === '%5EBSESN' || upper === '^BSESN') {
        yahooTicker = '^BSESN';
    } else if (upper === 'NIFTY_BANK' || upper === 'BANK NIFTY' || upper === 'BANKNIFTY' || upper === 'NSE:BANKNIFTY') {
        yahooTicker = '^NSEBANK';
    } else if (upper === 'NIFTY_IT' || upper === 'CNXIT') {
        yahooTicker = '^CNXIT';
    } else if (upper === 'GOLD') {
        yahooTicker = 'GOLDBEES';
    }

    if (yahooTicker.startsWith('^')) return [yahooTicker];
    if (/^\d+$/.test(yahooTicker)) return [`${yahooTicker}.BO`];
    return [`${yahooTicker}.NS`, `${yahooTicker}.BO`];
}

/**
 * Fetches quote from Yahoo Finance JSON Chart API
 */
async function fetchFromYahooFinance(sym) {
    const tickersToTry = resolveYahooTickers(sym);

    for (const t of tickersToTry) {
        try {
            const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(t)}?interval=1d&range=1d`;
            const res = await fetch(url, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                    'Accept': 'application/json'
                },
                signal: AbortSignal.timeout(4000)
            });
            if (!res.ok) continue;

            const json = await res.json();
            const result = json?.chart?.result?.[0];
            const meta = result?.meta;
            if (!meta) continue;

            const price = meta.regularMarketPrice;
            const prevClose = meta.regularMarketPreviousClose ?? meta.previousClose ?? meta.chartPreviousClose ?? price;

            if (typeof price === 'number' && !isNaN(price) && price > 0) {
                const change = parseFloat((price - prevClose).toFixed(2));
                const percentChange = prevClose > 0 ? parseFloat(((change / prevClose) * 100).toFixed(2)) : 0;
                return {
                    symbol: sym,
                    name: meta.shortName || meta.symbol || sym,
                    price: price.toFixed(2),
                    change: change.toFixed(2),
                    percentChange: percentChange.toFixed(2),
                    previousClose: Number(prevClose).toFixed(2),
                };
            }
        } catch (_) { }
    }
    return null;
}

/**
 * Fallback to Screener.in if needed (Strict HTML Cheerio + Verified Chart Dataset)
 */
async function fetchFromScreener(sym) {
    try {
        let url = `https://www.screener.in/company/${encodeURIComponent(sym)}/consolidated/`;
        let res = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120' },
            signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) {
            url = `https://www.screener.in/company/${encodeURIComponent(sym)}/`;
            res = await fetch(url, {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120' },
                signal: AbortSignal.timeout(5000),
            });
        }
        if (res.ok) {
            const html = await res.text();
            const $ = cheerio.load(html);

            const idMatch = html.match(/data-company-id="(\d+)"/) || html.match(/\/api\/company\/(\d+)\//);

            let currentPrice = null;
            let prevClose = null;
            let change = 0;
            let percentChange = 0;

            // 1. Scrape strictly from the top-ratios list (never search announcements/text)
            $('#top-ratios li, .company-ratios li, ul.flex-grid li').each((_, el) => {
                const name = $(el).find('.name').text().trim().toLowerCase();
                if (name.includes('current price') || name === 'cmp') {
                    const valEl = $(el).find('.value');
                    const numText = valEl.find('.number').text() || valEl.text();
                    const cleanNum = numText.replace(/[₹,\s]/g, '').trim();
                    const p = parseFloat(cleanNum);
                    if (!isNaN(p) && p > 0) {
                        currentPrice = p;
                    }
                }
            });

            // 2. Fetch the 7-day verified official price chart series (guaranteed exchange prices)
            if (idMatch) {
                try {
                    const chartRes = await fetch(`https://www.screener.in/api/company/${idMatch[1]}/chart/?days=7`, {
                        headers: { 'User-Agent': 'Mozilla/5.0 Chrome/120', 'Accept': 'application/json' },
                        signal: AbortSignal.timeout(4000),
                    });
                    if (chartRes.ok) {
                        const chartData = await chartRes.json();
                        const pDataset = chartData.datasets?.find(d => d.metric === 'Price');
                        const vals = pDataset?.values || [];
                        if (vals.length > 0) {
                            const latest = parseFloat(vals[vals.length - 1][1]);
                            // Verified numerical price from the chart dataset takes precedence
                            if (!isNaN(latest) && latest > 0) {
                                currentPrice = latest;
                            }
                            if (vals.length > 1) {
                                const prev = parseFloat(vals[vals.length - 2][1]);
                                if (prev > 0) {
                                    prevClose = prev;
                                    change = parseFloat((currentPrice - prev).toFixed(2));
                                    percentChange = parseFloat(((change / prev) * 100).toFixed(2));
                                }
                            }
                        }
                    }
                } catch (_) { }
            }

            if (currentPrice !== null && !isNaN(currentPrice) && currentPrice > 0) {
                return {
                    symbol: sym,
                    name: sym,
                    price: currentPrice.toFixed(2),
                    change: change.toFixed(2),
                    percentChange: percentChange.toFixed(2),
                    previousClose: (prevClose || currentPrice).toFixed(2),
                };
            }
        }
    } catch (_) { }
    return null;
}

/**
 * Fetches stock price with dynamic market-hours caching, in-flight deduplication, & lightweight multi-tiered fallback.
 */
export async function fetchStockPrice(symbol) {
    const cleanSym = normalizeSymbol(symbol);
    if (!cleanSym) return null;

    const ttl = getCacheTTL();
    const cached = priceCache.get(cleanSym);
    if (cached && (Date.now() - cached.timestamp < ttl)) {
        return cached.data;
    }

    // Deduplicate simultaneous requests for the exact same symbol
    if (inFlightFetches.has(cleanSym)) {
        return inFlightFetches.get(cleanSym);
    }

    const fetchPromise = (async () => {
        try {
            // Tier 1: Lightweight Yahoo Finance JSON Chart API (~1KB, minimal CPU)
            let quote = await fetchFromYahooFinance(cleanSym);

            // Tier 2: Google Finance (Hero-sliced HTML parsing fallback)
            if (!quote) {
                quote = await fetchFromGoogleFinance(cleanSym);
            }

            // Tier 3: Screener.in with Cheerio & 7-Day Chart Dataset
            if (!quote) {
                quote = await fetchFromScreener(cleanSym);
            }

            // Validation Guard: Ensure valid positive price & protect against irrational anomalies
            if (quote) {
                const numPrice = parseFloat(quote.price);
                if (!isNaN(numPrice) && numPrice > 0) {
                    const last = lastKnownPrice.get(cleanSym);
                    if (last) {
                        const lastNum = parseFloat(last.price);
                        // Reject massive 3.5x jumps or 75% drops in seconds unless it's a new tracking session
                        if (!isNaN(lastNum) && lastNum > 0) {
                            const ratio = numPrice / lastNum;
                            if (ratio > 3.5 || ratio < 0.25) {
                                console.warn(`[PriceAnomaly] Rejected suspicious quote for ${cleanSym}: new=${numPrice}, lastKnown=${lastNum}`);
                                return last;
                            }
                        }
                    }

                    priceCache.set(cleanSym, { data: quote, timestamp: Date.now() });
                    lastKnownPrice.set(cleanSym, quote);
                    return quote;
                }
            }

            if (lastKnownPrice.has(cleanSym)) {
                return lastKnownPrice.get(cleanSym);
            }

            return null;
        } finally {
            inFlightFetches.delete(cleanSym);
        }
    })();

    inFlightFetches.set(cleanSym, fetchPromise);
    return fetchPromise;
}

/**
 * Fetches batch prices for multiple symbols concurrently.
 */
export async function fetchBatchPrices(symbols) {
    if (!symbols || symbols.length === 0) return {};

    const rawList = Array.isArray(symbols) ? symbols : String(symbols).split(',').filter(Boolean);
    const uniqueRaw = [...new Set(rawList.map(s => s.trim()).filter(Boolean))];
    const priceMap = {};

    const results = await Promise.allSettled(
        uniqueRaw.map(async (rawSym) => {
            const data = await fetchStockPrice(rawSym);
            return { rawSym, data };
        })
    );

    for (const res of results) {
        if (res.status === 'fulfilled' && res.value?.data) {
            const { rawSym, data } = res.value;
            const cleanSym = normalizeSymbol(rawSym);

            priceMap[rawSym] = data;
            priceMap[cleanSym] = data;
            if (rawSym.includes(':')) {
                priceMap[rawSym.split(':').pop().trim()] = data;
            }
        }
    }

    return priceMap;
}

export function resolveCompany(symbol) {
    return { id: null, name: symbol, url: `https://www.screener.in/company/${symbol}/`, symbol };
}

const CHART_RANGE_CONFIG = {
    '5m': { yahooRange: '15d', interval: '5m', intraday: true },
    '15m': { yahooRange: '1mo', interval: '15m', intraday: true },
    '1h': { yahooRange: '1y', interval: '60m', intraday: true },
    '1D': { yahooRange: '10y', interval: '1d', intraday: false },
    '1W': { yahooRange: '10y', interval: '1wk', intraday: false },
    '1M': { yahooRange: 'max', interval: '1mo', intraday: false },
};

const SCREENER_ADJ_TTL_MS = 6 * 60 * 60 * 1000;

function medianNumber(nums) {
    if (!nums.length) return 1;
    const sorted = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Fetches split/bonus/demerger-adjusted reference closes from Screener.in for Indian equities.
 * Used to align Yahoo Finance unadjusted demerger/split cliffs cleanly (matching TradingView ADJ).
 */
async function fetchScreenerAdjustedSeries(cleanSym) {
    if (!cleanSym || SYMBOL_MAP[cleanSym] || cleanSym.startsWith('^')) return [];
    const cached = screenerSeriesCache.get(cleanSym);
    if (cached && Date.now() - cached.timestamp < SCREENER_ADJ_TTL_MS) {
        return cached.points;
    }

    try {
        let companyId = screenerIdCache.get(cleanSym);
        if (companyId === undefined) {
            const pageRes = await fetch(`https://www.screener.in/company/${encodeURIComponent(cleanSym)}/`, {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
                signal: AbortSignal.timeout(4000),
            });
            if (!pageRes.ok) {
                screenerIdCache.set(cleanSym, null);
                return [];
            }
            const html = await pageRes.text();
            const match = html.match(/data-company-id=["'](\d+)["']/);
            companyId = match ? match[1] : null;
            screenerIdCache.set(cleanSym, companyId);
        }

        if (!companyId) return [];

        const fetchDays = async (days) => {
            const r = await fetch(
                `https://www.screener.in/api/company/${companyId}/chart/?q=Price&days=${days}&consolidated=true`,
                {
                    headers: { 'User-Agent': 'Mozilla/5.0' },
                    signal: AbortSignal.timeout(4000),
                }
            );
            if (!r.ok) return [];
            const j = await r.json();
            return j.datasets?.find(d => d.metric === 'Price')?.values || [];
        };

        const [dailyVals, longVals] = await Promise.all([
            fetchDays(365).catch(() => []),
            fetchDays(3650).catch(() => []),
        ]);

        const merged = new Map();
        for (const [dt, val] of longVals) {
            const num = parseFloat(val);
            if (dt && Number.isFinite(num) && num > 0) merged.set(dt, num);
        }
        for (const [dt, val] of dailyVals) {
            const num = parseFloat(val);
            if (dt && Number.isFinite(num) && num > 0) merged.set(dt, num);
        }

        const points = Array.from(merged.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([date, price]) => ({
                date,
                dayMs: Date.parse(`${date}T00:00:00Z`),
                price,
            }));

        screenerSeriesCache.set(cleanSym, { points, timestamp: Date.now() });
        return points;
    } catch (_) {
        return [];
    }
}

/**
 * Aligns Yahoo Finance OHLCV candles to Screener's corporate-action (split/demerger) eras
 * without altering normal un-adjusted daily candles or intraday noise.
 */
function alignCandlesWithCorporateActions(candles, screenerPoints, { rangeKey, intraday }) {
    if (!candles.length || !screenerPoints.length) return candles;

    const toDateKey = (t) => (typeof t === 'number'
        ? new Date((t + 19800) * 1000).toISOString().slice(0, 10)
        : String(t));

    // Anchor weekly Yahoo bars (Monday -> Friday +4d) and monthly Yahoo bars (1st -> ~25th) to Screener closes
    const anchorOffsetMs = rangeKey === '1W' ? 4 * 86400000 : (rangeKey === '1M' ? 25 * 86400000 : 0);
    const maxMatchDiffMs = rangeKey === '1M' ? 12 * 86400000 : 4 * 86400000;

    let sIdx = 0;
    const matchedRatios = candles.map((c) => {
        const dStr = toDateKey(c.time);
        const targetMs = Date.parse(`${dStr}T00:00:00Z`) + anchorOffsetMs;
        if (!Number.isFinite(targetMs) || c.close <= 0) return null;

        while (sIdx + 1 < screenerPoints.length && screenerPoints[sIdx + 1].dayMs <= targetMs) {
            sIdx += 1;
        }

        let best = null;
        let bestDiff = Infinity;
        for (let k = Math.max(0, sIdx - 1); k <= Math.min(screenerPoints.length - 1, sIdx + 1); k++) {
            const diff = Math.abs(screenerPoints[k].dayMs - targetMs);
            if (diff < bestDiff) {
                bestDiff = diff;
                best = screenerPoints[k];
            }
        }

        if (!best || bestDiff > maxMatchDiffMs) return null;
        return best.price / c.close;
    });

    const validRatios = matchedRatios.filter(r => r != null && Number.isFinite(r) && r > 0);
    if (validRatios.length < 3) return candles;

    const hasCorporateDiscrepancy = validRatios.some(r => r < 0.88 || r > 1.12);
    if (!hasCorporateDiscrepancy) return candles;

    // Group into constant multiplier eras stepping backward from latest candle (factor = 1.0 in current era)
    const eraFactorPerBar = new Array(candles.length).fill(1);
    const matchedIndices = [];
    for (let i = 0; i < candles.length; i++) {
        if (matchedRatios[i] != null) matchedIndices.push(i);
    }

    // Walk matchedIndices from newest -> oldest, splitting eras when local ratio jumps > 12%
    const segments = [];
    let currentSeg = [matchedIndices[matchedIndices.length - 1]];
    let segRef = matchedRatios[matchedIndices[matchedIndices.length - 1]];

    for (let m = matchedIndices.length - 2; m >= 0; m--) {
        const idx = matchedIndices[m];
        const r = matchedRatios[idx];
        const relDiff = Math.abs(r / segRef - 1);
        if (relDiff > 0.12) {
            // Confirm it's a real era shift (next older matched bar also shifted, or last bar) rather than 1 bad print
            const nextOlder = m > 0 ? matchedRatios[matchedIndices[m - 1]] : r;
            const olderRelDiff = Math.abs(nextOlder / segRef - 1);
            if (olderRelDiff > 0.12) {
                segments.push(currentSeg);
                currentSeg = [idx];
                segRef = nextOlder;
                continue;
            }
        }
        currentSeg.push(idx);
    }
    segments.push(currentSeg);

    // Assign constant factor per era across all bars with zero gaps between segment boundaries
    let nextSegStart = candles.length;
    for (let s = 0; s < segments.length; s++) {
        const seg = segments[s]; // indices in descending order
        const oldestInSeg = seg[seg.length - 1];
        const startIdx = s === segments.length - 1 ? 0 : oldestInSeg;
        const endIdx = nextSegStart - 1;

        const med = medianNumber(seg.map(i => matchedRatios[i]));
        // Snap near-1.0 current era cleanly to exact 1.0
        const cleanFactor = (med >= 0.92 && med <= 1.08) ? 1 : med;

        for (let i = startIdx; i <= endIdx; i++) {
            eraFactorPerBar[i] = cleanFactor;
        }
        nextSegStart = startIdx;
    }

    // Apply era multiplier cleanly while preserving candle geometry (only 1M spans pre+post ex-date in 1 bar)
    return candles.map((c, i) => {
        const f = eraFactorPerBar[i];
        const prevF = i > 0 ? eraFactorPerBar[i - 1] : f;
        if (rangeKey === '1M' && Math.abs(f - 1) < 1e-6 && Math.abs(prevF - f) > 0.12 && c.close > 0) {
            const adjOpen = Number((c.open * prevF).toFixed(2));
            const adjHigh = Number(Math.max(adjOpen, c.close, c.high * prevF).toFixed(2));
            const adjLow = Number(Math.min(adjOpen, c.close, c.low).toFixed(2));
            return {
                time: c.time,
                open: Math.abs(c.open / c.close - 1) > 0.35 ? adjOpen : c.open,
                high: Math.abs(c.high / c.close - 1) > 0.45 ? adjHigh : c.high,
                low: adjLow,
                close: c.close,
                volume: c.volume,
            };
        }
        if (!Number.isFinite(f) || Math.abs(f - 1) < 1e-6) return c;
        return {
            time: c.time,
            open: Number((c.open * f).toFixed(2)),
            high: Number((c.high * f).toFixed(2)),
            low: Number((c.low * f).toFixed(2)),
            close: Number((c.close * f).toFixed(2)),
            volume: f > 0 ? Math.round(c.volume / f) : c.volume,
        };
    });
}

function normalizeChartTimeframe(raw) {
    const s = String(raw || '1D').trim();
    if (CHART_RANGE_CONFIG[s]) return s;
    const lower = s.toLowerCase();
    if (lower === '5m' || lower === '5min') return '5m';
    if (lower === '15m' || lower === '15min') return '15m';
    if (lower === '1h' || lower === '1hr' || lower === '60m') return '1h';
    if (lower === '1d' || lower === '1y' || lower === '1day') return '1D';
    if (lower === '1w' || lower === '1wk' || lower === '5y') return '1W';
    if (lower === '1mo' || lower === 'max' || lower === '1month') return '1M';
    return '1D';
}

function toIstDateKey(t) {
    return typeof t === 'number'
        ? new Date((t + 19800) * 1000).toISOString().slice(0, 10)
        : String(t);
}

function toIstWeekStartKey(isoDate) {
    const dt = new Date(`${isoDate}T00:00:00Z`);
    if (isNaN(dt.getTime())) return isoDate;
    const day = dt.getUTCDay();
    const diff = day === 0 ? -6 : 1 - day;
    dt.setUTCDate(dt.getUTCDate() + diff);
    return dt.toISOString().slice(0, 10);
}

function toIstMonthKey(isoDate) {
    return /^\d{4}-\d{2}-\d{2}/.test(isoDate) ? `${isoDate.slice(0, 7)}-01` : isoDate;
}

function getBucketTimeKey(rawDateStr, rangeKey) {
    if (rangeKey === '1W') return toIstWeekStartKey(rawDateStr);
    if (rangeKey === '1M') return toIstMonthKey(rawDateStr);
    return rawDateStr;
}

function parseDailyBarsFromYahooResult(result) {
    if (!result) return [];
    const meta = result.meta || {};
    const timestamps = result.timestamp || [];
    const quote = result.indicators?.quote?.[0] || {};
    const { open = [], high = [], low = [], close = [], volume = [] } = quote;
    const regDateKey = meta.regularMarketTime ? toIstDateKey(Number(meta.regularMarketTime)) : null;

    const byDate = new Map();
    for (let i = 0; i < timestamps.length; i++) {
        const ts = timestamps[i];
        if (ts == null) continue;
        const dateKey = toIstDateKey(Number(ts));
        const isLastBar = i === timestamps.length - 1;
        const isLiveBar = isLastBar && meta.regularMarketPrice != null && !isNaN(meta.regularMarketPrice)
            && (!regDateKey || dateKey === regDateKey);

        let c = close[i];
        if ((c == null || isNaN(c)) && isLiveBar) c = Number(meta.regularMarketPrice);
        if (c == null || isNaN(c)) continue;

        let o = open[i] != null && !isNaN(open[i]) ? open[i] : (isLiveBar && meta.regularMarketOpen != null ? meta.regularMarketOpen : c);
        let h = high[i] != null && !isNaN(high[i]) ? high[i] : Math.max(o, c);
        let l = low[i] != null && !isNaN(low[i]) ? low[i] : Math.min(o, c);
        let v = volume[i] != null && !isNaN(volume[i]) ? volume[i] : 0;

        if (isLiveBar) {
            if (meta.regularMarketDayHigh != null && !isNaN(meta.regularMarketDayHigh)) {
                h = Math.max(h, meta.regularMarketDayHigh, o, c);
            }
            if (meta.regularMarketDayLow != null && !isNaN(meta.regularMarketDayLow)) {
                l = Math.min(l, meta.regularMarketDayLow, o, c);
            }
            if (!v && meta.regularMarketVolume != null && !isNaN(meta.regularMarketVolume)) {
                v = meta.regularMarketVolume;
            }
        }

        byDate.set(dateKey, {
            time: dateKey,
            open: Number(o),
            high: Number(h),
            low: Number(l),
            close: Number(c),
            volume: Math.round(v),
        });
    }

    if (regDateKey && !byDate.has(regDateKey) && meta.regularMarketPrice != null && !isNaN(meta.regularMarketPrice)) {
        const liveC = Number(meta.regularMarketPrice);
        const liveO = Number(meta.regularMarketOpen ?? liveC);
        const liveH = Math.max(liveO, liveC, Number(meta.regularMarketDayHigh ?? liveC));
        const liveL = Math.min(liveO, liveC, Number(meta.regularMarketDayLow ?? liveC));
        byDate.set(regDateKey, {
            time: regDateKey,
            open: liveO,
            high: liveH,
            low: liveL,
            close: liveC,
            volume: Math.round(meta.regularMarketVolume || 0),
        });
    }

    return Array.from(byDate.values()).sort((a, b) => a.time.localeCompare(b.time));
}

function buildBucketCandleFromDaily(dailyBars, targetBucketKey, rangeKey) {
    const matching = dailyBars.filter(b => getBucketTimeKey(b.time, rangeKey) === targetBucketKey);
    if (!matching.length) return null;
    let high = -Infinity;
    let low = Infinity;
    let vol = 0;
    for (const b of matching) {
        if (b.high > high) high = b.high;
        if (b.low < low) low = b.low;
        vol += Number(b.volume || 0);
    }
    return {
        time: targetBucketKey,
        open: Number(matching[0].open.toFixed(2)),
        high: Number(high.toFixed(2)),
        low: Number(low.toFixed(2)),
        close: Number(matching[matching.length - 1].close.toFixed(2)),
        volume: Math.round(vol),
    };
}

/**
 * Fetches OHLCV historical chart candles for a stock from Yahoo Finance JSON Chart API.
 */
export async function fetchStockChart(symbol, rawRange = '1D') {
    const cleanSym = normalizeSymbol(symbol);
    if (!cleanSym) return null;

    const rangeKey = normalizeChartTimeframe(rawRange);
    const cfg = CHART_RANGE_CONFIG[rangeKey];
    const cacheKey = `${cleanSym}_${rangeKey}`;
    const ttl = isIndianMarketActiveIST()
        ? (cfg.intraday ? 60 * 1000 : 2 * 60 * 1000)
        : 15 * 60 * 1000;

    const cached = chartCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < ttl) {
        return cached.data;
    }

    const tickersToTry = resolveYahooTickers(cleanSym);
    // Pre-fetch Screener split/demerger reference closes in parallel for non-intraday & 1h/15m charts
    const screenerPromise = (rangeKey === '1D' || rangeKey === '1W' || rangeKey === '1M' || rangeKey === '1h')
        ? fetchScreenerAdjustedSeries(cleanSym).catch(() => [])
        : Promise.resolve([]);

    const yahooHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/json',
    };

    for (const ticker of tickersToTry) {
        try {
            const nowSec = Math.floor(Date.now() / 1000);
            const buildChartUrl = (useRangeFallback = false) => (
                !useRangeFallback && (rangeKey === '1M' || rangeKey === '1W')
                    ? `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=0&period2=${nowSec}&interval=${cfg.interval}&events=div,split`
                    : `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${cfg.yahooRange}&interval=${cfg.interval}&events=div,split`
            );

            // For 1W / 1M, also fetch recent daily bars in parallel so the active week/month candle merges all intra-period sessions accurately
            const dailyPatchPromise = (rangeKey === '1W' || rangeKey === '1M')
                ? fetch(
                    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=2mo&interval=1d&events=div,split`,
                    { headers: yahooHeaders, signal: AbortSignal.timeout(5500) }
                ).then(r => (r.ok ? r.json() : null)).catch(() => null)
                : Promise.resolve(null);

            let res = await fetch(buildChartUrl(false), {
                headers: yahooHeaders,
                signal: AbortSignal.timeout(6500),
            });
            if (!res.ok) continue;

            let json = await res.json();
            let result = json?.chart?.result?.[0];
            if (!result) continue;

            // Guard against Yahoo silently downgrading range=max/period1=0 1mo requests to 1wk bars
            if ((rangeKey === '1M' || rangeKey === '1W') && result.meta?.dataGranularity && result.meta.dataGranularity !== cfg.interval) {
                const fallbackRes = await fetch(
                    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=10y&interval=${cfg.interval}&events=div,split`,
                    { headers: yahooHeaders, signal: AbortSignal.timeout(6500) }
                ).catch(() => null);
                if (fallbackRes?.ok) {
                    const fallbackJson = await fallbackRes.json().catch(() => null);
                    const fallbackResult = fallbackJson?.chart?.result?.[0];
                    if (fallbackResult && (!fallbackResult.meta?.dataGranularity || fallbackResult.meta.dataGranularity === cfg.interval)) {
                        json = fallbackJson;
                        result = fallbackResult;
                    }
                }
            }

            // If Yahoo still fell back to weekly bars when 1M was requested (e.g. very recent listing), rebuild monthly candles strictly from daily bars instead of mis-bucketing week spans
            if (rangeKey === '1M' && result.meta?.dataGranularity && result.meta.dataGranularity !== '1mo' && result.meta.dataGranularity !== '1d') {
                const dailyFallbackRes = await fetch(
                    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=2y&interval=1d&events=div,split`,
                    { headers: yahooHeaders, signal: AbortSignal.timeout(6500) }
                ).catch(() => null);
                if (dailyFallbackRes?.ok) {
                    const dailyFallbackJson = await dailyFallbackRes.json().catch(() => null);
                    if (dailyFallbackJson?.chart?.result?.[0]) {
                        result = dailyFallbackJson.chart.result[0];
                    }
                }
            }

            const meta = result.meta || {};
            const timestamps = result.timestamp || [];
            const quote = result.indicators?.quote?.[0] || {};
            const { open = [], high = [], low = [], close = [], volume = [] } = quote;

            const bucketMap = new Map();
            const regDateKey = !cfg.intraday && meta.regularMarketTime
                ? toIstDateKey(Number(meta.regularMarketTime))
                : null;
            const liveBucketKey = regDateKey ? getBucketTimeKey(regDateKey, rangeKey) : null;

            for (let i = 0; i < timestamps.length; i++) {
                const ts = timestamps[i];
                if (ts == null) continue;
                const isLastBar = !cfg.intraday && i === timestamps.length - 1;
                const timeKey = cfg.intraday
                    ? Number(ts)
                    : getBucketTimeKey(toIstDateKey(Number(ts)), rangeKey);

                // Yahoo often returns close[last] = null on the latest trading day while providing live OHLCV in meta
                const isLiveMarketBar = isLastBar && meta.regularMarketPrice != null && !isNaN(meta.regularMarketPrice)
                    && (!liveBucketKey || timeKey === liveBucketKey);
                let c = close[i];
                if ((c == null || isNaN(c)) && isLiveMarketBar) {
                    c = Number(meta.regularMarketPrice);
                }
                if (c == null || isNaN(c)) continue;

                let o = open[i] != null && !isNaN(open[i]) ? open[i] : (isLiveMarketBar && meta.regularMarketOpen != null ? meta.regularMarketOpen : c);
                let h = high[i] != null && !isNaN(high[i]) ? high[i] : Math.max(o, c);
                let l = low[i] != null && !isNaN(low[i]) ? low[i] : Math.min(o, c);
                let v = volume[i] != null && !isNaN(volume[i]) ? volume[i] : 0;

                if (isLiveMarketBar) {
                    if (meta.regularMarketDayHigh != null && !isNaN(meta.regularMarketDayHigh)) {
                        h = Math.max(h, meta.regularMarketDayHigh, o, c);
                    }
                    if (meta.regularMarketDayLow != null && !isNaN(meta.regularMarketDayLow)) {
                        l = Math.min(l, meta.regularMarketDayLow, o, c);
                    }
                    if (!v && meta.regularMarketVolume != null && !isNaN(meta.regularMarketVolume)) {
                        v = meta.regularMarketVolume;
                    }
                }

                if (bucketMap.has(timeKey)) {
                    // Merge intra-week / intra-month entries (e.g. Yahoo's extra trailing daily bar) into the single period bar
                    if (!cfg.intraday && (rangeKey === '1W' || rangeKey === '1M')) {
                        const existing = bucketMap.get(timeKey);
                        existing.high = Number(Math.max(existing.high, h).toFixed(2));
                        existing.low = Number(Math.min(existing.low, l).toFixed(2));
                        existing.close = Number(c.toFixed(2));
                        existing.volume += Math.round(v);
                    }
                    continue;
                }

                bucketMap.set(timeKey, {
                    time: timeKey,
                    open: Number(o.toFixed(2)),
                    high: Number(h.toFixed(2)),
                    low: Number(l.toFixed(2)),
                    close: Number(c.toFixed(2)),
                    volume: Math.round(v),
                });
            }

            let candles = Array.from(bucketMap.values());
            if (candles.length === 0) continue;

            // Rebuild the ongoing week/month candle directly from daily bars so mid-week/mid-month volume & OHLC stay 100% accurate
            if (rangeKey === '1W' || rangeKey === '1M') {
                const dailyJson = await dailyPatchPromise;
                const dailyResult = dailyJson?.chart?.result?.[0];
                const dailyBars = parseDailyBarsFromYahooResult(dailyResult);
                if (dailyBars.length > 0) {
                    const activeBucketKey = getBucketTimeKey(
                        regDateKey || dailyBars[dailyBars.length - 1].time,
                        rangeKey
                    );
                    const rebuiltActiveBar = buildBucketCandleFromDaily(dailyBars, activeBucketKey, rangeKey);
                    if (rebuiltActiveBar) {
                        const existingIdx = candles.findIndex(c => c.time === activeBucketKey);
                        if (existingIdx >= 0) {
                            candles[existingIdx] = rebuiltActiveBar;
                        } else if (activeBucketKey > candles[candles.length - 1].time) {
                            candles.push(rebuiltActiveBar);
                        }
                    }
                }
            }

            // If Yahoo's daily history omits today's bar altogether while meta has today's session data, append it
            if (!cfg.intraday && rangeKey === '1D' && regDateKey && meta.regularMarketPrice != null && !isNaN(meta.regularMarketPrice)) {
                const latestBar = candles[candles.length - 1];
                if (regDateKey > latestBar.time) {
                    const liveC = Number(Number(meta.regularMarketPrice).toFixed(2));
                    const liveO = Number((meta.regularMarketOpen ?? liveC).toFixed(2));
                    const liveH = Number(Math.max(liveO, liveC, meta.regularMarketDayHigh ?? liveC).toFixed(2));
                    const liveL = Number(Math.min(liveO, liveC, meta.regularMarketDayLow ?? liveC).toFixed(2));
                    candles.push({
                        time: regDateKey,
                        open: liveO,
                        high: liveH,
                        low: liveL,
                        close: liveC,
                        volume: Math.round(meta.regularMarketVolume || 0),
                    });
                }
            }

            // Align historical candles with split/demerger corporate actions cleanly
            const screenerPoints = await screenerPromise;
            if (screenerPoints.length > 0) {
                candles = alignCandlesWithCorporateActions(candles, screenerPoints, {
                    rangeKey,
                    intraday: cfg.intraday,
                });
            }

            let periodHigh = -Infinity;
            let periodLow = Infinity;
            for (const c of candles) {
                if (c.high > periodHigh) periodHigh = c.high;
                if (c.low < periodLow) periodLow = c.low;
            }

            const lastCandle = candles[candles.length - 1];
            const currentPrice = Number((meta.regularMarketPrice || lastCandle.close).toFixed(2));
            const basePrice = Number(candles[0].open || candles[0].close);

            const periodChange = Number((currentPrice - basePrice).toFixed(2));
            const periodChangePct = basePrice > 0 ? Number(((periodChange / basePrice) * 100).toFixed(2)) : 0;

            // Compute accurate current trading day stats (CMP, Day H/L, Day Change vs yesterday's close)
            let dayHigh = meta.regularMarketDayHigh != null && !isNaN(meta.regularMarketDayHigh)
                ? Number(meta.regularMarketDayHigh.toFixed(2))
                : null;
            let dayLow = meta.regularMarketDayLow != null && !isNaN(meta.regularMarketDayLow)
                ? Number(meta.regularMarketDayLow.toFixed(2))
                : null;
            let prevDayClose = meta.regularMarketPreviousClose ?? meta.previousClose ?? null;

            if (cfg.intraday) {
                const latestDayKey = toIstDateKey(lastCandle.time);
                const todayBars = candles.filter(c => toIstDateKey(c.time) === latestDayKey);
                if (dayHigh == null && todayBars.length) {
                    dayHigh = Number(Math.max(...todayBars.map(c => c.high)).toFixed(2));
                }
                if (dayLow == null && todayBars.length) {
                    dayLow = Number(Math.min(...todayBars.map(c => c.low)).toFixed(2));
                }
                if (prevDayClose == null) {
                    for (let j = candles.length - 1; j >= 0; j--) {
                        if (toIstDateKey(candles[j].time) !== latestDayKey) {
                            prevDayClose = candles[j].close;
                            break;
                        }
                    }
                }
            } else if (rangeKey === '1D') {
                if (dayHigh == null) dayHigh = lastCandle.high;
                if (dayLow == null) dayLow = lastCandle.low;
                if (prevDayClose == null && candles.length >= 2) {
                    prevDayClose = candles[candles.length - 2].close;
                }
            }

            // For 1W / 1M (or if Yahoo omitted intraday prevClose in chart meta), resolve from quote cache/API
            if (prevDayClose == null || dayHigh == null || dayLow == null) {
                const cachedQuote = priceCache.get(cleanSym)?.data || lastKnownPrice.get(cleanSym);
                if (prevDayClose == null && cachedQuote?.previousClose) {
                    prevDayClose = Number(cachedQuote.previousClose);
                } else if (prevDayClose == null) {
                    const freshQuote = await fetchFromYahooFinance(cleanSym).catch(() => null);
                    if (freshQuote?.previousClose) prevDayClose = Number(freshQuote.previousClose);
                }
            }

            if (dayHigh == null) dayHigh = lastCandle.high;
            if (dayLow == null) dayLow = lastCandle.low;
            const resolvedPrevClose = Number((prevDayClose ?? lastCandle.open ?? currentPrice).toFixed(2));
            const dayChange = Number((currentPrice - resolvedPrevClose).toFixed(2));
            const dayChangePct = resolvedPrevClose > 0 ? Number(((dayChange / resolvedPrevClose) * 100).toFixed(2)) : 0;

            const payload = {
                symbol: cleanSym,
                yahooTicker: ticker,
                range: rangeKey,
                intraday: cfg.intraday,
                currency: meta.currency || 'INR',
                currentPrice,
                previousClose: resolvedPrevClose,
                dayOpen: lastCandle.open,
                dayHigh,
                dayLow,
                dayVolume: Number((meta.regularMarketVolume ?? lastCandle.volume ?? 0)),
                dayChange,
                dayChangePct,
                periodChange,
                periodChangePct,
                periodHigh: periodHigh > -Infinity ? Number(periodHigh.toFixed(2)) : currentPrice,
                periodLow: periodLow < Infinity ? Number(periodLow.toFixed(2)) : currentPrice,
                candles,
            };

            chartCache.set(cacheKey, { data: payload, timestamp: Date.now() });
            return payload;
        } catch (_) { }
    }
    return null;
}

export default {
    normalizeSymbol,
    resolveCompany,
    fetchStockPrice,
    fetchBatchPrices,
    fetchStockChart,
};
