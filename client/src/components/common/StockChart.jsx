import React, { useEffect, useRef, useState } from 'react';
import {
    createChart,
    AreaSeries,
    CandlestickSeries,
    HistogramSeries,
    ColorType,
    CrosshairMode,
} from 'lightweight-charts';
import { TrendingUp, TrendingDown, BarChart2, Activity } from 'lucide-react';
import api from '../../api/axios';

const RANGES = ['1D', '1W', '1M', '6M', '1Y', '5Y', 'MAX'];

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

export default function StockChart({ symbol }) {
    const [range, setRange] = useState('1Y');
    const [chartType, setChartType] = useState('area'); // 'area' | 'candles'
    const [chartData, setChartData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [hoverPoint, setHoverPoint] = useState(null);
    const [isLight, setIsLight] = useState(
        () => document.documentElement.getAttribute('data-theme') === 'light'
    );

    const containerRef = useRef(null);

    // Watch dark/light theme changes
    useEffect(() => {
        const observer = new MutationObserver(() => {
            setIsLight(document.documentElement.getAttribute('data-theme') === 'light');
        });
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        return () => observer.disconnect();
    }, []);

    // Fetch chart data when symbol or range changes
    useEffect(() => {
        if (!symbol) return;
        let cancelled = false;

        setLoading(true);
        setError('');
        setHoverPoint(null);

        api.get(`/screener/chart/${encodeURIComponent(symbol)}?range=${range}`)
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
    }, [symbol, range]);

    // Render / update Lightweight Chart
    useEffect(() => {
        const el = containerRef.current;
        if (!el || !chartData?.candles?.length) return;

        const isPositive = chartData.periodChange >= 0;
        const lineColor = isPositive ? '#10b981' : '#ef4444';
        const topFill = isPositive ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.26)';
        const bottomFill = isPositive ? 'rgba(16, 185, 129, 0.01)' : 'rgba(239, 68, 68, 0.01)';

        const textColor = isLight ? '#475569' : '#94a3b8';
        const gridColor = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.05)';
        const borderColor = isLight ? 'rgba(15, 23, 42, 0.1)' : 'rgba(255, 255, 255, 0.08)';

        const chart = createChart(el, {
            width: el.clientWidth,
            height: 320,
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
                scaleMargins: { top: 0.08, bottom: 0.2 },
            },
            timeScale: {
                borderColor,
                timeVisible: chartData.intraday,
                secondsVisible: false,
            },
            localization: {
                priceFormatter: (p) => `₹${Number(p).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
                ...(chartData.intraday ? {
                    timeFormatter: (t) => formatCrosshairTime(t, true),
                } : {}),
            },
            handleScale: { axisPressedMouseMove: true, mouseWheel: false, pinch: true },
            handleScroll: { mouseWheel: false, pressedMouseMove: true },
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

        // Subtle Volume histogram along the bottom 18%
        const hasVolume = chartData.candles.some(c => c.volume > 0);
        if (hasVolume) {
            const volumeSeries = chart.addSeries(HistogramSeries, {
                priceFormat: { type: 'volume' },
                priceScaleId: '',
            });
            volumeSeries.priceScale().applyOptions({
                scaleMargins: { top: 0.84, bottom: 0 },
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

        // Crosshair hover legend
        const candleMap = new Map(chartData.candles.map(c => [String(c.time), c]));
        chart.subscribeCrosshairMove((param) => {
            if (!param || !param.time) {
                setHoverPoint(null);
                return;
            }
            const c = candleMap.get(String(param.time));
            if (c) setHoverPoint(c);
        });

        const resizeObserver = new ResizeObserver((entries) => {
            if (entries[0] && containerRef.current) {
                chart.applyOptions({ width: entries[0].contentRect.width });
            }
        });
        resizeObserver.observe(el);

        return () => {
            resizeObserver.disconnect();
            chart.remove();
        };
    }, [chartData, chartType, isLight]);

    const latest = hoverPoint || (chartData?.candles?.length ? chartData.candles[chartData.candles.length - 1] : null);
    const isPos = (chartData?.periodChange ?? 0) >= 0;

    return (
        <div className="card" style={{ padding: 'var(--space-lg)' }}>
            {/* Header Row: Title, Price Stats & Controls */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                flexWrap: 'wrap',
                gap: '0.85rem',
                marginBottom: '0.85rem',
            }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-dim)', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                            <Activity size={14} color="var(--color-gold)" /> Price Action ({range})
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

                    {/* Crosshair OHLCV or Range High/Low Strip */}
                    {latest && chartData && (
                        <div style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: '0.75rem',
                            marginTop: '0.45rem',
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
                                    <span>{range} High: <strong style={{ color: '#10b981' }}>₹{Number(chartData.periodHigh).toLocaleString('en-IN')}</strong></span>
                                    <span>{range} Low: <strong style={{ color: '#ef4444' }}>₹{Number(chartData.periodLow).toLocaleString('en-IN')}</strong></span>
                                    <span>Hover chart for exact O/H/L/C</span>
                                </>
                            )}
                        </div>
                    )}
                </div>

                {/* Controls: Timeframe Pills + Area/Candle Toggle */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <div style={{
                        display: 'inline-flex',
                        background: 'var(--color-surface-alt)',
                        border: '1px solid var(--color-border)',
                        borderRadius: '8px',
                        padding: '2px',
                        gap: '2px',
                    }}>
                        {RANGES.map(r => (
                            <button
                                key={r}
                                type="button"
                                onClick={() => setRange(r)}
                                style={{
                                    padding: '4px 9px',
                                    borderRadius: '6px',
                                    border: 'none',
                                    fontSize: '0.75rem',
                                    fontWeight: range === r ? 700 : 500,
                                    cursor: 'pointer',
                                    background: range === r ? 'var(--color-gold)' : 'transparent',
                                    color: range === r ? '#0B0B0D' : 'var(--color-text-dim)',
                                    transition: 'all 0.15s',
                                }}
                            >
                                {r}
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
                    </div>
                </div>
            </div>

            {/* Chart Viewport */}
            {loading ? (
                <div style={{
                    height: '320px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: 'var(--color-surface-alt)',
                    borderRadius: '10px',
                    color: 'var(--color-text-dim)',
                    fontSize: '0.85rem',
                }}>
                    Loading {symbol} ({range}) chart...
                </div>
            ) : error ? (
                <div style={{
                    height: '200px',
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
                <div ref={containerRef} style={{ width: '100%', height: '320px', position: 'relative' }} />
            )}
        </div>
    );
}
