import { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
    X, ChevronLeft, ChevronRight, TrendingUp, TrendingDown,
    Activity, BarChart2, Maximize2, Minus, Sparkles
} from 'lucide-react';
import { detectCandlestickPattern, detectPriceActionPatterns } from '../../utils/priceActionPatterns';

function fmtPrice(v) {
    if (v == null || isNaN(Number(v))) return '—';
    return `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtSigned(v) {
    if (v == null || isNaN(Number(v))) return '—';
    const n = Number(v);
    return `${n >= 0 ? '+' : '-'}₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(v) {
    if (v == null || isNaN(Number(v))) return '—';
    const n = Number(v);
    return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

function fmtVol(v) {
    if (v == null || isNaN(Number(v)) || Number(v) <= 0) return '0';
    const n = Number(v);
    if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)} B`;
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)} M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)} K`;
    return String(Math.round(n));
}

function fmtTurnover(v) {
    if (v == null || isNaN(Number(v)) || Number(v) <= 0) return '—';
    const n = Number(v);
    if (n >= 10_000_000) return `₹${(n / 10_000_000).toFixed(2)} Cr`;
    if (n >= 100_000) return `₹${(n / 100_000).toFixed(2)} L`;
    return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

function formatCandleTimestamp(time, isIntraday) {
    if (!time) return '—';
    if (typeof time === 'string') {
        const d = new Date(`${time}T00:00:00`);
        return d.toLocaleDateString('en-IN', {
            weekday: 'short',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
        });
    }
    const d = new Date(Number(time) * 1000);
    return d.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        ...(isIntraday ? { hour: '2-digit', minute: '2-digit', hour12: true } : {}),
    });
}

function getRsiZone(val) {
    if (val == null || isNaN(val)) return null;
    if (val >= 70) return { label: 'Overbought (≥70)', color: '#ef4444' };
    if (val <= 30) return { label: 'Oversold (≤30)', color: '#10b981' };
    if (val > 55) return { label: 'Bullish (55–70)', color: '#10b981' };
    if (val < 45) return { label: 'Bearish (30–45)', color: '#f59e0b' };
    return { label: 'Neutral (45–55)', color: '#94a3b8' };
}

const TIMEFRAME_NAMES = {
    '5m': '5-Minute Intraday',
    '15m': '15-Minute Intraday',
    '1h': '1-Hour Intraday',
    '1D': 'Daily (1D)',
    '1W': 'Weekly (1W)',
    '1M': 'Monthly (1M)',
};

