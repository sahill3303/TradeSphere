import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
    createChart,
    AreaSeries,
    CandlestickSeries,
    HistogramSeries,
    ColorType,
    CrosshairMode,
} from 'lightweight-charts';
import {
    TrendingUp, TrendingDown, BarChart2, Activity, MousePointer,
    Slash, Minus, Square, ArrowUpRight, ArrowDownRight, Undo2, Trash2, XCircle
} from 'lucide-react';
import api from '../../api/axios';

const TIMEFRAMES = [
    { key: '5m', label: '5 min' },
    { key: '15m', label: '15 min' },
    { key: '1h', label: '1 hr' },
    { key: '1D', label: '1 day' },
    { key: '1W', label: '1 wk' },
    { key: '1M', label: '1 month' },
];

const TOOLS = [
    { id: 'pan', label: 'Select / Pan', icon: MousePointer },
    { id: 'line', label: 'Trend Line', icon: Slash },
    { id: 'hline', label: 'Horiz. Line', icon: Minus },
    { id: 'rect', label: 'Rectangle', icon: Square },
    { id: 'long', label: 'Long Position', icon: ArrowUpRight },
    { id: 'short', label: 'Short Position', icon: ArrowDownRight },
];

function toUnixSec(time) {
    if (typeof time === 'number') return time;
    return Math.floor(new Date(`${time}T00:00:00Z`).getTime() / 1000);
}

