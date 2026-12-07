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
    } catch (_) {}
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
            const prevClose = meta.chartPreviousClose || meta.previousClose || price;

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
        } catch (_) {}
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
                } catch (_) {}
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
    } catch (_) {}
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
    '5m': { yahooRange: '5d', interval: '5m', intraday: true },
    '15m': { yahooRange: '1mo', interval: '15m', intraday: true },
    '1h': { yahooRange: '3mo', interval: '60m', intraday: true },
    '1D': { yahooRange: '1y', interval: '1d', intraday: false },
    '1W': { yahooRange: '5y', interval: '1wk', intraday: false },
    '1M': { yahooRange: 'max', interval: '1mo', intraday: false },
};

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

/**
 * Fetches OHLCV historical chart candles for a stock from Yahoo Finance JSON Chart API.
 */
export async function fetchStockChart(symbol, rawRange = '1D') {
    const cleanSym = normalizeSymbol(symbol);
    if (!cleanSym) return null;

    const rangeKey = normalizeChartTimeframe(rawRange);
    const cfg = CHART_RANGE_CONFIG[rangeKey];
    const cacheKey = `${cleanSym}_${rangeKey}`;
    const ttl = cfg.intraday && isIndianMarketActiveIST() ? 60 * 1000 : 15 * 60 * 1000;

    const cached = chartCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < ttl) {
        return cached.data;
    }

    const tickersToTry = resolveYahooTickers(cleanSym);
    for (const ticker of tickersToTry) {
        try {
            const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${cfg.yahooRange}&interval=${cfg.interval}`;
            const res = await fetch(url, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                    'Accept': 'application/json',
                },
                signal: AbortSignal.timeout(5000),
            });
            if (!res.ok) continue;

            const json = await res.json();
            const result = json?.chart?.result?.[0];
            if (!result) continue;

            const meta = result.meta || {};
            const timestamps = result.timestamp || [];
            const quote = result.indicators?.quote?.[0] || {};
            const { open = [], high = [], low = [], close = [], volume = [] } = quote;

            const seenTimes = new Set();
            const candles = [];
            let periodHigh = -Infinity;
            let periodLow = Infinity;

            for (let i = 0; i < timestamps.length; i++) {
                const ts = timestamps[i];
                const c = close[i];
                if (ts == null || c == null || isNaN(c)) continue;

                const o = open[i] != null && !isNaN(open[i]) ? open[i] : c;
                const h = high[i] != null && !isNaN(high[i]) ? high[i] : Math.max(o, c);
                const l = low[i] != null && !isNaN(low[i]) ? low[i] : Math.min(o, c);
                const v = volume[i] != null && !isNaN(volume[i]) ? volume[i] : 0;

                // Lightweight Charts requires strictly ascending unique time keys
                let timeKey;
                if (cfg.intraday) {
                    timeKey = Number(ts);
                } else {
                    const istDate = new Date((Number(ts) + 19800) * 1000);
                    timeKey = istDate.toISOString().slice(0, 10);
                }

                if (seenTimes.has(timeKey)) continue;
                seenTimes.add(timeKey);

                if (h > periodHigh) periodHigh = h;
                if (l < periodLow) periodLow = l;

                candles.push({
                    time: timeKey,
                    open: Number(o.toFixed(2)),
                    high: Number(h.toFixed(2)),
                    low: Number(l.toFixed(2)),
                    close: Number(c.toFixed(2)),
                    volume: Math.round(v),
                });
            }

            if (candles.length === 0) continue;

            const lastCandle = candles[candles.length - 1];
            const currentPrice = Number((meta.regularMarketPrice || lastCandle.close).toFixed(2));
            const basePrice = Number(candles[0].open || candles[0].close);

            const periodChange = Number((currentPrice - basePrice).toFixed(2));
            const periodChangePct = basePrice > 0 ? Number(((periodChange / basePrice) * 100).toFixed(2)) : 0;

            // Compute accurate current trading day stats (CMP, Day H/L, Day Change vs yesterday's close)
            const toIstDateKey = (t) => (typeof t === 'number'
                ? new Date((t + 19800) * 1000).toISOString().slice(0, 10)
                : String(t));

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
        } catch (_) {}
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