export default function CandleInspectorModal({
    symbol,
    timeframe,
    chartData,
    candleIndex,
    indicatorSeries,
    indicatorParams,
    onSelectIndex,
    onClose,
}) {
    const candles = useMemo(() => chartData?.candles || [], [chartData]);
    const c = candleIndex != null && candleIndex >= 0 && candleIndex < candles.length
        ? candles[candleIndex]
        : null;

    useEffect(() => {
        if (!c) return undefined;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                onClose();
            } else if (e.key === 'ArrowLeft' && candleIndex > 0) {
                e.preventDefault();
                onSelectIndex(candleIndex - 1);
            } else if (e.key === 'ArrowRight' && candleIndex < candles.length - 1) {
                e.preventDefault();
                onSelectIndex(candleIndex + 1);
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [c, candleIndex, candles.length, onSelectIndex, onClose]);

    const stats = useMemo(() => {
        if (!c || candleIndex == null) return null;

        const prev = candleIndex > 0 ? candles[candleIndex - 1] : null;
        const o = Number(c.open);
        const h = Number(c.high);
        const l = Number(c.low);
        const cl = Number(c.close);
        const vol = Number(c.volume || 0);
        const prevClose = prev ? Number(prev.close) : o;

        const isBull = cl > o;
        const isDoji = Math.abs(cl - o) <= Math.max(0.01, (h - l) * 0.06);
        const toneColor = cl >= o ? '#10b981' : '#ef4444';

        const bodyChange = cl - o;
        const bodyChangePct = o > 0 ? (bodyChange / o) * 100 : 0;
        const vsPrevChange = cl - prevClose;
        const vsPrevPct = prevClose > 0 ? (vsPrevChange / prevClose) * 100 : 0;
        const gapChange = o - prevClose;
        const gapPct = prevClose > 0 ? (gapChange / prevClose) * 100 : 0;

        const range = Math.max(0, h - l);
        const rangePct = l > 0 ? (range / l) * 100 : 0;
        const body = Math.abs(cl - o);
        const upperWick = Math.max(0, h - Math.max(o, cl));
        const lowerWick = Math.max(0, Math.min(o, cl) - l);

        const upperPct = range > 0 ? (upperWick / range) * 100 : 0;
        const bodyPct = range > 0 ? (body / range) * 100 : 0;
        const lowerPct = range > 0 ? (lowerWick / range) * 100 : 0;
        const closePosPct = range > 0 ? ((cl - l) / range) * 100 : 50;

        // 20-bar Average Volume up to this bar
        const volStart = Math.max(0, candleIndex - 19);
        const volSlice = candles.slice(volStart, candleIndex + 1).map(x => Number(x.volume || 0)).filter(v => v > 0);
        const avgVol20 = volSlice.length > 0 ? volSlice.reduce((a, b) => a + b, 0) / volSlice.length : 0;
        const volRatio = avgVol20 > 0 && vol > 0 ? vol / avgVol20 : null;
        const turnover = vol > 0 ? cl * vol : 0;

        // 14-bar Average Bar Range (ATR-like spread comparison)
        const rngStart = Math.max(0, candleIndex - 13);
        const rngSlice = candles.slice(rngStart, candleIndex + 1).map(x => Number(x.high) - Number(x.low));
        const avgRange14 = rngSlice.length > 0 ? rngSlice.reduce((a, b) => a + b, 0) / rngSlice.length : 0;
        const rangeRatio = avgRange14 > 0 ? range / avgRange14 : null;

        // Timeframe Series High/Low across loaded candles
        let tfHigh = -Infinity;
        let tfLow = Infinity;
        for (const bar of candles) {
            const bh = Number(bar.high);
            const bl = Number(bar.low);
            if (bh > tfHigh) tfHigh = bh;
            if (bl < tfLow) tfLow = bl;
        }
        const pctFromTfHigh = tfHigh > 0 && isFinite(tfHigh) ? ((cl - tfHigh) / tfHigh) * 100 : null;
        const pctFromTfLow = tfLow > 0 && isFinite(tfLow) ? ((cl - tfLow) / tfLow) * 100 : null;

        // Match indicators by candle.time
        const tStr = String(c.time);
        const findVal = (arr) => {
            if (!Array.isArray(arr) || arr.length === 0) return null;
            const match = arr.find(p => String(p.time) === tStr);
            return match ? Number(match.value) : null;
        };

        const emaVal = findVal(indicatorSeries?.ema);
        const emaDistPct = emaVal && emaVal > 0 ? ((cl - emaVal) / emaVal) * 100 : null;
        const smaVal = findVal(indicatorSeries?.sma200);
        const smaDistPct = smaVal && smaVal > 0 ? ((cl - smaVal) / smaVal) * 100 : null;
        const rsiVal = findVal(indicatorSeries?.rsi14);
        const rsiZone = getRsiZone(rsiVal);

        const pattern = detectCandlestickPattern(candles, candleIndex);
        const surroundingEnd = Math.min(candles.length - 1, Math.max(candleIndex, candleIndex + 4));
        const chartPatterns = detectPriceActionPatterns(candles, timeframe, surroundingEnd);

        // 5-bar neighborhood window [-2, +2]
        const winStart = Math.max(0, candleIndex - 2);
        const winEnd = Math.min(candles.length - 1, candleIndex + 2);
        const windowBars = [];
        let winHigh = -Infinity;
        let winLow = Infinity;
        for (let i = winStart; i <= winEnd; i++) {
            const b = candles[i];
            if (Number(b.high) > winHigh) winHigh = Number(b.high);
            if (Number(b.low) < winLow) winLow = Number(b.low);
            windowBars.push({ bar: b, idx: i, isTarget: i === candleIndex });
        }

        // Plain-English Takeaway
        const parts = [];
        parts.push(
            isDoji
                ? 'Indecisive candle where buyers and sellers balanced near the same level.'
                : `${isBull ? 'Bullish' : 'Bearish'} ${timeframe} candle closing ${closePosPct >= 75 ? 'near its high' : closePosPct <= 25 ? 'near its low' : 'mid-range'} (${closePosPct.toFixed(0)}%)`
        );
        if (volRatio != null) {
            parts.push(`on ${volRatio.toFixed(2)}x its 20-bar average volume`);
        }
        if (emaDistPct != null) {
            parts.push(`${emaDistPct >= 0 ? '+' : ''}${emaDistPct.toFixed(2)}% ${emaDistPct >= 0 ? 'above' : 'below'} EMA ${indicatorParams?.ema?.period || 20}`);
        }
        if (rsiVal != null) {
            parts.push(`with RSI (${indicatorParams?.rsi14?.period || 14}) at ${rsiVal.toFixed(1)}`);
        }

        return {
            prev,
            o, h, l, cl, vol, prevClose,
            isBull, isDoji, toneColor,
            bodyChange, bodyChangePct,
            vsPrevChange, vsPrevPct,
            gapChange, gapPct,
            range, rangePct,
            body, upperWick, lowerWick,
            upperPct, bodyPct, lowerPct, closePosPct,
            avgVol20, volRatio, turnover,
            avgRange14, rangeRatio,
            tfHigh, tfLow, pctFromTfHigh, pctFromTfLow,
            emaVal, emaDistPct, smaVal, smaDistPct, rsiVal, rsiZone,
            pattern,
            chartPatterns,
            windowBars, winHigh, winLow,
            takeaway: `${parts.join(', ')}.`,
        };
    }, [c, candleIndex, candles, timeframe, indicatorSeries, indicatorParams]);

    if (!c || !stats || typeof document === 'undefined') return null;

    // SVG projection helpers for magnified candle anatomy (viewBox 0 0 220 190)
    const anatTop = 18;
    const anatBottom = 172;
    const anatSpan = Math.max(0.0001, stats.h - stats.l);
    const mapY = (price) => anatTop + ((stats.h - price) / anatSpan) * (anatBottom - anatTop);

    const yHigh = mapY(stats.h);
    const yLow = mapY(stats.l);
    const yOpen = mapY(stats.o);
    const yClose = mapY(stats.cl);
    const bodyTopY = Math.min(yOpen, yClose);
    const bodyBotY = Math.max(yOpen, yClose);
    const bodyHeight = Math.max(3, bodyBotY - bodyTopY);

    // 5-bar neighborhood projection (viewBox 0 0 240 155)
    const winSpan = Math.max(0.0001, stats.winHigh - stats.winLow);
    const mapWinY = (price) => 16 + ((stats.winHigh - price) / winSpan) * 116;

    return createPortal(
        <div
            onClick={onClose}
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 10300,
                background: 'rgba(6, 9, 15, 0.72)',
                backdropFilter: 'blur(6px)',
                WebkitBackdropFilter: 'blur(6px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px',
            }}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-label={`${symbol} ${timeframe} Candle Inspector`}
                style={{
                    width: '100%',
                    maxWidth: '780px',
                    maxHeight: '92dvh',
                    overflowY: 'auto',
                    background: 'var(--color-surface)',
                    border: '1.5px solid rgba(var(--color-accent-rgb, 212, 175, 55), 0.5)',
                    borderRadius: '16px',
                    boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)',
                    padding: '1.15rem 1.25rem',
                    color: 'var(--color-text)',
                }}
            >
                {/* Header */}
                <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'flex-start',
                    gap: '0.75rem',
                    flexWrap: 'wrap',
                    paddingBottom: '0.85rem',
                    borderBottom: '1px solid var(--color-border)',
                    marginBottom: '1rem',
                }}>
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                padding: '0.2rem 0.55rem',
                                borderRadius: '6px',
                                background: 'rgba(var(--color-accent-rgb, 212, 175, 55), 0.16)',
                                color: 'var(--color-gold)',
                                border: '1px solid rgba(var(--color-accent-rgb, 212, 175, 55), 0.35)',
                            }}>
                                <Maximize2 size={11} /> {timeframe} · {TIMEFRAME_NAMES[timeframe] || timeframe}
                            </span>

                            <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                padding: '0.2rem 0.55rem',
                                borderRadius: '6px',
                                background: stats.pattern.tone === 'bull'
                                    ? 'rgba(16, 185, 129, 0.14)'
                                    : stats.pattern.tone === 'bear'
                                        ? 'rgba(239, 68, 68, 0.14)'
                                        : 'rgba(148, 163, 184, 0.14)',
                                color: stats.pattern.tone === 'bull'
                                    ? '#10b981'
                                    : stats.pattern.tone === 'bear'
                                        ? '#ef4444'
                                        : 'var(--color-text-muted)',
                            }}>
                                {stats.pattern.tone === 'bull'
                                    ? <TrendingUp size={12} />
                                    : stats.pattern.tone === 'bear'
                                        ? <TrendingDown size={12} />
                                        : <Minus size={12} />}
                                {stats.pattern.name}
                            </span>

                            <span style={{ fontSize: '0.74rem', color: 'var(--color-text-dim)' }}>
                                Candle #{candleIndex + 1} of {candles.length}
                            </span>
                        </div>

                        <h3 style={{ margin: '0.45rem 0 0.15rem', fontSize: '1.18rem', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span>{symbol}</span>
                            <span style={{ color: stats.toneColor }}>{fmtPrice(stats.cl)}</span>
                            <span style={{ fontSize: '0.84rem', fontWeight: 700, color: stats.toneColor }}>
                                {fmtSigned(stats.bodyChange)} ({fmtPct(stats.bodyChangePct)})
                            </span>
                        </h3>
                        <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                            {formatCandleTimestamp(c.time, Boolean(chartData?.intraday))}
                        </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <button
                            type="button"
                            disabled={candleIndex <= 0}
                            onClick={() => onSelectIndex(candleIndex - 1)}
                            title="Previous candle (Left Arrow)"
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                padding: '0.38rem 0.6rem',
                                borderRadius: '8px',
                                border: '1px solid var(--color-border)',
                                background: 'var(--color-surface-alt)',
                                color: 'var(--color-text)',
                                fontSize: '0.75rem',
                                fontWeight: 600,
                                cursor: candleIndex <= 0 ? 'not-allowed' : 'pointer',
                                opacity: candleIndex <= 0 ? 0.45 : 1,
                            }}
                        >
                            <ChevronLeft size={14} /> Prev
                        </button>
                        <button
                            type="button"
                            disabled={candleIndex >= candles.length - 1}
                            onClick={() => onSelectIndex(candleIndex + 1)}
                            title="Next candle (Right Arrow)"
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                padding: '0.38rem 0.6rem',
                                borderRadius: '8px',
                                border: '1px solid var(--color-border)',
                                background: 'var(--color-surface-alt)',
                                color: 'var(--color-text)',
                                fontSize: '0.75rem',
                                fontWeight: 600,
                                cursor: candleIndex >= candles.length - 1 ? 'not-allowed' : 'pointer',
                                opacity: candleIndex >= candles.length - 1 ? 0.45 : 1,
                            }}
                        >
                            Next <ChevronRight size={14} />
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close candle inspector"
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                width: '32px',
                                height: '32px',
                                borderRadius: '8px',
                                border: '1px solid var(--color-border)',
                                background: 'var(--color-surface-alt)',
                                color: 'var(--color-text)',
                                cursor: 'pointer',
                            }}
                        >
                            <X size={16} />
                        </button>
                    </div>
                </div>

                {/* Zoomed Visual Anatomy + 5-Bar Context Preview */}
                <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                    gap: '0.85rem',
                    marginBottom: '1rem',
                }}>
                    {/* Left: Magnified Selected Candle */}
                    <div style={{
                        background: 'var(--color-surface-alt)',
                        border: '1px solid var(--color-border)',
                        borderRadius: '12px',
                        padding: '0.85rem',
                    }}>
                        <div style={{ fontSize: '0.74rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--color-text-dim)', marginBottom: '0.5rem' }}>
                            Zoomed Candle Anatomy
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                            <svg width="160" height="190" viewBox="0 0 160 190" style={{ flexShrink: 0 }}>
                                {/* High guide */}
                                <line x1="18" y1={yHigh} x2="150" y2={yHigh} stroke="#10b981" strokeOpacity="0.45" strokeDasharray="3 3" />
                                <text x="72" y={Math.max(12, yHigh - 3)} fill="#10b981" fontSize="9.5" fontWeight="700">H {fmtPrice(stats.h)}</text>

                                {/* Low guide */}
                                <line x1="18" y1={yLow} x2="150" y2={yLow} stroke="#ef4444" strokeOpacity="0.45" strokeDasharray="3 3" />
                                <text x="72" y={Math.min(186, yLow + 11)} fill="#ef4444" fontSize="9.5" fontWeight="700">L {fmtPrice(stats.l)}</text>

                                {/* Wick */}
                                <line x1="42" y1={yHigh} x2="42" y2={yLow} stroke={stats.toneColor} strokeWidth="3" strokeLinecap="round" />

                                {/* Body */}
                                <rect
                                    x="27"
                                    y={bodyTopY}
                                    width="30"
                                    height={bodyHeight}
                                    rx="3"
                                    fill={stats.toneColor}
                                />

                                {/* Open & Close markers */}
                                <line x1="57" y1={yClose} x2="72" y2={yClose} stroke={stats.toneColor} strokeWidth="1.5" />
                                <text x="75" y={Math.max(22, Math.min(176, yClose + 3))} fill="var(--color-text)" fontSize="9.5" fontWeight="700">
                                    C {fmtPrice(stats.cl)}
                                </text>
                                {Math.abs(yOpen - yClose) > 14 && (
                                    <>
                                        <line x1="57" y1={yOpen} x2="72" y2={yOpen} stroke="var(--color-text-dim)" strokeWidth="1.2" />
                                        <text x="75" y={Math.max(22, Math.min(176, yOpen + 3))} fill="var(--color-text-muted)" fontSize="9.5" fontWeight="600">
                                            O {fmtPrice(stats.o)}
                                        </text>
                                    </>
                                )}
                            </svg>

                            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.78rem' }}>
                                <div>
                                    <div style={{ color: 'var(--color-text-dim)', fontSize: '0.7rem' }}>Upper Wick</div>
                                    <div style={{ fontWeight: 700 }}>{fmtPrice(stats.upperWick)} <span style={{ color: 'var(--color-text-dim)' }}>({stats.upperPct.toFixed(0)}%)</span></div>
                                </div>
                                <div>
                                    <div style={{ color: 'var(--color-text-dim)', fontSize: '0.7rem' }}>Real Body Size</div>
                                    <div style={{ fontWeight: 700, color: stats.toneColor }}>{fmtPrice(stats.body)} <span style={{ color: 'var(--color-text-dim)' }}>({stats.bodyPct.toFixed(0)}%)</span></div>
                                </div>
                                <div>
                                    <div style={{ color: 'var(--color-text-dim)', fontSize: '0.7rem' }}>Lower Wick</div>
                                    <div style={{ fontWeight: 700 }}>{fmtPrice(stats.lowerWick)} <span style={{ color: 'var(--color-text-dim)' }}>({stats.lowerPct.toFixed(0)}%)</span></div>
                                </div>
                                <div>
                                    <div style={{ color: 'var(--color-text-dim)', fontSize: '0.7rem', marginBottom: '3px' }}>
                                        Close in Range ({stats.closePosPct.toFixed(0)}%)
                                    </div>
                                    <div style={{ height: '6px', borderRadius: '999px', background: 'var(--color-border)', overflow: 'hidden' }}>
                                        <div style={{
                                            height: '100%',
                                            width: `${Math.max(4, Math.min(100, stats.closePosPct))}%`,
                                            background: stats.toneColor,
                                            borderRadius: '999px',
                                        }} />
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Right: Zoomed 5-Candle Window Context */}
                    <div style={{
                        background: 'var(--color-surface-alt)',
                        border: '1px solid var(--color-border)',
                        borderRadius: '12px',
                        padding: '0.85rem',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                    }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                            <span style={{ fontSize: '0.74rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--color-text-dim)' }}>
                                Zoomed Surrounding Bars (Tap to Jump)
                            </span>
                            <span style={{ fontSize: '0.7rem', color: 'var(--color-gold)' }}>
                                {fmtPrice(stats.winLow)} – {fmtPrice(stats.winHigh)}
                            </span>
                        </div>

                        <svg width="100%" height="148" viewBox="0 0 260 148">
                            {stats.windowBars.map((wb, i) => {
                                const b = wb.bar;
                                const bo = Number(b.open);
                                const bh = Number(b.high);
                                const bl = Number(b.low);
                                const bc = Number(b.close);
                                const col = bc >= bo ? '#10b981' : '#ef4444';
                                const count = stats.windowBars.length;
                                const stepX = 240 / Math.max(1, count);
                                const cx = 10 + stepX * i + stepX / 2;
                                const yH = mapWinY(bh);
                                const yL = mapWinY(bl);
                                const yO = mapWinY(bo);
                                const yC = mapWinY(bc);
                                const topB = Math.min(yO, yC);
                                const hB = Math.max(3, Math.abs(yO - yC));

                                return (
                                    <g
                                        key={b.time}
                                        onClick={() => onSelectIndex(wb.idx)}
                                        style={{ cursor: 'pointer' }}
                                    >
                                        {wb.isTarget && (
                                            <rect
                                                x={cx - 18}
                                                y={6}
                                                width="36"
                                                height="128"
                                                rx="6"
                                                fill="rgba(212, 175, 55, 0.14)"
                                                stroke="var(--color-gold)"
                                                strokeWidth="1.2"
                                            />
                                        )}
                                        <line x1={cx} y1={yH} x2={cx} y2={yL} stroke={col} strokeWidth={wb.isTarget ? 2.5 : 1.8} />
                                        <rect
                                            x={cx - 9}
                                            y={topB}
                                            width="18"
                                            height={hB}
                                            rx="2"
                                            fill={col}
                                            fillOpacity={wb.isTarget ? 1 : 0.62}
                                        />
                                        <text
                                            x={cx}
                                            y="144"
                                            textAnchor="middle"
                                            fontSize="8.5"
                                            fontWeight={wb.isTarget ? '700' : '500'}
                                            fill={wb.isTarget ? 'var(--color-gold)' : '#94a3b8'}
                                        >
                                            {wb.isTarget ? 'THIS BAR' : (wb.idx < candleIndex ? `${wb.idx - candleIndex}` : `+${wb.idx - candleIndex}`)}
                                        </text>
                                    </g>
                                );
                            })}
                        </svg>
                    </div>
                </div>

                {/* Takeaway Callout */}
                <div style={{
                    padding: '0.6rem 0.85rem',
                    borderRadius: '10px',
                    background: 'rgba(56, 189, 248, 0.08)',
                    border: '1px solid rgba(56, 189, 248, 0.25)',
                    fontSize: '0.8rem',
                    lineHeight: 1.45,
                    color: 'var(--color-text)',
                    marginBottom: '0.85rem',
                }}>
                    <strong style={{ color: '#38bdf8' }}>Quick Read: </strong>{stats.takeaway}
                </div>

                {/* Price Action & Multi-Bar Chart Patterns Context */}
                <div style={{
                    background: 'var(--color-surface-alt)',
                    border: '1px solid var(--color-border)',
                    borderRadius: '12px',
                    padding: '0.75rem 0.9rem',
                    marginBottom: '1rem',
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.45rem' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.75rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-gold)' }}>
                            <Sparkles size={13} /> Price Action &amp; Chart Patterns ({timeframe})
                        </span>
                        <span style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)' }}>
                            Signal: <strong style={{ color: 'var(--color-text)' }}>{stats.pattern.name}</strong>
                            {stats.pattern.bars > 1 ? ` (${stats.pattern.bars}-bar)` : ''}
                        </span>
                    </div>

                    {stats.pattern.meaning && (
                        <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', lineHeight: 1.45, marginBottom: stats.chartPatterns?.length ? '0.6rem' : 0 }}>
                            <strong style={{ color: 'var(--color-text)' }}>Candlestick Signal: </strong>
                            {stats.pattern.meaning}
                        </div>
                    )}

                    {stats.chartPatterns && stats.chartPatterns.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                            {stats.chartPatterns.map(pat => {
                                const patColor = pat.bias === 'bullish' ? '#10b981' : pat.bias === 'bearish' ? '#ef4444' : '#38bdf8';
                                return (
                                    <div
                                        key={pat.id}
                                        style={{
                                            padding: '0.5rem 0.65rem',
                                            borderRadius: '8px',
                                            background: 'var(--color-surface)',
                                            border: `1px solid ${patColor}40`,
                                            fontSize: '0.77rem',
                                            lineHeight: 1.45,
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '2px' }}>
                                            <span style={{ fontWeight: 700, color: patColor }}>
                                                {pat.bias === 'bullish' ? '▲' : pat.bias === 'bearish' ? '▼' : '◆'} {pat.name}
                                            </span>
                                            <span style={{ fontSize: '0.71rem', color: 'var(--color-gold)', fontWeight: 600 }}>
                                                {pat.keyLevelLabel}: {fmtPrice(pat.keyLevelPrice)}
                                            </span>
                                        </div>
                                        <div style={{ color: 'var(--color-text-muted)' }}>{pat.explanation}</div>
                                        <div style={{ color: 'var(--color-text-dim)', fontSize: '0.73rem', marginTop: '2px' }}>
                                            <strong>Actionable Note:</strong> {pat.tradingTip}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <div style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)' }}>
                            No major multi-bar reversal or triangle pattern detected in the window ending at this {timeframe} candle.
                        </div>
                    )}
                </div>

                {/* Detailed Metrics Grid */}
                <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: '0.85rem',
                }}>
                    {/* Card 1: OHLC & Price Moves */}
                    <div style={{ background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: '12px', padding: '0.8rem 0.9rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-gold)', marginBottom: '0.55rem' }}>
                            <BarChart2 size={14} /> OHLC &amp; Bar Move
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.45rem', fontSize: '0.8rem' }}>
                            <div><span style={{ color: 'var(--color-text-dim)' }}>Open:</span> <strong>{fmtPrice(stats.o)}</strong></div>
                            <div><span style={{ color: 'var(--color-text-dim)' }}>High:</span> <strong style={{ color: '#10b981' }}>{fmtPrice(stats.h)}</strong></div>
                            <div><span style={{ color: 'var(--color-text-dim)' }}>Low:</span> <strong style={{ color: '#ef4444' }}>{fmtPrice(stats.l)}</strong></div>
                            <div><span style={{ color: 'var(--color-text-dim)' }}>Close:</span> <strong style={{ color: stats.toneColor }}>{fmtPrice(stats.cl)}</strong></div>
                        </div>
                        <div style={{ borderTop: '1px solid var(--color-border)', marginTop: '0.55rem', paddingTop: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.3rem', fontSize: '0.77rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <span style={{ color: 'var(--color-text-dim)' }}>Close vs Prev Bar</span>
                                <strong style={{ color: stats.vsPrevChange >= 0 ? '#10b981' : '#ef4444' }}>
                                    {fmtSigned(stats.vsPrevChange)} ({fmtPct(stats.vsPrevPct)})
                                </strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <span style={{ color: 'var(--color-text-dim)' }}>Opening Gap vs Prev Close</span>
                                <strong style={{ color: stats.gapChange >= 0 ? '#10b981' : '#ef4444' }}>
                                    {fmtSigned(stats.gapChange)} ({fmtPct(stats.gapPct)})
                                </strong>
                            </div>
                        </div>
                    </div>

                    {/* Card 2: Timeframe High-Low & Volatility */}
                    <div style={{ background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: '12px', padding: '0.8rem 0.9rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase', color: '#38bdf8', marginBottom: '0.55rem' }}>
                            <Activity size={14} /> High-Low &amp; Range ({timeframe})
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.36rem', fontSize: '0.78rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <span style={{ color: 'var(--color-text-dim)' }}>Bar Spread (H − L)</span>
                                <strong>{fmtPrice(stats.range)} ({stats.rangePct.toFixed(2)}%)</strong>
                            </div>
                            {stats.rangeRatio != null && (
                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                    <span style={{ color: 'var(--color-text-dim)' }}>vs 14-Bar Avg Spread</span>
                                    <strong style={{ color: stats.rangeRatio >= 1.3 ? '#f59e0b' : 'var(--color-text)' }}>
                                        {stats.rangeRatio.toFixed(2)}x ({fmtPrice(stats.avgRange14)})
                                    </strong>
                                </div>
                            )}
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <span style={{ color: 'var(--color-text-dim)' }}>{timeframe} Chart High</span>
                                <strong>
                                    {fmtPrice(stats.tfHigh)}{' '}
                                    {stats.pctFromTfHigh != null && <span style={{ color: '#ef4444', fontSize: '0.72rem' }}>({fmtPct(stats.pctFromTfHigh)})</span>}
                                </strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <span style={{ color: 'var(--color-text-dim)' }}>{timeframe} Chart Low</span>
                                <strong>
                                    {fmtPrice(stats.tfLow)}{' '}
                                    {stats.pctFromTfLow != null && <span style={{ color: '#10b981', fontSize: '0.72rem' }}>({fmtPct(stats.pctFromTfLow)})</span>}
                                </strong>
                            </div>
                            {chartData?.dayHigh > 0 && chartData?.dayLow > 0 && (
                                <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--color-border)', paddingTop: '0.3rem', marginTop: '0.1rem' }}>
                                    <span style={{ color: 'var(--color-text-dim)' }}>Latest Day H / L</span>
                                    <strong>{fmtPrice(chartData.dayHigh)} / {fmtPrice(chartData.dayLow)}</strong>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Card 3: Volume & Indicator Readings */}
                    <div style={{ background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: '12px', padding: '0.8rem 0.9rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase', color: '#a855f7', marginBottom: '0.55rem' }}>
                            <TrendingUp size={14} /> Volume &amp; Indicators
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.36rem', fontSize: '0.78rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <span style={{ color: 'var(--color-text-dim)' }}>Bar Volume</span>
                                <strong style={{ color: stats.toneColor }}>{fmtVol(stats.vol)}</strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <span style={{ color: 'var(--color-text-dim)' }}>20-Bar Avg Volume</span>
                                <strong>
                                    {stats.avgVol20 > 0 ? fmtVol(stats.avgVol20) : '—'}
                                    {stats.volRatio != null && (
                                        <span style={{ color: stats.volRatio >= 1.5 ? '#10b981' : 'var(--color-text-dim)', marginLeft: '4px' }}>
                                            ({stats.volRatio.toFixed(2)}x)
                                        </span>
                                    )}
                                </strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <span style={{ color: 'var(--color-text-dim)' }}>Est. Turnover</span>
                                <strong>{fmtTurnover(stats.turnover)}</strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--color-border)', paddingTop: '0.3rem', marginTop: '0.1rem' }}>
                                <span style={{ color: 'var(--color-text-dim)' }}>EMA ({indicatorParams?.ema?.period || 20})</span>
                                <strong>
                                    {stats.emaVal != null ? (
                                        <>
                                            {fmtPrice(stats.emaVal)}{' '}
                                            <span style={{ color: stats.emaDistPct >= 0 ? '#10b981' : '#ef4444', fontSize: '0.72rem' }}>
                                                ({fmtPct(stats.emaDistPct)})
                                            </span>
                                        </>
                                    ) : '—'}
                                </strong>
                            </div>
                            {stats.smaVal != null && (
                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                    <span style={{ color: 'var(--color-text-dim)' }}>SMA ({indicatorParams?.sma200?.period || 200})</span>
                                    <strong>
                                        {fmtPrice(stats.smaVal)}{' '}
                                        <span style={{ color: stats.smaDistPct >= 0 ? '#10b981' : '#ef4444', fontSize: '0.72rem' }}>
                                            ({fmtPct(stats.smaDistPct)})
                                        </span>
                                    </strong>
                                </div>
                            )}
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span style={{ color: 'var(--color-text-dim)' }}>RSI ({indicatorParams?.rsi14?.period || 14})</span>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                    <strong>{stats.rsiVal != null ? stats.rsiVal.toFixed(2) : '—'}</strong>
                                    {stats.rsiZone && (
                                        <span style={{
                                            fontSize: '0.68rem',
                                            fontWeight: 700,
                                            padding: '1px 5px',
                                            borderRadius: '4px',
                                            background: `${stats.rsiZone.color}20`,
                                            color: stats.rsiZone.color,
                                        }}>
                                            {stats.rsiZone.label.split(' ')[0]}
                                        </span>
                                    )}
                                </span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}
