import { GoogleGenerativeAI } from '@google/generative-ai';
import { fetchStockPrice, normalizeSymbol } from '../services/screenerPrice.service.js';

const cache = new Map();
const CACHE_TTL = 15 * 60 * 1000; // 15 min

let yahooAuthCache = { cookie: '', crumb: '', ts: 0 };
const YAHOO_AUTH_TTL = 30 * 60 * 1000;

const COMMON_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': 'application/json',
};

function formatCr(rawInr) {
    if (rawInr == null || isNaN(rawInr)) return null;
    const cr = Number(rawInr) / 1e7;
    if (Math.abs(cr) >= 100) return `₹${Math.round(cr).toLocaleString('en-IN')} Cr`;
    return `₹${cr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Cr`;
}

function formatCrCell(rawInr) {
    if (rawInr == null || isNaN(rawInr)) return '—';
    const cr = Number(rawInr) / 1e7;
    return Math.abs(cr) >= 10
        ? Math.round(cr).toLocaleString('en-IN')
        : cr.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function parseNumeric(val) {
    if (val == null) return null;
    if (typeof val === 'number') return isNaN(val) ? null : val;
    const cleaned = String(val).replace(/[₹,%\sCr]/gi, '').trim();
    const num = parseFloat(cleaned);
    return isNaN(num) ? null : num;
}

function formatEpochDate(epochSec) {
    if (!epochSec) return null;
    try {
        const d = new Date(Number(epochSec) * 1000);
        return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
    } catch (_) {
        return null;
    }
}

async function getYahooAuth(force = false) {
    if (!force && yahooAuthCache.crumb && Date.now() - yahooAuthCache.ts < YAHOO_AUTH_TTL) {
        return yahooAuthCache;
    }
    const cRes = await fetch('https://fc.yahoo.com', {
        headers: { 'User-Agent': COMMON_HEADERS['User-Agent'] },
        signal: AbortSignal.timeout(4500),
    });
    const setCookie = cRes.headers.get('set-cookie') || '';
    const cookie = setCookie.split(';')[0];

    const crumbRes = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', {
        headers: { 'User-Agent': COMMON_HEADERS['User-Agent'], Cookie: cookie },
        signal: AbortSignal.timeout(4500),
    });
    if (!crumbRes.ok) throw new Error('Failed to obtain Yahoo session crumb');
    const crumb = (await crumbRes.text()).trim();
    yahooAuthCache = { cookie, crumb, ts: Date.now() };
    return yahooAuthCache;
}

async function fetchGrowwCompanyData(querySym) {
    const clean = normalizeSymbol(querySym);
    try {
        const searchRes = await fetch(
            `https://groww.in/v1/api/search/v1/entity?app=false&page=0&q=${encodeURIComponent(clean)}&size=10`,
            { headers: COMMON_HEADERS, signal: AbortSignal.timeout(4500) }
        );
        if (!searchRes.ok) return null;
        const searchJson = await searchRes.json();
        const stockMatches = (searchJson.content || []).filter(item => item.entity_type === 'Stocks' && item.search_id);
        if (stockMatches.length === 0) return null;

        const exactMatch = stockMatches.find(m =>
            String(m.nse_scrip_code || '').toUpperCase() === clean ||
            String(m.bse_scrip_code || '').toUpperCase() === clean
        ) || stockMatches[0];

        const detailRes = await fetch(
            `https://groww.in/v1/api/stocks_data/v1/company/search_id/${encodeURIComponent(exactMatch.search_id)}?fields=ALL`,
            { headers: COMMON_HEADERS, signal: AbortSignal.timeout(5500) }
        );
        if (!detailRes.ok) return null;
        const detail = await detailRes.json();
        return { searchMatch: exactMatch, detail };
    } catch (_) {
        return null;
    }
}

async function fetchYahooQuoteSummary(symbolCandidates) {
    const modules = [
        'assetProfile',
        'summaryDetail',
        'defaultKeyStatistics',
        'financialData',
        'calendarEvents',
        'majorHoldersBreakdown',
        'price',
    ].join(',');

    for (const ticker of symbolCandidates) {
        try {
            let auth = await getYahooAuth();
            let url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(ticker)}?modules=${modules}&crumb=${encodeURIComponent(auth.crumb)}`;
            let res = await fetch(url, {
                headers: { 'User-Agent': COMMON_HEADERS['User-Agent'], Cookie: auth.cookie },
                signal: AbortSignal.timeout(5500),
            });
            if (res.status === 401 || res.status === 403) {
                auth = await getYahooAuth(true);
                url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(ticker)}?modules=${modules}&crumb=${encodeURIComponent(auth.crumb)}`;
                res = await fetch(url, {
                    headers: { 'User-Agent': COMMON_HEADERS['User-Agent'], Cookie: auth.cookie },
                    signal: AbortSignal.timeout(5500),
                });
            }
            if (!res.ok) continue;
            const json = await res.json();
            const result = json?.quoteSummary?.result?.[0];
            if (result) return { ticker, data: result };
        } catch (_) { }
    }
    return null;
}