function formatVolume(v) {
    if (!v) return '0';
    if (v >= 10000000) return `${(v / 10000000).toFixed(2)} Cr`;
    if (v >= 100000) return `${(v / 100000).toFixed(2)} L`;
    if (v >= 1000) return `${(v / 1000).toFixed(1)} K`;
    return String(v);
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

function getStorageKey(symbol) {
    return `ts_chart_drawings_v1_${String(symbol || '').toUpperCase()}`;
}

export default function StockChart({ symbol, height = 410 }) {
    const [timeframe, setTimeframe] = useState('1D');
    const [chartType, setChartType] = useState('candles'); // 'candles' | 'area'
    const [activeTool, setActiveTool] = useState('pan');
    const [chartData, setChartData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [hoverPoint, setHoverPoint] = useState(null);
    const [isLight, setIsLight] = useState(
        () => document.documentElement.getAttribute('data-theme') === 'light'
    );

    // Drawings state (persisted per symbol)
    const [drawings, setDrawings] = useState([]);
    const [selectedId, setSelectedId] = useState(null);
    const [draftDrawing, setDraftDrawing] = useState(null);
    const [, setRenderTick] = useState(0); // forces SVG re-projection on pan/zoom/resize

    const containerRef = useRef(null);
    const chartRef = useRef(null);
    const seriesRef = useRef(null);
    const candleTimesRef = useRef([]); // sorted Unix seconds matching candle indices
    const barStepSecRef = useRef(86400);
    const dragStateRef = useRef(null);

    // Load saved drawings whenever symbol changes
    useEffect(() => {
        if (!symbol) return;
        try {
            const raw = localStorage.getItem(getStorageKey(symbol));
            setDrawings(raw ? JSON.parse(raw) : []);
        } catch {
            setDrawings([]);
        }
        setSelectedId(null);
        setDraftDrawing(null);
    }, [symbol]);

    // Persist drawings whenever they change
    useEffect(() => {
        if (!symbol) return;
        try {
            localStorage.setItem(getStorageKey(symbol), JSON.stringify(drawings));
        } catch {}
    }, [symbol, drawings]);

    // Delete key deletes selected drawing
    useEffect(() => {
        const onKeyDown = (e) => {
            if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
                const tag = document.activeElement?.tagName?.toLowerCase();
                if (tag === 'input' || tag === 'textarea') return;
                e.preventDefault();
                setDrawings(prev => prev.filter(d => d.id !== selectedId));
                setSelectedId(null);
            } else if (e.key === 'Escape') {
                setDraftDrawing(null);
                setActiveTool('pan');
                setSelectedId(null);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [selectedId]);

    // Watch theme changes
    useEffect(() => {
        const observer = new MutationObserver(() => {
            setIsLight(document.documentElement.getAttribute('data-theme') === 'light');
        });
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        return () => observer.disconnect();
    }, []);

    // Fetch chart OHLCV candles when symbol or timeframe changes
    useEffect(() => {
        if (!symbol) return;
        let cancelled = false;

        setLoading(true);
        setError('');
        setHoverPoint(null);

        api.get(`/screener/chart/${encodeURIComponent(symbol)}?range=${encodeURIComponent(timeframe)}`)
            .then(({ data: res }) => {
                if (cancelled) return;
                if (res?.success && res.data?.candles?.length > 0) {
                    setChartData(res.data);
                } else {
                    setChartData(null);
                    setError('Price chart unavailable for this stock.');
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setChartData(null);
                    setError('Price chart unavailable for this symbol.');
                }
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => { cancelled = true; };
    }, [symbol, timeframe]);

    // Render Lightweight Chart & keep references synced for SVG drawing layer
    useEffect(() => {
        const el = containerRef.current;
        if (!el || !chartData?.candles?.length) return;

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
        } else {
            barStepSecRef.current = 86400;
        }

        const isPositive = chartData.periodChange >= 0;
        const lineColor = isPositive ? '#10b981' : '#ef4444';
        const topFill = isPositive ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.26)';
        const bottomFill = isPositive ? 'rgba(16, 185, 129, 0.01)' : 'rgba(239, 68, 68, 0.01)';

        const textColor = isLight ? '#475569' : '#94a3b8';
        const gridColor = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.05)';
        const borderColor = isLight ? 'rgba(15, 23, 42, 0.1)' : 'rgba(255, 255, 255, 0.08)';

        const chart = createChart(el, {
            width: el.clientWidth,
            height,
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
                vertLine: { color: 'rgba(212, 175, 55, 0.45)', labelBackgroundColor: '#d4af37' },
                horzLine: { color: 'rgba(212, 175, 55, 0.45)', labelBackgroundColor: '#d4af37' },
            },
            rightPriceScale: {
                borderColor,
                scaleMargins: { top: 0.08, bottom: 0.18 },
            },
            timeScale: {
                borderColor,
                timeVisible: chartData.intraday,
                secondsVisible: false,
                rightOffset: 16,
            },
            localization: {
                priceFormatter: (p) => `₹${Number(p).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
                ...(chartData.intraday ? {
                    timeFormatter: (t) => formatCrosshairTime(t, true),
                } : {}),
            },
            handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
            handleScroll: { mouseWheel: true, pressedMouseMove: activeTool === 'pan' },
        });

        let mainSeries;
        if (chartType === 'candles') {
            mainSeries = chart.addSeries(CandlestickSeries, {
                upColor: '#10b981',
                downColor: '#ef4444',
                borderUpColor: '#10b981',
                borderDownColor: '#ef4444',
                wickUpColor: '#10b981',
                wickDownColor: '#ef4444',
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
            });
            mainSeries.setData(
                chartData.candles.map(c => ({
                    time: c.time,
                    value: c.close,
                }))
            );
        }

        const hasVolume = chartData.candles.some(c => c.volume > 0);
        if (hasVolume) {
            const volumeSeries = chart.addSeries(HistogramSeries, {
                priceFormat: { type: 'volume' },
                priceScaleId: '',
            });
            volumeSeries.priceScale().applyOptions({
                scaleMargins: { top: 0.85, bottom: 0 },
            });
            volumeSeries.setData(
                chartData.candles.map(c => ({
                    time: c.time,
                    value: c.volume,
                    color: c.close >= c.open
                        ? 'rgba(16, 185, 129, 0.25)'
                        : 'rgba(239, 68, 68, 0.25)',
                }))
            );
        }

        chart.timeScale().fitContent();
        chartRef.current = chart;
        seriesRef.current = mainSeries;

        const candleMap = new Map(chartData.candles.map(c => [String(c.time), c]));
        chart.subscribeCrosshairMove((param) => {
            if (!param || !param.time) {
                setHoverPoint(null);
                return;
            }
            const c = candleMap.get(String(param.time));
            if (c) setHoverPoint(c);
        });

        const bumpTick = () => setRenderTick(t => t + 1);
        chart.timeScale().subscribeVisibleLogicalRangeChange(bumpTick);
        chart.subscribeClick(() => setSelectedId(null));

        const resizeObserver = new ResizeObserver((entries) => {
            if (entries[0] && containerRef.current) {
                chart.applyOptions({ width: entries[0].contentRect.width });
                bumpTick();
            }
        });
        resizeObserver.observe(el);

        // Initial projection sync
        requestAnimationFrame(bumpTick);

        return () => {
            resizeObserver.disconnect();
            chartRef.current = null;
            seriesRef.current = null;
            chart.remove();
        };
    }, [chartData, chartType, isLight, height]);

    // Update pan interaction without rebuilding chart when switching drawing tools
    useEffect(() => {
        if (chartRef.current) {
            chartRef.current.applyOptions({
                handleScroll: { mouseWheel: true, pressedMouseMove: activeTool === 'pan' },
            });
        }
    }, [activeTool]);

    // Coordinate conversion helpers: Pixel (x, y) <-> Data (unixSec, price)
    const pixelToPoint = useCallback((x, y) => {
        const chart = chartRef.current;
        const series = seriesRef.current;
        const times = candleTimesRef.current;
        if (!chart || !series || times.length === 0) return null;

        const price = series.coordinateToPrice(y);
        const logical = chart.timeScale().coordinateToLogical(x);
        if (price == null || logical == null || isNaN(price) || isNaN(logical)) return null;

        const n = times.length;
        const step = barStepSecRef.current || 86400;
        let unixSec;
        if (logical <= 0) {
            unixSec = times[0] + logical * step;
        } else if (logical >= n - 1) {
            unixSec = times[n - 1] + (logical - (n - 1)) * step;
        } else {
            const idx = Math.floor(logical);
            const frac = logical - idx;
            unixSec = times[idx] + frac * (times[Math.min(n - 1, idx + 1)] - times[idx]);
        }

        return { time: Math.round(unixSec), price: Number(price.toFixed(2)) };
    }, []);

    const pointToPixel = useCallback((pt) => {
        const chart = chartRef.current;
        const series = seriesRef.current;
        const times = candleTimesRef.current;
        if (!chart || !series || !pt || times.length === 0) return null;

        const y = series.priceToCoordinate(pt.price);
        if (y == null || isNaN(y)) return null;

        const n = times.length;
        const step = barStepSecRef.current || 86400;
        let logical;
        if (pt.time <= times[0]) {
            logical = (pt.time - times[0]) / step;
        } else if (pt.time >= times[n - 1]) {
            logical = (n - 1) + (pt.time - times[n - 1]) / step;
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

        const x = chart.timeScale().logicalToCoordinate(logical);
        if (x == null || isNaN(x)) return null;

        return { x, y };
    }, []);

    const getLocalCoords = (e) => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return null;
        return { x: e.clientX - rect.left, y: e.clientY - rect.top, width: rect.width, height: rect.height };
    };

    const handleOverlayMouseDown = (e) => {
        if (activeTool === 'pan') return;
        const coords = getLocalCoords(e);
        if (!coords) return;
        const pt = pixelToPoint(coords.x, coords.y);
        if (!pt) return;

        const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

        if (activeTool === 'hline') {
            setDrawings(prev => [...prev, { id, type: 'hline', price: pt.price }]);
            setSelectedId(id);
            setActiveTool('pan');
            return;
        }

        if (activeTool === 'long' || activeTool === 'short') {
            const step = barStepSecRef.current || 86400;
            const endTime = pt.time + step * 14;
            const targetPrice = activeTool === 'long'
                ? Number((pt.price * 1.04).toFixed(2))
                : Number((pt.price * 0.96).toFixed(2));
            const stopPrice = activeTool === 'long'
                ? Number((pt.price * 0.98).toFixed(2))
                : Number((pt.price * 1.02).toFixed(2));

            setDrawings(prev => [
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
            ]);
            setSelectedId(id);
            setActiveTool('pan');
            return;
        }

        // Two-click drawing for Trend Line or Rectangle
        if (!draftDrawing) {
            setDraftDrawing({ id, type: activeTool, p1: pt, p2: pt });
        } else {
            const finalized = { ...draftDrawing, p2: pt };
            setDrawings(prev => [...prev, finalized]);
            setSelectedId(finalized.id);
            setDraftDrawing(null);
            setActiveTool('pan');
        }
    };

    const handleOverlayMouseMove = (e) => {
        if (!draftDrawing) return;
        const coords = getLocalCoords(e);
        if (!coords) return;
        const pt = pixelToPoint(coords.x, coords.y);
        if (pt) {
            setDraftDrawing(prev => (prev ? { ...prev, p2: pt } : null));
        }
    };

    // Handle dragging handles on existing drawings in Select/Pan mode
    const startHandleDrag = (e, drawingId, handleKey) => {
        e.stopPropagation();
        e.preventDefault();
        setSelectedId(drawingId);
        dragStateRef.current = { drawingId, handleKey };

        const onMove = (moveEvt) => {
            if (!dragStateRef.current) return;
            const coords = getLocalCoords(moveEvt);
            if (!coords) return;
            const pt = pixelToPoint(coords.x, coords.y);
            if (!pt) return;

            setDrawings(prev => prev.map(d => {
                if (d.id !== drawingId) return d;
                if (d.type === 'hline') {
                    return { ...d, price: pt.price };
                }
                if (d.type === 'line' || d.type === 'rect') {
                    return { ...d, [handleKey]: pt };
                }
                if (d.type === 'long' || d.type === 'short') {
                    if (handleKey === 'entry') {
                        const delta = pt.price - d.entry;
                        return {
                            ...d,
                            startTime: pt.time,
                            entry: pt.price,
                            target: Number((d.target + delta).toFixed(2)),
                            stop: Number((d.stop + delta).toFixed(2)),
                        };
                    }
                    if (handleKey === 'target') {
                        const clamped = d.type === 'long' ? Math.max(pt.price, d.entry + 0.05) : Math.min(pt.price, d.entry - 0.05);
                        return { ...d, target: Number(clamped.toFixed(2)) };
                    }
                    if (handleKey === 'stop') {
                        const clamped = d.type === 'long' ? Math.min(pt.price, d.entry - 0.05) : Math.max(pt.price, d.entry + 0.05);
                        return { ...d, stop: Number(clamped.toFixed(2)) };
                    }
                    if (handleKey === 'endTime') {
                        const minEnd = d.startTime + (barStepSecRef.current || 86400) * 2;
                        return { ...d, endTime: Math.max(pt.time, minEnd) };
                    }
                }
                return d;
            }));
        };

        const onUp = () => {
            dragStateRef.current = null;
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const allShapes = draftDrawing ? [...drawings, draftDrawing] : drawings;
    const svgWidth = containerRef.current?.clientWidth || 800;
    const svgHeight = height;
    const measuredTimeScaleWidth = chartRef.current?.timeScale?.()?.width?.();
    const plotWidth = measuredTimeScaleWidth > 0 ? measuredTimeScaleWidth : Math.max(200, svgWidth - 65);

    const latest = hoverPoint || (chartData?.candles?.length ? chartData.candles[chartData.candles.length - 1] : null);
    const isPos = (chartData?.periodChange ?? 0) >= 0;

    return (
        <div className="card" style={{ padding: 'var(--space-lg)' }}>
            {/* Top Bar: Timeframes (6 requested) + Price Stats + Chart Style */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                flexWrap: 'wrap',
                gap: '0.85rem',
                marginBottom: '0.75rem',
            }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-dim)', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                            <Activity size={14} color="var(--color-gold)" /> Interactive Chart ({TIMEFRAMES.find(t => t.key === timeframe)?.label})
                        </span>
                        {chartData && (
                            <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontSize: '0.78rem',
                                fontWeight: 700,
                                padding: '2px 8px',
                                borderRadius: '6px',
                                background: isPos ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
                                color: isPos ? '#10b981' : '#ef4444',
                            }}>
                                {isPos ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
                                {isPos ? '+' : ''}₹{Number(chartData.periodChange).toLocaleString('en-IN')} ({isPos ? '+' : ''}{chartData.periodChangePct}%)
                            </span>
                        )}
                    </div>

                    {latest && chartData && (
                        <div style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: '0.75rem',
                            marginTop: '0.4rem',
                            fontSize: '0.76rem',
                            color: 'var(--color-text-dim)',
                        }}>
                            {hoverPoint ? (
                                <>
                                    <span style={{ color: 'var(--color-gold)', fontWeight: 600 }}>
                                        {formatCrosshairTime(hoverPoint.time, chartData.intraday)}
                                    </span>
                                    <span>O: <strong style={{ color: 'var(--color-text)' }}>₹{hoverPoint.open}</strong></span>
                                    <span>H: <strong style={{ color: '#10b981' }}>₹{hoverPoint.high}</strong></span>
                                    <span>L: <strong style={{ color: '#ef4444' }}>₹{hoverPoint.low}</strong></span>
                                    <span>C: <strong style={{ color: 'var(--color-text)' }}>₹{hoverPoint.close}</strong></span>
                                    {hoverPoint.volume > 0 && <span>Vol: <strong style={{ color: 'var(--color-text)' }}>{formatVolume(hoverPoint.volume)}</strong></span>}
                                </>
                            ) : (
                                <>
                                    <span>High: <strong style={{ color: '#10b981' }}>₹{Number(chartData.periodHigh).toLocaleString('en-IN')}</strong></span>
                                    <span>Low: <strong style={{ color: '#ef4444' }}>₹{Number(chartData.periodLow).toLocaleString('en-IN')}</strong></span>
                                    <span>{activeTool === 'pan' ? 'Drag to pan · Scroll to zoom · Pick a tool below to draw' : 'Click on chart to place drawing (Esc to cancel)'}</span>
                                </>
                            )}
                        </div>
                    )}
                </div>

                {/* 6 Timeframes + Candle/Area Toggle */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div style={{
                        display: 'inline-flex',
                        background: 'var(--color-surface-alt)',
                        border: '1px solid var(--color-border)',
                        borderRadius: '8px',
                        padding: '2px',
                        gap: '2px',
                        flexWrap: 'wrap',
                    }}>
                        {TIMEFRAMES.map(tf => (
                            <button
                                key={tf.key}
                                type="button"
                                onClick={() => setTimeframe(tf.key)}
                                style={{
                                    padding: '4px 9px',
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
                            onClick={() => setChartType('candles')}
                            title="OHLC Candlestick Chart"
                            style={{
                                padding: '4px 9px',
                                borderRadius: '6px',
                                border: 'none',
                                fontSize: '0.74rem',
                                fontWeight: chartType === 'candles' ? 700 : 500,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                background: chartType === 'candles' ? 'rgba(212, 175, 55, 0.18)' : 'transparent',
                                color: chartType === 'candles' ? 'var(--color-gold)' : 'var(--color-text-dim)',
                            }}
                        >
                            <BarChart2 size={12} /> Candles
                        </button>
                        <button
                            type="button"
                            onClick={() => setChartType('area')}
                            title="Line / Area Chart"
                            style={{
                                padding: '4px 9px',
                                borderRadius: '6px',
                                border: 'none',
                                fontSize: '0.74rem',
                                fontWeight: chartType === 'area' ? 700 : 500,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                background: chartType === 'area' ? 'rgba(212, 175, 55, 0.18)' : 'transparent',
                                color: chartType === 'area' ? 'var(--color-gold)' : 'var(--color-text-dim)',
                            }}
                        >
                            <Activity size={12} /> Area
                        </button>
                    </div>
                </div>
            </div>

            {/* Drawing Tools Toolbar */}
            <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '0.5rem',
                padding: '0.45rem 0.6rem',
                marginBottom: '0.75rem',
                background: 'var(--color-surface-alt)',
                border: '1px solid var(--color-border)',
                borderRadius: '8px',
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                    {TOOLS.map(tool => {
                        const Icon = tool.icon;
                        const active = activeTool === tool.id;
                        const accentColor = tool.id === 'long' ? '#10b981' : tool.id === 'short' ? '#ef4444' : 'var(--color-gold)';
                        return (
                            <button
                                key={tool.id}
                                type="button"
                                onClick={() => {
                                    setDraftDrawing(null);
                                    setActiveTool(tool.id);
                                }}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '4px 9px',
                                    borderRadius: '6px',
                                    border: active ? `1px solid ${accentColor}` : '1px solid transparent',
                                    background: active ? `${accentColor}22` : 'transparent',
                                    color: active ? accentColor : 'var(--color-text-dim)',
                                    fontSize: '0.74rem',
                                    fontWeight: active ? 700 : 500,
                                    cursor: 'pointer',
                                    transition: 'all 0.15s',
                                }}
                            >
                                <Icon size={13} />
                                <span>{tool.label}</span>
                            </button>
                        );
                    })}
                </div>

                {/* Drawing Management Controls */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    {selectedId && (
                        <button
                            type="button"
                            onClick={() => {
                                setDrawings(prev => prev.filter(d => d.id !== selectedId));
                                setSelectedId(null);
                            }}
                            title="Delete selected drawing"
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '4px 8px',
                                borderRadius: '6px',
                                border: '1px solid rgba(239, 68, 68, 0.35)',
                                background: 'rgba(239, 68, 68, 0.12)',
                                color: '#f87171',
                                fontSize: '0.73rem',
                                fontWeight: 600,
                                cursor: 'pointer',
                            }}
                        >
                            <Trash2 size={12} /> Delete
                        </button>
                    )}
                    {drawings.length > 0 && (
                        <>
                            <button
                                type="button"
                                onClick={() => {
                                    setDrawings(prev => prev.slice(0, -1));
                                    setSelectedId(null);
                                }}
                                title="Undo last drawing"
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    border: '1px solid var(--color-border)',
                                    background: 'transparent',
                                    color: 'var(--color-text-dim)',
                                    fontSize: '0.73rem',
                                    cursor: 'pointer',
                                }}
                            >
                                <Undo2 size={12} /> Undo
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setDrawings([]);
                                    setSelectedId(null);
                                    setDraftDrawing(null);
                                }}
                                title="Clear all drawings"
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    border: '1px solid var(--color-border)',
                                    background: 'transparent',
                                    color: 'var(--color-text-dim)',
                                    fontSize: '0.73rem',
                                    cursor: 'pointer',
                                }}
                            >
                                <XCircle size={12} /> Clear ({drawings.length})
                            </button>
                        </>
                    )}
                </div>
            </div>

            {/* Chart Viewport + Synchronized SVG Drawing Layer */}
            {loading ? (
                <div style={{
                    height: `${height}px`,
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
                <div style={{ position: 'relative', width: '100%', height: `${height}px`, userSelect: 'none' }}>
                    <div ref={containerRef} style={{ width: '100%', height: `${height}px`, position: 'relative' }} />

                    {/* SVG Drawings Overlay */}
                    <svg
                        width={plotWidth}
                        height={svgHeight - 28}
                        onMouseDown={handleOverlayMouseDown}
                        onMouseMove={handleOverlayMouseMove}
                        style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            pointerEvents: activeTool === 'pan' ? 'none' : 'all',
                            cursor: activeTool === 'pan' ? 'default' : 'crosshair',
                            zIndex: 10,
                            overflow: 'hidden',
                        }}
                    >
                        {allShapes.map((d) => {
                            const isSelected = selectedId === d.id;

                            if (d.type === 'hline') {
                                const pt = pointToPixel({ time: candleTimesRef.current[0] || 0, price: d.price });
                                if (!pt) return null;
                                return (
                                    <g key={d.id} style={{ pointerEvents: 'all', cursor: 'ns-resize' }}>
                                        <line
                                            x1={0}
                                            y1={pt.y}
                                            x2={plotWidth}
                                            y2={pt.y}
                                            stroke={isSelected ? '#ffffff' : '#38bdf8'}
                                            strokeWidth={isSelected ? 2.5 : 1.75}
                                            strokeDasharray="6 4"
                                            onMouseDown={(e) => startHandleDrag(e, d.id, 'price')}
                                        />
                                        <rect
                                            x={8}
                                            y={pt.y - 11}
                                            width={78}
                                            height={20}
                                            rx={4}
                                            fill="#0f172a"
                                            stroke="#38bdf8"
                                            strokeWidth={1}
                                            onMouseDown={(e) => startHandleDrag(e, d.id, 'price')}
                                        />
                                        <text
                                            x={47}
                                            y={pt.y + 3}
                                            textAnchor="middle"
                                            fill="#38bdf8"
                                            fontSize={10}
                                            fontWeight={700}
                                            onMouseDown={(e) => startHandleDrag(e, d.id, 'price')}
                                        >
                                            ₹{Number(d.price).toLocaleString('en-IN')}
                                        </text>
                                    </g>
                                );
                            }

                            if (d.type === 'line') {
                                const c1 = pointToPixel(d.p1);
                                const c2 = pointToPixel(d.p2);
                                if (!c1 || !c2) return null;
                                return (
                                    <g key={d.id} style={{ pointerEvents: 'all' }}>
                                        <line
                                            x1={c1.x}
                                            y1={c1.y}
                                            x2={c2.x}
                                            y2={c2.y}
                                            stroke="transparent"
                                            strokeWidth={12}
                                            style={{ cursor: 'pointer' }}
                                            onMouseDown={(e) => { e.stopPropagation(); setSelectedId(d.id); }}
                                        />
                                        <line
                                            x1={c1.x}
                                            y1={c1.y}
                                            x2={c2.x}
                                            y2={c2.y}
                                            stroke={isSelected ? '#ffffff' : '#f59e0b'}
                                            strokeWidth={2.2}
                                            onMouseDown={(e) => { e.stopPropagation(); setSelectedId(d.id); }}
                                        />
                                        {isSelected && (
                                            <>
                                                <circle cx={c1.x} cy={c1.y} r={5.5} fill="#f59e0b" stroke="#0b0b0d" strokeWidth={1.5} style={{ cursor: 'move' }} onMouseDown={(e) => startHandleDrag(e, d.id, 'p1')} />
                                                <circle cx={c2.x} cy={c2.y} r={5.5} fill="#f59e0b" stroke="#0b0b0d" strokeWidth={1.5} style={{ cursor: 'move' }} onMouseDown={(e) => startHandleDrag(e, d.id, 'p2')} />
                                            </>
                                        )}
                                    </g>
                                );
                            }

                            if (d.type === 'rect') {
                                const c1 = pointToPixel(d.p1);
                                const c2 = pointToPixel(d.p2);
                                if (!c1 || !c2) return null;
                                const x = Math.min(c1.x, c2.x);
                                const y = Math.min(c1.y, c2.y);
                                const w = Math.max(4, Math.abs(c2.x - c1.x));
                                const h = Math.max(4, Math.abs(c2.y - c1.y));
                                return (
                                    <g key={d.id} style={{ pointerEvents: 'all' }}>
                                        <rect
                                            x={x}
                                            y={y}
                                            width={w}
                                            height={h}
                                            fill="rgba(56, 189, 248, 0.16)"
                                            stroke={isSelected ? '#ffffff' : '#38bdf8'}
                                            strokeWidth={isSelected ? 2 : 1.5}
                                            style={{ cursor: 'pointer' }}
                                            onMouseDown={(e) => { e.stopPropagation(); setSelectedId(d.id); }}
                                        />
                                        {isSelected && (
                                            <>
                                                <circle cx={c1.x} cy={c1.y} r={5.5} fill="#38bdf8" stroke="#0b0b0d" strokeWidth={1.5} style={{ cursor: 'nwse-resize' }} onMouseDown={(e) => startHandleDrag(e, d.id, 'p1')} />
                                                <circle cx={c2.x} cy={c2.y} r={5.5} fill="#38bdf8" stroke="#0b0b0d" strokeWidth={1.5} style={{ cursor: 'nwse-resize' }} onMouseDown={(e) => startHandleDrag(e, d.id, 'p2')} />
                                            </>
                                        )}
                                    </g>
                                );
                            }

                            if (d.type === 'long' || d.type === 'short') {
                                const pEntry = pointToPixel({ time: d.startTime, price: d.entry });
                                const pEndTgt = pointToPixel({ time: d.endTime, price: d.target });
                                const pStop = pointToPixel({ time: d.startTime, price: d.stop });
                                if (!pEntry || !pEndTgt || !pStop) return null;

                                const xLeft = Math.min(pEntry.x, pEndTgt.x);
                                const boxW = Math.max(48, Math.abs(pEndTgt.x - pEntry.x));

                                const profitY = Math.min(pEntry.y, pEndTgt.y);
                                const profitH = Math.max(2, Math.abs(pEntry.y - pEndTgt.y));

                                const lossY = Math.min(pEntry.y, pStop.y);
                                const lossH = Math.max(2, Math.abs(pEntry.y - pStop.y));

                                const rewardAmt = Math.abs(d.target - d.entry);
                                const riskAmt = Math.abs(d.entry - d.stop);
                                const rr = riskAmt > 0 ? (rewardAmt / riskAmt).toFixed(2) : '—';
                                const tgtPct = d.entry > 0 ? ((rewardAmt / d.entry) * 100).toFixed(1) : '0.0';
                                const slPct = d.entry > 0 ? ((riskAmt / d.entry) * 100).toFixed(1) : '0.0';

                                return (
                                    <g key={d.id} style={{ pointerEvents: 'all' }}>
                                        {/* Profit Zone */}
                                        <rect
                                            x={xLeft}
                                            y={profitY}
                                            width={boxW}
                                            height={profitH}
                                            fill="rgba(16, 185, 129, 0.22)"
                                            stroke="#10b981"
                                            strokeWidth={isSelected ? 1.8 : 1}
                                            onMouseDown={(e) => { e.stopPropagation(); setSelectedId(d.id); }}
                                        />
                                        {/* Stop-Loss Zone */}
                                        <rect
                                            x={xLeft}
                                            y={lossY}
                                            width={boxW}
                                            height={lossH}
                                            fill="rgba(239, 68, 68, 0.22)"
                                            stroke="#ef4444"
                                            strokeWidth={isSelected ? 1.8 : 1}
                                            onMouseDown={(e) => { e.stopPropagation(); setSelectedId(d.id); }}
                                        />
                                        {/* Entry Divider */}
                                        <line
                                            x1={xLeft}
                                            y1={pEntry.y}
                                            x2={xLeft + boxW}
                                            y2={pEntry.y}
                                            stroke="#e2e8f0"
                                            strokeWidth={1.6}
                                            onMouseDown={(e) => { e.stopPropagation(); setSelectedId(d.id); }}
                                        />

                                        {/* Target Pill */}
                                        <text x={xLeft + 6} y={d.type === 'long' ? profitY + 13 : profitY + profitH - 5} fill="#34d399" fontSize={10} fontWeight={700}>
                                            Tgt ₹{d.target} (+{tgtPct}%)
                                        </text>

                                        {/* R:R Badge on Entry */}
                                        <rect x={xLeft + 6} y={pEntry.y - 10} width={96} height={18} rx={4} fill="#0f172a" stroke="#d4af37" strokeWidth={1} />
                                        <text x={xLeft + 54} y={pEntry.y + 3} textAnchor="middle" fill="#ffd700" fontSize={10} fontWeight={700}>
                                            {d.type === 'long' ? 'LONG' : 'SHORT'} · 1:{rr}
                                        </text>

                                        {/* Stop Pill */}
                                        <text x={xLeft + 6} y={d.type === 'long' ? lossY + lossH - 5 : lossY + 13} fill="#f87171" fontSize={10} fontWeight={700}>
                                            SL ₹{d.stop} (-{slPct}%)
                                        </text>

                                        {/* Draggable Handles when Selected */}
                                        {isSelected && (
                                            <>
                                                <circle cx={xLeft + boxW / 2} cy={pEndTgt.y} r={5.5} fill="#10b981" stroke="#0b0b0d" strokeWidth={1.5} style={{ cursor: 'ns-resize' }} onMouseDown={(e) => startHandleDrag(e, d.id, 'target')} />
                                                <circle cx={xLeft + boxW / 2} cy={pStop.y} r={5.5} fill="#ef4444" stroke="#0b0b0d" strokeWidth={1.5} style={{ cursor: 'ns-resize' }} onMouseDown={(e) => startHandleDrag(e, d.id, 'stop')} />
                                                <circle cx={xLeft} cy={pEntry.y} r={5.5} fill="#ffd700" stroke="#0b0b0d" strokeWidth={1.5} style={{ cursor: 'move' }} onMouseDown={(e) => startHandleDrag(e, d.id, 'entry')} />
                                                <circle cx={xLeft + boxW} cy={pEntry.y} r={5.5} fill="#e2e8f0" stroke="#0b0b0d" strokeWidth={1.5} style={{ cursor: 'ew-resize' }} onMouseDown={(e) => startHandleDrag(e, d.id, 'endTime')} />
                                            </>
                                        )}
                                    </g>
                                );
                            }

                            return null;
                        })}
                    </svg>
                </div>
            )}
        </div>
    );
}
