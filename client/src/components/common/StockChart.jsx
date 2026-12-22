import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
    createChart,
    AreaSeries,
    CandlestickSeries,
    HistogramSeries,
    LineSeries,
    ColorType,
    CrosshairMode,
} from 'lightweight-charts';
import {
    TrendingUp, TrendingDown, BarChart2, Activity, MousePointer,
    Slash, Minus, ArrowRight, MoveUpRight, Square, ArrowUpRight, ArrowDownRight,
    Ruler, AlignJustify, Pencil, Type, Magnet, Repeat, Undo2, Redo2, Trash2, Copy, Plus,
    SlidersHorizontal, Maximize2, Minimize2, XCircle, Cloud, CloudOff, Loader2, Sparkles
} from 'lucide-react';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import CandleInspectorModal from './CandleInspectorModal';
import { detectPriceActionPatterns, detectCandlestickPattern } from '../../utils/priceActionPatterns';

const TIMEFRAMES = [
    { key: '5m', label: '5m' },
    { key: '15m', label: '15m' },
    { key: '1h', label: '1h' },
    { key: '1D', label: '1D' },
    { key: '1W', label: '1W' },
    { key: '1M', label: '1M' },
];

const TOOLS = [
    { id: 'pan', label: 'Cursor / Pan', shortcut: 'Esc', icon: MousePointer },
    { id: 'line', label: 'Trend Line', shortcut: 'Alt+T', icon: Slash },
    { id: 'ray', label: 'Trend Ray', shortcut: '', icon: MoveUpRight },
    { id: 'hline', label: 'Horizontal Line', shortcut: 'Alt+H', icon: Minus },
    { id: 'hray', label: 'Horizontal Ray', shortcut: '', icon: ArrowRight },
    { id: 'rect', label: 'Rectangle Zone', shortcut: 'Alt+R', icon: Square },
    { id: 'fib', label: 'Fib Retracement', shortcut: '', icon: AlignJustify },
    { id: 'brush', label: 'Pencil / Freehand', shortcut: 'Alt+B', icon: Pencil },
    { id: 'text', label: 'Text Annotation', shortcut: 'Alt+X', icon: Type },
    { id: 'long', label: 'Long Position', shortcut: 'Alt+L', icon: ArrowUpRight },
    { id: 'short', label: 'Short Position', shortcut: 'Alt+S', icon: ArrowDownRight },
    { id: 'measure', label: 'Price Range', shortcut: '', icon: Ruler },
];

const DRAWING_COLORS = [
    { name: 'Amber Gold', value: '#f59e0b' },
    { name: 'TV Blue', value: '#2962ff' },
    { name: 'Sky Cyan', value: '#0ea5e9' },
    { name: 'Emerald', value: '#10b981' },
    { name: 'Rose Red', value: '#ef4444' },
    { name: 'Violet', value: '#a855f7' },
    { name: 'Ink / Slate', value: '#e2e8f0' },
];

const FIB_LEVELS = [
    { level: 0, color: '#94a3b8' },
    { level: 0.236, color: '#ef4444' },
    { level: 0.382, color: '#f59e0b' },
    { level: 0.5, color: '#10b981' },
    { level: 0.618, color: '#0ea5e9' },
    { level: 0.786, color: '#6366f1' },
    { level: 1, color: '#94a3b8' },
];

const SMOOTHING_METHODS = ['None', 'SMA', 'EMA', 'WMA'];
const MA_TYPES = ['EMA', 'SMA', 'WMA'];
const MA_QUICK_LENGTHS = [9, 20, 21, 50, 100, 200];
const INDICATOR_COLOR_CHOICES = ['#2962ff', '#06b6d4', '#f59e0b', '#ec4899', '#a855f7', '#10b981', '#ef4444'];

const DEFAULT_MA_ITEMS = [
    {
        id: 'ma_ema_20',
        enabled: false,
        type: 'EMA',
        period: 20,
        color: '#2962ff',
        smoothingMethod: 'None',
        smoothingLength: 10,
        showSmoothing: false,
        smoothingColor: '#f59e0b',
    },
    {
        id: 'ma_sma_200',
        enabled: false,
        type: 'SMA',
        period: 200,
        color: '#ec4899',
        smoothingMethod: 'None',
        smoothingLength: 10,
        showSmoothing: false,
        smoothingColor: '#f59e0b',
    },
];

const INDICATOR_DEFS = [
    { key: 'ema', prefix: 'EMA', color: '#2962ff', period: 20, min: 1, max: 500, type: 'ema' },
    { key: 'sma200', prefix: 'SMA', color: '#ec4899', period: 200, min: 1, max: 500, type: 'sma' },
    { key: 'rsi14', prefix: 'RSI', color: '#a855f7', period: 14, min: 2, max: 100, type: 'rsi' },
];

const DEFAULT_INDICATOR_PARAMS = {
    ema: {
        period: 20,
        color: '#2962ff',
        smoothingMethod: 'None',
        smoothingLength: 10,
        showSmoothing: false,
        smoothingColor: '#f59e0b',
    },
    sma200: { period: 200, color: '#ec4899' },
    rsi14: { period: 14, color: '#a855f7', showMa: true, maPeriod: 14, maColor: '#eab308' },
    maList: DEFAULT_MA_ITEMS,
};

let maIdSeq = 0;
function makeMaId() {
    maIdSeq += 1;
    return `ma_${Date.now().toString(36)}_${maIdSeq}`;
}

function sanitizeMaItem(raw, fallbackIdx = 0) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const type = MA_TYPES.includes(String(src.type || '').toUpperCase())
        ? String(src.type).toUpperCase()
        : 'EMA';
    const rawPeriod = Math.round(Number(src.period));
    const period = Number.isFinite(rawPeriod) && rawPeriod >= 1 && rawPeriod <= 500
        ? rawPeriod
        : (type === 'SMA' ? 200 : 20);
    const smoothingMethod = SMOOTHING_METHODS.includes(src.smoothingMethod) ? src.smoothingMethod : 'None';
    const rawSmoothLen = Math.round(Number(src.smoothingLength));
    const smoothingLength = Number.isFinite(rawSmoothLen) && rawSmoothLen >= 1 && rawSmoothLen <= 200 ? rawSmoothLen : 10;
    return {
        id: src.id ? String(src.id) : makeMaId(),
        enabled: Boolean(src.enabled),
        type,
        period,
        color: src.color || INDICATOR_COLOR_CHOICES[fallbackIdx % INDICATOR_COLOR_CHOICES.length],
        smoothingMethod,
        smoothingLength,
        showSmoothing: Boolean(src.showSmoothing),
        smoothingColor: src.smoothingColor || '#f59e0b',
    };
}

function mergeIndicators(rawInd) {
    const src = rawInd && typeof rawInd === 'object' ? rawInd : {};
    return {
        ema: Boolean(src.ema ?? src.ema20 ?? src.ema50),
        sma200: Boolean(src.sma200),
        rsi14: Boolean(src.rsi14),
    };
}

function mergeIndicatorParams(rawParams, rawInd) {
    const src = rawParams && typeof rawParams === 'object' ? rawParams : {};
    const indSrc = rawInd && typeof rawInd === 'object' ? rawInd : {};
    const rawEma = src.ema || src.ema20 || {};
    const validMethod = SMOOTHING_METHODS.includes(rawEma.smoothingMethod) ? rawEma.smoothingMethod : 'None';
    const legacyEma = {
        ...DEFAULT_INDICATOR_PARAMS.ema,
        ...rawEma,
        smoothingMethod: validMethod,
    };
    const legacySma = { ...DEFAULT_INDICATOR_PARAMS.sma200, ...(src.sma200 || {}) };

    let maList;
    if (Array.isArray(src.maList) && src.maList.length > 0) {
        maList = src.maList.map((item, idx) => sanitizeMaItem(item, idx));
    } else {
        maList = [
            sanitizeMaItem({ id: 'ma_ema_20', enabled: Boolean(indSrc.ema ?? indSrc.ema20 ?? indSrc.ema50), type: 'EMA', ...legacyEma }, 0),
            sanitizeMaItem({ id: 'ma_sma_200', enabled: Boolean(indSrc.sma200), type: 'SMA', ...legacySma }, 3),
        ];
    }

    return {
        ema: legacyEma,
        sma200: legacySma,
        rsi14: { ...DEFAULT_INDICATOR_PARAMS.rsi14, ...(src.rsi14 || {}) },
        maList,
    };
}

function toUnixSec(time) {
    if (typeof time === 'number') return time;
    // Anchor calendar dates to 12:00 IST (06:30 UTC) — midpoint of Indian market session (09:15–15:30 IST)
    // so daily/weekly points project accurately into the middle of that day's intraday bars.
    return Math.floor(new Date(`${time}T06:30:00Z`).getTime() / 1000);
}

function formatVolume(v) {
    if (v == null || isNaN(v) || v <= 0) return '0';
    if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)} B`;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)} M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(1)} K`;
    return String(Math.round(v));
}

function getRsiZoneBadge(val) {
    if (val == null || isNaN(val)) return null;
    if (val >= 70) return { label: 'Overbought (≥70)', color: '#ef4444' };
    if (val <= 30) return { label: 'Oversold (≤30)', color: '#10b981' };
    if (val > 55) return { label: 'Bullish (55–70)', color: '#10b981' };
    if (val < 45) return { label: 'Bearish (30–45)', color: '#f59e0b' };
    return { label: 'Neutral (45–55)', color: '#94a3b8' };
}

function formatCrosshairTime(time, isIntraday) {
    if (!time) return '';
    if (typeof time === 'string') {
        const d = new Date(`${time}T00:00:00`);
        return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    }
    const d = new Date(Number(time) * 1000);
    return d.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        ...(isIntraday ? { hour: '2-digit', minute: '2-digit', hour12: true } : { year: 'numeric' }),
    });
}