async function fetchYahooTimeseries(symbolCandidates) {
    const types = [
        'quarterlyTotalRevenue',
        'quarterlyOperatingRevenue',
        'quarterlyEBITDA',
        'quarterlyNormalizedEBITDA',
        'quarterlyOperatingIncome',
        'quarterlyEBIT',
        'quarterlyTotalExpenses',
        'quarterlyInterestExpense',
        'quarterlyPretaxIncome',
        'quarterlyTaxProvision',
        'quarterlyNetIncome',
        'quarterlyDilutedEPS',
        'quarterlyBasicEPS',
        'annualTotalRevenue',
        'annualOperatingRevenue',
        'annualEBITDA',
        'annualNormalizedEBITDA',
        'annualOperatingIncome',
        'annualEBIT',
        'annualTotalExpenses',
        'annualInterestExpense',
        'annualPretaxIncome',
        'annualTaxProvision',
        'annualNetIncome',
        'annualDilutedEPS',
        'annualBasicEPS',
    ].join(',');

    const period1 = Math.floor(Date.now() / 1000) - 5 * 365 * 24 * 3600;
    const period2 = Math.floor(Date.now() / 1000) + 86400;

    for (const ticker of symbolCandidates) {
        try {
            const url = `https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(ticker)}?type=${types}&period1=${period1}&period2=${period2}`;
            const res = await fetch(url, { headers: COMMON_HEADERS, signal: AbortSignal.timeout(5500) });
            if (!res.ok) continue;
            const json = await res.json();
            const items = json?.timeseries?.result || [];
            if (items.length > 0) return { ticker, items };
        } catch (_) { }
    }
    return null;
}

