import { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    SlidersHorizontal, RefreshCw, Search, CandlestickChart, Microscope,
    Rocket, Download, Clock, X, RotateCcw, BookmarkPlus, Sparkles
} from 'lucide-react';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import {
    resolveMarketCacheKey,
    getScreenerCache,
    setScreenerCache,
} from '../../utils/marketOverviewCache';
import { downloadWorkbookXlsx } from '../../utils/excelReport';
import StockLogo from '../../components/common/StockLogo';
import { KpiSkeleton, TableSkeleton } from '../../components/common/Skeleton';
import './StockScreener.css';

const DEFAULT_FILTERS = {
    search: '',
    capTier: 'all',
    sector: 'all',
    dmaRule: 'all',
    range52w: 'all',
    volRule: 'all',
    growthRule: 'all', // 'all' | 'ebitda_gt_pat_yoy' | 'ebitda_gt_pat_qoq' | 'pat_gt_sales_yoy' | 'all_positive_growth' | 'high_growth_15'
    rsiRule: 'all',    // 'all' | 'oversold' | 'bullish' | 'overbought'
    minYoySales: '',
    maxYoySales: '',
    minQoqSales: '',
    maxQoqSales: '',
    minEbitdaGrowth: '',
    minPatGrowth: '',
    minRoe: '',
    minEbitdaMargin: '',
    minPatMargin: '',
    maxDebtEq: '',
    minPrice: '',
    maxPrice: '',
    minChg: '',
    maxChg: '',
    minMcap: '',
    maxMcap: '',
    minPE: '',
    maxPE: '',
    maxPB: '',
    minDivYield: '',
};

const BUILTIN_PRESETS = [
    {
        id: 'all',
        label: 'All NSE Stocks',
        filters: { ...DEFAULT_FILTERS },
        sort: { field: 'marketCapCr', dir: 'desc' },
    },
    {
        id: 'ebitda_gt_pat',
        label: 'EBITDA Gr > Profit Gr',
        filters: { ...DEFAULT_FILTERS, growthRule: 'ebitda_gt_pat_yoy', minEbitdaGrowth: '10' },
        sort: { field: 'ebitdaYoyGrowth', dir: 'desc' },
    },
    {
        id: 'sales_yoy_qoq',
        label: 'YoY & QoQ Sales ≥ 10%',
        filters: { ...DEFAULT_FILTERS, minYoySales: '10', minQoqSales: '10' },
        sort: { field: 'yoySalesGrowth', dir: 'desc' },
    },
    {
        id: 'pat_gt_sales',
        label: 'PAT Gr > Sales Gr',
        filters: { ...DEFAULT_FILTERS, growthRule: 'pat_gt_sales_yoy', minYoySales: '5', minPatGrowth: '15' },
        sort: { field: 'patYoyGrowth', dir: 'desc' },
    },
    {
        id: 'quality_compounders',
        label: 'Quality Compounders (ROE ≥ 15%)',
        filters: { ...DEFAULT_FILTERS, growthRule: 'all_positive_growth', minRoe: '15', maxDebtEq: '0.6' },
        sort: { field: 'roePct', dir: 'desc' },
    },
    {
        id: 'golden_cross',
        label: 'Golden Cross (50 > 200 DMA)',
        filters: { ...DEFAULT_FILTERS, dmaRule: 'golden_cross' },
        sort: { field: 'percentChange', dir: 'desc' },
    },
    {
        id: 'breakout_52h',
        label: 'Near 52W High Breakout',
        filters: { ...DEFAULT_FILTERS, range52w: 'near_52h_5', minChg: '0' },
        sort: { field: 'percentChange', dir: 'desc' },
    },
    {
        id: 'vol_shockers',
        label: 'Volume Shockers (≥ 2x)',
        filters: { ...DEFAULT_FILTERS, volRule: 'spike_2' },
        sort: { field: 'volRatio', dir: 'desc' },
    },
    {
        id: 'value_pe',
        label: 'Value (Low P/E & P/B)',
        filters: { ...DEFAULT_FILTERS, minPE: '1', maxPE: '20', maxPB: '3.5' },
        sort: { field: 'trailingPE', dir: 'asc' },
    },
    {
        id: 'near_52l',
        label: 'Oversold / Near 52W Low',
        filters: { ...DEFAULT_FILTERS, range52w: 'near_52l_15' },
        sort: { field: 'pctFrom52Low', dir: 'asc' },
    },
];

function savedScreensKey(userKey) {
    return `ts_saved_screens_v1_${userKey || 'anon'}`;
}