function formatPrice(val) {
    if (val == null || isNaN(val)) return '—';
    return `₹${Number(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatSignedPrice(val) {
    if (val == null || isNaN(val)) return '—';
    const num = Number(val);
    return `${num >= 0 ? '+' : '-'}₹${Math.abs(num).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatSignedPct(val) {
    if (val == null || isNaN(val)) return '0.00%';
    const num = Number(val);
    return `${num >= 0 ? '+' : ''}${num.toFixed(2)}%`;
}

const INDEX_ALIASES = new Set([
    'NIFTY 50', 'NIFTY', 'NIFTY50', 'NSE:NIFTY', '%5ENSEI', '^NSEI',
    'SENSEX', 'BSE:SENSEX', '%5EBSESN', '^BSESN',
    'BANK NIFTY', 'BANKNIFTY', 'NSE:BANKNIFTY',
    'NIFTY IT', 'CNXIT', 'GOLD',
]);

function normalizeChartSymbol(raw) {
    if (!raw) return '';
    let sym = String(raw).trim();
    try { sym = decodeURIComponent(sym); } catch { /* keep raw symbol */ }
    sym = sym.toUpperCase();
    if (INDEX_ALIASES.has(sym)) return sym;
    return sym.replace(/^[A-Z0-9]+:/, '').replace(/\.(NS|BO)$/i, '').trim();
}

function getChartInteractionOptions(allowPan) {
    return {
        handleScroll: {
            mouseWheel: true,
            pressedMouseMove: allowPan,
            horzTouchDrag: allowPan,
            vertTouchDrag: allowPan,
        },
        kineticScroll: {
            touch: allowPan,
            mouse: false,
        },
    };
}

function projectChartPointToPixel(ctx, pt) {
    if (!ctx || ctx.removed || !ctx.chart || !ctx.series || !pt || !ctx.candleTimes?.length) return null;

    const y = ctx.series.priceToCoordinate(pt.price);
    if (y == null || isNaN(y)) return null;

    const times = ctx.candleTimes;
    const n = times.length;
    const calStep = ctx.calendarStepSec || 86400;
    let logical;
    if (pt.time <= times[0]) {
        logical = (pt.time - times[0]) / calStep;
    } else if (pt.time >= times[n - 1]) {
        logical = (n - 1) + (pt.time - times[n - 1]) / calStep;
    } else {
        let lo = 0;
        let hi = n - 1;
        while (lo < hi - 1) {
            const mid = (lo + hi) >> 1;
            if (times[mid] <= pt.time) lo = mid;
            else hi = mid;
        }
        const span = times[hi] - times[lo];
        const frac = span > 0 ? (pt.time - times[lo]) / span : 0;
        logical = lo + frac;
    }

    const floorIdx = Math.floor(logical);
    const subFrac = logical - floorIdx;
    const x0 = ctx.chart.timeScale().logicalToCoordinate(floorIdx);
    const x1 = ctx.chart.timeScale().logicalToCoordinate(floorIdx + 1);
    if (x0 == null || x1 == null || isNaN(x0) || isNaN(x1)) return null;

    return { x: x0 + subFrac * (x1 - x0), y };
}

const DEFAULT_INDICATORS = { ema: false, sma200: false, rsi14: false };
const DEFAULT_CHART_PREFS = {
    timeframe: '1D',
    chartType: 'candles',
    magnetEnabled: true,
    stayInTool: false,
    indicators: DEFAULT_INDICATORS,
    indicatorParams: DEFAULT_INDICATOR_PARAMS,
};

function getDrawingCacheKey(userId, canonicalSymbol) {
    return `ts_chart_drawings_v2_u${userId}_${canonicalSymbol}`;
}

function getPrefsCacheKey(userId) {
    return `ts_chart_prefs_v2_u${userId}`;
}

function readCachedDrawings(userId, canonicalSymbol) {
    if (!canonicalSymbol) return [];
    try {
        const raw = localStorage.getItem(getDrawingCacheKey(userId, canonicalSymbol));
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function readCachedPrefs(userId) {
    try {
        const raw = localStorage.getItem(getPrefsCacheKey(userId));
        if (!raw) return DEFAULT_CHART_PREFS;
        const parsed = JSON.parse(raw);
        return {
            ...DEFAULT_CHART_PREFS,
            ...parsed,
            indicators: mergeIndicators(parsed?.indicators),
            indicatorParams: mergeIndicatorParams(parsed?.indicatorParams, parsed?.indicators),
        };
    } catch {
        return DEFAULT_CHART_PREFS;
    }
}

let drawingSeq = 0;
function makeDrawingId() {
    drawingSeq += 1;
    return `drw_${drawingSeq}_${new Date().getTime()}`;
}

function defaultColorForTool(tool, lightMode = false) {
    if (tool === 'hline' || tool === 'hray') return '#2962ff';
    if (tool === 'rect') return '#0ea5e9';
    if (tool === 'fib') return '#f59e0b';
    if (tool === 'brush') return '#10b981';
    if (tool === 'text') return lightMode ? '#0f172a' : '#f8fafc';
    if (tool === 'measure') return '#a855f7';
    return '#f59e0b';
}

function resolveDrawingColor(rawColor, lightMode = false) {
    const c = String(rawColor || '').trim();
    if (!c) return '#f59e0b';
    if (lightMode) {
        const lower = c.toLowerCase();
        if (lower === '#ffffff' || lower === '#fff' || lower === '#f8fafc' || lower === '#e2e8f0') {
            return '#0f172a';
        }
        if (lower === '#38bdf8') return '#0284c7';
    }
    return c;
}

function contrastTextForHex(hex) {
    const clean = String(hex || '').replace('#', '');
    if (clean.length !== 6) return '#ffffff';
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.62 ? '#0b0e14' : '#ffffff';
}

// ── Technical Indicator Math ──────────────────────────────────────────────────
function computeSMA(candles, period) {
    const out = [];
    let sum = 0;
    for (let i = 0; i < candles.length; i++) {
        sum += candles[i].close;
        if (i >= period) sum -= candles[i - period].close;
        if (i >= period - 1) {
            out.push({ time: candles[i].time, value: Number((sum / period).toFixed(2)) });
        }
    }
    return out;
}

function computeEMA(candles, period) {
    if (candles.length < period) return [];
    const k = 2 / (period + 1);
    const out = [];
    let ema = candles.slice(0, period).reduce((acc, c) => acc + c.close, 0) / period;
    out.push({ time: candles[period - 1].time, value: Number(ema.toFixed(2)) });
    for (let i = period; i < candles.length; i++) {
        ema = candles[i].close * k + ema * (1 - k);
        out.push({ time: candles[i].time, value: Number(ema.toFixed(2)) });
    }
    return out;
}

function computeWMA(points, period) {
    if (points.length < period) return [];
    const denom = (period * (period + 1)) / 2;
    const out = [];
    for (let i = period - 1; i < points.length; i++) {
        let weightedSum = 0;
        for (let j = 0; j < period; j++) {
            weightedSum += points[i - period + 1 + j].value * (j + 1);
        }
        out.push({ time: points[i].time, value: Number((weightedSum / denom).toFixed(2)) });
    }
    return out;
}

function computeMA(candles, type, period) {
    const p = Math.max(1, Math.round(Number(period) || 20));
    if (type === 'SMA') return computeSMA(candles, p);
    if (type === 'WMA') return computeWMA(candles.map(c => ({ time: c.time, value: c.close })), p);
    return computeEMA(candles, p);
}

function computeSeriesSmoothing(points, method, period) {
    if (!points?.length || !method || method === 'None' || period < 1) return [];
    const len = Math.max(1, Math.round(Number(period) || 10));
    if (method === 'SMA') {
        return computeSMA(points.map(p => ({ time: p.time, close: p.value })), len);
    }
    if (method === 'EMA') {
        return computeEMA(points.map(p => ({ time: p.time, close: p.value })), len);
    }
    if (method === 'WMA') {
        return computeWMA(points, len);
    }
    return [];
}

function computeRSI(candles, period = 14) {
    if (candles.length <= period) return [];
    const out = [];
    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
        const diff = candles[i].close - candles[i - 1].close;
        if (diff >= 0) gainSum += diff;
        else lossSum += Math.abs(diff);
    }
    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;
    const calc = (g, l) => (l === 0 ? 100 : 100 - 100 / (1 + g / l));
    out.push({ time: candles[period].time, value: Number(calc(avgGain, avgLoss).toFixed(2)) });
    for (let i = period + 1; i < candles.length; i++) {
        const diff = candles[i].close - candles[i - 1].close;
        const g = diff > 0 ? diff : 0;
        const l = diff < 0 ? Math.abs(diff) : 0;
        avgGain = (avgGain * (period - 1) + g) / period;
        avgLoss = (avgLoss * (period - 1) + l) / period;
        out.push({ time: candles[i].time, value: Number(calc(avgGain, avgLoss).toFixed(2)) });
    }
    return out;
}

export default function StockChart({ symbol, height = 410, requestedTimeframe = null, onChartSnapshot = null }) {
    const { user } = useAuth();
    const userId = user?.id ? String(user.id) : 'guest';
    const isAuthenticated = Boolean(user?.id);
    const canonicalSymbol = useMemo(() => normalizeChartSymbol(symbol), [symbol]);

    const initialPrefs = useMemo(() => readCachedPrefs(userId), [userId]);
    const [timeframe, setTimeframe] = useState(() => initialPrefs.timeframe);
    const [chartType, setChartType] = useState(() => initialPrefs.chartType); // 'candles' | 'area'
    const [activeTool, setActiveTool] = useState('pan');
    const [magnetEnabled, setMagnetEnabled] = useState(() => initialPrefs.magnetEnabled);
    const [stayInTool, setStayInTool] = useState(() => initialPrefs.stayInTool);
    const [isExpanded, setIsExpanded] = useState(false);
    const [showIndicatorMenu, setShowIndicatorMenu] = useState(false);
    const [periodDrafts, setPeriodDrafts] = useState({});
    const [enabledIndicators, setEnabledIndicators] = useState(() => initialPrefs.indicators);
    const [indicatorParams, setIndicatorParams] = useState(() => initialPrefs.indicatorParams || DEFAULT_INDICATOR_PARAMS);
    const [textEditor, setTextEditor] = useState(null); // { mode: 'create'|'edit', drawingId?, pt, x, y, value, color, fontSize }

    const [chartData, setChartData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [hoverPoint, setHoverPoint] = useState(null);
    const [inspectedCandleIdx, setInspectedCandleIdx] = useState(null);
    const [showPatterns, setShowPatterns] = useState(true);
    const [activePatternId, setActivePatternId] = useState(null);
    const [cursorPreview, setCursorPreview] = useState(null); // { pt, snapped: bool, x, y }
    const [dragPreview, setDragPreview] = useState(null); // { x, y, price, label, snapped }
    const [measureResult, setMeasureResult] = useState(null);
    const [isLight, setIsLight] = useState(
        () => document.documentElement.getAttribute('data-theme') === 'light'
    );

    // Drawings state (account-isolated & autosaved to backend + user-scoped local cache)
    const [drawings, setDrawings] = useState(() => readCachedDrawings(userId, canonicalSymbol));
    const [selectedId, setSelectedId] = useState(null);
    const [draftDrawing, setDraftDrawing] = useState(null);
    const [overlayState, setOverlayState] = useState(() => ({
        tick: 0,
        svgWidth: 800,
        overlayHeight: 392,
        plotWidth: 730,
        renderCtx: null,
    })); // stores render-safe layout & projection context on pan/zoom/resize
    const [syncStatus, setSyncStatus] = useState('idle'); // 'idle' | 'loading' | 'saving' | 'saved' | 'error'
    const [lastSavedAt, setLastSavedAt] = useState(null);
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });

    const containerRef = useRef(null);
    const chartRef = useRef(null);
    const seriesRef = useRef(null);
    const indicatorMenuRef = useRef(null);
    const candleTimesRef = useRef([]);
    const candlesRef = useRef([]);
    const barStepSecRef = useRef(86400);
    const calendarStepSecRef = useRef(86400);
    const dragStateRef = useRef(null);
    const recentDrawingClickRef = useRef(0);
    const activeToolRef = useRef(activeTool);
    const draftStartPxRef = useRef(null);
    const lastBrushPxRef = useRef(null);
    const historyPastRef = useRef([]);
    const historyFutureRef = useRef([]);

    const drawingsRef = useRef(drawings);
    const prefsRef = useRef({
        timeframe,
        chartType,
        magnetEnabled,
        stayInTool,
        indicators: enabledIndicators,
        indicatorParams,
    });
    const dirtyRef = useRef({ symbol: canonicalSymbol, userId, drawings: false, prefs: false });
    const hasEditedSymbolRef = useRef(false);
    const saveTimerRef = useRef(null);
    const isMountedRef = useRef(true);
    const activeContextRef = useRef({ symbol: canonicalSymbol, userId, isAuthenticated });

    useEffect(() => {
        drawingsRef.current = drawings;
    }, [drawings]);

    useEffect(() => {
        prefsRef.current = { timeframe, chartType, magnetEnabled, stayInTool, indicators: enabledIndicators, indicatorParams };
    }, [timeframe, chartType, magnetEnabled, stayInTool, enabledIndicators, indicatorParams]);

    useEffect(() => {
        activeContextRef.current = { symbol: canonicalSymbol, userId, isAuthenticated };
    }, [canonicalSymbol, userId, isAuthenticated]);

    useEffect(() => {
        activeToolRef.current = activeTool;
    }, [activeTool]);

    const [isCompactScreen, setIsCompactScreen] = useState(
        () => (typeof window !== 'undefined' ? window.innerWidth <= 640 : false)
    );

    useEffect(() => {
        if (typeof window === 'undefined' || !window.matchMedia) return undefined;
        const mq = window.matchMedia('(max-width: 640px)');
        const onChange = (e) => setIsCompactScreen(e.matches);
        mq.addEventListener?.('change', onChange);
        return () => mq.removeEventListener?.('change', onChange);
    }, []);

    const effectiveHeight = isCompactScreen ? Math.min(height, 340) : height;
    const useLeftRail = !isCompactScreen && (isExpanded || effectiveHeight >= 350);

    // Flush pending drawings / prefs to user's backend account
    const flushSave = useCallback(async (targetSym, targetUid, useKeepalive = false) => {
        const pending = dirtyRef.current;
        if (!pending.drawings && !pending.prefs) return;
        const sym = targetSym || pending.symbol;
        const uid = targetUid || pending.userId;
        if (!sym || !uid || uid === 'guest') return;

        const payload = {};
        if (pending.drawings) payload.drawings = drawingsRef.current;
        if (pending.prefs) payload.prefs = prefsRef.current;

        const sentDrawings = pending.drawings;
        const sentPrefs = pending.prefs;
        pending.drawings = false;
        pending.prefs = false;

        if (useKeepalive) {
            try {
                const token = localStorage.getItem('token');
                const baseUrl = (api.defaults.baseURL || '').replace(/\/$/, '');
                if (token && baseUrl) {
                    fetch(`${baseUrl}/chart-state/${encodeURIComponent(sym)}`, {
                        method: 'PUT',
                        keepalive: true,
                        headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${token}`,
                        },
                        body: JSON.stringify(payload),
                    }).catch(() => { });
                }
            } catch { /* ignore sendBeacon unload fallback */ }
            return;
        }

        if (isMountedRef.current && activeContextRef.current.symbol === sym && activeContextRef.current.userId === uid) {
            setSyncStatus('saving');
        }

        try {
            await api.put(`/chart-state/${encodeURIComponent(sym)}`, payload);
            if (isMountedRef.current && activeContextRef.current.symbol === sym && activeContextRef.current.userId === uid) {
                const stillDirty = dirtyRef.current.drawings || dirtyRef.current.prefs;
                if (!stillDirty) {
                    setSyncStatus('saved');
                    setLastSavedAt(new Date());
                }
            }
        } catch {
            if (sentDrawings) dirtyRef.current.drawings = true;
            if (sentPrefs) dirtyRef.current.prefs = true;
            if (isMountedRef.current && activeContextRef.current.symbol === sym && activeContextRef.current.userId === uid) {
                setSyncStatus('error');
            }
        }
    }, []);

    const scheduleAutosave = useCallback(({ drawingsChanged = false, prefsChanged = false, debounceMs = 450 } = {}) => {
        const { symbol: sym, userId: uid, isAuthenticated: authed } = activeContextRef.current;
        hasEditedSymbolRef.current = true;

        if (drawingsChanged && sym) {
            try {
                localStorage.setItem(getDrawingCacheKey(uid, sym), JSON.stringify(drawingsRef.current));
            } catch { /* ignore quota error */ }
        }
        if (prefsChanged) {
            try {
                localStorage.setItem(getPrefsCacheKey(uid), JSON.stringify(prefsRef.current));
            } catch { /* ignore quota error */ }
        }

        if (!authed || !sym) return;

        dirtyRef.current.symbol = sym;
        dirtyRef.current.userId = uid;
        if (drawingsChanged) dirtyRef.current.drawings = true;
        if (prefsChanged) dirtyRef.current.prefs = true;

        setSyncStatus('saving');
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
            saveTimerRef.current = null;
            flushSave(sym, uid, false);
        }, debounceMs);
    }, [flushSave]);

    const syncHistoryFlags = useCallback(() => {
        setHistoryState({
            canUndo: historyPastRef.current.length > 0,
            canRedo: historyFutureRef.current.length > 0,
        });
    }, []);

    const pushHistorySnapshot = useCallback((snapshot) => {
        try {
            historyPastRef.current.push(JSON.parse(JSON.stringify(snapshot || [])));
            if (historyPastRef.current.length > 60) historyPastRef.current.shift();
            historyFutureRef.current = [];
            syncHistoryFlags();
        } catch { /* ignore snapshot serialization error */ }
    }, [syncHistoryFlags]);

    const updateDrawings = useCallback((updater, { debounceMs = 450, recordHistory = true } = {}) => {
        const prevSnapshot = drawingsRef.current;
        const next = typeof updater === 'function' ? updater(prevSnapshot) : updater;
        if (recordHistory && next !== prevSnapshot) {
            pushHistorySnapshot(prevSnapshot);
        }
        drawingsRef.current = next;
        setDrawings(next);
        scheduleAutosave({ drawingsChanged: true, debounceMs });
    }, [pushHistorySnapshot, scheduleAutosave]);

    const handleUndo = useCallback(() => {
        if (historyPastRef.current.length === 0) return;
        const prevSnapshot = historyPastRef.current.pop();
        try {
            historyFutureRef.current.push(JSON.parse(JSON.stringify(drawingsRef.current || [])));
        } catch { /* ignore history serialization error */ }
        syncHistoryFlags();
        updateDrawings(prevSnapshot, { debounceMs: 150, recordHistory: false });
        setSelectedId(null);
    }, [syncHistoryFlags, updateDrawings]);

    const handleRedo = useCallback(() => {
        if (historyFutureRef.current.length === 0) return;
        const nextSnapshot = historyFutureRef.current.pop();
        try {
            historyPastRef.current.push(JSON.parse(JSON.stringify(drawingsRef.current || [])));
        } catch { /* ignore history serialization error */ }
        syncHistoryFlags();
        updateDrawings(nextSnapshot, { debounceMs: 150, recordHistory: false });
        setSelectedId(null);
    }, [syncHistoryFlags, updateDrawings]);

    const updateChartPrefs = useCallback((patchOrUpdater, { debounceMs = 350 } = {}) => {
        const prev = prefsRef.current;
        const patch = typeof patchOrUpdater === 'function' ? patchOrUpdater(prev) : patchOrUpdater;
        const mergedInd = patch.indicators
            ? { ...prev.indicators, ...patch.indicators }
            : prev.indicators;
        const next = {
            ...prev,
            ...patch,
            indicators: mergedInd,
            indicatorParams: patch.indicatorParams
                ? mergeIndicatorParams({ ...prev.indicatorParams, ...patch.indicatorParams }, mergedInd)
                : prev.indicatorParams,
        };
        prefsRef.current = next;

        if (patch.timeframe !== undefined) setTimeframe(next.timeframe);
        if (patch.chartType !== undefined) setChartType(next.chartType);
        if (patch.magnetEnabled !== undefined) setMagnetEnabled(next.magnetEnabled);
        if (patch.stayInTool !== undefined) setStayInTool(next.stayInTool);
        if (patch.indicators !== undefined) setEnabledIndicators(next.indicators);
        if (patch.indicatorParams !== undefined) setIndicatorParams(next.indicatorParams);

        scheduleAutosave({ prefsChanged: true, debounceMs });
    }, [scheduleAutosave]);

    const updateMaList = useCallback((listUpdater) => {
        updateChartPrefs(prev => {
            const currentList = prev.indicatorParams?.maList || DEFAULT_MA_ITEMS;
            const nextList = listUpdater(currentList).map((item, idx) => sanitizeMaItem(item, idx));
            const firstEma = nextList.find(m => m.type === 'EMA' && m.enabled) || nextList.find(m => m.type === 'EMA') || nextList[0];
            const firstSma = nextList.find(m => m.type === 'SMA' && m.enabled) || nextList.find(m => m.type === 'SMA');
            return {
                indicators: {
                    ...prev.indicators,
                    ema: nextList.some(m => m.enabled && m.type !== 'SMA'),
                    sma200: nextList.some(m => m.enabled && m.type === 'SMA'),
                },
                indicatorParams: {
                    ...prev.indicatorParams,
                    maList: nextList,
                    ...(firstEma ? { ema: { ...prev.indicatorParams.ema, ...firstEma } } : {}),
                    ...(firstSma ? { sma200: { period: firstSma.period, color: firstSma.color } } : {}),
                },
            };
        });
    }, [updateChartPrefs]);

    const handleAddMa = useCallback((type = 'EMA', suggestedPeriod = null) => {
        updateMaList(list => {
            const usedColors = new Set(list.map(m => m.color));
            const nextColor = INDICATOR_COLOR_CHOICES.find(c => !usedColors.has(c))
                || INDICATOR_COLOR_CHOICES[list.length % INDICATOR_COLOR_CHOICES.length];
            const existingPeriods = new Set(list.map(m => Number(m.period)));
            const smartPeriod = suggestedPeriod || [50, 9, 21, 100, 200, 10].find(p => !existingPeriods.has(p)) || 50;
            return [
                ...list,
                sanitizeMaItem({
                    id: makeMaId(),
                    enabled: true,
                    type,
                    period: smartPeriod,
                    color: nextColor,
                    smoothingMethod: 'None',
                    smoothingLength: 10,
                    showSmoothing: false,
                    smoothingColor: '#f59e0b',
                }, list.length),
            ];
        });
    }, [updateMaList]);

    const handleDuplicateMa = useCallback((maId) => {
        updateMaList(list => {
            const idx = list.findIndex(m => m.id === maId);
            if (idx === -1) return list;
            const src = list[idx];
            const usedColors = new Set(list.map(m => m.color));
            const nextColor = INDICATOR_COLOR_CHOICES.find(c => !usedColors.has(c) && c !== src.color)
                || INDICATOR_COLOR_CHOICES[(INDICATOR_COLOR_CHOICES.indexOf(src.color) + 1) % INDICATOR_COLOR_CHOICES.length];
            const clone = sanitizeMaItem({
                ...src,
                id: makeMaId(),
                enabled: true,
                color: nextColor,
            }, idx + 1);
            const next = [...list];
            next.splice(idx + 1, 0, clone);
            return next;
        });
    }, [updateMaList]);

    const handleRemoveMa = useCallback((maId) => {
        updateMaList(list => {
            if (list.length <= 1) return list;
            return list.filter(m => m.id !== maId);
        });
    }, [updateMaList]);

    // Track mounted lifecycle & flush dirty edits on tab close / hide
    useEffect(() => {
        isMountedRef.current = true;
        const handleBeforeUnload = () => {
            if (dirtyRef.current.drawings || dirtyRef.current.prefs) {
                if (saveTimerRef.current) {
                    clearTimeout(saveTimerRef.current);
                    saveTimerRef.current = null;
                }
                flushSave(dirtyRef.current.symbol, dirtyRef.current.userId, true);
            }
        };
        window.addEventListener('pagehide', handleBeforeUnload);
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => {
            isMountedRef.current = false;
            window.removeEventListener('pagehide', handleBeforeUnload);
            window.removeEventListener('beforeunload', handleBeforeUnload);
            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current);
                saveTimerRef.current = null;
            }
            if (dirtyRef.current.drawings || dirtyRef.current.prefs) {
                flushSave(dirtyRef.current.symbol, dirtyRef.current.userId, true);
            }
        };
    }, [flushSave]);

    // Load account-specific drawings & chart prefs whenever user account or symbol changes
    useEffect(() => {
        if (!canonicalSymbol) return undefined;
        let cancelled = false;

        // Instant hydration from this user's own local cache while backend sync runs
        const cachedDrawings = readCachedDrawings(userId, canonicalSymbol);
        const cachedPrefs = readCachedPrefs(userId);
        drawingsRef.current = cachedDrawings;
        prefsRef.current = cachedPrefs;
        historyPastRef.current = [];
        historyFutureRef.current = [];
        hasEditedSymbolRef.current = false;
        dirtyRef.current = { symbol: canonicalSymbol, userId, drawings: false, prefs: false };

        queueMicrotask(() => {
            if (cancelled) return;
            setDrawings(cachedDrawings);
            setTimeframe(cachedPrefs.timeframe);
            setChartType(cachedPrefs.chartType);
            setMagnetEnabled(cachedPrefs.magnetEnabled);
            setStayInTool(cachedPrefs.stayInTool);
            setEnabledIndicators(cachedPrefs.indicators);
            setIndicatorParams(cachedPrefs.indicatorParams || DEFAULT_INDICATOR_PARAMS);

            setSelectedId(null);
            setDraftDrawing(null);
            setDragPreview(null);
            setTextEditor(null);
            setMeasureResult(null);
            syncHistoryFlags();
            setSyncStatus(isAuthenticated ? 'loading' : 'idle');
        });

        if (!isAuthenticated) {
            return undefined;
        }

        api.get(`/chart-state/${encodeURIComponent(canonicalSymbol)}`)
            .then(({ data }) => {
                if (cancelled || !data?.success || !data?.data) return;
                const serverDrawings = Array.isArray(data.data.drawings) ? data.data.drawings : [];
                const serverPrefs = data.data.prefs;

                if (!hasEditedSymbolRef.current) {
                    drawingsRef.current = serverDrawings;
                    setDrawings(serverDrawings);
                    try {
                        localStorage.setItem(getDrawingCacheKey(userId, canonicalSymbol), JSON.stringify(serverDrawings));
                    } catch { /* ignore storage quota error */ }

                    if (serverPrefs && typeof serverPrefs === 'object') {
                        const mergedPrefs = {
                            ...DEFAULT_CHART_PREFS,
                            ...serverPrefs,
                            indicators: mergeIndicators(serverPrefs.indicators),
                            indicatorParams: mergeIndicatorParams(serverPrefs.indicatorParams, serverPrefs.indicators),
                        };
                        prefsRef.current = mergedPrefs;
                        setTimeframe(mergedPrefs.timeframe);
                        setChartType(mergedPrefs.chartType);
                        setMagnetEnabled(mergedPrefs.magnetEnabled);
                        setStayInTool(mergedPrefs.stayInTool);
                        setEnabledIndicators(mergedPrefs.indicators);
                        setIndicatorParams(mergedPrefs.indicatorParams);
                        try {
                            localStorage.setItem(getPrefsCacheKey(userId), JSON.stringify(mergedPrefs));
                        } catch { /* ignore storage quota error */ }
                    }
                    setSyncStatus(serverDrawings.length > 0 || serverPrefs ? 'saved' : 'idle');
                    setLastSavedAt(data.data.updatedAt ? new Date(data.data.updatedAt) : null);
                } else {
                    // User drew before initial GET returned — preserve new shapes & merge missing server shapes
                    const localIds = new Set(drawingsRef.current.map(d => d.id));
                    const missingFromLocal = serverDrawings.filter(d => d?.id && !localIds.has(d.id));
                    if (missingFromLocal.length > 0) {
                        const combined = [...missingFromLocal, ...drawingsRef.current];
                        drawingsRef.current = combined;
                        setDrawings(combined);
                        scheduleAutosave({ drawingsChanged: true, debounceMs: 120 });
                    }
                }
            })
            .catch(() => {
                if (!cancelled) setSyncStatus('error');
            });

        return () => {
            cancelled = true;
            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current);
                saveTimerRef.current = null;
            }
            if (dirtyRef.current.symbol === canonicalSymbol && dirtyRef.current.userId === userId && (dirtyRef.current.drawings || dirtyRef.current.prefs)) {
                flushSave(canonicalSymbol, userId, true);
            }
        };
    }, [canonicalSymbol, userId, isAuthenticated, flushSave, scheduleAutosave, syncHistoryFlags]);

    // Close indicator popover on outside click
    useEffect(() => {
        const handleOutside = (e) => {
            if (indicatorMenuRef.current && !indicatorMenuRef.current.contains(e.target)) {
                setShowIndicatorMenu(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, []);

    // Keyboard shortcuts (TradingView style)
    useEffect(() => {
        const onKeyDown = (e) => {
            const tag = document.activeElement?.tagName?.toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

            if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
                e.preventDefault();
                updateDrawings(prev => prev.filter(d => d.id !== selectedId));
                setSelectedId(null);
                return;
            }
            if ((e.ctrlKey || e.metaKey) && !e.altKey) {
                const k = e.key.toLowerCase();
                if (k === 'z' && !e.shiftKey) {
                    e.preventDefault();
                    handleUndo();
                    return;
                }
                if (k === 'y' || (k === 'z' && e.shiftKey)) {
                    e.preventDefault();
                    handleRedo();
                    return;
                }
            }
            if (e.key === 'Escape') {
                if (draftDrawing) {
                    setDraftDrawing(null);
                } else if (measureResult) {
                    setMeasureResult(null);
                } else if (activeTool !== 'pan') {
                    setActiveTool('pan');
                } else if (selectedId) {
                    setSelectedId(null);
                } else if (isExpanded) {
                    setIsExpanded(false);
                }
                return;
            }
            if (e.altKey) {
                const k = e.key.toLowerCase();
                if (k === 'h') { e.preventDefault(); setDraftDrawing(null); setActiveTool('hline'); }
                else if (k === 't') { e.preventDefault(); setDraftDrawing(null); setActiveTool('line'); }
                else if (k === 'r') { e.preventDefault(); setDraftDrawing(null); setActiveTool('rect'); }
                else if (k === 'b') { e.preventDefault(); setDraftDrawing(null); setActiveTool('brush'); }
                else if (k === 'x') { e.preventDefault(); setDraftDrawing(null); setActiveTool('text'); }
                else if (k === 'l') { e.preventDefault(); setDraftDrawing(null); setActiveTool('long'); }
                else if (k === 's') { e.preventDefault(); setDraftDrawing(null); setActiveTool('short'); }
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [selectedId, draftDrawing, measureResult, activeTool, isExpanded, updateDrawings, handleUndo, handleRedo]);

    // Watch theme changes
    useEffect(() => {
        const observer = new MutationObserver(() => {
            setIsLight(document.documentElement.getAttribute('data-theme') === 'light');
        });
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        return () => observer.disconnect();
    }, []);

    // Sync timeframe if controlled externally (e.g. Beginner Technical Report timeframe switcher)
    useEffect(() => {
        if (requestedTimeframe && requestedTimeframe !== prefsRef.current?.timeframe) {
            updateChartPrefs({ timeframe: requestedTimeframe });
        }
    }, [requestedTimeframe, updateChartPrefs]);

    // Emit live candle snapshot to parent views (e.g. Beginner Technical Report)
    useEffect(() => {
        if (typeof onChartSnapshot === 'function') {
            onChartSnapshot({
                symbol: canonicalSymbol,
                timeframe,
                candles: chartData?.candles || [],
                loading,
            });
        }
    }, [canonicalSymbol, timeframe, chartData, loading, onChartSnapshot]);

    // Fetch chart OHLCV candles when symbol or timeframe changes
    useEffect(() => {
        if (!symbol) return;
        let cancelled = false;

        Promise.resolve().then(() => {
            if (cancelled) return null;
            setLoading(true);
            setError('');
            setHoverPoint(null);
            setInspectedCandleIdx(null);
            setActivePatternId(null);
            return api.get(`/screener/chart/${encodeURIComponent(symbol)}?range=${encodeURIComponent(timeframe)}`);
        })
            .then((res) => {
                if (!res || cancelled) return;
                const { data } = res;
                if (data.success && data.data) {
                    setChartData(data.data);
                } else {
                    setError('Chart data unavailable for this symbol.');
                }
            })
            .catch(() => {
                if (!cancelled) setError('Price chart unavailable for this symbol.');
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [symbol, timeframe]);

    const maList = useMemo(
        () => (Array.isArray(indicatorParams.maList) && indicatorParams.maList.length > 0
            ? indicatorParams.maList
            : DEFAULT_MA_ITEMS),
        [indicatorParams.maList]
    );

    // Precompute indicators for display & legend values using editable parameters
    const computedIndicators = useMemo(() => {
        const candles = chartData?.candles || [];
        if (!candles.length) return { maSeriesMap: {} };

        const maSeriesMap = {};
        let firstEmaSeries = null;
        let firstSmaSeries = null;

        for (const ma of maList) {
            if (!ma.enabled) continue;
            const series = computeMA(candles, ma.type, ma.period);
            const smoothing = (
                ma.showSmoothing
                && ma.smoothingMethod
                && ma.smoothingMethod !== 'None'
                && series.length > 0
            )
                ? computeSeriesSmoothing(series, ma.smoothingMethod, ma.smoothingLength || 10)
                : [];
            maSeriesMap[ma.id] = { data: series, smoothing };
            if (!firstEmaSeries && ma.type === 'EMA') firstEmaSeries = series;
            if (!firstSmaSeries && ma.type === 'SMA') firstSmaSeries = series;
        }

        const pRsi = Math.max(2, Math.round(Number(indicatorParams.rsi14?.period) || 14));
        const rsiData = enabledIndicators.rsi14 ? computeRSI(candles, pRsi) : [];
        const pRsiMa = Math.max(2, Math.round(Number(indicatorParams.rsi14?.maPeriod) || 14));
        const rsiMaData = (enabledIndicators.rsi14 && indicatorParams.rsi14?.showMa && rsiData.length >= pRsiMa)
            ? computeSMA(rsiData.map(r => ({ time: r.time, close: r.value })), pRsiMa)
            : [];
        return {
            maSeriesMap,
            ema: firstEmaSeries || [],
            sma200: firstSmaSeries || [],
            rsi14: rsiData,
            rsiMa: rsiMaData,
        };
    }, [chartData, maList, enabledIndicators.rsi14, indicatorParams.rsi14]);

    // Ensure Candle Inspector always has EMA / SMA / RSI readings even when indicators are toggled off
    const inspectorIndicators = useMemo(() => {
        if (inspectedCandleIdx == null || !chartData?.candles?.length) return null;
        const candles = chartData.candles;
        const pEma = Math.max(1, Math.round(Number(indicatorParams?.ema?.period) || 20));
        const p200 = Math.max(1, Math.round(Number(indicatorParams?.sma200?.period) || 200));
        const pRsi = Math.max(2, Math.round(Number(indicatorParams?.rsi14?.period) || 14));
        return {
            ema: computedIndicators?.ema?.length ? computedIndicators.ema : computeEMA(candles, pEma),
            sma200: computedIndicators?.sma200?.length ? computedIndicators.sma200 : computeSMA(candles, p200),
            rsi14: computedIndicators?.rsi14?.length ? computedIndicators.rsi14 : computeRSI(candles, pRsi),
        };
    }, [inspectedCandleIdx, chartData, indicatorParams, computedIndicators]);

    // Auto-detect multi-bar Price Action Chart Patterns & latest Candlestick signal for the active timeframe
    const patternAnalysis = useMemo(() => {
        const candles = chartData?.candles || [];
        if (candles.length < 5) return { chartPatterns: [], latestCandle: null };
        const chartPatterns = detectPriceActionPatterns(candles, timeframe);
        const lastIdx = candles.length - 1;
        const latestCandle = detectCandlestickPattern(candles, lastIdx);
        return {
            chartPatterns,
            latestCandle: (latestCandle && latestCandle.name !== 'Bullish Candle' && latestCandle.name !== 'Bearish Candle')
                ? { ...latestCandle, idx: lastIdx }
                : null,
        };
    }, [chartData, timeframe]);

    // Build / update Lightweight Charts instance
    useEffect(() => {
        const el = containerRef.current;
        if (!el || !chartData?.candles?.length) return;

        candlesRef.current = chartData.candles;
        const timesSec = chartData.candles.map(c => toUnixSec(c.time));
        candleTimesRef.current = timesSec;
        if (timesSec.length >= 2) {
            const diffs = [];
            for (let i = 1; i < Math.min(timesSec.length, 20); i++) {
                const diff = timesSec[i] - timesSec[i - 1];
                if (diff > 0) diffs.push(diff);
            }
            diffs.sort((a, b) => a - b);
            barStepSecRef.current = diffs.length ? diffs[Math.floor(diffs.length / 2)] : 86400;
            const totalSpan = timesSec[timesSec.length - 1] - timesSec[0];
            calendarStepSecRef.current = totalSpan > 0 ? totalSpan / (timesSec.length - 1) : barStepSecRef.current;
        } else {
            barStepSecRef.current = 86400;
            calendarStepSecRef.current = 86400;
        }

        const isPositive = chartData.periodChange >= 0;
        const lineColor = isPositive ? '#10b981' : '#ef4444';
        const topFill = isPositive ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.26)';
        const bottomFill = isPositive ? 'rgba(16, 185, 129, 0.01)' : 'rgba(239, 68, 68, 0.01)';

        const textColor = isLight ? '#475569' : '#94a3b8';
        const gridColor = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.045)';
        const borderColor = isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.08)';

        const chart = createChart(el, {
            width: el.clientWidth,
            height: el.clientHeight || effectiveHeight,
            layout: {
                background: { type: ColorType.Solid, color: 'transparent' },
                textColor,
                fontFamily: 'inherit',
                fontSize: 11,
            },
            grid: {
                vertLines: { color: gridColor },
                horzLines: { color: gridColor },
            },
            crosshair: {
                mode: CrosshairMode.Normal,
                vertLine: { color: 'rgba(212, 175, 55, 0.5)', labelBackgroundColor: '#d4af37', style: 2 },
                horzLine: { color: 'rgba(212, 175, 55, 0.5)', labelBackgroundColor: '#d4af37', style: 2 },
            },
            rightPriceScale: {
                borderColor,
                scaleMargins: { top: 0.07, bottom: 0.16 },
            },
            timeScale: {
                borderColor,
                timeVisible: chartData.intraday,
                secondsVisible: false,
                rightOffset: 18,
            },
            localization: {
                ...(chartData.intraday ? {
                    timeFormatter: (t) => formatCrosshairTime(t, true),
                } : {}),
            },
            handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
            ...getChartInteractionOptions(activeToolRef.current === 'pan'),
        });

        const rupeePriceFormat = {
            type: 'custom',
            minMove: 0.05,
            formatter: (p) => `₹${Number(p).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
        };
        const volumePriceFormat = {
            type: 'custom',
            minMove: 1,
            formatter: (v) => formatVolume(v),
        };
        const numericPriceFormat = {
            type: 'custom',
            minMove: 0.01,
            formatter: (v) => Number(v).toFixed(2),
        };

        let mainSeries;
        if (chartType === 'candles') {
            mainSeries = chart.addSeries(CandlestickSeries, {
                upColor: '#10b981',
                downColor: '#ef4444',
                borderUpColor: '#10b981',
                borderDownColor: '#ef4444',
                wickUpColor: '#10b981',
                wickDownColor: '#ef4444',
                priceFormat: rupeePriceFormat,
            });
            mainSeries.setData(
                chartData.candles.map(c => ({
                    time: c.time,
                    open: c.open,
                    high: c.high,
                    low: c.low,
                    close: c.close,
                }))
            );
        } else {
            mainSeries = chart.addSeries(AreaSeries, {
                lineColor,
                topColor: topFill,
                bottomColor: bottomFill,
                lineWidth: 2,
                priceLineVisible: true,
                lastValueVisible: true,
                priceFormat: rupeePriceFormat,
            });
            mainSeries.setData(
                chartData.candles.map(c => ({
                    time: c.time,
                    value: c.close,
                }))
            );
        }

        // Volume histogram at bottom of main price pane (formatted in M/K, never ₹)
        const hasVolume = chartData.candles.some(c => c.volume > 0);
        if (hasVolume) {
            const volumeSeries = chart.addSeries(HistogramSeries, {
                priceFormat: volumePriceFormat,
                priceScaleId: '',
                lastValueVisible: true,
                priceLineVisible: false,
            });
            volumeSeries.priceScale().applyOptions({
                scaleMargins: { top: 0.85, bottom: 0 },
            });
            volumeSeries.setData(
                chartData.candles.map(c => ({
                    time: c.time,
                    value: c.volume,
                    color: c.close >= c.open
                        ? 'rgba(16, 185, 129, 0.28)'
                        : 'rgba(239, 68, 68, 0.28)',
                }))
            );
        }

        // Price overlay indicators (supports multiple customizable EMA / SMA / WMA + optional Smoothing Lines)
        for (const ma of maList) {
            if (!ma.enabled) continue;
            const entry = computedIndicators.maSeriesMap?.[ma.id];
            const seriesData = entry?.data;
            if (!seriesData?.length) continue;

            const indSeries = chart.addSeries(LineSeries, {
                color: ma.color || '#2962ff',
                lineWidth: 1.8,
                priceLineVisible: false,
                lastValueVisible: true,
                crosshairMarkerVisible: false,
                priceFormat: rupeePriceFormat,
            });
            indSeries.setData(seriesData);

            if (entry.smoothing?.length) {
                const smoothSeries = chart.addSeries(LineSeries, {
                    color: ma.smoothingColor || '#f59e0b',
                    lineWidth: 1.4,
                    priceLineVisible: false,
                    lastValueVisible: true,
                    crosshairMarkerVisible: false,
                    priceFormat: rupeePriceFormat,
                });
                smoothSeries.setData(entry.smoothing);
            }
        }

        // Editable RSI sub-pane (+ optional Signal MA), formatted strictly as 0-100 oscillator (no ₹)
        if (enabledIndicators.rsi14 && computedIndicators.rsi14?.length) {
            const panes = chart.panes?.();
            if (panes?.[0]) panes[0].setStretchFactor(3.0);
            const rsiPane = chart.addPane();
            rsiPane.setStretchFactor(1.0);
            const rsiSeries = rsiPane.addSeries(LineSeries, {
                color: indicatorParams.rsi14?.color || '#a855f7',
                lineWidth: 1.8,
                priceLineVisible: false,
                lastValueVisible: true,
                priceFormat: numericPriceFormat,
                autoscaleInfoProvider: (original) => {
                    const res = original();
                    if (!res || !res.priceRange) return { priceRange: { minValue: 20, maxValue: 80 } };
                    return {
                        priceRange: {
                            minValue: Math.min(20, res.priceRange.minValue),
                            maxValue: Math.max(80, res.priceRange.maxValue),
                        },
                    };
                },
            });
            rsiSeries.setData(computedIndicators.rsi14);
            if (indicatorParams.rsi14?.showMa && computedIndicators.rsiMa?.length) {
                const rsiMaSeries = rsiPane.addSeries(LineSeries, {
                    color: indicatorParams.rsi14?.maColor || '#eab308',
                    lineWidth: 1.4,
                    priceLineVisible: false,
                    lastValueVisible: true,
                    crosshairMarkerVisible: false,
                    priceFormat: numericPriceFormat,
                });
                rsiMaSeries.setData(computedIndicators.rsiMa);
            }
            rsiSeries.createPriceLine({ price: 70, color: 'rgba(239, 68, 68, 0.5)', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'OB' });
            rsiSeries.createPriceLine({ price: 50, color: 'rgba(148, 163, 184, 0.3)', lineWidth: 1, lineStyle: 3, axisLabelVisible: false });
            rsiSeries.createPriceLine({ price: 30, color: 'rgba(16, 185, 129, 0.5)', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'OS' });
        }

        // Default to a readable recent window on multi-year daily/weekly charts so users can scroll back freely
        const totalBars = chartData.candles.length;
        const activeTf = chartData.timeframe || prefsRef.current.timeframe;
        if (!chartData.intraday && totalBars > 180 && (activeTf === '1D' || activeTf === '1W')) {
            const initialBarsToShow = activeTf === '1D' ? 160 : 220;
            chart.timeScale().setVisibleLogicalRange({
                from: Math.max(0, totalBars - initialBarsToShow),
                to: totalBars + 6,
            });
        } else {
            chart.timeScale().fitContent();
        }
        chartRef.current = chart;
        seriesRef.current = mainSeries;

        const candleMap = new Map(
            chartData.candles.map((c, idx) => [
                String(c.time),
                {
                    ...c,
                    index: idx,
                    prevClose: idx > 0 ? chartData.candles[idx - 1].close : c.open,
                },
            ])
        );
        chart.subscribeCrosshairMove((param) => {
            if (!param || !param.time) {
                setHoverPoint(null);
                return;
            }
            const c = candleMap.get(String(param.time));
            if (c) setHoverPoint(c);
        });

        const renderCtx = {
            chart,
            series: mainSeries,
            candleTimes: timesSec,
            calendarStepSec: calendarStepSecRef.current,
            barStepSec: barStepSecRef.current,
            removed: false,
        };
        const bumpTick = () => {
            if (renderCtx.removed || !containerRef.current) return;
            const w = containerRef.current.clientWidth || 800;
            const ch = containerRef.current.clientHeight || effectiveHeight;
            const p0h = chart.paneSize?.(0)?.height;
            const oh = p0h && p0h > 40 ? p0h : Math.max(120, ch - 28);
            const tsw = chart.timeScale?.()?.width?.();
            const pw = tsw > 0 ? tsw : Math.max(200, w - 70);
            setOverlayState(prev => ({
                tick: prev.tick + 1,
                svgWidth: w,
                overlayHeight: oh,
                plotWidth: pw,
                renderCtx,
            }));
        };
        chart.timeScale().subscribeVisibleLogicalRangeChange(bumpTick);
        chart.timeScale().subscribeVisibleTimeRangeChange(bumpTick);

        const findHitCandleAtPoint = (x, y) => {
            if (x == null || y == null || isNaN(x) || isNaN(y)) return null;
            const pane0H = chart.paneSize?.(0)?.height;
            const plotH = pane0H && pane0H > 40 ? pane0H : Math.max(120, effectiveHeight - 28);
            const plotW = chart.timeScale?.()?.width?.() || el.clientWidth;
            if (x < 0 || x > plotW || y < 0 || y > plotH) return null;

            const logical = chart.timeScale().coordinateToLogical(x);
            if (logical == null || isNaN(logical)) return null;
            const idx = Math.round(logical);
            if (idx < 0 || idx >= chartData.candles.length) return null;

            const barX = chart.timeScale().logicalToCoordinate(idx);
            if (barX == null || isNaN(barX) || Math.abs(x - barX) > 14) return null;

            const bar = chartData.candles[idx];
            if (chartType === 'area') {
                const yClose = mainSeries.priceToCoordinate(Number(bar.close));
                if (yClose == null || isNaN(yClose)) return null;
                return Math.abs(y - yClose) <= 16 ? idx : null;
            }

            const yHigh = mainSeries.priceToCoordinate(Number(bar.high));
            const yLow = mainSeries.priceToCoordinate(Number(bar.low));
            if (yHigh == null || yLow == null || isNaN(yHigh) || isNaN(yLow)) return null;
            const minY = Math.min(yHigh, yLow) - 8;
            const maxY = Math.max(yHigh, yLow) + 8;
            return y >= minY && y <= maxY ? idx : null;
        };

        let holdTimer = null;
        let holdOrigin = null;
        let holdOpened = false;

        const clearHold = () => {
            if (holdTimer) {
                clearTimeout(holdTimer);
                holdTimer = null;
            }
            holdOrigin = null;
        };

        const startHoldCheck = (clientX, clientY, requireHold) => {
            if (!requireHold) return;
            if (activeToolRef.current !== 'pan' || dragStateRef.current || recentDrawingClickRef.current) return;
            const rect = el.getBoundingClientRect();
            const x = clientX - rect.left;
            const y = clientY - rect.top;
            const hitIdx = findHitCandleAtPoint(x, y);
            if (hitIdx === null) return;

            clearHold();
            holdOpened = false;
            holdOrigin = { x: clientX, y: clientY };
            holdTimer = setTimeout(() => {
                holdTimer = null;
                holdOpened = true;
                if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                    try { navigator.vibrate(14); } catch { /* ignore */ }
                }
                setInspectedCandleIdx(hitIdx);
                setTimeout(() => { holdOpened = false; }, 350);
            }, 420);
        };

        const onPointerDown = (e) => {
            const isMobileOrTouch = window.innerWidth <= 768 || e.pointerType === 'touch';
            if (isMobileOrTouch && (e.pointerType === 'touch' || e.button === 0)) {
                startHoldCheck(e.clientX, e.clientY, true);
            }
        };
        const onPointerMove = (e) => {
            if (!holdTimer || !holdOrigin) return;
            if (Math.hypot(e.clientX - holdOrigin.x, e.clientY - holdOrigin.y) > 10) {
                clearHold();
            }
        };
        const onTouchStart = (e) => {
            if (window.innerWidth > 768) return;
            if (!e.touches || e.touches.length !== 1) {
                clearHold();
                return;
            }
            if (!holdTimer) {
                startHoldCheck(e.touches[0].clientX, e.touches[0].clientY, true);
            }
        };
        const onTouchMove = (e) => {
            if (!holdTimer || !holdOrigin || !e.touches || e.touches.length !== 1) {
                clearHold();
                return;
            }
            if (Math.hypot(e.touches[0].clientX - holdOrigin.x, e.touches[0].clientY - holdOrigin.y) > 10) {
                clearHold();
            }
        };

        el.addEventListener('pointerdown', onPointerDown, true);
        el.addEventListener('pointermove', onPointerMove, true);
        el.addEventListener('pointerup', clearHold, true);
        el.addEventListener('pointercancel', clearHold, true);
        el.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
        el.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
        el.addEventListener('touchend', clearHold, true);
        el.addEventListener('touchcancel', clearHold, true);

        chart.subscribeClick((param) => {
            setSelectedId(null);
            if (activeToolRef.current !== 'pan' || dragStateRef.current || recentDrawingClickRef.current) return;
            // Mobile mode (<=768px) opens Candle Overview ONLY on click-and-hold, never on normal tap
            if (window.innerWidth <= 768 || holdOpened) return;
            if (!param || !param.point) return;
            const hitIdx = findHitCandleAtPoint(param.point.x, param.point.y);
            if (hitIdx !== null) {
                setInspectedCandleIdx(hitIdx);
            }
        });

        let lastObsW = Math.round(el.clientWidth || 0);
        let lastObsH = Math.round(el.clientHeight || effectiveHeight);
        const resizeObserver = new ResizeObserver((entries) => {
            if (entries[0] && containerRef.current) {
                const nextW = Math.round(entries[0].contentRect.width);
                const nextH = Math.round(entries[0].contentRect.height);
                if (nextW > 0 && nextH > 0 && (Math.abs(nextW - lastObsW) >= 1 || Math.abs(nextH - lastObsH) >= 1)) {
                    lastObsW = nextW;
                    lastObsH = nextH;
                    chart.applyOptions({ width: nextW, height: nextH });
                    bumpTick();
                }
            }
        });
        resizeObserver.observe(el);

        const rafId = requestAnimationFrame(bumpTick);
        const syncTimer = setTimeout(bumpTick, 80);

        return () => {
            renderCtx.removed = true;
            clearHold();
            el.removeEventListener('pointerdown', onPointerDown, true);
            el.removeEventListener('pointermove', onPointerMove, true);
            el.removeEventListener('pointerup', clearHold, true);
            el.removeEventListener('pointercancel', clearHold, true);
            el.removeEventListener('touchstart', onTouchStart, true);
            el.removeEventListener('touchmove', onTouchMove, true);
            el.removeEventListener('touchend', clearHold, true);
            el.removeEventListener('touchcancel', clearHold, true);
            cancelAnimationFrame(rafId);
            clearTimeout(syncTimer);
            resizeObserver.disconnect();
            chartRef.current = null;
            seriesRef.current = null;
            chart.remove();
        };
    }, [chartData, chartType, isLight, isExpanded, effectiveHeight, enabledIndicators, computedIndicators, indicatorParams, maList]);

    // Update pan interaction cleanly when switching tools
    useEffect(() => {
        if (chartRef.current) {
            chartRef.current.applyOptions(getChartInteractionOptions(activeTool === 'pan'));
        }
    }, [activeTool]);

    // ── Coordinate Conversions: Pixel <-> (unixSec, price) ──────────────────
    const pixelToPoint = useCallback((x, y, applyMagnet = false) => {
        const chart = chartRef.current;
        const series = seriesRef.current;
        const times = candleTimesRef.current;
        const candles = candlesRef.current;
        if (!chart || !series || times.length === 0) return null;

        const rawPrice = series.coordinateToPrice(y);
        const logical = chart.timeScale().coordinateToLogical(x);
        if (rawPrice == null || logical == null || isNaN(rawPrice) || isNaN(logical)) return null;

        const n = times.length;
        const calStep = calendarStepSecRef.current || 86400;
        let unixSec;
        if (logical <= 0) {
            unixSec = times[0] + logical * calStep;
        } else if (logical >= n - 1) {
            unixSec = times[n - 1] + (logical - (n - 1)) * calStep;
        } else {
            const idx = Math.floor(logical);
            const frac = logical - idx;
            unixSec = times[idx] + frac * (times[Math.min(n - 1, idx + 1)] - times[idx]);
        }

        let finalPrice = Number(rawPrice.toFixed(2));
        let snapped = false;

        // TradingView-style OHLC Magnet snap (only when close vertically to O/H/L/C of nearest bar)
        if (applyMagnet) {
            const nearestIdx = Math.max(0, Math.min(n - 1, Math.round(logical)));
            if (Math.abs(logical - nearestIdx) < 1.2 && candles[nearestIdx]) {
                const c = candles[nearestIdx];
                const candidates = [c.high, c.low, c.open, c.close];
                let bestDiffPx = 18; // max 18px vertical snap tolerance
                let bestPrice = finalPrice;
                for (const p of candidates) {
                    const py = series.priceToCoordinate(p);
                    if (py != null && !isNaN(py)) {
                        const dPx = Math.abs(py - y);
                        if (dPx < bestDiffPx) {
                            bestDiffPx = dPx;
                            bestPrice = p;
                            snapped = true;
                        }
                    }
                }
                if (snapped) {
                    finalPrice = Number(bestPrice.toFixed(2));
                    unixSec = times[nearestIdx];
                }
            }
        }

        return { time: Math.round(unixSec), price: Math.max(0.05, finalPrice), snapped };
    }, []);

    const pointToPixel = useCallback((pt) => {
        const chart = chartRef.current;
        const series = seriesRef.current;
        const times = candleTimesRef.current;
        if (!chart || !series || !pt || times.length === 0) return null;

        const y = series.priceToCoordinate(pt.price);
        if (y == null || isNaN(y)) return null;

        const n = times.length;
        const calStep = calendarStepSecRef.current || 86400;
        let logical;
        if (pt.time <= times[0]) {
            logical = (pt.time - times[0]) / calStep;
        } else if (pt.time >= times[n - 1]) {
            logical = (n - 1) + (pt.time - times[n - 1]) / calStep;
        } else {
            let lo = 0;
            let hi = n - 1;
            while (lo < hi - 1) {
                const mid = (lo + hi) >> 1;
                if (times[mid] <= pt.time) lo = mid;
                else hi = mid;
            }
            const span = times[hi] - times[lo];
            const frac = span > 0 ? (pt.time - times[lo]) / span : 0;
            logical = lo + frac;
        }

        // CRITICAL: Lightweight Charts' logicalToCoordinate() requires integer logical indices
        // (it returns 0 whenever !Number.isInteger(index)). Interpolate cleanly between adjacent integers!
        const floorIdx = Math.floor(logical);
        const subFrac = logical - floorIdx;
        const x0 = chart.timeScale().logicalToCoordinate(floorIdx);
        const x1 = chart.timeScale().logicalToCoordinate(floorIdx + 1);
        if (x0 == null || x1 == null || isNaN(x0) || isNaN(x1)) return null;

        const x = x0 + subFrac * (x1 - x0);
        return { x, y };
    }, []);

    const getLocalCoords = (e) => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return null;
        return { x: e.clientX - rect.left, y: e.clientY - rect.top, width: rect.width, height: rect.height };
    };

    // Apply Shift-key 0/45/90 deg constraint for trend lines
    const applyAngleConstraint = (p1, p2, shiftKey) => {
        if (!shiftKey || !p1 || !p2) return p2;
        const c1 = pointToPixel(p1);
        const c2 = pointToPixel(p2);
        if (!c1 || !c2) return p2;
        const dx = c2.x - c1.x;
        const dy = c2.y - c1.y;
        const absDx = Math.abs(dx);
        const absDy = Math.abs(dy);
        if (absDy < absDx * 0.35) {
            return { ...p2, price: p1.price }; // flat horizontal
        }
        return p2;
    };

    // Estimate smart visible TP/SL spread so Long/Short position boxes fit any timeframe cleanly
    const getVisiblePriceSpan = useCallback((fallbackPrice) => {
        const series = seriesRef.current;
        const paneH = chartRef.current?.paneSize?.(0)?.height || effectiveHeight - 28;
        if (series && paneH > 40) {
            const topP = series.coordinateToPrice(10);
            const botP = series.coordinateToPrice(paneH - 10);
            if (topP != null && botP != null && topP > botP) {
                return topP - botP;
            }
        }
        return fallbackPrice * 0.1;
    }, [effectiveHeight]);

    // ── Overlay Mouse Interactions (Create / Ghost / Click-or-Drag Draw) ─────
    const finalizeTwoPointShape = useCallback((draft, endPt, toolUsed) => {
        if (toolUsed === 'measure') {
            setMeasureResult({ p1: draft.p1, p2: endPt });
            setDraftDrawing(null);
            return;
        }
        const finalized = { ...draft, p2: endPt };
        updateDrawings(prev => [...prev, finalized], { debounceMs: 150 });
        setSelectedId(finalized.id);
        setDraftDrawing(null);
        if (!stayInTool) setActiveTool('pan');
    }, [stayInTool, updateDrawings]);

    const handleOverlayMouseDown = (e) => {
        if (activeTool === 'pan' || e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        const coords = getLocalCoords(e);
        if (!coords) return;
        const useMag = e.ctrlKey || e.metaKey ? !magnetEnabled : magnetEnabled;
        const pt = pixelToPoint(coords.x, coords.y, useMag);
        if (!pt) return;

        const id = makeDrawingId();
        const color = defaultColorForTool(activeTool, isLight);

        if (activeTool === 'hline' || activeTool === 'hray') {
            updateDrawings(prev => [
                ...prev,
                {
                    id,
                    type: activeTool,
                    price: pt.price,
                    startTime: pt.time,
                    color,
                    dashed: false,
                    width: 2,
                },
            ], { debounceMs: 150 });
            setSelectedId(id);
            if (!stayInTool) setActiveTool('pan');
            return;
        }

        if (activeTool === 'long' || activeTool === 'short') {
            const step = barStepSecRef.current || 86400;
            const visibleSpan = getVisiblePriceSpan(pt.price);
            const rewardDelta = Math.max(0.5, Number((visibleSpan * 0.16).toFixed(2)));
            const riskDelta = Math.max(0.25, Number((visibleSpan * 0.08).toFixed(2)));
            const endTime = pt.time + step * 16;

            const targetPrice = activeTool === 'long'
                ? Number((pt.price + rewardDelta).toFixed(2))
                : Number(Math.max(0.1, pt.price - rewardDelta).toFixed(2));
            const stopPrice = activeTool === 'long'
                ? Number(Math.max(0.1, pt.price - riskDelta).toFixed(2))
                : Number((pt.price + riskDelta).toFixed(2));

            updateDrawings(prev => [
                ...prev,
                {
                    id,
                    type: activeTool,
                    startTime: pt.time,
                    endTime,
                    entry: pt.price,
                    target: targetPrice,
                    stop: stopPrice,
                },
            ], { debounceMs: 150 });
            setSelectedId(id);
            if (!stayInTool) setActiveTool('pan');
            return;
        }

        if (activeTool === 'text') {
            setTextEditor({
                mode: 'create',
                pt: { time: pt.time, price: pt.price },
                x: coords.x,
                y: coords.y,
                value: '',
                color,
                fontSize: 13,
            });
            return;
        }

        if (activeTool === 'brush') {
            const brushPt = pixelToPoint(coords.x, coords.y, false) || pt;
            lastBrushPxRef.current = { x: coords.x, y: coords.y };
            setDraftDrawing({
                id,
                type: 'brush',
                points: [{ time: brushPt.time, price: brushPt.price }],
                color,
                dashed: false,
                width: 2.2,
            });
            return;
        }

        // Hybrid Click-Move-Click OR Press-Drag-Release for line, ray, rect, fib, measure
        if (!draftDrawing) {
            draftStartPxRef.current = { x: coords.x, y: coords.y };
            setMeasureResult(null);
            setDraftDrawing({ id, type: activeTool, p1: pt, p2: pt, color, dashed: false, width: 2 });
        } else {
            const endPt = activeTool === 'line' || activeTool === 'ray'
                ? applyAngleConstraint(draftDrawing.p1, pt, e.shiftKey)
                : pt;
            finalizeTwoPointShape(draftDrawing, endPt, activeTool);
            draftStartPxRef.current = null;
        }
    };

    const handleOverlayMouseMove = (e) => {
        if (activeTool === 'pan') {
            if (cursorPreview) setCursorPreview(null);
            return;
        }
        e.stopPropagation();
        const coords = getLocalCoords(e);
        if (!coords) return;
        const isBrush = activeTool === 'brush';
        const useMag = isBrush ? false : (e.ctrlKey || e.metaKey ? !magnetEnabled : magnetEnabled);
        const pt = pixelToPoint(coords.x, coords.y, useMag);
        if (!pt) return;

        const snapPx = pointToPixel(pt);
        setCursorPreview({
            pt,
            snapped: pt.snapped,
            x: snapPx ? snapPx.x : coords.x,
            y: snapPx ? snapPx.y : coords.y,
        });

        if (draftDrawing) {
            if (draftDrawing.type === 'brush') {
                const lastPx = lastBrushPxRef.current;
                if (!lastPx || Math.hypot(coords.x - lastPx.x, coords.y - lastPx.y) >= 4) {
                    lastBrushPxRef.current = { x: coords.x, y: coords.y };
                    setDraftDrawing(prev => (
                        prev && prev.type === 'brush' && prev.points.length < 400
                            ? { ...prev, points: [...prev.points, { time: pt.time, price: pt.price }] }
                            : prev
                    ));
                }
            } else {
                const endPt = activeTool === 'line' || activeTool === 'ray'
                    ? applyAngleConstraint(draftDrawing.p1, pt, e.shiftKey)
                    : pt;
                setDraftDrawing(prev => (prev ? { ...prev, p2: endPt } : null));
            }
        }
    };

    const handleOverlayMouseUp = (e) => {
        if (!draftDrawing) return;
        e.stopPropagation();
        if (draftDrawing.type === 'brush') {
            lastBrushPxRef.current = null;
            const pts = draftDrawing.points || [];
            if (pts.length >= 2) {
                const finalizedBrush = { ...draftDrawing };
                updateDrawings(prev => [...prev, finalizedBrush], { debounceMs: 150 });
                setSelectedId(finalizedBrush.id);
                if (!stayInTool) setActiveTool('pan');
            }
            setDraftDrawing(null);
            return;
        }
        if (!draftStartPxRef.current) return;
        const coords = getLocalCoords(e);
        if (!coords) return;
        const dist = Math.hypot(coords.x - draftStartPxRef.current.x, coords.y - draftStartPxRef.current.y);
        // If user intentionally press-dragged > 10px, finish drawing cleanly on release!
        if (dist > 10) {
            const useMag = e.ctrlKey || e.metaKey ? !magnetEnabled : magnetEnabled;
            const pt = pixelToPoint(coords.x, coords.y, useMag);
            if (pt) {
                const endPt = activeTool === 'line' || activeTool === 'ray'
                    ? applyAngleConstraint(draftDrawing.p1, pt, e.shiftKey)
                    : pt;
                finalizeTwoPointShape(draftDrawing, endPt, activeTool);
            }
            draftStartPxRef.current = null;
        }
    };

    // ── Direct Dragging of Existing Shapes & Handles (No Two-Click Friction!) ─
    const startShapeDrag = (e, drawing, handleKey) => {
        if (activeToolRef.current !== 'pan') return;
        e.stopPropagation();
        e.preventDefault();
        recentDrawingClickRef.current = 1;
        setSelectedId(drawing.id);

        const coords = getLocalCoords(e);
        if (!coords) return;
        const startPt = pixelToPoint(coords.x, coords.y, false);
        if (!startPt) return;

        // Lock chart panning immediately so dragging NEVER scrolls the chart
        if (chartRef.current) {
            chartRef.current.applyOptions(getChartInteractionOptions(false));
        }

        const initialHandlePrice = (() => {
            if (drawing.type === 'hline' || drawing.type === 'hray') return drawing.price;
            if (drawing.type === 'text' && drawing.p1) return drawing.p1.price;
            if ((handleKey === 'p1' || handleKey === 'p2') && drawing[handleKey]) return drawing[handleKey].price;
            if (handleKey === 'target') return drawing.target;
            if (handleKey === 'stop') return drawing.stop;
            if (handleKey === 'entry' || ((drawing.type === 'long' || drawing.type === 'short') && handleKey === 'move')) return drawing.entry;
            return startPt.price;
        })();

        const handleLabel = (() => {
            if (handleKey === 'target') return 'Target';
            if (handleKey === 'stop') return 'Stop Loss';
            if (handleKey === 'entry') return 'Entry';
            if (handleKey === 'endTime') return 'Width';
            if (handleKey === 'p1' || handleKey === 'p2' || handleKey === 'start') return 'Point';
            if (handleKey === 'price') return 'Price';
            return 'Move';
        })();

        const initialPx = pointToPixel({ time: startPt.time, price: initialHandlePrice });
        setDragPreview({
            x: initialPx ? initialPx.x : coords.x,
            y: initialPx ? initialPx.y : coords.y,
            price: initialHandlePrice,
            label: handleLabel,
            snapped: false,
        });

        dragStateRef.current = {
            drawingId: drawing.id,
            handleKey,
            handleLabel,
            startPt,
            moved: false,
            orig: JSON.parse(JSON.stringify(drawing)),
            origDrawings: JSON.parse(JSON.stringify(drawingsRef.current || [])),
        };

        const onMove = (moveEvt) => {
            const st = dragStateRef.current;
            if (!st) return;
            const c = getLocalCoords(moveEvt);
            if (!c) return;
            const useMag = moveEvt.ctrlKey || moveEvt.metaKey ? !magnetEnabled : (magnetEnabled && handleKey !== 'move');
            const pt = pixelToPoint(c.x, c.y, useMag);
            if (!pt) return;

            st.moved = true;
            const dTime = pt.time - st.startPt.time;
            const dPrice = pt.price - st.startPt.price;
            const orig = st.orig;

            let displayPrice = pt.price;
            if (orig.type === 'line' || orig.type === 'ray') {
                if ((st.handleKey === 'p1' || st.handleKey === 'p2') && moveEvt.shiftKey) {
                    const anchor = st.handleKey === 'p1' ? orig.p2 : orig.p1;
                    displayPrice = anchor.price;
                }
            } else if (orig.type === 'long' || orig.type === 'short') {
                if (st.handleKey === 'target') {
                    displayPrice = Number((orig.type === 'long' ? Math.max(pt.price, orig.entry + 0.05) : Math.min(pt.price, orig.entry - 0.05)).toFixed(2));
                } else if (st.handleKey === 'stop') {
                    displayPrice = Number((orig.type === 'long' ? Math.min(pt.price, orig.entry - 0.05) : Math.max(pt.price, orig.entry + 0.05)).toFixed(2));
                } else if (st.handleKey === 'move' || st.handleKey === 'entry') {
                    displayPrice = Number(Math.max(0.05, orig.entry + dPrice).toFixed(2));
                } else if (st.handleKey === 'endTime') {
                    displayPrice = orig.entry;
                }
            } else if (orig.type === 'text' && orig.p1) {
                displayPrice = Number(Math.max(0.05, orig.p1.price + dPrice).toFixed(2));
            }

            const previewPx = pointToPixel({ time: pt.time, price: displayPrice });
            setDragPreview({
                x: previewPx ? previewPx.x : c.x,
                y: previewPx ? previewPx.y : c.y,
                price: displayPrice,
                label: st.handleLabel,
                snapped: !!pt.snapped,
            });

            updateDrawings(prev => prev.map(d => {
                if (d.id !== st.drawingId) return d;

                if (d.type === 'hline') {
                    return { ...d, price: pt.price };
                }
                if (d.type === 'hray') {
                    if (st.handleKey === 'start') {
                        return { ...d, startTime: pt.time, price: pt.price };
                    }
                    return { ...d, price: pt.price };
                }

                if (d.type === 'brush' && Array.isArray(orig.points)) {
                    return {
                        ...d,
                        points: orig.points.map(p => ({
                            time: Math.round(p.time + dTime),
                            price: Number(Math.max(0.05, p.price + dPrice).toFixed(2)),
                        })),
                    };
                }

                if (d.type === 'text' && orig.p1) {
                    return {
                        ...d,
                        p1: {
                            time: Math.round(orig.p1.time + dTime),
                            price: Number(Math.max(0.05, orig.p1.price + dPrice).toFixed(2)),
                        },
                    };
                }

                if (d.type === 'line' || d.type === 'ray' || d.type === 'rect' || d.type === 'fib') {
                    if (st.handleKey === 'move') {
                        return {
                            ...d,
                            p1: { time: Math.round(orig.p1.time + dTime), price: Number(Math.max(0.05, orig.p1.price + dPrice).toFixed(2)) },
                            p2: { time: Math.round(orig.p2.time + dTime), price: Number(Math.max(0.05, orig.p2.price + dPrice).toFixed(2)) },
                        };
                    }
                    if (st.handleKey === 'p1' || st.handleKey === 'p2') {
                        const anchor = st.handleKey === 'p1' ? orig.p2 : orig.p1;
                        const updatedPt = (d.type === 'line' || d.type === 'ray') && moveEvt.shiftKey
                            ? { ...pt, price: anchor.price }
                            : pt;
                        return { ...d, [st.handleKey]: updatedPt };
                    }
                    // Rectangle extra diagonal corners
                    if (st.handleKey === 'p1x_p2y') {
                        return {
                            ...d,
                            p1: { ...d.p1, time: pt.time },
                            p2: { ...d.p2, price: pt.price },
                        };
                    }
                    if (st.handleKey === 'p2x_p1y') {
                        return {
                            ...d,
                            p2: { ...d.p2, time: pt.time },
                            p1: { ...d.p1, price: pt.price },
                        };
                    }
                }

                if (d.type === 'long' || d.type === 'short') {
                    if (st.handleKey === 'move' || st.handleKey === 'entry') {
                        return {
                            ...d,
                            startTime: Math.round(orig.startTime + dTime),
                            endTime: Math.round(orig.endTime + dTime),
                            entry: Number(Math.max(0.05, orig.entry + dPrice).toFixed(2)),
                            target: Number(Math.max(0.05, orig.target + dPrice).toFixed(2)),
                            stop: Number(Math.max(0.05, orig.stop + dPrice).toFixed(2)),
                        };
                    }
                    if (st.handleKey === 'target') {
                        const clamped = d.type === 'long' ? Math.max(pt.price, d.entry + 0.05) : Math.min(pt.price, d.entry - 0.05);
                        return { ...d, target: Number(clamped.toFixed(2)) };
                    }
                    if (st.handleKey === 'stop') {
                        const clamped = d.type === 'long' ? Math.min(pt.price, d.entry - 0.05) : Math.max(pt.price, d.entry + 0.05);
                        return { ...d, stop: Number(clamped.toFixed(2)) };
                    }
                    if (st.handleKey === 'endTime') {
                        const minEnd = d.startTime + (barStepSecRef.current || 86400) * 2;
                        return { ...d, endTime: Math.max(pt.time, minEnd) };
                    }
                }
                return d;
            }), { debounceMs: 700, recordHistory: false });
        };

        const onUp = () => {
            const st = dragStateRef.current;
            dragStateRef.current = null;
            setDragPreview(null);
            setTimeout(() => { recentDrawingClickRef.current = 0; }, 220);
            if (st?.moved) {
                pushHistorySnapshot(st.origDrawings);
                scheduleAutosave({ drawingsChanged: true, debounceMs: 80 });
            }
            if (chartRef.current) {
                chartRef.current.applyOptions(getChartInteractionOptions(activeToolRef.current === 'pan'));
            }
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    // Update properties on currently selected shape
    const selectedShape = drawings.find(d => d.id === selectedId) || null;
    const updateSelectedShape = (patch) => {
        if (!selectedId) return;
        updateDrawings(prev => prev.map(d => (d.id === selectedId ? { ...d, ...patch } : d)), { debounceMs: 180 });
    };
    const cloneSelectedShape = () => {
        if (!selectedShape) return;
        const step = barStepSecRef.current || 86400;
        const copy = JSON.parse(JSON.stringify(selectedShape));
        copy.id = makeDrawingId();
        if (copy.type === 'hline') copy.price = Number((copy.price * 1.01).toFixed(2));
        else if (copy.type === 'hray') { copy.price = Number((copy.price * 1.01).toFixed(2)); copy.startTime += step * 2; }
        else if (copy.type === 'brush' && Array.isArray(copy.points)) {
            copy.points = copy.points.map(p => ({ time: p.time + step * 3, price: p.price }));
        } else if (copy.type === 'text' && copy.p1) {
            copy.p1 = { time: copy.p1.time + step * 3, price: copy.p1.price };
        } else if (copy.p1 && copy.p2) {
            copy.p1 = { time: copy.p1.time + step * 3, price: copy.p1.price };
            copy.p2 = { time: copy.p2.time + step * 3, price: copy.p2.price };
        } else if (copy.type === 'long' || copy.type === 'short') {
            copy.startTime += step * 4;
            copy.endTime += step * 4;
        }
        updateDrawings(prev => [...prev, copy], { debounceMs: 150 });
        setSelectedId(copy.id);
    };

    const saveTextAnnotation = (e) => {
        if (e) e.preventDefault();
        if (!textEditor) return;
        const trimmed = textEditor.value.trim();
        if (!trimmed) {
            setTextEditor(null);
            return;
        }
        if (textEditor.mode === 'edit' && textEditor.drawingId) {
            updateDrawings(
                prev => prev.map(d => (d.id === textEditor.drawingId ? { ...d, text: trimmed } : d)),
                { debounceMs: 150 }
            );
            setSelectedId(textEditor.drawingId);
        } else {
            const newId = makeDrawingId();
            updateDrawings(prev => [
                ...prev,
                {
                    id: newId,
                    type: 'text',
                    p1: textEditor.pt,
                    text: trimmed,
                    color: textEditor.color || defaultColorForTool('text', isLight),
                    fontSize: textEditor.fontSize || 13,
                },
            ], { debounceMs: 150 });
            setSelectedId(newId);
            if (!stayInTool) setActiveTool('pan');
        }
        setTextEditor(null);
    };

    const renderPointToPixel = useCallback(
        (pt) => projectChartPointToPixel(overlayState.renderCtx, pt),
        [overlayState]
    );

    const allShapes = draftDrawing ? [...drawings, draftDrawing] : drawings;
    const svgWidth = overlayState.svgWidth || 800;
    const overlayHeight = overlayState.overlayHeight > 40 ? overlayState.overlayHeight : Math.max(120, effectiveHeight - 28);
    const plotWidth = overlayState.plotWidth > 0 ? overlayState.plotWidth : Math.max(200, svgWidth - 70);

    const candlesList = useMemo(() => chartData?.candles || [], [chartData?.candles]);
    const lastCandle = candlesList.length
        ? {
            ...candlesList[candlesList.length - 1],
            prevClose: candlesList.length >= 2 ? candlesList[candlesList.length - 2].close : candlesList[0].open,
        }
        : null;
    const activeCandle = hoverPoint || lastCandle;

    const cmp = chartData?.currentPrice ?? lastCandle?.close ?? null;
    const dayChange = chartData?.dayChange != null
        ? Number(chartData.dayChange)
        : (lastCandle ? Number((lastCandle.close - lastCandle.prevClose).toFixed(2)) : 0);
    const dayChangePct = chartData?.dayChangePct != null
        ? Number(chartData.dayChangePct)
        : (lastCandle?.prevClose > 0 ? Number(((dayChange / lastCandle.prevClose) * 100).toFixed(2)) : 0);
    const dayHigh = chartData?.dayHigh ?? lastCandle?.high ?? null;
    const dayLow = chartData?.dayLow ?? lastCandle?.low ?? null;
    const isDayPos = dayChange >= 0;

    const candleBase = activeCandle ? (activeCandle.prevClose ?? activeCandle.open) : 0;
    const candleChange = activeCandle ? Number((activeCandle.close - candleBase).toFixed(2)) : 0;
    const candleChangePct = candleBase > 0 ? Number(((candleChange / candleBase) * 100).toFixed(2)) : 0;
    const candleTone = candleChange >= 0 ? '#10b981' : '#ef4444';

    const activeIndicatorCount = maList.filter(m => m.enabled).length + (enabledIndicators.rsi14 ? 1 : 0);
    const avgVolume20 = useMemo(() => {
        const nonZero = candlesList.slice(-20).map(c => c.volume).filter(v => v > 0);
        if (!nonZero.length) return 0;
        return Math.round(nonZero.reduce((a, b) => a + b, 0) / nonZero.length);
    }, [candlesList]);
    const activeVolRatio = activeCandle?.volume > 0 && avgVolume20 > 0
        ? (activeCandle.volume / avgVolume20).toFixed(1)
        : null;

    // Look up indicator value at hovered candle time (or latest candle when not hovering)
    const activeTimeKey = activeCandle ? String(activeCandle.time) : null;
    const activeRsiParam = indicatorParams.rsi14 || DEFAULT_INDICATOR_PARAMS.rsi14;
    const activeRsiList = computedIndicators.rsi14 || [];
    const activeRsiPt = (activeTimeKey && activeRsiList.find(p => String(p.time) === activeTimeKey))
        || (activeRsiList.length ? activeRsiList[activeRsiList.length - 1] : null);
    const activeRsiVal = activeRsiPt ? activeRsiPt.value : null;
    const activeRsiMaList = computedIndicators.rsiMa || [];
    const activeRsiMaPt = (activeTimeKey && activeRsiMaList.find(p => String(p.time) === activeTimeKey))
        || (activeRsiMaList.length ? activeRsiMaList[activeRsiMaList.length - 1] : null);
    const activeRsiMaVal = activeRsiMaPt ? activeRsiMaPt.value : null;
    const rsiZone = enabledIndicators.rsi14 ? getRsiZoneBadge(activeRsiVal) : null;

    // Measurement helper
    const measureStats = useMemo(() => {
        const m = activeTool === 'measure' && draftDrawing
            ? { p1: draftDrawing.p1, p2: draftDrawing.p2 }
            : measureResult;
        if (!m || !m.p1 || !m.p2) return null;
        const c1 = renderPointToPixel(m.p1);
        const c2 = renderPointToPixel(m.p2);
        if (!c1 || !c2) return null;
        const delta = m.p2.price - m.p1.price;
        const pct = m.p1.price > 0 ? (delta / m.p1.price) * 100 : 0;
        const step = overlayState.renderCtx?.barStepSec || 86400;
        const bars = Math.max(1, Math.round(Math.abs(m.p2.time - m.p1.time) / step));
        return { c1, c2, delta, pct, bars };
    }, [activeTool, draftDrawing, measureResult, renderPointToPixel, overlayState.renderCtx]);

    // Helper for computing ray end coordinates extended cleanly to plotWidth
    const getRayEnd = (c1, c2, extendRight) => {
        if (!extendRight) return c2;
        const dx = c2.x - c1.x;
        const dy = c2.y - c1.y;
        if (Math.abs(dx) < 0.5) return c2;
        const t = dx > 0 ? (plotWidth - c1.x) / dx : (-c1.x) / dx;
        if (t <= 1) return c2;
        return { x: c1.x + dx * t, y: c1.y + dy * t };
    };

    const renderToolButtons = (vertical) => (
        <>
            {TOOLS.map(tool => {
                const Icon = tool.icon;
                const active = activeTool === tool.id;
                const accent = tool.id === 'long' ? '#10b981' : tool.id === 'short' ? '#ef4444' : 'var(--color-gold)';
                return (
                    <button
                        key={tool.id}
                        type="button"
                        onClick={() => {
                            setDraftDrawing(null);
                            if (tool.id !== 'measure') setMeasureResult(null);
                            setActiveTool(tool.id);
                        }}
                        title={`${tool.label}${tool.shortcut ? ` (${tool.shortcut})` : ''}`}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: vertical ? 'center' : 'flex-start',
                            gap: '5px',
                            width: vertical ? '30px' : 'auto',
                            height: vertical ? '27px' : 'auto',
                            padding: vertical ? '0' : '4px 8px',
                            borderRadius: '7px',
                            border: active ? `1px solid ${accent}` : '1px solid transparent',
                            background: active ? `${accent}24` : 'transparent',
                            color: active ? accent : 'var(--color-text-dim)',
                            fontSize: '0.73rem',
                            fontWeight: active ? 700 : 500,
                            cursor: 'pointer',
                            transition: 'all 0.14s ease',
                            flexShrink: 0,
                        }}
                    >
                        <Icon size={vertical ? 14 : 13} />
                        {!vertical && <span>{tool.label}</span>}
                    </button>
                );
            })}
        </>
    );

    const chartCardNode = (
        <div
            className="card"
            style={{
                padding: isExpanded ? (isCompactScreen ? '0.65rem' : '0.85rem 1rem') : (isCompactScreen ? '0.75rem' : '0.9rem 1.05rem'),
                borderRadius: '14px',
                boxShadow: '0 6px 24px rgba(0, 0, 0, 0.16)',
                ...(isExpanded ? {
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                    boxShadow: '0 24px 64px rgba(0,0,0,0.75)',
                } : {}),
            }}
        >
            {/* ── Top TradingView Header Strip ─────────────────────────────── */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                flexWrap: 'wrap',
                gap: '0.75rem',
                marginBottom: '0.65rem',
                paddingBottom: '0.55rem',
                borderBottom: '1px solid var(--color-border-soft)',
            }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                        <span style={{
                            fontSize: '0.82rem', fontWeight: 800, textTransform: 'uppercase',
                            letterSpacing: '0.04em', color: 'var(--color-text)',
                            display: 'inline-flex', alignItems: 'center', gap: '6px'
                        }}>
                            <Activity size={15} color="var(--color-gold)" />
                            {String(symbol || '').toUpperCase()} · {TIMEFRAMES.find(t => t.key === timeframe)?.label}
                        </span>
                        {chartData && (
                            <>
                                <span style={{
                                    fontSize: '0.88rem',
                                    fontWeight: 800,
                                    color: 'var(--color-text)',
                                    letterSpacing: '0.01em',
                                }}>
                                    {formatPrice(cmp)}
                                </span>
                                <span style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    fontSize: '0.75rem',
                                    fontWeight: 700,
                                    padding: '2px 8px',
                                    borderRadius: '6px',
                                    background: isDayPos ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
                                    color: isDayPos ? '#10b981' : '#ef4444',
                                }}>
                                    {isDayPos ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
                                    {formatSignedPrice(dayChange)} ({formatSignedPct(dayChangePct)})
                                </span>
                                <span style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '0.45rem',
                                    fontSize: '0.72rem',
                                    color: 'var(--color-text-dim)',
                                    padding: '2px 8px',
                                    borderRadius: '6px',
                                    background: 'var(--color-surface-alt)',
                                    border: '1px solid var(--color-border)',
                                }}>
                                    <span>Day H <strong style={{ color: '#10b981' }}>{formatPrice(dayHigh)}</strong></span>
                                    <span style={{ opacity: 0.45 }}>·</span>
                                    <span>L <strong style={{ color: '#ef4444' }}>{formatPrice(dayLow)}</strong></span>
                                </span>
                            </>
                        )}
                        {isAuthenticated && syncStatus !== 'idle' && (
                            syncStatus === 'error' ? (
                                <button
                                    type="button"
                                    onClick={() => flushSave(canonicalSymbol, userId, false)}
                                    title="Failed to sync with server. Click to retry saving to your account."
                                    style={{
                                        display: 'inline-flex', alignItems: 'center', gap: '4px',
                                        fontSize: '0.7rem', fontWeight: 600, padding: '2px 7px',
                                        borderRadius: '6px', border: '1px solid rgba(245, 158, 11, 0.45)',
                                        background: 'rgba(245, 158, 11, 0.12)', color: '#f59e0b', cursor: 'pointer',
                                    }}
                                >
                                    <CloudOff size={11} /> Retry Save
                                </button>
                            ) : (
                                <span
                                    title={
                                        syncStatus === 'saved'
                                            ? `Auto-saved to ${user?.email || 'your account'}${lastSavedAt ? ` at ${lastSavedAt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : ''}`
                                            : syncStatus === 'saving'
                                                ? 'Auto-saving changes to your account...'
                                                : 'Loading saved chart state from your account...'
                                    }
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '4px',
                                        minWidth: '66px',
                                        fontSize: '0.7rem',
                                        fontWeight: 600,
                                        padding: '2px 7px',
                                        borderRadius: '6px',
                                        border: syncStatus === 'saving'
                                            ? '1px solid rgba(212, 175, 55, 0.35)'
                                            : syncStatus === 'saved'
                                                ? '1px solid rgba(16, 185, 129, 0.32)'
                                                : '1px solid var(--color-border)',
                                        background: syncStatus === 'saving'
                                            ? 'rgba(212, 175, 55, 0.1)'
                                            : syncStatus === 'saved'
                                                ? 'rgba(16, 185, 129, 0.1)'
                                                : 'var(--color-surface-alt)',
                                        color: syncStatus === 'saving'
                                            ? 'var(--color-gold)'
                                            : syncStatus === 'saved'
                                                ? '#10b981'
                                                : 'var(--color-text-dim)',
                                    }}
                                >
                                    {(syncStatus === 'saving' || syncStatus === 'loading') ? (
                                        <Loader2 size={11} style={{ animation: 'spin 0.9s linear infinite' }} />
                                    ) : (
                                        <Cloud size={11} />
                                    )}
                                    <span>
                                        {syncStatus === 'loading' ? 'Syncing' : syncStatus === 'saving' ? 'Saving...' : 'Saved'}
                                    </span>
                                </span>
                            )
                        )}
                    </div>

                    {activeCandle && chartData && (
                        <div style={{
                            display: 'flex',
                            flexWrap: isCompactScreen ? 'wrap' : 'nowrap',
                            gap: '0.65rem',
                            marginTop: '0.35rem',
                            minHeight: '20px',
                            fontSize: '0.74rem',
                            fontVariantNumeric: 'tabular-nums',
                            whiteSpace: isCompactScreen ? 'normal' : 'nowrap',
                            overflowX: isCompactScreen ? 'visible' : 'auto',
                            scrollbarWidth: 'none',
                            color: 'var(--color-text-dim)',
                            alignItems: 'center',
                        }}>
                            <span style={{ color: 'var(--color-gold)', fontWeight: 600 }}>
                                {formatCrosshairTime(activeCandle.time, chartData.intraday)}
                            </span>
                            <span>O <strong style={{ color: candleTone }}>{formatPrice(activeCandle.open)}</strong></span>
                            <span>H <strong style={{ color: candleTone }}>{formatPrice(activeCandle.high)}</strong></span>
                            <span>L <strong style={{ color: candleTone }}>{formatPrice(activeCandle.low)}</strong></span>
                            <span>C <strong style={{ color: candleTone }}>{formatPrice(activeCandle.close)}</strong></span>
                            <span style={{ color: candleTone, fontWeight: 700 }}>
                                {formatSignedPrice(candleChange)} ({formatSignedPct(candleChangePct)})
                            </span>
                            {activeCandle.volume > 0 && (
                                <span title={avgVolume20 > 0 ? `20-bar Avg Volume: ${formatVolume(avgVolume20)}` : undefined}>
                                    Vol <strong style={{ color: candleTone }}>{formatVolume(activeCandle.volume)}</strong>
                                    {avgVolume20 > 0 && (
                                        <span style={{ opacity: 0.78, marginLeft: '4px', fontSize: '0.69rem' }}>
                                            ({activeVolRatio}x · Avg {formatVolume(avgVolume20)})
                                        </span>
                                    )}
                                </span>
                            )}
                        </div>
                    )}
                </div>

                {/* Right Controls: 6 Timeframes + Candles/Area + Indicators + Expand */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <div style={{
                        display: 'inline-flex',
                        background: 'var(--color-surface-alt)',
                        border: '1px solid var(--color-border)',
                        borderRadius: '8px',
                        padding: '2px',
                        gap: '2px',
                    }}>
                        {TIMEFRAMES.map(tf => (
                            <button
                                key={tf.key}
                                type="button"
                                onClick={() => updateChartPrefs({ timeframe: tf.key })}
                                style={{
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    border: 'none',
                                    fontSize: '0.74rem',
                                    fontWeight: timeframe === tf.key ? 700 : 500,
                                    cursor: 'pointer',
                                    background: timeframe === tf.key ? 'var(--color-gold)' : 'transparent',
                                    color: timeframe === tf.key ? '#0B0B0D' : 'var(--color-text-dim)',
                                    transition: 'all 0.15s',
                                }}
                            >
                                {tf.label}
                            </button>
                        ))}
                    </div>

                    <div style={{
                        display: 'inline-flex',
                        background: 'var(--color-surface-alt)',
                        border: '1px solid var(--color-border)',
                        borderRadius: '8px',
                        padding: '2px',
                        gap: '2px',
                    }}>
                        <button
                            type="button"
                            onClick={() => updateChartPrefs({ chartType: 'candles' })}
                            title="OHLC Candlesticks"
                            style={{
                                padding: '4px 8px', borderRadius: '6px', border: 'none', fontSize: '0.73rem',
                                fontWeight: chartType === 'candles' ? 700 : 500, cursor: 'pointer',
                                display: 'inline-flex', alignItems: 'center', gap: '4px',
                                background: chartType === 'candles' ? 'rgba(212, 175, 55, 0.18)' : 'transparent',
                                color: chartType === 'candles' ? 'var(--color-gold)' : 'var(--color-text-dim)',
                            }}
                        >
                            <BarChart2 size={12} /> Candles
                        </button>
                        <button
                            type="button"
                            onClick={() => updateChartPrefs({ chartType: 'area' })}
                            title="Area / Line"
                            style={{
                                padding: '4px 8px', borderRadius: '6px', border: 'none', fontSize: '0.73rem',
                                fontWeight: chartType === 'area' ? 700 : 500, cursor: 'pointer',
                                display: 'inline-flex', alignItems: 'center', gap: '4px',
                                background: chartType === 'area' ? 'rgba(212, 175, 55, 0.18)' : 'transparent',
                                color: chartType === 'area' ? 'var(--color-gold)' : 'var(--color-text-dim)',
                            }}
                        >
                            <Activity size={12} /> Area
                        </button>
                    </div>

                    {/* Technical Indicators Popover */}
                    <div style={{ position: 'relative' }} ref={indicatorMenuRef}>
                        <button
                            type="button"
                            onClick={() => setShowIndicatorMenu(p => !p)}
                            style={{
                                padding: '5px 9px',
                                borderRadius: '8px',
                                border: activeIndicatorCount > 0 ? '1px solid var(--color-gold)' : '1px solid var(--color-border)',
                                background: activeIndicatorCount > 0 ? 'rgba(212, 175, 55, 0.12)' : 'var(--color-surface-alt)',
                                color: activeIndicatorCount > 0 ? 'var(--color-gold)' : 'var(--color-text-dim)',
                                fontSize: '0.73rem',
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                            }}
                        >
                            <SlidersHorizontal size={12} />
                            <span>Indicators{activeIndicatorCount > 0 ? ` (${activeIndicatorCount})` : ''}</span>
                        </button>

                        {showIndicatorMenu && (
                            <div style={{
                                position: 'absolute',
                                right: 0,
                                top: 'calc(100% + 6px)',
                                width: 'min(320px, 88vw)',
                                maxHeight: 'min(520px, 74vh)',
                                overflowY: 'auto',
                                background: 'var(--color-surface)',
                                border: '1px solid var(--color-border)',
                                borderRadius: '12px',
                                padding: '0.65rem',
                                boxShadow: '0 18px 42px rgba(0,0,0,0.48)',
                                zIndex: 60,
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '8px',
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '2px 2px 4px', borderBottom: '1px solid var(--color-border)' }}>
                                    <div>
                                        <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--color-text)' }}>
                                            Indicators
                                        </div>
                                        <div style={{ fontSize: '0.64rem', color: 'var(--color-text-dim)' }}>
                                            Add multiple moving averages, choose type or duplicate
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => handleAddMa('EMA')}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            padding: '4px 8px',
                                            borderRadius: '7px',
                                            border: '1px solid rgba(212, 175, 55, 0.45)',
                                            background: 'var(--color-gold-soft)',
                                            color: 'var(--color-gold)',
                                            fontSize: '0.69rem',
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                            flexShrink: 0,
                                        }}
                                        title="Add another Moving Average"
                                    >
                                        <Plus size={12} /> Add MA
                                    </button>
                                </div>

                                {/* Moving Averages List (Multi EMA / SMA / WMA with Duplicate & Quick Lengths) */}
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                    {maList.map((ma) => {
                                        const active = Boolean(ma.enabled);
                                        const maColor = ma.color || '#2962ff';
                                        const draftVal = periodDrafts[ma.id] !== undefined ? periodDrafts[ma.id] : String(ma.period || 20);
                                        const smoothDraftKey = `${ma.id}_smooth`;
                                        const smoothDraftVal = periodDrafts[smoothDraftKey] !== undefined
                                            ? periodDrafts[smoothDraftKey]
                                            : String(ma.smoothingLength || 10);

                                        return (
                                            <div
                                                key={ma.id}
                                                style={{
                                                    borderRadius: '9px',
                                                    border: active ? `1px solid ${maColor}55` : '1px solid var(--color-border)',
                                                    background: active ? `${maColor}12` : 'var(--color-surface-alt)',
                                                    padding: '7px 8px',
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '6px',
                                                }}
                                            >
                                                {/* Row 1: Toggle ON/OFF, Label, Duplicate, Delete */}
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                                                    <button
                                                        type="button"
                                                        onClick={() => updateMaList(list => list.map(m => m.id === ma.id ? { ...m, enabled: !m.enabled } : m))}
                                                        style={{
                                                            flex: 1,
                                                            minWidth: 0,
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: '7px',
                                                            border: 'none',
                                                            background: 'transparent',
                                                            color: active ? 'var(--color-text)' : 'var(--color-text-muted)',
                                                            fontSize: '0.78rem',
                                                            fontWeight: active ? 700 : 600,
                                                            cursor: 'pointer',
                                                            padding: 0,
                                                            textAlign: 'left',
                                                        }}
                                                    >
                                                        <span style={{ width: '9px', height: '9px', borderRadius: '50%', background: maColor, flexShrink: 0 }} />
                                                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                            {ma.type} {ma.period}
                                                        </span>
                                                        <span style={{
                                                            fontSize: '0.62rem',
                                                            fontWeight: 800,
                                                            padding: '1px 6px',
                                                            borderRadius: '999px',
                                                            background: active ? `${maColor}22` : 'rgba(148,163,184,0.14)',
                                                            color: active ? maColor : 'var(--color-text-dim)',
                                                        }}>
                                                            {active ? 'ON' : 'OFF'}
                                                        </span>
                                                    </button>

                                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDuplicateMa(ma.id)}
                                                            title={`Duplicate ${ma.type} ${ma.period}`}
                                                            style={{
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '3px',
                                                                padding: '3px 6px',
                                                                borderRadius: '6px',
                                                                border: '1px solid var(--color-border)',
                                                                background: 'var(--color-surface)',
                                                                color: 'var(--color-text-dim)',
                                                                fontSize: '0.64rem',
                                                                fontWeight: 600,
                                                                cursor: 'pointer',
                                                            }}
                                                        >
                                                            <Copy size={11} /> Dup
                                                        </button>
                                                        {maList.length > 1 && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleRemoveMa(ma.id)}
                                                                title={`Remove ${ma.type} ${ma.period}`}
                                                                style={{
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    justifyContent: 'center',
                                                                    width: '22px',
                                                                    height: '22px',
                                                                    borderRadius: '6px',
                                                                    border: '1px solid var(--color-border)',
                                                                    background: 'var(--color-surface)',
                                                                    color: '#ef4444',
                                                                    cursor: 'pointer',
                                                                    padding: 0,
                                                                }}
                                                            >
                                                                <Trash2 size={11} />
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Row 2: Method Selector (EMA / SMA / WMA) + Length Input + Quick Length Chips */}
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
                                                    <div style={{
                                                        display: 'inline-flex',
                                                        background: 'var(--color-surface)',
                                                        border: '1px solid var(--color-border)',
                                                        borderRadius: '6px',
                                                        padding: '1px',
                                                        gap: '1px',
                                                    }}>
                                                        {MA_TYPES.map(t => (
                                                            <button
                                                                key={t}
                                                                type="button"
                                                                onClick={() => updateMaList(list => list.map(m => m.id === ma.id ? { ...m, type: t } : m))}
                                                                style={{
                                                                    padding: '2px 6px',
                                                                    borderRadius: '5px',
                                                                    border: 'none',
                                                                    background: ma.type === t ? maColor : 'transparent',
                                                                    color: ma.type === t ? '#ffffff' : 'var(--color-text-dim)',
                                                                    fontSize: '0.66rem',
                                                                    fontWeight: 700,
                                                                    cursor: 'pointer',
                                                                }}
                                                            >
                                                                {t}
                                                            </button>
                                                        ))}
                                                    </div>

                                                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.69rem', color: 'var(--color-text-dim)' }}>
                                                        <span>Len</span>
                                                        <input
                                                            type="number"
                                                            min={1}
                                                            max={500}
                                                            value={draftVal}
                                                            onChange={(e) => {
                                                                const raw = e.target.value;
                                                                setPeriodDrafts(prev => ({ ...prev, [ma.id]: raw }));
                                                                const parsed = Math.round(Number(raw));
                                                                if (raw !== '' && Number.isFinite(parsed) && parsed >= 1 && parsed <= 500) {
                                                                    updateMaList(list => list.map(m => m.id === ma.id ? { ...m, period: parsed } : m));
                                                                }
                                                            }}
                                                            onBlur={() => {
                                                                setPeriodDrafts(prev => {
                                                                    const copy = { ...prev };
                                                                    delete copy[ma.id];
                                                                    return copy;
                                                                });
                                                            }}
                                                            style={{
                                                                width: '50px',
                                                                padding: '2px 5px',
                                                                borderRadius: '6px',
                                                                border: '1px solid var(--color-border)',
                                                                background: 'var(--color-surface)',
                                                                color: 'var(--color-text)',
                                                                fontSize: '0.72rem',
                                                                fontWeight: 700,
                                                            }}
                                                        />
                                                    </label>

                                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                        {INDICATOR_COLOR_CHOICES.map(c => (
                                                            <button
                                                                key={c}
                                                                type="button"
                                                                onClick={() => updateMaList(list => list.map(m => m.id === ma.id ? { ...m, color: c } : m))}
                                                                title="Set line color"
                                                                style={{
                                                                    width: '12px',
                                                                    height: '12px',
                                                                    borderRadius: '50%',
                                                                    background: c,
                                                                    border: maColor === c
                                                                        ? `2px solid ${isLight ? '#0f172a' : '#ffffff'}`
                                                                        : '1px solid rgba(100,116,139,0.5)',
                                                                    padding: 0,
                                                                    cursor: 'pointer',
                                                                }}
                                                            />
                                                        ))}
                                                    </div>
                                                </div>

                                                {/* Row 3: One-click Standard Length Presets + Optional Smoothing Toggle */}
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px', flexWrap: 'wrap' }}>
                                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', flexWrap: 'wrap' }}>
                                                        {MA_QUICK_LENGTHS.map(len => (
                                                            <button
                                                                key={len}
                                                                type="button"
                                                                onClick={() => updateMaList(list => list.map(m => m.id === ma.id ? { ...m, period: len, enabled: true } : m))}
                                                                style={{
                                                                    padding: '1px 5px',
                                                                    borderRadius: '4px',
                                                                    border: Number(ma.period) === len ? `1px solid ${maColor}` : '1px solid var(--color-border)',
                                                                    background: Number(ma.period) === len ? `${maColor}22` : 'var(--color-surface)',
                                                                    color: Number(ma.period) === len ? maColor : 'var(--color-text-dim)',
                                                                    fontSize: '0.63rem',
                                                                    fontWeight: 700,
                                                                    cursor: 'pointer',
                                                                }}
                                                            >
                                                                {len}
                                                            </button>
                                                        ))}
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => updateMaList(list => list.map(m => m.id === ma.id ? {
                                                            ...m,
                                                            showSmoothing: !m.showSmoothing,
                                                            smoothingMethod: (!m.showSmoothing && (!m.smoothingMethod || m.smoothingMethod === 'None')) ? 'SMA' : m.smoothingMethod,
                                                        } : m))}
                                                        style={{
                                                            border: '1px solid var(--color-border)',
                                                            borderRadius: '5px',
                                                            padding: '1px 6px',
                                                            background: ma.showSmoothing ? 'rgba(245, 158, 11, 0.16)' : 'transparent',
                                                            color: ma.showSmoothing ? (ma.smoothingColor || '#f59e0b') : 'var(--color-text-dim)',
                                                            fontWeight: 600,
                                                            cursor: 'pointer',
                                                            fontSize: '0.64rem',
                                                        }}
                                                    >
                                                        {ma.showSmoothing ? '✓ Smooth' : '+ Smooth'}
                                                    </button>
                                                </div>

                                                {/* Collapsible Smoothing Controls */}
                                                {ma.showSmoothing && (
                                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', paddingTop: '5px', borderTop: '1px dashed var(--color-border)', fontSize: '0.68rem', color: 'var(--color-text-dim)' }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                                                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                                <span>Method</span>
                                                                <select
                                                                    value={ma.smoothingMethod || 'SMA'}
                                                                    onChange={(e) => updateMaList(list => list.map(m => m.id === ma.id ? { ...m, smoothingMethod: e.target.value } : m))}
                                                                    style={{
                                                                        padding: '2px 4px',
                                                                        borderRadius: '5px',
                                                                        border: '1px solid var(--color-border)',
                                                                        background: 'var(--color-surface)',
                                                                        color: 'var(--color-text)',
                                                                        fontSize: '0.69rem',
                                                                        fontWeight: 600,
                                                                    }}
                                                                >
                                                                    {SMOOTHING_METHODS.filter(m => m !== 'None').map(m => (
                                                                        <option key={m} value={m}>{m}</option>
                                                                    ))}
                                                                </select>
                                                            </label>

                                                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                                <span>Len</span>
                                                                <input
                                                                    type="number"
                                                                    min={1}
                                                                    max={200}
                                                                    value={smoothDraftVal}
                                                                    onChange={(e) => {
                                                                        const raw = e.target.value;
                                                                        setPeriodDrafts(prev => ({ ...prev, [smoothDraftKey]: raw }));
                                                                        const parsed = Math.round(Number(raw));
                                                                        if (raw !== '' && Number.isFinite(parsed) && parsed >= 1 && parsed <= 200) {
                                                                            updateMaList(list => list.map(m => m.id === ma.id ? { ...m, smoothingLength: parsed } : m));
                                                                        }
                                                                    }}
                                                                    onBlur={() => {
                                                                        setPeriodDrafts(prev => {
                                                                            const copy = { ...prev };
                                                                            delete copy[smoothDraftKey];
                                                                            return copy;
                                                                        });
                                                                    }}
                                                                    style={{
                                                                        width: '44px',
                                                                        padding: '2px 4px',
                                                                        borderRadius: '5px',
                                                                        border: '1px solid var(--color-border)',
                                                                        background: 'var(--color-surface)',
                                                                        color: 'var(--color-text)',
                                                                        fontSize: '0.69rem',
                                                                        fontWeight: 700,
                                                                    }}
                                                                />
                                                            </label>

                                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                {['#f59e0b', '#ec4899', '#10b981', '#06b6d4'].map(c => (
                                                                    <button
                                                                        key={c}
                                                                        type="button"
                                                                        onClick={() => updateMaList(list => list.map(m => m.id === ma.id ? { ...m, smoothingColor: c } : m))}
                                                                        title="Set smoothing color"
                                                                        style={{
                                                                            width: '10px',
                                                                            height: '10px',
                                                                            borderRadius: '50%',
                                                                            background: c,
                                                                            border: (ma.smoothingColor || '#f59e0b') === c
                                                                                ? `2px solid ${isLight ? '#0f172a' : '#ffffff'}`
                                                                                : '1px solid rgba(100,116,139,0.5)',
                                                                            padding: 0,
                                                                            cursor: 'pointer',
                                                                        }}
                                                                    />
                                                                ))}
                                                            </div>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>

                                {/* RSI Oscillator Section */}
                                {(() => {
                                    const rsiDef = INDICATOR_DEFS.find(d => d.type === 'rsi');
                                    const active = !!enabledIndicators.rsi14;
                                    const param = indicatorParams.rsi14 || DEFAULT_INDICATOR_PARAMS.rsi14;
                                    const indColor = param.color || rsiDef.color;
                                    const draftVal = periodDrafts.rsi14 !== undefined ? periodDrafts.rsi14 : String(param.period || 14);
                                    return (
                                        <div
                                            style={{
                                                borderRadius: '9px',
                                                border: active ? `1px solid ${indColor}44` : '1px solid var(--color-border)',
                                                background: active ? `${indColor}14` : 'var(--color-surface-alt)',
                                                padding: '7px 8px',
                                                display: 'flex',
                                                flexDirection: 'column',
                                                gap: '6px',
                                            }}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                                                <button
                                                    type="button"
                                                    onClick={() => updateChartPrefs(prev => ({
                                                        indicators: {
                                                            ...prev.indicators,
                                                            rsi14: !prev.indicators.rsi14,
                                                        },
                                                    }))}
                                                    style={{
                                                        flex: 1,
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'space-between',
                                                        border: 'none',
                                                        background: 'transparent',
                                                        color: active ? 'var(--color-text)' : 'var(--color-text-muted)',
                                                        fontSize: '0.78rem',
                                                        fontWeight: active ? 700 : 600,
                                                        cursor: 'pointer',
                                                        padding: 0,
                                                        textAlign: 'left',
                                                    }}
                                                >
                                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}>
                                                        <span style={{ width: '9px', height: '9px', borderRadius: '50%', background: indColor }} />
                                                        RSI {param.period || 14}
                                                    </span>
                                                    <span style={{
                                                        fontSize: '0.62rem',
                                                        fontWeight: 800,
                                                        padding: '1px 6px',
                                                        borderRadius: '999px',
                                                        background: active ? `${indColor}22` : 'rgba(148,163,184,0.14)',
                                                        color: active ? indColor : 'var(--color-text-dim)',
                                                    }}>
                                                        {active ? 'ON' : 'OFF'}
                                                    </span>
                                                </button>
                                            </div>

                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', fontSize: '0.71rem', color: 'var(--color-text-dim)' }}>
                                                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                                    <span>Length</span>
                                                    <input
                                                        type="number"
                                                        min={2}
                                                        max={100}
                                                        value={draftVal}
                                                        onChange={(e) => {
                                                            const raw = e.target.value;
                                                            setPeriodDrafts(prev => ({ ...prev, rsi14: raw }));
                                                            const parsed = Math.round(Number(raw));
                                                            if (raw !== '' && Number.isFinite(parsed) && parsed >= 2 && parsed <= 100) {
                                                                updateChartPrefs(prev => ({
                                                                    indicatorParams: {
                                                                        ...prev.indicatorParams,
                                                                        rsi14: { ...param, period: parsed },
                                                                    },
                                                                }));
                                                            }
                                                        }}
                                                        onBlur={() => {
                                                            setPeriodDrafts(prev => {
                                                                const copy = { ...prev };
                                                                delete copy.rsi14;
                                                                return copy;
                                                            });
                                                        }}
                                                        style={{
                                                            width: '50px',
                                                            padding: '2px 5px',
                                                            borderRadius: '5px',
                                                            border: '1px solid var(--color-border)',
                                                            background: 'var(--color-surface)',
                                                            color: 'var(--color-text)',
                                                            fontSize: '0.72rem',
                                                            fontWeight: 700,
                                                        }}
                                                    />
                                                </label>
                                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                    {INDICATOR_COLOR_CHOICES.map(c => (
                                                        <button
                                                            key={c}
                                                            type="button"
                                                            onClick={() => updateChartPrefs(prev => ({
                                                                indicatorParams: {
                                                                    ...prev.indicatorParams,
                                                                    rsi14: { ...param, color: c },
                                                                },
                                                            }))}
                                                            title="Set RSI color"
                                                            style={{
                                                                width: '12px',
                                                                height: '12px',
                                                                borderRadius: '50%',
                                                                background: c,
                                                                border: indColor === c
                                                                    ? `2px solid ${isLight ? '#0f172a' : '#ffffff'}`
                                                                    : '1px solid rgba(100,116,139,0.5)',
                                                                padding: 0,
                                                                cursor: 'pointer',
                                                            }}
                                                        />
                                                    ))}
                                                </div>
                                            </div>

                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', paddingTop: '4px', borderTop: '1px solid var(--color-border)', fontSize: '0.7rem', color: 'var(--color-text-dim)' }}>
                                                <button
                                                    type="button"
                                                    onClick={() => updateChartPrefs(prev => ({
                                                        indicatorParams: {
                                                            ...prev.indicatorParams,
                                                            rsi14: { ...param, showMa: !param.showMa },
                                                        },
                                                    }))}
                                                    style={{
                                                        border: '1px solid var(--color-border)',
                                                        borderRadius: '5px',
                                                        padding: '2px 6px',
                                                        background: param.showMa ? 'rgba(234, 179, 8, 0.16)' : 'transparent',
                                                        color: param.showMa ? '#eab308' : 'var(--color-text-dim)',
                                                        fontWeight: 600,
                                                        cursor: 'pointer',
                                                        fontSize: '0.69rem',
                                                    }}
                                                >
                                                    {param.showMa ? '✓ RSI SMA' : '+ RSI SMA'}
                                                </button>
                                                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                    <span>SMA Len</span>
                                                    <input
                                                        type="number"
                                                        min={2}
                                                        max={50}
                                                        value={periodDrafts.rsiMa !== undefined ? periodDrafts.rsiMa : String(param.maPeriod || 14)}
                                                        onChange={(e) => {
                                                            const raw = e.target.value;
                                                            setPeriodDrafts(prev => ({ ...prev, rsiMa: raw }));
                                                            const parsed = Math.round(Number(raw));
                                                            if (raw !== '' && Number.isFinite(parsed) && parsed >= 2 && parsed <= 50) {
                                                                updateChartPrefs(prev => ({
                                                                    indicatorParams: {
                                                                        ...prev.indicatorParams,
                                                                        rsi14: { ...param, maPeriod: parsed },
                                                                    },
                                                                }));
                                                            }
                                                        }}
                                                        onBlur={() => {
                                                            setPeriodDrafts(prev => {
                                                                const copy = { ...prev };
                                                                delete copy.rsiMa;
                                                                return copy;
                                                            });
                                                        }}
                                                        style={{
                                                            width: '44px',
                                                            padding: '2px 4px',
                                                            borderRadius: '5px',
                                                            border: '1px solid var(--color-border)',
                                                            background: 'var(--color-surface)',
                                                            color: 'var(--color-text)',
                                                            fontSize: '0.71rem',
                                                            fontWeight: 700,
                                                        }}
                                                    />
                                                </label>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </div>
                        )}
                    </div>

                    {/* Auto Price Action Patterns Toggle */}
                    <button
                        type="button"
                        onClick={() => setShowPatterns(p => !p)}
                        title="Identify & overlay Price Action Chart Patterns for this timeframe"
                        style={{
                            padding: '5px 9px',
                            borderRadius: '8px',
                            border: showPatterns ? '1px solid var(--color-gold)' : '1px solid var(--color-border)',
                            background: showPatterns ? 'rgba(212, 175, 55, 0.12)' : 'var(--color-surface-alt)',
                            color: showPatterns ? 'var(--color-gold)' : 'var(--color-text-dim)',
                            fontSize: '0.73rem',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                        }}
                    >
                        <Sparkles size={13} />
                        <span>
                            Patterns{patternAnalysis.chartPatterns.length > 0 ? ` (${patternAnalysis.chartPatterns.length})` : ''}
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={() => setIsExpanded(p => !p)}
                        title={isExpanded ? 'Exit Fullscreen (Esc)' : 'Expand Chart'}
                        style={{
                            padding: '5px 7px',
                            borderRadius: '8px',
                            border: '1px solid var(--color-border)',
                            background: 'var(--color-surface-alt)',
                            color: 'var(--color-text-dim)',
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                        }}
                    >
                        {isExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                    </button>
                </div>
            </div>

            {/* ── Selected Drawing Inspector Strip / Quick Actions ─────────── */}
            {showPatterns && chartData && !loading && !error && (patternAnalysis.chartPatterns.length > 0 || patternAnalysis.latestCandle) && (() => {
                const selectedPattern = patternAnalysis.chartPatterns.find(p => p.id === activePatternId) || null;
                return (
                    <div style={{
                        marginBottom: '0.5rem',
                        padding: '0.45rem 0.6rem',
                        borderRadius: '8px',
                        background: 'var(--color-surface-alt)',
                        border: '1px solid var(--color-border)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.45rem',
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', fontSize: '0.72rem' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 700, color: 'var(--color-gold)', marginRight: '2px' }}>
                                <Sparkles size={12} /> {timeframe} Price Action:
                            </span>
                            {patternAnalysis.chartPatterns.map(pat => {
                                const isSel = activePatternId === pat.id;
                                const toneCol = pat.bias === 'bullish' ? '#10b981' : pat.bias === 'bearish' ? '#ef4444' : '#38bdf8';
                                return (
                                    <button
                                        key={pat.id}
                                        type="button"
                                        onClick={() => setActivePatternId(isSel ? null : pat.id)}
                                        title={`${pat.name} — Click to highlight trendlines & view explanation`}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            padding: '2px 8px',
                                            borderRadius: '999px',
                                            border: `1px solid ${isSel ? toneCol : `${toneCol}55`}`,
                                            background: isSel ? `${toneCol}28` : `${toneCol}12`,
                                            color: toneCol,
                                            fontWeight: 700,
                                            fontSize: '0.7rem',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <span>{pat.bias === 'bullish' ? '▲' : pat.bias === 'bearish' ? '▼' : '◆'}</span>
                                        <span>{pat.shortName}</span>
                                    </button>
                                );
                            })}
                            {patternAnalysis.latestCandle && (
                                <button
                                    type="button"
                                    onClick={() => setInspectedCandleIdx(patternAnalysis.latestCandle.idx)}
                                    title="Click to inspect latest candle details"
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        padding: '2px 8px',
                                        borderRadius: '999px',
                                        border: '1px solid rgba(168, 85, 247, 0.45)',
                                        background: 'rgba(168, 85, 247, 0.12)',
                                        color: '#c084fc',
                                        fontWeight: 700,
                                        fontSize: '0.7rem',
                                        cursor: 'pointer',
                                    }}
                                >
                                    Latest Bar: {patternAnalysis.latestCandle.name}
                                </button>
                            )}
                            <span style={{ marginLeft: 'auto', fontSize: '0.68rem', color: 'var(--color-text-dim)' }}>
                                {isCompactScreen ? 'Tip: Press & hold a candle to inspect' : 'Tip: Click directly on any candle to inspect'}
                            </span>
                        </div>

                        {selectedPattern && (
                            <div style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: '0.5rem',
                                padding: '0.45rem 0.65rem',
                                borderRadius: '7px',
                                background: 'var(--color-surface)',
                                border: '1px solid var(--color-border)',
                                fontSize: '0.75rem',
                            }}>
                                <div style={{ flex: 1, minWidth: '240px', lineHeight: 1.45 }}>
                                    <strong style={{ color: selectedPattern.bias === 'bullish' ? '#10b981' : selectedPattern.bias === 'bearish' ? '#ef4444' : '#38bdf8' }}>
                                        {selectedPattern.name}
                                    </strong>
                                    <span style={{ color: 'var(--color-text-dim)' }}> ({selectedPattern.category}) · </span>
                                    <span>{selectedPattern.explanation}</span>
                                    <div style={{ color: 'var(--color-text-muted)', marginTop: '2px', fontSize: '0.72rem' }}>
                                        <strong style={{ color: 'var(--color-gold)' }}>{selectedPattern.keyLevelLabel}:</strong>{' '}
                                        {selectedPattern.tradingTip}
                                    </div>
                                </div>
                                {selectedPattern.anchorIdx != null && (
                                    <button
                                        type="button"
                                        onClick={() => setInspectedCandleIdx(selectedPattern.anchorIdx)}
                                        style={{
                                            padding: '4px 9px',
                                            borderRadius: '6px',
                                            border: '1px solid var(--color-gold)',
                                            background: 'rgba(212, 175, 55, 0.14)',
                                            color: 'var(--color-gold)',
                                            fontSize: '0.71rem',
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                            whiteSpace: 'nowrap',
                                        }}
                                    >
                                        Inspect Key Candle
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                );
            })()}

            <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: useLeftRail ? 'nowrap' : 'wrap',
                gap: '0.45rem',
                minHeight: '36px',
                padding: '0.38rem 0.55rem',
                marginBottom: '0.6rem',
                background: 'var(--color-surface-alt)',
                border: '1px solid var(--color-border)',
                borderRadius: '8px',
                fontSize: '0.73rem',
                flexShrink: 0,
            }}>
                {!useLeftRail ? (
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.25rem',
                        flexWrap: isCompactScreen ? 'nowrap' : 'wrap',
                        overflowX: isCompactScreen ? 'auto' : 'visible',
                        scrollbarWidth: 'none',
                        width: isCompactScreen ? '100%' : 'auto',
                    }}>
                        {renderToolButtons(false)}
                    </div>
                ) : (
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        flexWrap: 'nowrap',
                        overflowX: 'auto',
                        scrollbarWidth: 'none',
                        minWidth: 0,
                        flex: 1,
                    }}>
                        {selectedShape ? (
                            <>
                                <span style={{ fontWeight: 700, color: 'var(--color-gold)', textTransform: 'uppercase', fontSize: '0.69rem' }}>
                                    {TOOLS.find(t => t.id === selectedShape.type)?.label || selectedShape.type}
                                </span>

                                {selectedShape.type !== 'long' && selectedShape.type !== 'short' && (
                                    <>
                                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', paddingLeft: '4px', borderLeft: '1px solid var(--color-border)' }}>
                                            {DRAWING_COLORS.map(c => {
                                                const effectiveVal = resolveDrawingColor(c.value, isLight);
                                                const currentResolved = resolveDrawingColor(selectedShape.color || defaultColorForTool(selectedShape.type, isLight), isLight);
                                                return (
                                                    <button
                                                        key={c.value}
                                                        type="button"
                                                        onClick={() => updateSelectedShape({ color: effectiveVal })}
                                                        title={c.name}
                                                        style={{
                                                            width: '14px',
                                                            height: '14px',
                                                            borderRadius: '50%',
                                                            background: effectiveVal,
                                                            border: currentResolved === effectiveVal
                                                                ? `2px solid ${isLight ? '#0f172a' : '#ffffff'}`
                                                                : '1px solid rgba(100,116,139,0.5)',
                                                            cursor: 'pointer',
                                                            padding: 0,
                                                        }}
                                                    />
                                                );
                                            })}
                                        </div>

                                        {(selectedShape.type === 'line' || selectedShape.type === 'ray' || selectedShape.type === 'hline' || selectedShape.type === 'hray' || selectedShape.type === 'brush') && (
                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', paddingLeft: '6px', borderLeft: '1px solid var(--color-border)' }}>
                                                <button
                                                    type="button"
                                                    onClick={() => updateSelectedShape({ dashed: !selectedShape.dashed })}
                                                    style={{
                                                        padding: '2px 6px', borderRadius: '5px', cursor: 'pointer',
                                                        border: '1px solid var(--color-border)',
                                                        background: selectedShape.dashed ? 'rgba(212,175,55,0.16)' : 'transparent',
                                                        color: selectedShape.dashed ? 'var(--color-gold)' : 'var(--color-text-dim)',
                                                        fontSize: '0.7rem', fontWeight: 600,
                                                    }}
                                                >
                                                    {selectedShape.dashed ? 'Dashed' : 'Solid'}
                                                </button>
                                                {[1.5, 2.2, 3.2].map((w, idx) => (
                                                    <button
                                                        key={w}
                                                        type="button"
                                                        onClick={() => updateSelectedShape({ width: w })}
                                                        style={{
                                                            padding: '2px 6px', borderRadius: '5px', cursor: 'pointer',
                                                            border: '1px solid var(--color-border)',
                                                            background: (selectedShape.width || 2.2) === w ? 'rgba(212,175,55,0.16)' : 'transparent',
                                                            color: (selectedShape.width || 2.2) === w ? 'var(--color-gold)' : 'var(--color-text-dim)',
                                                            fontSize: '0.7rem', fontWeight: 600,
                                                        }}
                                                    >
                                                        {idx + 1}px
                                                    </button>
                                                ))}
                                            </div>
                                        )}

                                        {selectedShape.type === 'text' && (
                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', paddingLeft: '6px', borderLeft: '1px solid var(--color-border)' }}>
                                                {[{ label: 'S', size: 11 }, { label: 'M', size: 13 }, { label: 'L', size: 16 }].map(sz => (
                                                    <button
                                                        key={sz.label}
                                                        type="button"
                                                        onClick={() => updateSelectedShape({ fontSize: sz.size })}
                                                        style={{
                                                            padding: '2px 6px', borderRadius: '5px', cursor: 'pointer',
                                                            border: '1px solid var(--color-border)',
                                                            background: (selectedShape.fontSize || 13) === sz.size ? 'rgba(212,175,55,0.16)' : 'transparent',
                                                            color: (selectedShape.fontSize || 13) === sz.size ? 'var(--color-gold)' : 'var(--color-text-dim)',
                                                            fontSize: '0.7rem', fontWeight: 600,
                                                        }}
                                                    >
                                                        {sz.label}
                                                    </button>
                                                ))}
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const px = pointToPixel(selectedShape.p1);
                                                        setTextEditor({
                                                            mode: 'edit',
                                                            drawingId: selectedShape.id,
                                                            pt: selectedShape.p1,
                                                            x: px ? px.x : 120,
                                                            y: px ? px.y : 120,
                                                            value: selectedShape.text || '',
                                                            color: resolveDrawingColor(selectedShape.color || defaultColorForTool('text', isLight), isLight),
                                                            fontSize: selectedShape.fontSize || 13,
                                                        });
                                                    }}
                                                    style={{
                                                        padding: '2px 7px', borderRadius: '5px', cursor: 'pointer',
                                                        border: '1px solid rgba(56,189,248,0.4)',
                                                        background: 'rgba(56,189,248,0.12)',
                                                        color: isLight ? '#0284c7' : '#38bdf8', fontSize: '0.7rem', fontWeight: 600,
                                                    }}
                                                >
                                                    Edit Text
                                                </button>
                                            </div>
                                        )}
                                    </>
                                )}

                                {(selectedShape.type === 'long' || selectedShape.type === 'short') && (
                                    <span style={{ color: 'var(--color-text-muted)', paddingLeft: '6px', borderLeft: '1px solid var(--color-border)' }}>
                                        Entry <strong>{formatPrice(selectedShape.entry)}</strong> · Target <strong style={{ color: '#34d399' }}>{formatPrice(selectedShape.target)}</strong> · SL <strong style={{ color: '#f87171' }}>{formatPrice(selectedShape.stop)}</strong>
                                    </span>
                                )}
                            </>
                        ) : (
                            <span style={{ color: 'var(--color-text-dim)' }}>
                                {drawings.length} saved drawing{drawings.length === 1 ? '' : 's'} · Click any line or position to style or drag
                            </span>
                        )}
                    </div>
                )}

                {/* Common Utility Actions */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginLeft: 'auto' }}>
                    <button
                        type="button"
                        onClick={() => updateChartPrefs(prev => ({ magnetEnabled: !prev.magnetEnabled }))}
                        title="OHLC Magnet Snap (Hold Ctrl while dragging to toggle temporarily)"
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 7px',
                            borderRadius: '6px', cursor: 'pointer', fontSize: '0.71rem', fontWeight: 600,
                            border: magnetEnabled ? '1px solid rgba(212,175,55,0.45)' : '1px solid var(--color-border)',
                            background: magnetEnabled ? 'rgba(212,175,55,0.14)' : 'transparent',
                            color: magnetEnabled ? 'var(--color-gold)' : 'var(--color-text-dim)',
                        }}
                    >
                        <Magnet size={12} /> Magnet
                    </button>
                    <button
                        type="button"
                        onClick={() => updateChartPrefs(prev => ({ stayInTool: !prev.stayInTool }))}
                        title="Keep active drawing tool selected for consecutive drawings"
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 7px',
                            borderRadius: '6px', cursor: 'pointer', fontSize: '0.71rem', fontWeight: 600,
                            border: stayInTool ? '1px solid rgba(56,189,248,0.45)' : '1px solid var(--color-border)',
                            background: stayInTool ? 'rgba(56,189,248,0.14)' : 'transparent',
                            color: stayInTool ? '#38bdf8' : 'var(--color-text-dim)',
                        }}
                    >
                        <Repeat size={12} /> Keep Tool
                    </button>

                    {selectedShape && (
                        <>
                            <button
                                type="button"
                                onClick={cloneSelectedShape}
                                title="Duplicate selected drawing"
                                style={{
                                    display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 7px',
                                    borderRadius: '6px', border: '1px solid var(--color-border)',
                                    background: 'transparent', color: 'var(--color-text-dim)', cursor: 'pointer', fontSize: '0.71rem',
                                }}
                            >
                                <Copy size={12} />
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    updateDrawings(prev => prev.filter(d => d.id !== selectedId), { debounceMs: 150 });
                                    setSelectedId(null);
                                }}
                                title="Delete selected (Del)"
                                style={{
                                    display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 7px',
                                    borderRadius: '6px', border: '1px solid rgba(239, 68, 68, 0.35)',
                                    background: 'rgba(239, 68, 68, 0.12)', color: '#f87171',
                                    fontSize: '0.71rem', fontWeight: 600, cursor: 'pointer',
                                }}
                            >
                                <Trash2 size={12} /> Delete
                            </button>
                        </>
                    )}
                    <button
                        type="button"
                        onClick={handleUndo}
                        disabled={!historyState.canUndo}
                        title="Undo (Ctrl+Z)"
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 7px',
                            borderRadius: '6px', border: '1px solid var(--color-border)',
                            background: 'transparent',
                            color: historyState.canUndo ? 'var(--color-text)' : 'var(--color-text-dim)',
                            opacity: historyState.canUndo ? 1 : 0.45,
                            fontSize: '0.71rem',
                            cursor: historyState.canUndo ? 'pointer' : 'not-allowed',
                        }}
                    >
                        <Undo2 size={12} /> Undo
                    </button>
                    <button
                        type="button"
                        onClick={handleRedo}
                        disabled={!historyState.canRedo}
                        title="Redo (Ctrl+Y)"
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 7px',
                            borderRadius: '6px', border: '1px solid var(--color-border)',
                            background: 'transparent',
                            color: historyState.canRedo ? 'var(--color-text)' : 'var(--color-text-dim)',
                            opacity: historyState.canRedo ? 1 : 0.45,
                            fontSize: '0.71rem',
                            cursor: historyState.canRedo ? 'pointer' : 'not-allowed',
                        }}
                    >
                        <Redo2 size={12} /> Redo
                    </button>
                    {drawings.length > 0 && (
                        <button
                            type="button"
                            onClick={() => { updateDrawings([], { debounceMs: 150 }); setSelectedId(null); setDraftDrawing(null); }}
                            title="Clear all drawings"
                            style={{
                                display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 7px',
                                borderRadius: '6px', border: '1px solid var(--color-border)',
                                background: 'transparent', color: 'var(--color-text-dim)', fontSize: '0.71rem', cursor: 'pointer',
                            }}
                        >
                            <XCircle size={12} /> Clear ({drawings.length})
                        </button>
                    )}
                </div>
            </div>

            {/* ── Main Workspace: Left TradingView Rail + Chart Canvas ───────── */}
            <div style={{
                display: 'flex',
                gap: '0.55rem',
                alignItems: 'stretch',
                ...(isExpanded ? { flex: 1, minHeight: 0, overflow: 'hidden' } : {}),
            }}>
                {useLeftRail && (
                    <div style={{
                        width: '40px',
                        flexShrink: 0,
                        maxHeight: isExpanded ? '100%' : `${effectiveHeight}px`,
                        overflowY: 'auto',
                        scrollbarWidth: 'none',
                        background: 'var(--color-surface-alt)',
                        border: '1px solid var(--color-border)',
                        borderRadius: '10px',
                        padding: '5px 4px',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '3px',
                    }}>
                        {renderToolButtons(true)}
                    </div>
                )}

                <div style={{
                    flex: 1,
                    minWidth: 0,
                    position: 'relative',
                    ...(isExpanded ? { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } : {}),
                }}>
                    {/* Active Price Overlay Indicators Live Legend (Pane 0 Top Left) */}
                    {maList.some(m => m.enabled) && chartData && (
                        <div style={{
                            position: 'absolute',
                            top: '8px',
                            left: '10px',
                            zIndex: 15,
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: '0.55rem 0.75rem',
                            pointerEvents: 'none',
                            fontSize: '0.71rem',
                            fontWeight: 600,
                            background: isLight ? 'rgba(255,255,255,0.84)' : 'rgba(11,14,20,0.72)',
                            border: '1px solid var(--color-border-soft)',
                            padding: '3px 9px',
                            borderRadius: '7px',
                            backdropFilter: 'blur(6px)',
                        }}>
                            {maList.filter(m => m.enabled).map(ma => {
                                const entry = computedIndicators.maSeriesMap?.[ma.id];
                                const arr = entry?.data || [];
                                const ptMatch = (activeTimeKey && arr.find(p => String(p.time) === activeTimeKey))
                                    || (arr.length ? arr[arr.length - 1] : null);
                                const val = ptMatch ? ptMatch.value : null;
                                const indColor = ma.color || '#2962ff';
                                const indLabel = `${ma.type} ${ma.period}`;
                                const smoothArr = entry?.smoothing || [];
                                const smoothMatch = smoothArr.length
                                    ? ((activeTimeKey && smoothArr.find(p => String(p.time) === activeTimeKey)) || smoothArr[smoothArr.length - 1])
                                    : null;
                                return (
                                    <span
                                        key={ma.id}
                                        onClick={() => setShowIndicatorMenu(true)}
                                        style={{ color: indColor, cursor: 'pointer', pointerEvents: 'auto', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                                        title={`Click to edit ${indLabel} settings`}
                                    >
                                        <span>{indLabel}: {val != null ? formatPrice(val) : '—'}</span>
                                        {smoothMatch && (
                                            <span style={{ color: ma.smoothingColor || '#f59e0b' }}>
                                                {ma.smoothingMethod}({ma.smoothingLength || 10}): {formatPrice(smoothMatch.value)}
                                            </span>
                                        )}
                                    </span>
                                );
                            })}
                        </div>
                    )}

                    {/* RSI Oscillator Sub-Pane Live Legend (Pane 1 Top Left — clear score + zone, no ₹) */}
                    {enabledIndicators.rsi14 && chartData && !loading && !error && (
                        <div style={{
                            position: 'absolute',
                            top: `${overlayHeight + 6}px`,
                            left: '10px',
                            zIndex: 15,
                            display: 'flex',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '0.5rem',
                            pointerEvents: 'none',
                            fontSize: '0.71rem',
                            fontWeight: 600,
                            background: isLight ? 'rgba(255,255,255,0.82)' : 'rgba(11,14,20,0.72)',
                            padding: '2px 8px',
                            borderRadius: '6px',
                            backdropFilter: 'blur(4px)',
                        }}>
                            <span
                                onClick={() => setShowIndicatorMenu(true)}
                                style={{ color: activeRsiParam.color || '#a855f7', cursor: 'pointer', pointerEvents: 'auto' }}
                                title="Click to edit RSI length, color, or SMA"
                            >
                                RSI ({activeRsiParam.period || 14}): <strong>{activeRsiVal != null ? Number(activeRsiVal).toFixed(2) : '—'}</strong>
                            </span>
                            {activeRsiParam.showMa && activeRsiMaVal != null && (
                                <span style={{ color: activeRsiParam.maColor || '#eab308' }}>
                                    SMA ({activeRsiParam.maPeriod || 14}): <strong>{Number(activeRsiMaVal).toFixed(2)}</strong>
                                </span>
                            )}
                            {rsiZone && (
                                <span style={{
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    fontSize: '0.66rem',
                                    fontWeight: 700,
                                    color: rsiZone.color,
                                    background: `${rsiZone.color}1e`,
                                }}>
                                    {rsiZone.label}
                                </span>
                            )}
                        </div>
                    )}

                    {loading ? (
                        <div style={{
                            height: isExpanded ? '100%' : `${effectiveHeight}px`,
                            flex: isExpanded ? 1 : undefined,
                            minHeight: isExpanded ? '240px' : undefined,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: 'var(--color-surface-alt)',
                            borderRadius: '10px',
                            color: 'var(--color-text-dim)',
                            fontSize: '0.85rem',
                        }}>
                            Loading {symbol} ({TIMEFRAMES.find(t => t.key === timeframe)?.label}) candles...
                        </div>
                    ) : error ? (
                        <div style={{
                            height: '240px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: 'var(--color-surface-alt)',
                            borderRadius: '10px',
                            color: 'var(--color-text-dim)',
                            fontSize: '0.84rem',
                        }}>
                            {error}
                        </div>
                    ) : (
                        <div style={{
                            position: 'relative',
                            width: '100%',
                            height: isExpanded ? '100%' : `${effectiveHeight}px`,
                            flex: isExpanded ? 1 : undefined,
                            minHeight: isExpanded ? '240px' : undefined,
                            userSelect: 'none',
                            touchAction: activeTool === 'pan' ? 'auto' : 'none',
                        }}>
                            <div
                                ref={containerRef}
                                style={{
                                    width: '100%',
                                    height: '100%',
                                    position: 'relative',
                                    touchAction: activeTool === 'pan' ? 'auto' : 'none',
                                }}
                            />

                            {/* Synchronized TradingView-Style SVG Drawing Layer (strictly scoped to Pane 0 price area) */}
                            <svg
                                width={svgWidth}
                                height={overlayHeight}
                                onMouseDown={handleOverlayMouseDown}
                                onMouseMove={handleOverlayMouseMove}
                                onMouseUp={handleOverlayMouseUp}
                                onMouseLeave={() => setCursorPreview(null)}
                                onTouchStart={(e) => {
                                    if (activeTool === 'pan' || !e.touches?.[0]) return;
                                    handleOverlayMouseDown({
                                        button: 0,
                                        clientX: e.touches[0].clientX,
                                        clientY: e.touches[0].clientY,
                                        ctrlKey: false,
                                        metaKey: false,
                                        shiftKey: false,
                                        stopPropagation: () => e.stopPropagation(),
                                        preventDefault: () => e.preventDefault(),
                                    });
                                }}
                                onTouchMove={(e) => {
                                    if (activeTool === 'pan' || !e.touches?.[0]) return;
                                    handleOverlayMouseMove({
                                        clientX: e.touches[0].clientX,
                                        clientY: e.touches[0].clientY,
                                        ctrlKey: false,
                                        metaKey: false,
                                        shiftKey: false,
                                        stopPropagation: () => e.stopPropagation(),
                                        preventDefault: () => e.preventDefault(),
                                    });
                                }}
                                onTouchEnd={(e) => {
                                    if (activeTool === 'pan') return;
                                    const t = e.changedTouches?.[0];
                                    if (!t) return;
                                    handleOverlayMouseUp({
                                        clientX: t.clientX,
                                        clientY: t.clientY,
                                        ctrlKey: false,
                                        metaKey: false,
                                        shiftKey: false,
                                        stopPropagation: () => e.stopPropagation(),
                                        preventDefault: () => e.preventDefault(),
                                    });
                                }}
                                style={{
                                    position: 'absolute',
                                    top: 0,
                                    left: 0,
                                    pointerEvents: activeTool === 'pan' ? 'none' : 'all',
                                    touchAction: activeTool === 'pan' ? 'auto' : 'none',
                                    cursor: activeTool === 'pan' ? 'default' : 'crosshair',
                                    zIndex: 10,
                                    overflow: 'hidden',
                                }}
                            >
                                <defs>
                                    <clipPath id="tsChartPlotAreaClip">
                                        <rect x={0} y={0} width={plotWidth} height={overlayHeight} />
                                    </clipPath>
                                </defs>
                                {/* Auto-detected Price Action Chart Pattern Trendlines Overlay */}
                                {showPatterns && patternAnalysis.chartPatterns.length > 0 && (() => {
                                    const patternsToDraw = activePatternId
                                        ? patternAnalysis.chartPatterns.filter(p => p.id === activePatternId)
                                        : patternAnalysis.chartPatterns.filter(p => p.category !== 'Market Structure').slice(0, 2);

                                    return patternsToDraw.map(pat => (
                                        <g key={`auto-pat-${pat.id}`} clipPath="url(#tsChartPlotAreaClip)" style={{ pointerEvents: 'none' }}>
                                            {(pat.lines || []).map((line, lIdx) => {
                                                const c1 = renderPointToPixel({ time: toUnixSec(line.p1.time), price: line.p1.price });
                                                const c2 = renderPointToPixel({ time: toUnixSec(line.p2.time), price: line.p2.price });
                                                if (!c1 || !c2) return null;
                                                return (
                                                    <line
                                                        key={lIdx}
                                                        x1={c1.x}
                                                        y1={c1.y}
                                                        x2={c2.x}
                                                        y2={c2.y}
                                                        stroke={line.color || '#f59e0b'}
                                                        strokeWidth={activePatternId === pat.id ? 2 : 1.4}
                                                        strokeDasharray={line.dashed ? '5 4' : undefined}
                                                        strokeOpacity={activePatternId === pat.id ? 0.92 : 0.65}
                                                    />
                                                );
                                            })}
                                        </g>
                                    ));
                                })()}
                                {/* Live Ghost Price Guide + Precision Readout When Drawing OR Moving Drawings */}
                                {(() => {
                                    const guide = dragPreview
                                        ? { ...dragPreview, mode: 'drag' }
                                        : (activeTool !== 'pan' && cursorPreview
                                            ? {
                                                x: cursorPreview.x,
                                                y: cursorPreview.y,
                                                price: cursorPreview.pt.price,
                                                snapped: cursorPreview.snapped,
                                                label: draftDrawing ? 'End' : '',
                                                mode: 'draw',
                                            }
                                            : null);
                                    if (!guide) return null;

                                    const priceLabel = formatPrice(guide.price);
                                    const badgeText = guide.label ? `${guide.label}: ${priceLabel}` : priceLabel;
                                    const badgeW = Math.max(72, badgeText.length * 6.5 + 14);
                                    const badgeX = guide.x + 14 + badgeW > plotWidth
                                        ? Math.max(6, guide.x - badgeW - 12)
                                        : guide.x + 14;
                                    const badgeY = guide.y - 28 < 6
                                        ? Math.min(overlayHeight - 26, guide.y + 12)
                                        : guide.y - 28;
                                    const isDrag = guide.mode === 'drag';
                                    const guideStroke = isDrag ? 'rgba(245, 158, 11, 0.72)' : 'rgba(56, 189, 248, 0.65)';
                                    const badgeFill = isDrag ? '#d97706' : '#0284c7';

                                    return (
                                        <g style={{ pointerEvents: 'none' }}>
                                            {/* Full-width horizontal price alignment hairline */}
                                            <line
                                                x1={0}
                                                y1={guide.y}
                                                x2={plotWidth}
                                                y2={guide.y}
                                                stroke={guideStroke}
                                                strokeWidth={1.2}
                                                strokeDasharray="4 4"
                                            />
                                            {/* Right Y-axis price pill */}
                                            <rect x={plotWidth + 2} y={guide.y - 10} width={66} height={20} rx={4} fill={badgeFill} />
                                            <text x={plotWidth + 35} y={guide.y + 3.5} textAnchor="middle" fill="#ffffff" fontSize={10} fontWeight={700}>
                                                ₹{Number(guide.price).toFixed(2)}
                                            </text>
                                            {/* Cursor / handle floating price tooltip */}
                                            <rect
                                                x={badgeX}
                                                y={badgeY}
                                                width={badgeW}
                                                height={21}
                                                rx={5}
                                                fill="#0f172a"
                                                stroke={badgeFill}
                                                strokeWidth={1.2}
                                            />
                                            <text x={badgeX + badgeW / 2} y={badgeY + 14} textAnchor="middle" fill="#f8fafc" fontSize={10.5} fontWeight={700}>
                                                {badgeText}
                                            </text>
                                            {/* Precision handle / magnet snap ring */}
                                            {(guide.snapped || isDrag) && (
                                                <circle
                                                    cx={guide.x}
                                                    cy={guide.y}
                                                    r={guide.snapped ? 6.5 : 5}
                                                    fill={guide.snapped ? 'rgba(245, 158, 11, 0.22)' : 'rgba(56, 189, 248, 0.18)'}
                                                    stroke={guide.snapped ? '#f59e0b' : '#38bdf8'}
                                                    strokeWidth={1.8}
                                                />
                                            )}
                                        </g>
                                    );
                                })()}

                                {/* Price Range Measurement Overlay */}
                                {measureStats && (() => {
                                    const x = Math.min(measureStats.c1.x, measureStats.c2.x);
                                    const y = Math.min(measureStats.c1.y, measureStats.c2.y);
                                    const w = Math.max(4, Math.abs(measureStats.c2.x - measureStats.c1.x));
                                    const h = Math.max(4, Math.abs(measureStats.c2.y - measureStats.c1.y));
                                    const up = measureStats.delta >= 0;
                                    const boxColor = up ? '#10b981' : '#ef4444';
                                    return (
                                        <g style={{ pointerEvents: 'none' }}>
                                            <rect x={x} y={y} width={w} height={h} fill={up ? 'rgba(16,185,129,0.16)' : 'rgba(239,68,68,0.16)'} stroke={boxColor} strokeDasharray="4 3" strokeWidth={1.5} />
                                            <line x1={measureStats.c1.x} y1={measureStats.c1.y} x2={measureStats.c2.x} y2={measureStats.c2.y} stroke={boxColor} strokeWidth={1.5} />
                                            <rect x={x + w / 2 - 72} y={y - 26 < 4 ? y + h + 6 : y - 26} width={144} height={22} rx={6} fill="#0f172a" stroke={boxColor} strokeWidth={1} />
                                            <text x={x + w / 2} y={(y - 26 < 4 ? y + h + 6 : y - 26) + 15} textAnchor="middle" fill={boxColor} fontSize={10.5} fontWeight={700}>
                                                {up ? '+' : ''}₹{measureStats.delta.toFixed(2)} ({up ? '+' : ''}{measureStats.pct.toFixed(2)}%) · {measureStats.bars}b
                                            </text>
                                        </g>
                                    );
                                })()}

                                {/* Render Saved & Draft Drawings */}
                                {allShapes.map((d) => {
                                    const shapePointer = activeTool === 'pan' ? 'all' : 'none';
                                    const isSelected = selectedId === d.id;
                                    const shapeColor = resolveDrawingColor(d.color || defaultColorForTool(d.type, isLight), isLight);
                                    const selectionHalo = isLight ? 'rgba(15, 23, 42, 0.28)' : 'rgba(255, 255, 255, 0.35)';
                                    const handleOutline = isLight ? '#ffffff' : '#0b0b0d';
                                    const strokeW = d.width || 2;
                                    const dashAttr = d.dashed ? '6 4' : undefined;

                                    if (d.type === 'hline' || d.type === 'hray') {
                                        const pt = renderPointToPixel({ time: d.startTime || overlayState.renderCtx?.candleTimes?.[0] || 0, price: d.price });
                                        if (!pt) return null;
                                        const startX = d.type === 'hray' ? Math.max(0, pt.x) : 0;
                                        return (
                                            <g key={d.id} style={{ pointerEvents: shapePointer }}>
                                                {/* Wide invisible drag track */}
                                                <line
                                                    x1={startX}
                                                    y1={pt.y}
                                                    x2={plotWidth}
                                                    y2={pt.y}
                                                    stroke="transparent"
                                                    strokeWidth={14}
                                                    style={{ cursor: 'ns-resize' }}
                                                    onMouseDown={(e) => startShapeDrag(e, d, 'price')}
                                                />
                                                {isSelected && (
                                                    <line
                                                        x1={startX}
                                                        y1={pt.y}
                                                        x2={plotWidth}
                                                        y2={pt.y}
                                                        stroke={selectionHalo}
                                                        strokeWidth={strokeW + 5}
                                                        style={{ pointerEvents: 'none' }}
                                                    />
                                                )}
                                                <line
                                                    x1={startX}
                                                    y1={pt.y}
                                                    x2={plotWidth}
                                                    y2={pt.y}
                                                    stroke={shapeColor}
                                                    strokeWidth={isSelected ? strokeW + 0.8 : strokeW}
                                                    strokeDasharray={dashAttr}
                                                    style={{ pointerEvents: 'none' }}
                                                />
                                                {/* Y-axis Price Badge */}
                                                <rect
                                                    x={plotWidth + 2}
                                                    y={pt.y - 10}
                                                    width={64}
                                                    height={20}
                                                    rx={4}
                                                    fill={shapeColor}
                                                    style={{ cursor: 'ns-resize' }}
                                                    onMouseDown={(e) => startShapeDrag(e, d, 'price')}
                                                />
                                                <text
                                                    x={plotWidth + 34}
                                                    y={pt.y + 4}
                                                    textAnchor="middle"
                                                    fill={contrastTextForHex(shapeColor)}
                                                    fontSize={10}
                                                    fontWeight={800}
                                                    style={{ pointerEvents: 'none' }}
                                                >
                                                    ₹{Number(d.price).toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                                                </text>
                                                {(isSelected || d.type === 'hray') && d.type === 'hray' && (
                                                    <circle
                                                        cx={startX}
                                                        cy={pt.y}
                                                        r={isSelected ? 5.5 : 4}
                                                        fill={shapeColor}
                                                        stroke={handleOutline}
                                                        strokeWidth={1.5}
                                                        style={{ cursor: 'move' }}
                                                        onMouseDown={(e) => startShapeDrag(e, d, 'start')}
                                                    />
                                                )}
                                            </g>
                                        );
                                    }

                                    if (d.type === 'line' || d.type === 'ray') {
                                        const c1 = renderPointToPixel(d.p1);
                                        const c2 = renderPointToPixel(d.p2);
                                        if (!c1 || !c2) return null;
                                        const endPt = getRayEnd(c1, c2, d.type === 'ray');
                                        return (
                                            <g key={d.id} clipPath="url(#tsChartPlotAreaClip)" style={{ pointerEvents: shapePointer }}>
                                                <line
                                                    x1={c1.x}
                                                    y1={c1.y}
                                                    x2={endPt.x}
                                                    y2={endPt.y}
                                                    stroke="transparent"
                                                    strokeWidth={14}
                                                    style={{ cursor: 'grab' }}
                                                    onMouseDown={(e) => startShapeDrag(e, d, 'move')}
                                                />
                                                {isSelected && (
                                                    <line
                                                        x1={c1.x}
                                                        y1={c1.y}
                                                        x2={endPt.x}
                                                        y2={endPt.y}
                                                        stroke={selectionHalo}
                                                        strokeWidth={strokeW + 5}
                                                        style={{ pointerEvents: 'none' }}
                                                    />
                                                )}
                                                <line
                                                    x1={c1.x}
                                                    y1={c1.y}
                                                    x2={endPt.x}
                                                    y2={endPt.y}
                                                    stroke={shapeColor}
                                                    strokeWidth={isSelected ? strokeW + 0.8 : strokeW}
                                                    strokeDasharray={dashAttr}
                                                    style={{ pointerEvents: 'none' }}
                                                />
                                                {/* Anchor handles always grabbable cleanly */}
                                                <circle
                                                    cx={c1.x} cy={c1.y}
                                                    r={isSelected ? 6 : 4}
                                                    fill={shapeColor}
                                                    stroke={handleOutline}
                                                    strokeWidth={1.5}
                                                    opacity={isSelected ? 1 : 0.85}
                                                    style={{ cursor: 'move' }}
                                                    onMouseDown={(e) => startShapeDrag(e, d, 'p1')}
                                                />
                                                <circle
                                                    cx={c2.x} cy={c2.y}
                                                    r={isSelected ? 6 : 4}
                                                    fill={shapeColor}
                                                    stroke={handleOutline}
                                                    strokeWidth={1.5}
                                                    opacity={isSelected ? 1 : 0.85}
                                                    style={{ cursor: 'move' }}
                                                    onMouseDown={(e) => startShapeDrag(e, d, 'p2')}
                                                />
                                            </g>
                                        );
                                    }

                                    if (d.type === 'rect') {
                                        const c1 = renderPointToPixel(d.p1);
                                        const c2 = renderPointToPixel(d.p2);
                                        if (!c1 || !c2) return null;
                                        const x = Math.min(c1.x, c2.x);
                                        const y = Math.min(c1.y, c2.y);
                                        const w = Math.max(6, Math.abs(c2.x - c1.x));
                                        const h = Math.max(6, Math.abs(c2.y - c1.y));
                                        return (
                                            <g key={d.id} clipPath="url(#tsChartPlotAreaClip)" style={{ pointerEvents: shapePointer }}>
                                                {isSelected && (
                                                    <rect
                                                        x={x}
                                                        y={y}
                                                        width={w}
                                                        height={h}
                                                        fill="none"
                                                        stroke={selectionHalo}
                                                        strokeWidth={5.5}
                                                        style={{ pointerEvents: 'none' }}
                                                    />
                                                )}
                                                <rect
                                                    x={x}
                                                    y={y}
                                                    width={w}
                                                    height={h}
                                                    fill={`${shapeColor}26`}
                                                    stroke={shapeColor}
                                                    strokeWidth={isSelected ? 2.2 : 1.6}
                                                    style={{ cursor: 'grab' }}
                                                    onMouseDown={(e) => startShapeDrag(e, d, 'move')}
                                                />
                                                {isSelected && (
                                                    <>
                                                        <circle cx={c1.x} cy={c1.y} r={5.5} fill={shapeColor} stroke={handleOutline} strokeWidth={1.5} style={{ cursor: 'nwse-resize' }} onMouseDown={(e) => startShapeDrag(e, d, 'p1')} />
                                                        <circle cx={c2.x} cy={c2.y} r={5.5} fill={shapeColor} stroke={handleOutline} strokeWidth={1.5} style={{ cursor: 'nwse-resize' }} onMouseDown={(e) => startShapeDrag(e, d, 'p2')} />
                                                        <circle cx={c1.x} cy={c2.y} r={5} fill={shapeColor} stroke={handleOutline} strokeWidth={1.5} style={{ cursor: 'nesw-resize' }} onMouseDown={(e) => startShapeDrag(e, d, 'p1x_p2y')} />
                                                        <circle cx={c2.x} cy={c1.y} r={5} fill={shapeColor} stroke={handleOutline} strokeWidth={1.5} style={{ cursor: 'nesw-resize' }} onMouseDown={(e) => startShapeDrag(e, d, 'p2x_p1y')} />
                                                    </>
                                                )}
                                            </g>
                                        );
                                    }

                                    if (d.type === 'fib') {
                                        const c1 = renderPointToPixel(d.p1);
                                        const c2 = renderPointToPixel(d.p2);
                                        if (!c1 || !c2) return null;
                                        const xLeft = Math.min(c1.x, c2.x);
                                        const w = Math.max(40, Math.abs(c2.x - c1.x));
                                        const diff = d.p2.price - d.p1.price;

                                        return (
                                            <g key={d.id} clipPath="url(#tsChartPlotAreaClip)" style={{ pointerEvents: shapePointer }}>
                                                {/* Trend anchor line */}
                                                <line
                                                    x1={c1.x} y1={c1.y} x2={c2.x} y2={c2.y}
                                                    stroke={isLight ? 'rgba(15,23,42,0.45)' : 'rgba(255,255,255,0.4)'}
                                                    strokeDasharray="3 3" strokeWidth={1.2}
                                                    style={{ cursor: 'grab' }}
                                                    onMouseDown={(e) => startShapeDrag(e, d, 'move')}
                                                />
                                                {FIB_LEVELS.map((fib) => {
                                                    const priceVal = Number((d.p2.price - diff * fib.level).toFixed(2));
                                                    const ptY = renderPointToPixel({ time: d.p1.time, price: priceVal })?.y;
                                                    if (ptY == null) return null;
                                                    const fibColor = (isLight && fib.color === '#94a3b8') ? '#64748b' : fib.color;
                                                    return (
                                                        <g key={fib.level}>
                                                            <line
                                                                x1={xLeft} y1={ptY} x2={xLeft + w} y2={ptY}
                                                                stroke={fibColor} strokeWidth={fib.level === 0.618 || fib.level === 0.5 ? 1.8 : 1.2}
                                                                style={{ cursor: 'grab' }}
                                                                onMouseDown={(e) => startShapeDrag(e, d, 'move')}
                                                            />
                                                            <text x={xLeft + 4} y={ptY - 3} fill={fibColor} fontSize={9.5} fontWeight={700} style={{ pointerEvents: 'none' }}>
                                                                {fib.level} (₹{priceVal})
                                                            </text>
                                                        </g>
                                                    );
                                                })}
                                                {isSelected && (
                                                    <>
                                                        <circle cx={c1.x} cy={c1.y} r={5.5} fill="#f59e0b" stroke={handleOutline} strokeWidth={1.5} style={{ cursor: 'move' }} onMouseDown={(e) => startShapeDrag(e, d, 'p1')} />
                                                        <circle cx={c2.x} cy={c2.y} r={5.5} fill="#f59e0b" stroke={handleOutline} strokeWidth={1.5} style={{ cursor: 'move' }} onMouseDown={(e) => startShapeDrag(e, d, 'p2')} />
                                                    </>
                                                )}
                                            </g>
                                        );
                                    }

                                    if (d.type === 'long' || d.type === 'short') {
                                        const pEntry = renderPointToPixel({ time: d.startTime, price: d.entry });
                                        const pEndTgt = renderPointToPixel({ time: d.endTime, price: d.target });
                                        const pStop = renderPointToPixel({ time: d.startTime, price: d.stop });
                                        if (!pEntry || !pEndTgt || !pStop) return null;

                                        const xLeft = Math.min(pEntry.x, pEndTgt.x);
                                        const boxW = Math.max(64, Math.abs(pEndTgt.x - pEntry.x));

                                        const profitY = Math.min(pEntry.y, pEndTgt.y);
                                        const profitH = Math.max(4, Math.abs(pEntry.y - pEndTgt.y));

                                        const lossY = Math.min(pEntry.y, pStop.y);
                                        const lossH = Math.max(4, Math.abs(pEntry.y - pStop.y));

                                        const rewardAmt = Math.abs(d.target - d.entry);
                                        const riskAmt = Math.abs(d.entry - d.stop);
                                        const rr = riskAmt > 0 ? (rewardAmt / riskAmt).toFixed(2) : '—';
                                        const tgtPct = d.entry > 0 ? ((rewardAmt / d.entry) * 100).toFixed(2) : '0.00';
                                        const slPct = d.entry > 0 ? ((riskAmt / d.entry) * 100).toFixed(2) : '0.00';

                                        const targetEdgeY = pEndTgt.y;
                                        const stopEdgeY = pStop.y;

                                        return (
                                            <g key={d.id} style={{ pointerEvents: shapePointer }}>
                                                <g clipPath="url(#tsChartPlotAreaClip)">
                                                    {/* Profit Zone (drag body to move whole position) */}
                                                    <rect
                                                        x={xLeft}
                                                        y={profitY}
                                                        width={boxW}
                                                        height={profitH}
                                                        fill="rgba(16, 185, 129, 0.2)"
                                                        stroke="#10b981"
                                                        strokeWidth={isSelected ? 1.8 : 1}
                                                        style={{ cursor: 'grab' }}
                                                        onMouseDown={(e) => startShapeDrag(e, d, 'move')}
                                                    />
                                                    {/* Stop-Loss Zone */}
                                                    <rect
                                                        x={xLeft}
                                                        y={lossY}
                                                        width={boxW}
                                                        height={lossH}
                                                        fill="rgba(239, 68, 68, 0.2)"
                                                        stroke="#ef4444"
                                                        strokeWidth={isSelected ? 1.8 : 1}
                                                        style={{ cursor: 'grab' }}
                                                        onMouseDown={(e) => startShapeDrag(e, d, 'move')}
                                                    />
                                                    {/* Diagonal TradingView Trajectory Line (Entry -> Target corner) */}
                                                    <line
                                                        x1={xLeft}
                                                        y1={pEntry.y}
                                                        x2={xLeft + boxW}
                                                        y2={pEndTgt.y}
                                                        stroke="rgba(226, 232, 240, 0.45)"
                                                        strokeWidth={1.2}
                                                        strokeDasharray="4 4"
                                                        style={{ pointerEvents: 'none' }}
                                                    />
                                                    {/* Entry Divider */}
                                                    <line
                                                        x1={xLeft}
                                                        y1={pEntry.y}
                                                        x2={xLeft + boxW}
                                                        y2={pEntry.y}
                                                        stroke="#e2e8f0"
                                                        strokeWidth={1.8}
                                                        style={{ cursor: 'grab' }}
                                                        onMouseDown={(e) => startShapeDrag(e, d, 'move')}
                                                    />

                                                    {/* Target / Stop / Width Direct Edge Drag Handles (full edge length!) */}
                                                    <line
                                                        x1={xLeft} y1={targetEdgeY} x2={xLeft + boxW} y2={targetEdgeY}
                                                        stroke="transparent" strokeWidth={12}
                                                        style={{ cursor: 'ns-resize' }}
                                                        onMouseDown={(e) => startShapeDrag(e, d, 'target')}
                                                    />
                                                    <line
                                                        x1={xLeft} y1={stopEdgeY} x2={xLeft + boxW} y2={stopEdgeY}
                                                        stroke="transparent" strokeWidth={12}
                                                        style={{ cursor: 'ns-resize' }}
                                                        onMouseDown={(e) => startShapeDrag(e, d, 'stop')}
                                                    />
                                                    <line
                                                        x1={xLeft + boxW} y1={profitY} x2={xLeft + boxW} y2={lossY + lossH}
                                                        stroke="transparent" strokeWidth={12}
                                                        style={{ cursor: 'ew-resize' }}
                                                        onMouseDown={(e) => startShapeDrag(e, d, 'endTime')}
                                                    />

                                                    {/* Target Label */}
                                                    {profitH >= 18 && (
                                                        <text x={xLeft + 8} y={d.type === 'long' ? profitY + 14 : profitY + profitH - 5} fill="#34d399" fontSize={10} fontWeight={700} style={{ pointerEvents: 'none' }}>
                                                            Target: ₹{d.target} (+{tgtPct}%)
                                                        </text>
                                                    )}

                                                    {/* Center Entry & R:R Pill */}
                                                    <rect
                                                        x={xLeft + boxW / 2 - 58}
                                                        y={pEntry.y - 10}
                                                        width={116}
                                                        height={20}
                                                        rx={5}
                                                        fill="#0f172a"
                                                        stroke="#d4af37"
                                                        strokeWidth={1}
                                                        style={{ cursor: 'grab' }}
                                                        onMouseDown={(e) => startShapeDrag(e, d, 'move')}
                                                    />
                                                    <text x={xLeft + boxW / 2} y={pEntry.y + 3.5} textAnchor="middle" fill="#ffd700" fontSize={10} fontWeight={800} style={{ pointerEvents: 'none' }}>
                                                        {d.type === 'long' ? 'LONG' : 'SHORT'} · R:R {rr}
                                                    </text>

                                                    {/* Stop Label */}
                                                    {lossH >= 18 && (
                                                        <text x={xLeft + 8} y={d.type === 'long' ? lossY + lossH - 5 : lossY + 14} fill="#f87171" fontSize={10} fontWeight={700} style={{ pointerEvents: 'none' }}>
                                                            Stop: ₹{d.stop} (-{slPct}%)
                                                        </text>
                                                    )}
                                                    {/* Corner & Handle Dots (Target, Stop, Entry, EndWidth) */}
                                                    <circle cx={xLeft + boxW / 2} cy={targetEdgeY} r={isSelected ? 6 : 4.5} fill="#10b981" stroke="#0b0b0d" strokeWidth={1.5} opacity={isSelected ? 1 : 0.85} style={{ cursor: 'ns-resize' }} onMouseDown={(e) => startShapeDrag(e, d, 'target')} />
                                                    <circle cx={xLeft + boxW / 2} cy={stopEdgeY} r={isSelected ? 6 : 4.5} fill="#ef4444" stroke="#0b0b0d" strokeWidth={1.5} opacity={isSelected ? 1 : 0.85} style={{ cursor: 'ns-resize' }} onMouseDown={(e) => startShapeDrag(e, d, 'stop')} />
                                                    <circle cx={xLeft} cy={pEntry.y} r={isSelected ? 6 : 4.5} fill="#ffd700" stroke="#0b0b0d" strokeWidth={1.5} opacity={isSelected ? 1 : 0.85} style={{ cursor: 'grab' }} onMouseDown={(e) => startShapeDrag(e, d, 'move')} />
                                                    <circle cx={xLeft + boxW} cy={pEntry.y} r={isSelected ? 6 : 4.5} fill="#e2e8f0" stroke="#0b0b0d" strokeWidth={1.5} opacity={isSelected ? 1 : 0.85} style={{ cursor: 'ew-resize' }} onMouseDown={(e) => startShapeDrag(e, d, 'endTime')} />
                                                </g>

                                                {/* Price Tags Along Right Price Scale */}
                                                <rect x={plotWidth + 2} y={targetEdgeY - 9} width={64} height={18} rx={3} fill="#10b981" style={{ pointerEvents: 'none' }} />
                                                <text x={plotWidth + 34} y={targetEdgeY + 3.5} textAnchor="middle" fill="#052e16" fontSize={9.5} fontWeight={800} style={{ pointerEvents: 'none' }}>
                                                    ₹{Number(d.target).toFixed(1)}
                                                </text>
                                                <rect x={plotWidth + 2} y={stopEdgeY - 9} width={64} height={18} rx={3} fill="#ef4444" style={{ pointerEvents: 'none' }} />
                                                <text x={plotWidth + 34} y={stopEdgeY + 3.5} textAnchor="middle" fill="#ffffff" fontSize={9.5} fontWeight={800} style={{ pointerEvents: 'none' }}>
                                                    ₹{Number(d.stop).toFixed(1)}
                                                </text>
                                            </g>
                                        );
                                    }

                                    if (d.type === 'brush' && Array.isArray(d.points) && d.points.length >= 2) {
                                        const pxPts = d.points.map(p => renderPointToPixel(p)).filter(Boolean);
                                        if (pxPts.length < 2) return null;
                                        const pathD = pxPts.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ');
                                        return (
                                            <g key={d.id} clipPath="url(#tsChartPlotAreaClip)" style={{ pointerEvents: shapePointer }}>
                                                <path
                                                    d={pathD}
                                                    fill="none"
                                                    stroke="transparent"
                                                    strokeWidth={14}
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                    style={{ cursor: 'grab' }}
                                                    onMouseDown={(e) => startShapeDrag(e, d, 'move')}
                                                />
                                                {isSelected && (
                                                    <path
                                                        d={pathD}
                                                        fill="none"
                                                        stroke={selectionHalo}
                                                        strokeWidth={strokeW + 5}
                                                        strokeLinecap="round"
                                                        strokeLinejoin="round"
                                                        style={{ pointerEvents: 'none' }}
                                                    />
                                                )}
                                                <path
                                                    d={pathD}
                                                    fill="none"
                                                    stroke={shapeColor}
                                                    strokeWidth={isSelected ? strokeW + 0.8 : strokeW}
                                                    strokeDasharray={dashAttr}
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                    style={{ pointerEvents: 'none' }}
                                                />
                                            </g>
                                        );
                                    }

                                    if (d.type === 'text' && d.p1 && d.text) {
                                        const c1 = renderPointToPixel(d.p1);
                                        if (!c1) return null;
                                        const fs = d.fontSize || 13;
                                        const labelText = String(d.text);
                                        const boxW = Math.max(48, labelText.length * (fs * 0.62) + 18);
                                        const boxH = fs + 12;
                                        return (
                                            <g key={d.id} clipPath="url(#tsChartPlotAreaClip)" style={{ pointerEvents: shapePointer }}>
                                                <rect
                                                    x={c1.x}
                                                    y={c1.y - boxH / 2}
                                                    width={boxW}
                                                    height={boxH}
                                                    rx={6}
                                                    fill={isLight ? 'rgba(255,255,255,0.92)' : 'rgba(15, 23, 42, 0.86)'}
                                                    stroke={isSelected ? (isLight ? '#0f172a' : shapeColor) : shapeColor}
                                                    strokeWidth={isSelected ? 2 : 1.2}
                                                    style={{ cursor: 'grab' }}
                                                    onMouseDown={(e) => startShapeDrag(e, d, 'move')}
                                                    onDoubleClick={(e) => {
                                                        e.stopPropagation();
                                                        setTextEditor({
                                                            mode: 'edit',
                                                            drawingId: d.id,
                                                            pt: d.p1,
                                                            x: c1.x,
                                                            y: c1.y,
                                                            value: d.text,
                                                            color: shapeColor,
                                                            fontSize: fs,
                                                        });
                                                    }}
                                                />
                                                <text
                                                    x={c1.x + 9}
                                                    y={c1.y + fs * 0.36}
                                                    fill={shapeColor}
                                                    fontSize={fs}
                                                    fontWeight={700}
                                                    style={{ pointerEvents: 'none' }}
                                                >
                                                    {labelText}
                                                </text>
                                            </g>
                                        );
                                    }

                                    return null;
                                })}
                            </svg>

                            {/* Floating Inline Text Annotation Editor */}
                            {textEditor && (
                                <form
                                    onSubmit={saveTextAnnotation}
                                    style={{
                                        position: 'absolute',
                                        left: `${Math.min(Math.max(8, textEditor.x), Math.max(8, plotWidth - 250))}px`,
                                        top: `${Math.min(Math.max(8, textEditor.y - 20), Math.max(8, overlayHeight - 52))}px`,
                                        zIndex: 45,
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        background: 'var(--color-surface)',
                                        border: '1px solid var(--color-gold)',
                                        borderRadius: '8px',
                                        padding: '4px 6px',
                                        boxShadow: '0 10px 28px rgba(0,0,0,0.45)',
                                    }}
                                >
                                    <input
                                        type="text"
                                        autoFocus
                                        value={textEditor.value}
                                        onChange={(e) => setTextEditor(prev => (prev ? { ...prev, value: e.target.value } : null))}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Escape') {
                                                e.preventDefault();
                                                setTextEditor(null);
                                            }
                                        }}
                                        placeholder="Type chart note..."
                                        maxLength={80}
                                        style={{
                                            width: '165px',
                                            padding: '4px 6px',
                                            borderRadius: '5px',
                                            border: '1px solid var(--color-border)',
                                            background: 'var(--color-surface-alt)',
                                            color: 'var(--color-text)',
                                            fontSize: '0.76rem',
                                            outline: 'none',
                                        }}
                                    />
                                    <button
                                        type="submit"
                                        style={{
                                            padding: '4px 8px',
                                            borderRadius: '5px',
                                            border: 'none',
                                            background: 'var(--color-gold)',
                                            color: '#0B0B0D',
                                            fontSize: '0.72rem',
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        Save
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setTextEditor(null)}
                                        style={{
                                            padding: '4px 6px',
                                            borderRadius: '5px',
                                            border: '1px solid var(--color-border)',
                                            background: 'transparent',
                                            color: 'var(--color-text-dim)',
                                            fontSize: '0.72rem',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        ✕
                                    </button>
                                </form>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* Zoomed Candle Overview Modal when clicking any bar in Pointer mode */}
            {inspectedCandleIdx != null && chartData && (
                <CandleInspectorModal
                    symbol={symbol}
                    timeframe={timeframe}
                    chartData={chartData}
                    candleIndex={inspectedCandleIdx}
                    indicatorSeries={inspectorIndicators}
                    indicatorParams={indicatorParams}
                    onSelectIndex={(nextIdx) => setInspectedCandleIdx(nextIdx)}
                    onClose={() => setInspectedCandleIdx(null)}
                />
            )}
        </div>
    );

    if (isExpanded && typeof document !== 'undefined') {
        return createPortal(
            <div
                style={{
                    position: 'fixed',
                    inset: 0,
                    zIndex: 10150,
                    background: 'rgba(0, 0, 0, 0.72)',
                    backdropFilter: 'blur(4px)',
                    padding: isCompactScreen ? '6px' : '12px',
                    display: 'flex',
                }}
            >
                {chartCardNode}
            </div>,
            document.body
        );
    }

    return chartCardNode;
}