function buildFinancialTable(seriesItems, isQuarterly) {
    const prefix = isQuarterly ? 'quarterly' : 'annual';
    const byDate = new Map();

    // Ordered primary keys before fallback aliases so primary values take precedence when both exist
    const metricEntries = [
        [`${prefix}TotalRevenue`, 'revenue', false],
        [`${prefix}OperatingRevenue`, 'revenue', true],
        [`${prefix}EBITDA`, 'ebitda', false],
        [`${prefix}NormalizedEBITDA`, 'ebitda', true],
        [`${prefix}OperatingIncome`, 'ebit', false],
        [`${prefix}EBIT`, 'ebit', true],
        [`${prefix}TotalExpenses`, 'expenses', false],
        [`${prefix}InterestExpense`, 'interest', false],
        [`${prefix}PretaxIncome`, 'pbt', false],
        [`${prefix}TaxProvision`, 'tax', false],
        [`${prefix}NetIncome`, 'netIncome', false],
        [`${prefix}DilutedEPS`, 'eps', false],
        [`${prefix}BasicEPS`, 'eps', true],
    ];
    const metricLookup = new Map(metricEntries.map(([k, field, isFallback]) => [k, { field, isFallback }]));

    for (const item of seriesItems || []) {
        const typeKey = item?.meta?.type?.[0];
        const meta = metricLookup.get(typeKey);
        if (!meta) continue;

        for (const point of item[typeKey] || []) {
            const d = point?.asOfDate;
            const v = point?.reportedValue?.raw;
            if (!d || v == null || isNaN(v)) continue;
            if (!byDate.has(d)) byDate.set(d, { date: d });
            const bucket = byDate.get(d);
            if (!meta.isFallback || bucket[meta.field] == null) {
                bucket[meta.field] = Number(v);
            }
        }
    }

    const sortedPeriods = Array.from(byDate.values())
        .filter(p => p.revenue != null || p.netIncome != null || p.ebitda != null)
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(isQuarterly ? -6 : -5);

    if (sortedPeriods.length === 0) {
        return {
            headers: [],
            rows: [],
            latestGrowthPct: null,
            latestEbitdaMarginPct: null,
            latestPatMarginPct: null,
            latestPatGrowthPct: null,
            summary: null,
        };
    }

    const formatPeriodLabel = (dateStr) => {
        const [y, m] = dateStr.split('-');
        if (!isQuarterly) {
            return `FY${y.slice(2)}`;
        }
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const mLabel = months[Math.max(0, parseInt(m, 10) - 1)] || m;
        return `${mLabel} '${y.slice(2)}`;
    };

    const calcPctChangeRow = (label, field) => [
        label,
        ...sortedPeriods.map((p, idx) => {
            const prevVal = idx > 0 ? sortedPeriods[idx - 1][field] : null;
            if (idx === 0 || p[field] == null || prevVal == null || prevVal === 0) return '—';
            const g = ((p[field] - prevVal) / Math.abs(prevVal)) * 100;
            return `${g >= 0 ? '+' : ''}${g.toFixed(1)}%`;
        }),
    ];

    const calcMarginRow = (label, field) => [
        label,
        ...sortedPeriods.map(p => {
            if (p[field] == null || !p.revenue) return '—';
            return `${((p[field] / p.revenue) * 100).toFixed(1)}%`;
        }),
    ];

    const headers = ['Metric (₹ Cr)', ...sortedPeriods.map(p => formatPeriodLabel(p.date))];

    const salesRow = ['Sales / Revenue', ...sortedPeriods.map(p => formatCrCell(p.revenue))];
    const growthRow = calcPctChangeRow(isQuarterly ? 'Sales Growth (QoQ %)' : 'Sales Growth (YoY %)', 'revenue');
    const expensesRow = ['Total Expenses', ...sortedPeriods.map(p => formatCrCell(p.expenses))];
    const ebitdaRow = ['EBITDA', ...sortedPeriods.map(p => formatCrCell(p.ebitda))];
    const ebitdaMarginRow = calcMarginRow('EBITDA Margin %', 'ebitda');
    const opRow = ['Operating Profit (EBIT)', ...sortedPeriods.map(p => formatCrCell(p.ebit))];
    const opMarginRow = calcMarginRow('Operating Margin %', 'ebit');
    const interestRow = ['Interest', ...sortedPeriods.map(p => formatCrCell(p.interest))];
    const pbtRow = ['Profit Before Tax (PBT)', ...sortedPeriods.map(p => formatCrCell(p.pbt))];
    const taxRow = ['Tax', ...sortedPeriods.map(p => formatCrCell(p.tax))];
    const patRow = ['Net Profit (PAT)', ...sortedPeriods.map(p => formatCrCell(p.netIncome))];
    const patMarginRow = calcMarginRow('PAT Margin %', 'netIncome');
    const patGrowthRow = calcPctChangeRow(isQuarterly ? 'PAT Growth (QoQ %)' : 'PAT Growth (YoY %)', 'netIncome');
    const epsRow = [
        'EPS (₹)',
        ...sortedPeriods.map(p => (p.eps != null ? `₹${Number(p.eps).toFixed(2)}` : '—')),
    ];

    const last = sortedPeriods[sortedPeriods.length - 1];
    const prev = sortedPeriods.length > 1 ? sortedPeriods[sortedPeriods.length - 2] : null;
    const latestGrowthPct = (last?.revenue != null && prev?.revenue)
        ? Number((((last.revenue - prev.revenue) / Math.abs(prev.revenue)) * 100).toFixed(2))
        : null;
    const latestPatGrowthPct = (last?.netIncome != null && prev?.netIncome)
        ? Number((((last.netIncome - prev.netIncome) / Math.abs(prev.netIncome)) * 100).toFixed(2))
        : null;
    const latestEbitdaMarginPct = (last?.ebitda != null && last?.revenue)
        ? Number(((last.ebitda / last.revenue) * 100).toFixed(2))
        : null;
    const latestPatMarginPct = (last?.netIncome != null && last?.revenue)
        ? Number(((last.netIncome / last.revenue) * 100).toFixed(2))
        : null;

    return {
        headers,
        rows: [
            salesRow,
            growthRow,
            expensesRow,
            ebitdaRow,
            ebitdaMarginRow,
            opRow,
            opMarginRow,
            interestRow,
            pbtRow,
            taxRow,
            patRow,
            patMarginRow,
            patGrowthRow,
            epsRow,
        ],
        latestGrowthPct,
        latestPatGrowthPct,
        latestEbitdaMarginPct,
        latestPatMarginPct,
        latestEbitdaCr: last?.ebitda != null ? Number((last.ebitda / 1e7).toFixed(2)) : null,
        summary: {
            period: formatPeriodLabel(last.date),
            salesCr: formatCrCell(last.revenue),
            salesGrowthPct: latestGrowthPct,
            ebitdaCr: formatCrCell(last.ebitda),
            ebitdaMarginPct: latestEbitdaMarginPct,
            patCr: formatCrCell(last.netIncome),
            patMarginPct: latestPatMarginPct,
            patGrowthPct: latestPatGrowthPct,
        },
    };
}