function readSavedScreens(userKey) {
    try {
        const raw = localStorage.getItem(savedScreensKey(userKey));
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

const FILTER_LABELS = {
    search: (v) => `Search: "${v}"`,
    capTier: (v) => `${v} Cap`,
    sector: (v) => `Sector: ${v}`,
    dmaRule: (v) => ({
        above_50: '> 50 DMA',
        above_200: '> 200 DMA',
        above_both: '> 50 & 200 DMA',
        golden_cross: 'Golden Cross',
        below_200: '< 200 DMA',
    }[v] || v),
    range52w: (v) => ({
        near_52h_5: 'Within 5% of 52W High',
        near_52h_10: 'Within 10% of 52W High',
        near_52l_10: 'Within 10% of 52W Low',
        near_52l_15: 'Within 15% of 52W Low',
        near_52l_20: 'Within 20% of 52W Low',
    }[v] || v),
    volRule: (v) => ({
        spike_1_5: 'Vol ≥ 1.5x Avg',
        spike_2: 'Vol ≥ 2x Avg',
        spike_3: 'Vol ≥ 3x Avg',
        high_1m: 'Vol ≥ 1M',
    }[v] || v),
    growthRule: (v) => ({
        ebitda_gt_pat_yoy: 'EBITDA Gr > Profit Gr (YoY)',
        ebitda_gt_pat_qoq: 'EBITDA Gr > Profit Gr (QoQ)',
        pat_gt_sales_yoy: 'PAT Gr > Sales Gr (YoY)',
        all_positive_growth: 'All Sales & PAT Growth > 0%',
        high_growth_15: 'Sales & PAT Gr ≥ 15%',
    }[v] || v),
    rsiRule: (v) => ({ oversold: 'RSI ≤ 35', bullish: 'RSI 50–70', overbought: 'RSI ≥ 70' }[v] || v),
    minYoySales: (v) => `YoY Sales ≥ ${v}%`,
    maxYoySales: (v) => `YoY Sales ≤ ${v}%`,
    minQoqSales: (v) => `QoQ Sales ≥ ${v}%`,
    maxQoqSales: (v) => `QoQ Sales ≤ ${v}%`,
    minEbitdaGrowth: (v) => `EBITDA Gr ≥ ${v}%`,
    minPatGrowth: (v) => `PAT Gr ≥ ${v}%`,
    minRoe: (v) => `ROE ≥ ${v}%`,
    minEbitdaMargin: (v) => `EBITDA M% ≥ ${v}%`,
    minPatMargin: (v) => `PAT M% ≥ ${v}%`,
    maxDebtEq: (v) => `D/E ≤ ${v}`,
    minPrice: (v) => `CMP ≥ ₹${v}`,
    maxPrice: (v) => `CMP ≤ ₹${v}`,
    minChg: (v) => `Day Chg ≥ ${v}%`,
    maxChg: (v) => `Day Chg ≤ ${v}%`,
    minMcap: (v) => `M.Cap ≥ ₹${v} Cr`,
    maxMcap: (v) => `M.Cap ≤ ₹${v} Cr`,
    minPE: (v) => `P/E ≥ ${v}`,
    maxPE: (v) => `P/E ≤ ${v}`,
    maxPB: (v) => `P/B ≤ ${v}`,
    minDivYield: (v) => `Div Yield ≥ ${v}%`,
};

function fmtPrice(val) {
    if (val == null || isNaN(Number(val))) return '—';
    return `₹${Number(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPctBadge(val) {
    if (val == null || isNaN(Number(val))) return '—';
    const num = Number(val);
    return `${num >= 0 ? '+' : ''}${num.toFixed(1)}%`;
}

function fmtVolume(v) {
    if (!v || isNaN(v) || v <= 0) return '—';
    if (v >= 10_000_000) return `${(v / 10_000_000).toFixed(2)} Cr`;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)} M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(1)} K`;
    return String(Math.round(v));
}

function fmtMcap(cr) {
    if (!cr || cr <= 0) return '—';
    if (cr >= 100000) return `₹${(cr / 100000).toFixed(2)} L Cr`;
    return `₹${Number(cr).toLocaleString('en-IN')} Cr`;
}

function fmtStamp(ts) {
    if (!ts) return 'Not loaded yet';
    try {
        return new Date(ts).toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true,
            timeZone: 'Asia/Kolkata',
        }) + ' IST';
    } catch {
        return '—';
    }
}

function compute52Pos(price, low, high) {
    if (!price || !low || !high || high <= low) return 50;
    return Math.max(0, Math.min(100, ((price - low) / (high - low)) * 100));
}