function buildShareholdingTable(shareHoldingPattern) {
    if (!shareHoldingPattern || typeof shareHoldingPattern !== 'object') {
        return { headers: [], rows: [] };
    }
    const quarters = Object.keys(shareHoldingPattern);
    if (quarters.length === 0) return { headers: [], rows: [] };

    // Chronological order (oldest -> newest left-to-right)
    const orderedQuarters = [...quarters].reverse();
    const headers = ['Category', ...orderedQuarters];

    const calcPromoters = (q) => {
        const p = q?.promoters;
        if (!p) return 0;
        return (p.individual?.percent || 0) + (p.government?.percent || 0) + (p.corporation?.percent || 0);
    };
    const calcOtherDii = (q) => {
        const d = q?.otherDomesticInstitutions;
        if (!d) return 0;
        return (d.insurance?.percent || 0) + (d.otherFirms?.percent || 0);
    };

    const categories = [
        { label: 'Promoters', getter: calcPromoters },
        { label: 'Foreign Institutions (FII)', getter: (q) => q?.foreignInstitutions?.percent || 0 },
        { label: 'Mutual Funds', getter: (q) => q?.mutualFunds?.percent || 0 },
        { label: 'Other DIIs & Insurance', getter: calcOtherDii },
        { label: 'Retail & Public', getter: (q) => q?.retailAndOthers?.percent || 0 },
    ];

    const rows = categories.map(cat => [
        cat.label,
        ...orderedQuarters.map(qName => `${cat.getter(shareHoldingPattern[qName]).toFixed(2)}%`),
    ]);

    return { headers, rows };
}

function buildInstitutionalCheckpoints({ stockPE, sectorPE, roePct, debtToEquity, ebitdaMarginPct, salesGrowthPct, freeCashflowInr, promoterPct, institutionalPct }) {
    const pros = [];
    const cons = [];

    if (stockPE != null && sectorPE != null && sectorPE > 0 && stockPE > 0) {
        const diffPct = ((stockPE - sectorPE) / sectorPE) * 100;
        if (diffPct <= -10) {
            pros.push(`Trading at an attractive valuation (P/E ${stockPE.toFixed(1)}x vs Sector P/E ${sectorPE.toFixed(1)}x — ${Math.abs(diffPct).toFixed(0)}% discount).`);
        } else if (diffPct >= 35) {
            cons.push(`Rich valuation multiple (P/E ${stockPE.toFixed(1)}x vs Sector P/E ${sectorPE.toFixed(1)}x — +${diffPct.toFixed(0)}% premium).`);
        }
    }

    if (roePct != null) {
        if (roePct >= 18) pros.push(`Strong capital efficiency with ROE of ${roePct.toFixed(1)}% (well above 15% institutional threshold).`);
        else if (roePct >= 12) pros.push(`Healthy Return on Equity (ROE) at ${roePct.toFixed(1)}%.`);
        else if (roePct < 8) cons.push(`Subdued capital efficiency with ROE at ${roePct.toFixed(1)}%.`);
    }

    if (debtToEquity != null) {
        if (debtToEquity <= 0.3) pros.push(`Virtually debt-free / conservative balance sheet (Debt-to-Equity: ${debtToEquity.toFixed(2)}).`);
        else if (debtToEquity > 1.2) cons.push(`Elevated balance-sheet leverage (Debt-to-Equity: ${debtToEquity.toFixed(2)}).`);
    }

    if (ebitdaMarginPct != null) {
        if (ebitdaMarginPct >= 20) pros.push(`Strong operating profitability with EBITDA Margin of ${ebitdaMarginPct.toFixed(1)}%.`);
        else if (ebitdaMarginPct < 8) cons.push(`Thin operating profitability (EBITDA Margin: ${ebitdaMarginPct.toFixed(1)}%).`);
    }

    if (salesGrowthPct != null) {
        if (salesGrowthPct >= 15) pros.push(`Strong top-line momentum with ${salesGrowthPct.toFixed(1)}% revenue expansion.`);
        else if (salesGrowthPct < 0) cons.push(`Top-line contraction (${salesGrowthPct.toFixed(1)}% revenue change).`);
    }

    if (freeCashflowInr != null) {
        if (freeCashflowInr > 0) pros.push(`Positive Free Cash Flow generation (${formatCr(freeCashflowInr)}).`);
        else if (freeCashflowInr < 0) cons.push(`Negative Free Cash Flow (${formatCr(freeCashflowInr)}), indicating heavy capex or working capital absorption.`);
    }

    if (promoterPct != null) {
        if (promoterPct >= 50) pros.push(`High promoter skin-in-the-game holding ${promoterPct.toFixed(1)}% equity.`);
        else if (promoterPct > 0 && promoterPct < 25) cons.push(`Relatively low promoter stake (${promoterPct.toFixed(1)}%).`);
    }

    if (institutionalPct != null && institutionalPct >= 15) {
        pros.push(`Strong institutional participation (FII + DII holding: ${institutionalPct.toFixed(1)}%).`);
    }

    return { pros, cons };
}