export default function StockScreener() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const userKey = resolveMarketCacheKey(user);

    const initialCache = getScreenerCache(userKey);
    const [payload, setPayload] = useState(() => initialCache?.data ?? null);
    const [lastReloadedAt, setLastReloadedAt] = useState(() => initialCache?.reloadedAt ?? null);
    const [loading, setLoading] = useState(() => !initialCache?.data);
    const [reloading, setReloading] = useState(false);
    const [error, setError] = useState('');

    const [activePresetId, setActivePresetId] = useState('all');
    const [filters, setFilters] = useState({ ...DEFAULT_FILTERS });
    const [sortConfig, setSortConfig] = useState({ field: 'marketCapCr', dir: 'desc' });
    const [showAdvanced, setShowAdvanced] = useState(true);
    const [visibleLimit, setVisibleLimit] = useState(60);

    const [savedScreens, setSavedScreens] = useState(() => readSavedScreens(userKey));
    const [savingPrompt, setSavingPrompt] = useState(false);
    const [newScreenName, setNewScreenName] = useState('');

    useEffect(() => {
        setSavedScreens(readSavedScreens(userKey));
    }, [userKey]);

    const fetchUniverse = useCallback(async ({ force = false } = {}) => {
        if (force) setReloading(true);
        else setLoading(true);
        setError('');
        try {
            const url = force ? '/screener/stocks?force=1' : '/screener/stocks';
            const { data } = await api.get(url);
            if (data?.success && data.data) {
                const nowTs = Date.now();
                setPayload(data.data);
                setLastReloadedAt(nowTs);
                setScreenerCache(userKey, data.data, nowTs);
            } else {
                setError('Unable to load NSE screener stocks right now.');
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to load stock screener.');
        } finally {
            setLoading(false);
            setReloading(false);
        }
    }, [userKey]);

    useEffect(() => {
        const cached = getScreenerCache(userKey);
        if (cached?.data) {
            setPayload(cached.data);
            setLastReloadedAt(cached.reloadedAt);
            setLoading(false);
            return;
        }
        fetchUniverse({ force: false });
    }, [userKey, fetchUniverse]);

    const updateFilter = (key, value) => {
        setActivePresetId('custom');
        setVisibleLimit(60);
        setFilters(prev => ({ ...prev, [key]: value }));
    };

    const applyPreset = (preset) => {
        setActivePresetId(preset.id);
        setFilters({ ...DEFAULT_FILTERS, ...preset.filters });
        if (preset.sort) setSortConfig(preset.sort);
        setVisibleLimit(60);
    };

    const handleReset = () => {
        setActivePresetId('all');
        setFilters({ ...DEFAULT_FILTERS });
        setSortConfig({ field: 'marketCapCr', dir: 'desc' });
        setVisibleLimit(60);
    };

    const handleSaveCustomScreen = (e) => {
        e.preventDefault();
        const name = newScreenName.trim();
        if (!name) return;
        const entry = {
            id: `usr_${Date.now()}`,
            label: name,
            filters: { ...filters },
            sort: { ...sortConfig },
        };
        const updated = [entry, ...savedScreens.filter(s => s.label.toLowerCase() !== name.toLowerCase())].slice(0, 12);
        setSavedScreens(updated);
        try { localStorage.setItem(savedScreensKey(userKey), JSON.stringify(updated)); } catch { /* ignore */ }
        setActivePresetId(entry.id);
        setNewScreenName('');
        setSavingPrompt(false);
    };

    const handleDeleteSavedScreen = (e, id) => {
        e.stopPropagation();
        const updated = savedScreens.filter(s => s.id !== id);
        setSavedScreens(updated);
        try { localStorage.setItem(savedScreensKey(userKey), JSON.stringify(updated)); } catch { /* ignore */ }
        if (activePresetId === id) setActivePresetId('custom');
    };

    const allStocks = useMemo(() => payload?.stocks || [], [payload]);
    const sectorOptions = useMemo(() => payload?.sectors || [], [payload]);

    const filteredStocks = useMemo(() => {
        const q = filters.search.trim().toLowerCase();
        const optNum = (v) => (v !== '' && v != null && !isNaN(Number(v)) ? Number(v) : null);

        const minYoyS = optNum(filters.minYoySales);
        const maxYoyS = optNum(filters.maxYoySales);
        const minQoqS = optNum(filters.minQoqSales);
        const maxQoqS = optNum(filters.maxQoqSales);
        const minEbitdaG = optNum(filters.minEbitdaGrowth);
        const minPatG = optNum(filters.minPatGrowth);
        const minRoe = optNum(filters.minRoe);
        const minEbitdaM = optNum(filters.minEbitdaMargin);
        const minPatM = optNum(filters.minPatMargin);
        const maxDe = optNum(filters.maxDebtEq);

        const minP = optNum(filters.minPrice);
        const maxP = optNum(filters.maxPrice);
        const minC = optNum(filters.minChg);
        const maxC = optNum(filters.maxChg);
        const minM = optNum(filters.minMcap);
        const maxM = optNum(filters.maxMcap);
        const minPe = optNum(filters.minPE);
        const maxPe = optNum(filters.maxPE);
        const maxPb = optNum(filters.maxPB);
        const minDiv = optNum(filters.minDivYield);

        const matching = allStocks.filter(s => {
            if (q && !s.symbol.toLowerCase().includes(q) && !String(s.name || '').toLowerCase().includes(q)) return false;
            if (filters.capTier !== 'all' && s.capTier !== filters.capTier) return false;
            if (filters.sector !== 'all' && s.sector !== filters.sector) return false;

            // Comparative Fundamental & Growth Rules
            if (filters.growthRule === 'ebitda_gt_pat_yoy') {
                if (s.ebitdaYoyGrowth == null || s.patYoyGrowth == null || s.ebitdaYoyGrowth <= s.patYoyGrowth) return false;
            } else if (filters.growthRule === 'ebitda_gt_pat_qoq') {
                if (s.ebitdaQoqGrowth == null || s.patQoqGrowth == null || s.ebitdaQoqGrowth <= s.patQoqGrowth) return false;
            } else if (filters.growthRule === 'pat_gt_sales_yoy') {
                if (s.patYoyGrowth == null || s.yoySalesGrowth == null || s.patYoyGrowth <= s.yoySalesGrowth) return false;
            } else if (filters.growthRule === 'all_positive_growth') {
                if (!(s.yoySalesGrowth > 0 && s.qoqSalesGrowth > 0 && s.patYoyGrowth > 0)) return false;
            } else if (filters.growthRule === 'high_growth_15') {
                if (!(s.yoySalesGrowth >= 15 && s.patYoyGrowth >= 15)) return false;
            }

            // Explicit Growth & Profitability Thresholds
            if (minYoyS != null && (s.yoySalesGrowth == null || s.yoySalesGrowth < minYoyS)) return false;
            if (maxYoyS != null && (s.yoySalesGrowth == null || s.yoySalesGrowth > maxYoyS)) return false;
            if (minQoqS != null && (s.qoqSalesGrowth == null || s.qoqSalesGrowth < minQoqS)) return false;
            if (maxQoqS != null && (s.qoqSalesGrowth == null || s.qoqSalesGrowth > maxQoqS)) return false;
            if (minEbitdaG != null && (s.ebitdaYoyGrowth == null || s.ebitdaYoyGrowth < minEbitdaG)) return false;
            if (minPatG != null && (s.patYoyGrowth == null || s.patYoyGrowth < minPatG)) return false;
            if (minRoe != null && (s.roePct == null || s.roePct < minRoe)) return false;
            if (minEbitdaM != null && (s.ebitdaMarginPct == null || s.ebitdaMarginPct < minEbitdaM)) return false;
            if (minPatM != null && (s.patMarginPct == null || s.patMarginPct < minPatM)) return false;
            if (maxDe != null && (s.debtToEquity == null || s.debtToEquity > maxDe)) return false;

            // Technicals (Moving Averages, RSI, 52W, Volume)
            if (filters.dmaRule === 'above_50' && !(s.ma50 && s.price > s.ma50)) return false;
            if (filters.dmaRule === 'above_200' && !(s.ma200 && s.price > s.ma200)) return false;
            if (filters.dmaRule === 'above_both' && !(s.ma50 && s.ma200 && s.price > s.ma50 && s.price > s.ma200)) return false;
            if (filters.dmaRule === 'golden_cross' && !(s.ma50 && s.ma200 && s.ma50 > s.ma200 && s.price > s.ma50)) return false;
            if (filters.dmaRule === 'below_200' && !(s.ma200 && s.price < s.ma200)) return false;

            if (filters.rsiRule === 'oversold' && !(s.rsi14 != null && s.rsi14 <= 35)) return false;
            if (filters.rsiRule === 'bullish' && !(s.rsi14 != null && s.rsi14 >= 50 && s.rsi14 <= 70)) return false;
            if (filters.rsiRule === 'overbought' && !(s.rsi14 != null && s.rsi14 >= 70)) return false;

            if (filters.range52w === 'near_52h_5' && !(s.pctFrom52High != null && s.pctFrom52High >= -5)) return false;
            if (filters.range52w === 'near_52h_10' && !(s.pctFrom52High != null && s.pctFrom52High >= -10)) return false;
            if (filters.range52w === 'near_52l_10' && !(s.pctFrom52Low != null && s.pctFrom52Low <= 10)) return false;
            if (filters.range52w === 'near_52l_15' && !(s.pctFrom52Low != null && s.pctFrom52Low <= 15)) return false;
            if (filters.range52w === 'near_52l_20' && !(s.pctFrom52Low != null && s.pctFrom52Low <= 20)) return false;

            if (filters.volRule === 'spike_1_5' && !(s.volRatio != null && s.volRatio >= 1.5)) return false;
            if (filters.volRule === 'spike_2' && !(s.volRatio != null && s.volRatio >= 2)) return false;
            if (filters.volRule === 'spike_3' && !(s.volRatio != null && s.volRatio >= 3)) return false;
            if (filters.volRule === 'high_1m' && !(s.volume >= 1_000_000)) return false;

            // Price, Valuation & Market Cap
            if (minP != null && s.price < minP) return false;
            if (maxP != null && s.price > maxP) return false;
            if (minC != null && s.percentChange < minC) return false;
            if (maxC != null && s.percentChange > maxC) return false;
            if (minM != null && s.marketCapCr < minM) return false;
            if (maxM != null && s.marketCapCr > maxM) return false;
            if (minPe != null && (s.trailingPE == null || s.trailingPE < minPe)) return false;
            if (maxPe != null && (s.trailingPE == null || s.trailingPE <= 0 || s.trailingPE > maxPe)) return false;
            if (maxPb != null && (s.priceToBook == null || s.priceToBook <= 0 || s.priceToBook > maxPb)) return false;
            if (minDiv != null && (s.dividendYieldPct == null || s.dividendYieldPct < minDiv)) return false;

            return true;
        });

        const { field, dir } = sortConfig;
        return [...matching].sort((a, b) => {
            const av = a[field];
            const bv = b[field];
            if (av == null && bv == null) return 0;
            if (av == null) return 1;
            if (bv == null) return -1;
            if (typeof av === 'string' && typeof bv === 'string') {
                return dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
            }
            return dir === 'asc' ? Number(av) - Number(bv) : Number(bv) - Number(av);
        });
    }, [allStocks, filters, sortConfig]);

    const handleSort = (field) => {
        setSortConfig(prev => {
            if (prev.field === field) return { field, dir: prev.dir === 'desc' ? 'asc' : 'desc' };
            return { field, dir: field === 'symbol' || field === 'sector' || field === 'trailingPE' ? 'asc' : 'desc' };
        });
    };

    const activeFilterEntries = useMemo(() => {
        const list = [];
        Object.entries(filters).forEach(([k, v]) => {
            if (v !== DEFAULT_FILTERS[k] && String(v).trim() !== '') {
                const labelFn = FILTER_LABELS[k];
                list.push({ key: k, label: labelFn ? labelFn(v) : `${k}: ${v}` });
            }
        });
        return list;
    }, [filters]);

    const activeFilterCount = activeFilterEntries.length;

    const handleExportExcel = () => {
        if (filteredStocks.length === 0) return;
        const columns = [
            { header: '#', width: 6 },
            { header: 'Symbol', width: 15 },
            { header: 'Company', width: 28 },
            { header: 'Sector', width: 20 },
            { header: 'Cap Tier', width: 10 },
            { header: 'CMP ₹', width: 13 },
            { header: 'Chg %', width: 11 },
            { header: 'Market Cap Cr', width: 16 },
            { header: 'YoY Sales Gr %', width: 15 },
            { header: 'QoQ Sales Gr %', width: 15 },
            { header: 'EBITDA Gr YoY %', width: 16 },
            { header: 'PAT Gr YoY %', width: 14 },
            { header: 'EBITDA Margin %', width: 15 },
            { header: 'PAT Margin %', width: 13 },
            { header: 'ROE %', width: 11 },
            { header: 'Debt/Eq', width: 10 },
            { header: 'P/E', width: 10 },
            { header: 'P/B', width: 10 },
            { header: '50 DMA ₹', width: 13 },
            { header: '200 DMA ₹', width: 13 },
            { header: 'RSI (14)', width: 10 },
            { header: '52W Low ₹', width: 13 },
            { header: '52W High ₹', width: 13 },
            { header: '1Y Return %', width: 13 },
            { header: 'Volume', width: 14 },
        ];
        const rows = filteredStocks.map((s, idx) => [
            { v: idx + 1, type: 'int' },
            { v: s.symbol, type: 'text', tone: 'bold' },
            s.name,
            s.sector || '—',
            s.capTier,
            { v: s.price, type: 'currency' },
            { v: s.percentChange, type: 'percent', tone: 'signed' },
            { v: s.marketCapCr, type: 'int' },
            s.yoySalesGrowth != null ? { v: s.yoySalesGrowth, type: 'percent', tone: 'signed' } : '—',
            s.qoqSalesGrowth != null ? { v: s.qoqSalesGrowth, type: 'percent', tone: 'signed' } : '—',
            s.ebitdaYoyGrowth != null ? { v: s.ebitdaYoyGrowth, type: 'percent', tone: 'signed' } : '—',
            s.patYoyGrowth != null ? { v: s.patYoyGrowth, type: 'percent', tone: 'signed' } : '—',
            s.ebitdaMarginPct != null ? { v: s.ebitdaMarginPct, type: 'percent' } : '—',
            s.patMarginPct != null ? { v: s.patMarginPct, type: 'percent' } : '—',
            s.roePct != null ? { v: s.roePct, type: 'percent' } : '—',
            s.debtToEquity ?? '—',
            s.trailingPE ?? '—',
            s.priceToBook ?? '—',
            s.ma50 != null ? { v: s.ma50, type: 'currency' } : '—',
            s.ma200 != null ? { v: s.ma200, type: 'currency' } : '—',
            s.rsi14 ?? '—',
            s.low52 != null ? { v: s.low52, type: 'currency' } : '—',
            s.high52 != null ? { v: s.high52, type: 'currency' } : '—',
            s.yearChangePct != null ? { v: s.yearChangePct, type: 'percent', tone: 'signed' } : '—',
            { v: s.volume, type: 'int' },
        ]);
        const dateTag = new Date().toISOString().slice(0, 10);
        downloadWorkbookXlsx(`TradeSphere_Screener_${dateTag}.xlsx`, [
            { name: 'Screened Stocks', columns, rows },
        ]);
    };

    const visibleRows = filteredStocks.slice(0, visibleLimit);

    return (
        <div className="page stock-screener-page">
            {/* Header + Reload + Export */}
            <header className="scr-header">
                <div>
                    <h1 className="scr-title">
                        <SlidersHorizontal size={23} className="text-gold" />
                        Stock Screener
                        {payload?.totalCount > 0 && (
                            <span className="scr-universe-pill">{payload.totalCount} NSE Stocks</span>
                        )}
                    </h1>
                    <p className="scr-subtitle">
                        Screen NSE equities by YoY &amp; QoQ Sales Growth, EBITDA vs Profit Growth, Margins, ROE, Valuation, 50/200 DMA, RSI &amp; 52W levels.
                    </p>
                </div>

                <div className="scr-header__actions">
                    <div className="scr-reload-meta" title="Cached in this session until you click Reload">
                        <Clock size={13} />
                        <span>Last reloaded: <strong>{fmtStamp(lastReloadedAt)}</strong></span>
                    </div>
                    {filteredStocks.length > 0 && (
                        <button
                            type="button"
                            className="scr-export-btn"
                            onClick={handleExportExcel}
                            title="Export matching stocks to Excel (.xlsx)"
                        >
                            <Download size={14} /> <span>Export ({filteredStocks.length})</span>
                        </button>
                    )}
                    <button
                        type="button"
                        className="scr-reload-btn"
                        onClick={() => fetchUniverse({ force: true })}
                        disabled={loading || reloading}
                    >
                        <RefreshCw size={14} className={reloading || loading ? 'ts-spin' : ''} />
                        <span>{reloading ? 'Reloading...' : 'Reload'}</span>
                    </button>
                </div>
            </header>

            {error && (
                <div className="alert alert--error" style={{ marginBottom: '1rem' }}>
                    {error}
                </div>
            )}

            {loading ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <KpiSkeleton count={3} />
                    <TableSkeleton rows={8} cols={7} />
                </div>
            ) : (
                <>
                    {/* Built-in & User Saved Screener Presets */}
                    <section className="scr-presets-wrap">
                        <div className="scr-presets-row">
                            <span className="scr-presets-label"><Sparkles size={13} /> Scans:</span>
                            {BUILTIN_PRESETS.map(p => (
                                <button
                                    key={p.id}
                                    type="button"
                                    className={`scr-preset-chip ${activePresetId === p.id ? 'active' : ''}`}
                                    onClick={() => applyPreset(p)}
                                >
                                    {p.label}
                                </button>
                            ))}
                            {savedScreens.map(s => (
                                <button
                                    key={s.id}
                                    type="button"
                                    className={`scr-preset-chip is-saved ${activePresetId === s.id ? 'active' : ''}`}
                                    onClick={() => applyPreset(s)}
                                >
                                    <span>★ {s.label}</span>
                                    <span
                                        className="scr-preset-del"
                                        onClick={(e) => handleDeleteSavedScreen(e, s.id)}
                                        title="Delete saved screen"
                                    >
                                        <X size={11} />
                                    </span>
                                </button>
                            ))}
                        </div>
                    </section>

                    {/* Multi-Criteria Filter Builder Panel */}
                    <section className="scr-filter-card">
                        <div className="scr-filter-top">
                            <div className="scr-search-box">
                                <Search size={14} />
                                <input
                                    type="text"
                                    placeholder="Search symbol or company (e.g. HDFCBANK, TRENT, KPITTECH)..."
                                    value={filters.search}
                                    onChange={(e) => updateFilter('search', e.target.value)}
                                />
                                {filters.search && (
                                    <button type="button" onClick={() => updateFilter('search', '')} aria-label="Clear search">
                                        <X size={13} />
                                    </button>
                                )}
                            </div>

                            <div className="scr-filter-top-btns">
                                <button
                                    type="button"
                                    className="scr-toggle-adv-btn"
                                    onClick={() => setShowAdvanced(p => !p)}
                                >
                                    <SlidersHorizontal size={13} />
                                    <span>{showAdvanced ? 'Hide Filters' : 'More Filters'}</span>
                                    {activeFilterCount > 0 && <span className="scr-count-dot">{activeFilterCount}</span>}
                                </button>

                                {activeFilterCount > 0 && !savingPrompt && (
                                    <button
                                        type="button"
                                        className="scr-save-btn"
                                        onClick={() => setSavingPrompt(true)}
                                        title="Save current filter rules as a reusable preset"
                                    >
                                        <BookmarkPlus size={13} /> <span>Save Screen</span>
                                    </button>
                                )}

                                {activeFilterCount > 0 && (
                                    <button type="button" className="scr-reset-btn" onClick={handleReset}>
                                        <RotateCcw size={13} /> <span>Reset</span>
                                    </button>
                                )}
                            </div>
                        </div>

                        {savingPrompt && (
                            <form className="scr-save-form" onSubmit={handleSaveCustomScreen}>
                                <input
                                    type="text"
                                    placeholder="Name this screen (e.g. High EBITDA & Sales Growth)..."
                                    value={newScreenName}
                                    onChange={(e) => setNewScreenName(e.target.value)}
                                    autoFocus
                                />
                                <button type="submit" className="btn btn--primary btn--small" disabled={!newScreenName.trim()}>
                                    Save
                                </button>
                                <button type="button" className="scr-reset-btn" onClick={() => setSavingPrompt(false)}>
                                    Cancel
                                </button>
                            </form>
                        )}

                        {showAdvanced && (
                            <div className="scr-filter-grid">
                                {/* Fundamental Growth & Comparative Rules */}
                                <div className="scr-field">
                                    <label>Growth Comparison Rule</label>
                                    <select value={filters.growthRule} onChange={(e) => updateFilter('growthRule', e.target.value)}>
                                        <option value="all">Any Growth Profile</option>
                                        <option value="ebitda_gt_pat_yoy">EBITDA Growth &gt; Profit Growth (YoY)</option>
                                        <option value="ebitda_gt_pat_qoq">EBITDA Growth &gt; Profit Growth (QoQ)</option>
                                        <option value="pat_gt_sales_yoy">Profit Growth &gt; Sales Growth (YoY)</option>
                                        <option value="all_positive_growth">YoY + QoQ Sales &amp; PAT All Positive</option>
                                        <option value="high_growth_15">High Growth (Sales ≥ 15% &amp; PAT ≥ 15%)</option>
                                    </select>
                                </div>

                                <div className="scr-field">
                                    <label>YoY Sales Growth % (Min – Max)</label>
                                    <div className="scr-range-pair">
                                        <input type="number" step="1" placeholder="Min %" value={filters.minYoySales} onChange={(e) => updateFilter('minYoySales', e.target.value)} />
                                        <input type="number" step="1" placeholder="Max %" value={filters.maxYoySales} onChange={(e) => updateFilter('maxYoySales', e.target.value)} />
                                    </div>
                                </div>

                                <div className="scr-field">
                                    <label>QoQ Sales Growth % (Min – Max)</label>
                                    <div className="scr-range-pair">
                                        <input type="number" step="1" placeholder="Min %" value={filters.minQoqSales} onChange={(e) => updateFilter('minQoqSales', e.target.value)} />
                                        <input type="number" step="1" placeholder="Max %" value={filters.maxQoqSales} onChange={(e) => updateFilter('maxQoqSales', e.target.value)} />
                                    </div>
                                </div>

                                <div className="scr-field">
                                    <label>Min EBITDA &amp; PAT Gr YoY %</label>
                                    <div className="scr-range-pair">
                                        <input type="number" step="1" placeholder="EBITDA ≥%" value={filters.minEbitdaGrowth} onChange={(e) => updateFilter('minEbitdaGrowth', e.target.value)} />
                                        <input type="number" step="1" placeholder="PAT ≥%" value={filters.minPatGrowth} onChange={(e) => updateFilter('minPatGrowth', e.target.value)} />
                                    </div>
                                </div>

                                <div className="scr-field">
                                    <label>Min EBITDA &amp; PAT Margin %</label>
                                    <div className="scr-range-pair">
                                        <input type="number" step="1" placeholder="EBITDA M%" value={filters.minEbitdaMargin} onChange={(e) => updateFilter('minEbitdaMargin', e.target.value)} />
                                        <input type="number" step="1" placeholder="PAT M%" value={filters.minPatMargin} onChange={(e) => updateFilter('minPatMargin', e.target.value)} />
                                    </div>
                                </div>

                                <div className="scr-field">
                                    <label>Min ROE % &amp; Max Debt/Eq</label>
                                    <div className="scr-range-pair">
                                        <input type="number" step="1" placeholder="ROE ≥%" value={filters.minRoe} onChange={(e) => updateFilter('minRoe', e.target.value)} />
                                        <input type="number" step="0.1" placeholder="Max D/E" value={filters.maxDebtEq} onChange={(e) => updateFilter('maxDebtEq', e.target.value)} />
                                    </div>
                                </div>

                                {/* Categorical & Technical Filters */}
                                <div className="scr-field">
                                    <label>Market Cap Tier</label>
                                    <select value={filters.capTier} onChange={(e) => updateFilter('capTier', e.target.value)}>
                                        <option value="all">All Caps</option>
                                        <option value="Large">Large Cap (≥₹20k Cr)</option>
                                        <option value="Mid">Mid Cap (₹5k–20k Cr)</option>
                                        <option value="Small">Small Cap (&lt;₹5k Cr)</option>
                                    </select>
                                </div>

                                <div className="scr-field">
                                    <label>Sector</label>
                                    <select value={filters.sector} onChange={(e) => updateFilter('sector', e.target.value)}>
                                        <option value="all">All Sectors</option>
                                        {sectorOptions.map(sec => (
                                            <option key={sec} value={sec}>{sec}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="scr-field">
                                    <label>Moving Averages (DMA)</label>
                                    <select value={filters.dmaRule} onChange={(e) => updateFilter('dmaRule', e.target.value)}>
                                        <option value="all">Any Trend</option>
                                        <option value="above_50">Price &gt; 50 DMA</option>
                                        <option value="above_200">Price &gt; 200 DMA</option>
                                        <option value="above_both">Above 50 &amp; 200 DMA</option>
                                        <option value="golden_cross">Golden Cross (50 &gt; 200 DMA)</option>
                                        <option value="below_200">Below 200 DMA</option>
                                    </select>
                                </div>

                                <div className="scr-field">
                                    <label>RSI (14) &amp; Volume</label>
                                    <div className="scr-range-pair">
                                        <select value={filters.rsiRule} onChange={(e) => updateFilter('rsiRule', e.target.value)} aria-label="RSI filter">
                                            <option value="all">Any RSI</option>
                                            <option value="oversold">RSI ≤ 35</option>
                                            <option value="bullish">RSI 50–70</option>
                                            <option value="overbought">RSI ≥ 70</option>
                                        </select>
                                        <select value={filters.volRule} onChange={(e) => updateFilter('volRule', e.target.value)} aria-label="Volume filter">
                                            <option value="all">Any Vol</option>
                                            <option value="spike_1_5">≥ 1.5x Vol</option>
                                            <option value="spike_2">≥ 2x Vol</option>
                                            <option value="spike_3">≥ 3x Vol</option>
                                            <option value="high_1m">≥ 1M Vol</option>
                                        </select>
                                    </div>
                                </div>

                                <div className="scr-field">
                                    <label>52-Week Level</label>
                                    <select value={filters.range52w} onChange={(e) => updateFilter('range52w', e.target.value)}>
                                        <option value="all">Any 52W Level</option>
                                        <option value="near_52h_5">Within 5% of 52W High</option>
                                        <option value="near_52h_10">Within 10% of 52W High</option>
                                        <option value="near_52l_10">Within 10% of 52W Low</option>
                                        <option value="near_52l_15">Within 15% of 52W Low</option>
                                        <option value="near_52l_20">Within 20% of 52W Low</option>
                                    </select>
                                </div>

                                {/* Price & Valuation */}
                                <div className="scr-field">
                                    <label>Price ₹ (Min – Max)</label>
                                    <div className="scr-range-pair">
                                        <input type="number" placeholder="Min" value={filters.minPrice} onChange={(e) => updateFilter('minPrice', e.target.value)} />
                                        <input type="number" placeholder="Max" value={filters.maxPrice} onChange={(e) => updateFilter('maxPrice', e.target.value)} />
                                    </div>
                                </div>

                                <div className="scr-field">
                                    <label>Day Chg % (Min – Max)</label>
                                    <div className="scr-range-pair">
                                        <input type="number" step="0.5" placeholder="Min %" value={filters.minChg} onChange={(e) => updateFilter('minChg', e.target.value)} />
                                        <input type="number" step="0.5" placeholder="Max %" value={filters.maxChg} onChange={(e) => updateFilter('maxChg', e.target.value)} />
                                    </div>
                                </div>

                                <div className="scr-field">
                                    <label>M.Cap ₹ Cr (Min – Max)</label>
                                    <div className="scr-range-pair">
                                        <input type="number" placeholder="Min Cr" value={filters.minMcap} onChange={(e) => updateFilter('minMcap', e.target.value)} />
                                        <input type="number" placeholder="Max Cr" value={filters.maxMcap} onChange={(e) => updateFilter('maxMcap', e.target.value)} />
                                    </div>
                                </div>

                                <div className="scr-field">
                                    <label>P/E Ratio (Min – Max)</label>
                                    <div className="scr-range-pair">
                                        <input type="number" placeholder="Min" value={filters.minPE} onChange={(e) => updateFilter('minPE', e.target.value)} />
                                        <input type="number" placeholder="Max" value={filters.maxPE} onChange={(e) => updateFilter('maxPE', e.target.value)} />
                                    </div>
                                </div>

                                <div className="scr-field">
                                    <label>Max P/B &amp; Min Yield %</label>
                                    <div className="scr-range-pair">
                                        <input type="number" step="0.5" placeholder="Max P/B" value={filters.maxPB} onChange={(e) => updateFilter('maxPB', e.target.value)} />
                                        <input type="number" step="0.5" placeholder="Min Div%" value={filters.minDivYield} onChange={(e) => updateFilter('minDivYield', e.target.value)} />
                                    </div>
                                </div>
                            </div>
                        )}

                        {activeFilterEntries.length > 0 && (
                            <div className="scr-active-chips">
                                <span className="scr-active-label">Active Filters:</span>
                                {activeFilterEntries.map(item => (
                                    <button
                                        key={item.key}
                                        type="button"
                                        className="scr-active-pill"
                                        onClick={() => updateFilter(item.key, DEFAULT_FILTERS[item.key])}
                                        title={`Remove filter: ${item.label}`}
                                    >
                                        <span>{item.label}</span>
                                        <X size={11} />
                                    </button>
                                ))}
                            </div>
                        )}
                    </section>

                    {/* Screener Results Table */}
                    <section className="scr-results-card">
                        <div className="scr-results-head">
                            <span>
                                Matching Stocks: <strong>{filteredStocks.length}</strong> of {allStocks.length}
                            </span>
                            <span style={{ fontSize: '0.73rem', color: 'var(--color-text-dim)' }}>
                                Click any column header to sort · Scroll horizontally for Growth, Margins, ROE &amp; DMA
                            </span>
                        </div>

                        <div className="scr-table-wrap">
                            <table className="scr-table">
                                <thead>
                                    <tr>
                                        <th onClick={() => handleSort('symbol')} className="is-sortable">Stock</th>
                                        <th onClick={() => handleSort('sector')} className="is-sortable">Sector</th>
                                        <th>Cap</th>
                                        <th onClick={() => handleSort('price')} className="is-sortable is-num">CMP ₹</th>
                                        <th onClick={() => handleSort('percentChange')} className="is-sortable is-num">Chg %</th>
                                        <th onClick={() => handleSort('marketCapCr')} className="is-sortable is-num">M.Cap</th>
                                        <th onClick={() => handleSort('yoySalesGrowth')} className="is-sortable is-num">YoY Sales</th>
                                        <th onClick={() => handleSort('qoqSalesGrowth')} className="is-sortable is-num">QoQ Sales</th>
                                        <th onClick={() => handleSort('ebitdaYoyGrowth')} className="is-sortable is-num">EBITDA Gr</th>
                                        <th onClick={() => handleSort('patYoyGrowth')} className="is-sortable is-num">PAT Gr</th>
                                        <th onClick={() => handleSort('ebitdaMarginPct')} className="is-sortable is-num">EBITDA M%</th>
                                        <th onClick={() => handleSort('roePct')} className="is-sortable is-num">ROE %</th>
                                        <th onClick={() => handleSort('trailingPE')} className="is-sortable is-num">P/E</th>
                                        <th onClick={() => handleSort('pctAboveMa200')} className="is-sortable">DMA</th>
                                        <th onClick={() => handleSort('rsi14')} className="is-sortable is-num">RSI</th>
                                        <th onClick={() => handleSort('pctFrom52High')} className="is-sortable">52W Range</th>
                                        <th onClick={() => handleSort('volume')} className="is-sortable is-num">Volume</th>
                                        <th className="is-num">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {visibleRows.length === 0 ? (
                                        <tr>
                                            <td colSpan={18} className="scr-empty">
                                                No NSE stocks match all active filters. Try widening growth, P/E, DMA, or Market Cap limits.
                                            </td>
                                        </tr>
                                    ) : visibleRows.map(s => {
                                        const pos52 = compute52Pos(s.price, s.low52, s.high52);
                                        const above50 = Boolean(s.ma50 && s.price > s.ma50);
                                        const above200 = Boolean(s.ma200 && s.price > s.ma200);
                                        return (
                                            <tr key={s.symbol}>
                                                <td>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                        <StockLogo symbol={s.symbol} size={24} />
                                                        <div style={{ minWidth: 0 }}>
                                                            <div className="scr-sym">{s.symbol}</div>
                                                            <div className="scr-name" title={s.name}>{s.name}</div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td>
                                                    <span className="scr-sector-tag">{s.sector || 'Equity'}</span>
                                                </td>
                                                <td>
                                                    <span className={`scr-cap-chip is-${s.capTier.toLowerCase()}`}>{s.capTier}</span>
                                                </td>
                                                <td className="is-num" style={{ fontWeight: 700 }}>{fmtPrice(s.price)}</td>
                                                <td className="is-num">
                                                    <span className={`scr-pct-pill ${s.percentChange >= 0 ? 'is-up' : 'is-down'}`}>
                                                        {s.percentChange >= 0 ? '+' : ''}{s.percentChange.toFixed(2)}%
                                                    </span>
                                                </td>
                                                <td className="is-num">{fmtMcap(s.marketCapCr)}</td>
                                                <td className="is-num" style={{ fontWeight: 600, color: s.yoySalesGrowth == null ? 'var(--color-text-dim)' : (s.yoySalesGrowth >= 0 ? '#10b981' : '#ef4444') }}>
                                                    {fmtPctBadge(s.yoySalesGrowth)}
                                                </td>
                                                <td className="is-num" style={{ fontWeight: 600, color: s.qoqSalesGrowth == null ? 'var(--color-text-dim)' : (s.qoqSalesGrowth >= 0 ? '#10b981' : '#ef4444') }}>
                                                    {fmtPctBadge(s.qoqSalesGrowth)}
                                                </td>
                                                <td className="is-num" style={{ fontWeight: 600, color: s.ebitdaYoyGrowth == null ? 'var(--color-text-dim)' : (s.ebitdaYoyGrowth >= 0 ? '#10b981' : '#ef4444') }}>
                                                    {fmtPctBadge(s.ebitdaYoyGrowth)}
                                                </td>
                                                <td className="is-num" style={{ fontWeight: 600, color: s.patYoyGrowth == null ? 'var(--color-text-dim)' : (s.patYoyGrowth >= 0 ? '#10b981' : '#ef4444') }}>
                                                    {fmtPctBadge(s.patYoyGrowth)}
                                                </td>
                                                <td className="is-num">{s.ebitdaMarginPct != null ? `${s.ebitdaMarginPct.toFixed(1)}%` : '—'}</td>
                                                <td className="is-num" style={{ fontWeight: 600 }}>{s.roePct != null ? `${s.roePct.toFixed(1)}%` : '—'}</td>
                                                <td className="is-num">{s.trailingPE != null ? `${s.trailingPE}` : '—'}</td>
                                                <td>
                                                    <div className="scr-dma-badges">
                                                        {s.ma50 && (
                                                            <span className={`scr-dma-chip ${above50 ? 'is-above' : 'is-below'}`} title={`50 DMA: ${fmtPrice(s.ma50)}`}>
                                                                {above50 ? '>' : '<'}50D
                                                            </span>
                                                        )}
                                                        {s.ma200 && (
                                                            <span className={`scr-dma-chip ${above200 ? 'is-above' : 'is-below'}`} title={`200 DMA: ${fmtPrice(s.ma200)}`}>
                                                                {above200 ? '>' : '<'}200D
                                                            </span>
                                                        )}
                                                        {!s.ma50 && !s.ma200 && '—'}
                                                    </div>
                                                </td>
                                                <td className="is-num" style={{ fontWeight: 600, color: s.rsi14 == null ? 'var(--color-text-dim)' : (s.rsi14 >= 70 ? '#ef4444' : s.rsi14 <= 35 ? '#10b981' : 'var(--color-text)') }}>
                                                    {s.rsi14 != null ? s.rsi14.toFixed(1) : '—'}
                                                </td>
                                                <td>
                                                    {s.low52 && s.high52 ? (
                                                        <div className="scr-52w-wrap" title={`52W Low ${fmtPrice(s.low52)} • High ${fmtPrice(s.high52)}`}>
                                                            <div className="scr-52w-labels">
                                                                <span>{Math.round(s.low52)}</span>
                                                                <span>{Math.round(s.high52)}</span>
                                                            </div>
                                                            <div className="scr-52w-track">
                                                                <div className="scr-52w-fill" style={{ width: `${pos52}%` }} />
                                                                <span className="scr-52w-dot" style={{ left: `${pos52}%` }} />
                                                            </div>
                                                        </div>
                                                    ) : '—'}
                                                </td>
                                                <td className="is-num">
                                                    <div>{fmtVolume(s.volume)}</div>
                                                    {s.volRatio >= 1.5 && (
                                                        <div style={{ fontSize: '0.63rem', color: 'var(--color-gold)', fontWeight: 700 }}>
                                                            {s.volRatio}x Avg
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="is-num">
                                                    <div className="scr-row-actions">
                                                        <button
                                                            type="button"
                                                            className="scr-act-btn"
                                                            onClick={() => navigate(`/charts?symbol=${encodeURIComponent(s.symbol)}`)}
                                                            title={`Open ${s.symbol} Chart`}
                                                        >
                                                            <CandlestickChart size={13} />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="scr-act-btn"
                                                            onClick={() => navigate(`/analysis?symbol=${encodeURIComponent(s.symbol)}`)}
                                                            title={`Research ${s.symbol}`}
                                                        >
                                                            <Microscope size={13} />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="scr-act-btn is-gold"
                                                            onClick={() => navigate(`/trades/open?symbol=${encodeURIComponent(s.symbol)}&from=screener`)}
                                                            title={`Trade ${s.symbol}`}
                                                        >
                                                            <Rocket size={13} />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {filteredStocks.length > visibleLimit && (
                            <div className="scr-load-more-wrap">
                                <button
                                    type="button"
                                    className="scr-load-more-btn"
                                    onClick={() => setVisibleLimit(prev => prev + 60)}
                                >
                                    Show More ({filteredStocks.length - visibleLimit} remaining)
                                </button>
                            </div>
                        )}
                    </section>
                </>
            )}
        </div>
    );
}