async function generateAISummary(payload, symbol, apiKey) {
    try {
        const genAI = new GoogleGenerativeAI(apiKey);
        const prompt = `You are TradeSphere Institutional Research Desk. Provide a crisp, strictly factual, data-driven institutional note for this Indian equity. Do NOT provide buy/sell/hold advice or price targets.

Company: ${payload.name} (${symbol})
Sector / Industry: ${payload.companyInfo?.sector || 'N/A'} / ${payload.companyInfo?.industry || 'N/A'}
Valuation: CMP ₹${payload.valuation?.cmp || 'N/A'}, Market Cap ${payload.ratios?.['Market Cap'] || 'N/A'}, Stock P/E ${payload.valuation?.stockPE ?? 'N/A'}, Sector P/E ${payload.valuation?.sectorPE ?? 'N/A'}
Margins & Growth: EBITDA ${payload.ratios?.['EBITDA'] || 'N/A'}, EBITDA Margin ${payload.ratios?.['EBITDA Margin'] || 'N/A'}, Sales Growth ${payload.ratios?.['Sales Growth'] || 'N/A'}, ROE ${payload.ratios?.['ROE'] || 'N/A'}, Debt/Equity ${payload.ratios?.['Debt to Equity'] || 'N/A'}
Shareholding: ${JSON.stringify(payload.shareholding?.rows || [])}
Peers: ${JSON.stringify((payload.sectorAnalysis?.peers || []).slice(0, 5).map(p => ({ name: p.name, pe: p.peRatio, mcapCr: p.marketCapCr })))}
Business Summary: ${(payload.about || '').slice(0, 500)}

Respond ONLY in valid JSON (no markdown fences):
{
  "summary": "3-4 sentence institutional business & financial assessment citing exact numbers.",
  "sectorAnalysis": "2-3 sentence objective sector & relative valuation analysis comparing Stock P/E vs Sector P/E and listed peers.",
  "shareholdingAnalysis": "2-3 sentence factual breakdown of Promoter, FII, Mutual Fund, and Public ownership trends.",
  "futurePotential": "2-3 sentence factual outlook on key business catalysts, operating leverage, and macro/competitive risks.",
  "watchPoints": ["specific metric/catalyst to track 1", "specific metric/catalyst to track 2", "specific metric/catalyst to track 3"]
}`;

        const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });
        const result = await model.generateContent({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
        });
        const text = result.response.text().trim().replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/i, '').trim();
        return JSON.parse(text);
    } catch (e) {
        console.error('AI summary error:', e.message);
        return null;
    }
}

export const analyzeStock = async (req, res) => {
    const { symbol } = req.params;
    const horizon = req.query.horizon || '';
    const isLite = req.query.lite === '1';

    if (!symbol) return res.status(400).json({ success: false, message: 'Stock symbol required.' });

    const cleanSym = normalizeSymbol(symbol);
    try {
        const fullCacheKey = `${cleanSym}_${horizon}`;
        const cachedFull = cache.get(fullCacheKey) || (horizon ? cache.get(`${cleanSym}_`) : null);
        if (cachedFull && Date.now() - cachedFull.timestamp < CACHE_TTL) {
            return res.json({ success: true, cached: true, data: cachedFull.data });
        }

        const liteCacheKey = `${cleanSym}_lite`;
        if (isLite) {
            const cachedLite = cache.get(liteCacheKey);
            if (cachedLite && Date.now() - cachedLite.timestamp < CACHE_TTL) {
                return res.json({ success: true, cached: true, data: cachedLite.data });
            }
        }

        // Step 1: Resolve company identity & fundamentals via Groww JSON + Live Quote
        const [growwRes, quoteRes] = await Promise.all([
            fetchGrowwCompanyData(cleanSym),
            fetchStockPrice(cleanSym).catch(() => null),
        ]);

        const gHeader = growwRes?.detail?.header || {};
        const gDetails = growwRes?.detail?.details || {};
        const gFundamentalsList = growwRes?.detail?.fundamentals || [];
        const gPriceData = growwRes?.detail?.priceData || {};

        const nseCode = gHeader.nseScriptCode || growwRes?.searchMatch?.nse_scrip_code || (/^\d+$/.test(cleanSym) ? null : cleanSym);
        const bseCode = gHeader.bseScriptCode || growwRes?.searchMatch?.bse_scrip_code || (/^\d+$/.test(cleanSym) ? cleanSym : null);

        const yahooCandidates = [];
        if (nseCode) yahooCandidates.push(`${nseCode}.NS`);
        if (bseCode) yahooCandidates.push(`${bseCode}.BO`);
        if (!nseCode && !bseCode) yahooCandidates.push(`${cleanSym}.NS`, `${cleanSym}.BO`);

        // Step 2: Fetch Yahoo quoteSummary + Yahoo fundamentals-timeseries in parallel (skip heavy timeseries in lite mode)
        const [ySummaryRes, yTimeseriesRes] = await Promise.all([
            fetchYahooQuoteSummary(yahooCandidates),
            isLite ? Promise.resolve(null) : fetchYahooTimeseries(yahooCandidates),
        ]);

        if (!growwRes && !ySummaryRes) {
            return res.status(404).json({
                success: false,
                message: `No equity data found for "${cleanSym}". Try selecting a stock from the search suggestions.`,
            });
        }

        const ys = ySummaryRes?.data || {};
        const yProfile = ys.assetProfile || {};
        const yDetail = ys.summaryDetail || {};
        const yStats = ys.defaultKeyStatistics || {};
        const yFin = ys.financialData || {};
        const yCal = ys.calendarEvents || {};
        const yHolders = ys.majorHoldersBreakdown || {};
        const yPrice = ys.price || {};

        // Map Groww fundamentals array into lookup
        const gFundMap = {};
        for (const item of gFundamentalsList) {
            if (item?.name) gFundMap[item.name] = item.value;
        }

        const displayName = gDetails.fullName || gHeader.displayName || yPrice.longName || yPrice.shortName || cleanSym;
        const primarySymbol = nseCode || bseCode || cleanSym;

        // Build Quarterly & Yearly P&L tables with Sales Growth & EBITDA Margin
        const quarterly = buildFinancialTable(yTimeseriesRes?.items || [], true);
        const annual = buildFinancialTable(yTimeseriesRes?.items || [], false);

        // Extract core institutional metrics
        const cmp = quoteRes?.price
            ? Number(quoteRes.price)
            : (yFin.currentPrice?.raw ?? yPrice.regularMarketPrice?.raw ?? null);

        const marketCapVal = gFundMap['Market Cap'] || formatCr(yDetail.marketCap?.raw || yPrice.marketCap?.raw);
        const stockPE = parseNumeric(gFundMap['P/E Ratio(TTM)']) ?? (yDetail.trailingPE?.raw != null ? Number(yDetail.trailingPE.raw.toFixed(2)) : null);
        const sectorPE = parseNumeric(gFundMap['Industry P/E']);
        const faceValue = gFundMap['Face Value'] || '—';
        const roePct = parseNumeric(gFundMap['ROE']) ?? (yFin.returnOnEquity?.raw != null ? Number((yFin.returnOnEquity.raw * 100).toFixed(2)) : null);
        const debtToEquity = parseNumeric(gFundMap['Debt to Equity']) ?? (yFin.debtToEquity?.raw != null ? Number((yFin.debtToEquity.raw / 100).toFixed(2)) : null);
        const pbRatio = parseNumeric(gFundMap['P/B Ratio']) ?? (yStats.priceToBook?.raw != null ? Number(yStats.priceToBook.raw.toFixed(2)) : null);
        const bookValue = parseNumeric(gFundMap['Book Value']) ?? (yStats.bookValue?.raw != null ? Number(yStats.bookValue.raw.toFixed(2)) : null);
        const epsTTM = parseNumeric(gFundMap['EPS(TTM)']) ?? (yStats.trailingEps?.raw != null ? Number(yStats.trailingEps.raw.toFixed(2)) : null);

        const ebitdaInr = yFin.ebitda?.raw ?? (annual.latestEbitdaCr != null ? annual.latestEbitdaCr * 1e7 : null);
        const ebitdaMarginPct = yFin.ebitdaMargins?.raw != null
            ? Number((yFin.ebitdaMargins.raw * 100).toFixed(2))
            : (annual.latestEbitdaMarginPct ?? quarterly.latestEbitdaMarginPct);
        const salesGrowthPct = yFin.revenueGrowth?.raw != null
            ? Number((yFin.revenueGrowth.raw * 100).toFixed(2))
            : (annual.latestGrowthPct ?? quarterly.latestGrowthPct);
        const operatingMarginPct = yFin.operatingMargins?.raw != null
            ? Number((yFin.operatingMargins.raw * 100).toFixed(2))
            : null;
        const netProfitMarginPct = yFin.profitMargins?.raw != null
            ? Number((yFin.profitMargins.raw * 100).toFixed(2))
            : null;

        const dividendYieldPct = parseNumeric(gFundMap['Dividend Yield'])
            ?? (yDetail.dividendYield?.raw != null ? Number((yDetail.dividendYield.raw * 100).toFixed(2)) : 0);

        const week52High = gPriceData.nse?.yearHighPrice ?? gPriceData.bse?.yearHighPrice ?? yDetail.fiftyTwoWeekHigh?.raw ?? null;
        const week52Low = gPriceData.nse?.yearLowPrice ?? gPriceData.bse?.yearLowPrice ?? yDetail.fiftyTwoWeekLow?.raw ?? null;

        const ratios = {
            'Market Cap': marketCapVal || '—',
            'Current Price': cmp != null ? `₹${cmp.toLocaleString('en-IN')}` : '—',
            '52W High / Low': (week52High != null && week52Low != null) ? `₹${Number(week52High).toLocaleString('en-IN')} / ₹${Number(week52Low).toLocaleString('en-IN')}` : '—',
            'Stock P/E': stockPE != null ? `${stockPE}` : '—',
            'Sector P/E': sectorPE != null ? `${sectorPE}` : '—',
            'Face Value': faceValue !== '—' ? `₹${faceValue}` : '—',
            'EBITDA': ebitdaInr != null ? formatCr(ebitdaInr) : '—',
            'EBITDA Margin': ebitdaMarginPct != null ? `${ebitdaMarginPct}%` : '—',
            'Sales Growth': salesGrowthPct != null ? `${salesGrowthPct >= 0 ? '+' : ''}${salesGrowthPct}%` : '—',
            'Operating Margin': operatingMarginPct != null ? `${operatingMarginPct}%` : '—',
            'Net Margin': netProfitMarginPct != null ? `${netProfitMarginPct}%` : '—',
            'ROE': roePct != null ? `${roePct}%` : '—',
            'P/B Ratio': pbRatio != null ? `${pbRatio}` : '—',
            'Book Value': bookValue != null ? `₹${bookValue}` : '—',
            'EPS (TTM)': epsTTM != null ? `₹${epsTTM}` : '—',
            'Dividend Yield': `${dividendYieldPct ?? 0}%`,
            'Debt to Equity': debtToEquity != null ? `${debtToEquity}` : '—',
            'EV / EBITDA': yStats.enterpriseToEbitda?.raw != null ? `${yStats.enterpriseToEbitda.raw.toFixed(2)}x` : '—',
            'Free Cash Flow': yFin.freeCashflow?.raw != null ? formatCr(yFin.freeCashflow.raw) : '—',
            'Current Ratio': yFin.currentRatio?.raw != null ? `${yFin.currentRatio.raw.toFixed(2)}` : '—',
        };

        // Build Shareholding table (fallback to Yahoo majorHolders if Groww didn't have quarterly breakdown)
        let shareholding = buildShareholdingTable(growwRes?.detail?.shareHoldingPattern);
        if (shareholding.rows.length === 0 && (yHolders.insidersPercentHeld?.raw != null || yHolders.institutionsPercentHeld?.raw != null)) {
            const ins = (yHolders.insidersPercentHeld?.raw || 0) * 100;
            const inst = (yHolders.institutionsPercentHeld?.raw || 0) * 100;
            const pub = Math.max(0, 100 - ins - inst);
            shareholding = {
                headers: ['Category', 'Current'],
                rows: [
                    ['Promoters / Insiders', `${ins.toFixed(2)}%`],
                    ['Institutions (FII + DII)', `${inst.toFixed(2)}%`],
                    ['Public & Others', `${pub.toFixed(2)}%`],
                ],
            };
        }

        // Compute promoter & institutional %, for checkpoints
        const latestShareRowVal = (labelPart) => {
            const r = shareholding.rows.find(row => String(row[0] || '').toLowerCase().includes(labelPart));
            return r ? parseNumeric(r[r.length - 1]) : null;
        };
        const promoterPct = latestShareRowVal('promoter');
        const institutionalPct = (latestShareRowVal('fii') || 0) + (latestShareRowVal('mutual') || 0) + (latestShareRowVal('other dii') || 0) || latestShareRowVal('institution');

        const { pros, cons } = buildInstitutionalCheckpoints({
            stockPE,
            sectorPE,
            roePct,
            debtToEquity,
            ebitdaMarginPct,
            salesGrowthPct,
            freeCashflowInr: yFin.freeCashflow?.raw ?? null,
            promoterPct,
            institutionalPct,
        });

        // Sector peers & relative valuation
        const peers = (growwRes?.detail?.similarAssets?.peerList || []).map(peer => ({
            symbol: peer.companyHeader?.nseScriptCode || peer.companyHeader?.bseScriptCode,
            name: peer.companyHeader?.displayName || peer.companyHeader?.shortName,
            marketCapCr: peer.marketCap != null ? Number(peer.marketCap) : null,
            peRatio: peer.peRatio != null ? Number(peer.peRatio) : null,
            pbRatio: peer.pbRatio != null ? Number(peer.pbRatio) : null,
            yearLow: peer.nseYearLow ?? peer.bseYearLow ?? null,
            yearHigh: peer.nseYearHigh ?? peer.bseYearHigh ?? null,
        })).filter(p => p.symbol);

        const peDiffPct = (stockPE != null && sectorPE != null && sectorPE > 0)
            ? Number((((stockPE - sectorPE) / sectorPE) * 100).toFixed(1))
            : null;

        const sectorName = gHeader.industryName || yProfile.sector || 'Equity';
        const industryName = yProfile.industry || gHeader.industryName || '—';

        const corporateEvents = {
            dividendYield: `${dividendYieldPct ?? 0}%`,
            dividendRate: yDetail.dividendRate?.raw != null ? `₹${yDetail.dividendRate.raw}/sh` : '—',
            payoutRatio: yDetail.payoutRatio?.raw != null ? `${(yDetail.payoutRatio.raw * 100).toFixed(1)}%` : '—',
            exDividendDate: yCal.exDividendDate?.fmt || formatEpochDate(yDetail.exDividendDate?.raw) || '—',
            dividendDate: yCal.dividendDate?.fmt || formatEpochDate(yCal.dividendDate?.raw) || '—',
            nextEarningsDate: (yCal.earnings?.earningsDate || []).map(d => d.fmt).filter(Boolean).join(' – ') || '—',
            lastSplitFactor: yStats.lastSplitFactor || '—',
            lastSplitDate: formatEpochDate(yStats.lastSplitDate?.raw) || yStats.lastSplitDate?.fmt || '—',
            week52High,
            week52Low,
        };

        const companyInfo = {
            symbol: primarySymbol,
            name: displayName,
            isin: gHeader.isin || '—',
            nseCode: nseCode || '—',
            bseCode: bseCode || '—',
            sector: sectorName,
            industry: industryName,
            ceo: gDetails.ceo || yProfile.companyOfficers?.[0]?.name || '—',
            managingDirector: gDetails.managingDirector || '—',
            foundedYear: gDetails.foundedYear || '—',
            employees: yProfile.fullTimeEmployees ? Number(yProfile.fullTimeEmployees).toLocaleString('en-IN') : '—',
            headquarters: gDetails.headquarters || [yProfile.city, yProfile.country].filter(Boolean).join(', ') || '—',
            website: gDetails.websiteUrl || yProfile.website || null,
            fnoEnabled: Boolean(gHeader.isFnoEnabled),
        };

        const fundsInvested = (growwRes?.detail?.fundsInvested || []).slice(0, 6).map(f => ({
            name: f.name,
            investedAumPercent: f.investedAumPercent != null ? Number(f.investedAumPercent.toFixed(2)) : null,
            return1y: f.return1y,
            return3y: f.return3y,
            return5y: f.return5y,
        }));

        const payload = {
            symbol: primarySymbol,
            name: displayName,
            resolvedName: displayName,
            dataSource: 'NSE/BSE Multi-Provider Exchange & Fundamental Feeds (Yahoo Finance + Groww JSON)',
            horizon,
            companyInfo,
            valuation: {
                cmp,
                change: quoteRes?.change ? Number(quoteRes.change) : null,
                percentChange: quoteRes?.percentChange ? Number(quoteRes.percentChange) : null,
                marketCap: marketCapVal,
                stockPE,
                sectorPE,
                peDiffPct,
                faceValue,
                ebitda: ebitdaInr != null ? formatCr(ebitdaInr) : null,
                ebitdaMarginPct,
                salesGrowthPct,
            },
            ratios,
            about: gDetails.businessSummary || yProfile.longBusinessSummary || '',
            pros,
            cons,
            quarterly,
            annual,
            shareholding,
            fundsInvested,
            sectorAnalysis: {
                sector: sectorName,
                industry: industryName,
                stockPE,
                sectorPE,
                peDiffPct,
                peers,
            },
            corporateEvents,
        };

        const apiKey = isLite ? null : process.env.GEMINI_API_KEY;
        payload.aiSummary = apiKey ? await generateAISummary(payload, primarySymbol, apiKey) : null;

        cache.set(isLite ? liteCacheKey : fullCacheKey, { data: payload, timestamp: Date.now() });
        res.json({ success: true, data: payload });
    } catch (err) {
        console.error('Research analyzeStock error:', err.message);
        res.status(500).json({ success: false, message: err.message || 'Failed to analyse stock' });
    }
};
