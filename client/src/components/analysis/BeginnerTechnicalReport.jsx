import { useMemo } from 'react';
import { Compass, TrendingUp, TrendingDown, Minus, Activity, BarChart3, Layers, Info } from 'lucide-react';

const TIMEFRAME_META = {
    '5m': {
        name: '5-Minute Chart',
        style: 'Intraday Scalping View',
        desc: 'Each candle covers 5 minutes. Very fast-moving — mostly used for quick same-day entries and exits.',
    },
    '15m': {
        name: '15-Minute Chart',
        style: 'Intraday Momentum View',
        desc: 'Each candle covers 15 minutes. Balances speed with clarity for intraday trend setups.',
    },
    '1h': {
        name: '1-Hour Chart',
        style: 'Short-Term Swing View',
        desc: 'Each candle covers 1 hour. Useful to spot multi-day trend shifts and cleaner pullbacks.',
    },
    '1D': {
        name: 'Daily Chart',
        style: 'Positional & Beginner Default',
        desc: 'Each candle covers 1 trading day. Smooths out intraday noise and shows the primary trend clearly.',
    },
    '1W': {
        name: 'Weekly Chart',
        style: 'Medium-to-Long-Term View',
        desc: 'Each candle covers 1 week. Best for seeing bigger market cycles and strong support/resistance zones.',
    },
    '1M': {
        name: 'Monthly Chart',
        style: 'Long-Term Investor View',
        desc: 'Each candle covers 1 month. Highlights multi-year uptrends, downtrends, and major structural levels.',
    },
};

function calcEMAValues(closes, period) {
    if (!closes || closes.length < period) return [];
    const k = 2 / (period + 1);
    let ema = closes.slice(0, period).reduce((a, b) => a + b, 0) / period;
    const out = [ema];
    for (let i = period; i < closes.length; i++) {
        ema = closes[i] * k + ema * (1 - k);
        out.push(ema);
    }
    return out;
}

function calcRSIValue(closes, period = 14) {
    if (!closes || closes.length <= period) return null;
    let gains = 0;
    let losses = 0;
    for (let i = 1; i <= period; i++) {
        const diff = closes[i] - closes[i - 1];
        if (diff >= 0) gains += diff;
        else losses += Math.abs(diff);
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    for (let i = period + 1; i < closes.length; i++) {
        const diff = closes[i] - closes[i - 1];
        const g = diff > 0 ? diff : 0;
        const l = diff < 0 ? Math.abs(diff) : 0;
        avgGain = (avgGain * (period - 1) + g) / period;
        avgLoss = (avgLoss * (period - 1) + l) / period;
    }
    if (avgLoss === 0) return 100;
    const rs = avgGain / avgLoss;
    return 100 - 100 / (1 + rs);
}

function formatINR(val) {
    if (val == null || Number.isNaN(Number(val))) return '—';
    return `₹${Number(val).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export default function BeginnerTechnicalReport({
    symbol,
    timeframe = '1D',
    candles = [],
    loading = false,
    onSelectTimeframe,
}) {
    const tfOptions = ['5m', '15m', '1h', '1D', '1W', '1M'];
    const tfInfo = TIMEFRAME_META[timeframe] || TIMEFRAME_META['1D'];

    const report = useMemo(() => {
        if (!candles || candles.length < 5) return null;

        const closes = candles.map(c => Number(c.close)).filter(n => Number.isFinite(n));
        if (closes.length < 5) return null;

        const latest = candles[candles.length - 1];
        const first = candles[0];
        const cmp = Number(latest.close);
        const periodRetPct = first.close > 0 ? ((cmp - first.close) / first.close) * 100 : 0;

        // Moving Averages (EMA 20 & EMA 50)
        const ema20Arr = calcEMAValues(closes, Math.min(20, closes.length));
        const ema50Arr = closes.length >= 35 ? calcEMAValues(closes, Math.min(50, closes.length)) : [];
        const ema20 = ema20Arr.length ? ema20Arr[ema20Arr.length - 1] : null;
        const ema50 = ema50Arr.length ? ema50Arr[ema50Arr.length - 1] : null;

        let trendLabel = 'Sideways / Consolidating';
        let trendTone = 'neutral';
        let trendScore = 0;
        let trendExplanation = `Price is hovering near its short-term moving average, showing buyers and sellers are currently balanced on this ${timeframe} view.`;

        if (ema20 != null && ema50 != null) {
            if (cmp > ema20 && ema20 > ema50) {
                trendLabel = 'Uptrend (Bullish)';
                trendTone = 'bullish';
                trendScore = 2;
                trendExplanation = `Price (${formatINR(cmp)}) is above EMA 20 (${formatINR(ema20)}) and EMA 20 is above EMA 50 (${formatINR(ema50)}). Buyers are consistently in control on ${timeframe}.`;
            } else if (cmp < ema20 && ema20 < ema50) {
                trendLabel = 'Downtrend (Bearish)';
                trendTone = 'bearish';
                trendScore = -2;
                trendExplanation = `Price (${formatINR(cmp)}) is trading below EMA 20 (${formatINR(ema20)}) and EMA 50 (${formatINR(ema50)}). Sellers have dominated recent candles on ${timeframe}.`;
            } else if (cmp > ema20) {
                trendLabel = 'Mildly Bullish (Recovering)';
                trendTone = 'bullish';
                trendScore = 1;
                trendExplanation = `Price has moved above EMA 20 (${formatINR(ema20)}), showing early strength while still testing broader average (${formatINR(ema50)}).`;
            } else {
                trendLabel = 'Pullback / Mixed';
                trendTone = 'neutral';
                trendScore = -1;
                trendExplanation = `Price (${formatINR(cmp)}) slipped below EMA 20 (${formatINR(ema20)}), suggesting short-term cooling within the broader move.`;
            }
        } else if (ema20 != null) {
            if (cmp > ema20 * 1.005) {
                trendLabel = 'Uptrend (Bullish)';
                trendTone = 'bullish';
                trendScore = 1;
                trendExplanation = `Price (${formatINR(cmp)}) sits above the ${Math.min(20, closes.length)}-bar average (${formatINR(ema20)}).`;
            } else if (cmp < ema20 * 0.995) {
                trendLabel = 'Downtrend (Weak)';
                trendTone = 'bearish';
                trendScore = -1;
                trendExplanation = `Price (${formatINR(cmp)}) is below the ${Math.min(20, closes.length)}-bar average (${formatINR(ema20)}).`;
            }
        }

        // Momentum (RSI 14)
        const rsi = calcRSIValue(closes, Math.min(14, Math.max(5, closes.length - 1)));
        let rsiLabel = 'Neutral';
        let rsiTone = 'neutral';
        let rsiExplanation = 'Momentum is balanced with neither extreme buying nor selling pressure.';
        let rsiScore = 0;

        if (rsi != null) {
            if (rsi >= 70) {
                rsiLabel = 'Overbought (Stretched)';
                rsiTone = 'caution';
                rsiScore = 0;
                rsiExplanation = `RSI at ${rsi.toFixed(1)} means price rose quickly. Strong momentum, though chasing fresh buys here carries pullback risk.`;
            } else if (rsi >= 55) {
                rsiLabel = 'Bullish Momentum';
                rsiTone = 'bullish';
                rsiScore = 1;
                rsiExplanation = `RSI at ${rsi.toFixed(1)} shows healthy upward strength without being overheated (< 70).`;
            } else if (rsi <= 30) {
                rsiLabel = 'Oversold (Heavily Sold)';
                rsiTone = 'bearish';
                rsiScore = -1;
                rsiExplanation = `RSI at ${rsi.toFixed(1)} means heavy selling pressure. Watch for stabilization before assuming a bounce.`;
            } else if (rsi < 45) {
                rsiLabel = 'Weak Momentum';
                rsiTone = 'bearish';
                rsiScore = -1;
                rsiExplanation = `RSI at ${rsi.toFixed(1)} is below the 45 zone, indicating subdued buying interest right now.`;
            } else {
                rsiLabel = 'Balanced (Neutral)';
                rsiTone = 'neutral';
                rsiExplanation = `RSI at ${rsi.toFixed(1)} sits cleanly in the middle zone (45–55) — wait for direction above 55 or below 45.`;
            }
        }

        // Volume Check (last closed/latest vs 20-bar avg)
        const recentVols = candles.slice(-21, -1).map(c => Number(c.volume) || 0).filter(v => v > 0);
        const latestVol = Number(latest.volume) || 0;
        const avgVol = recentVols.length ? recentVols.reduce((a, b) => a + b, 0) / recentVols.length : 0;
        const volRatio = avgVol > 0 && latestVol > 0 ? latestVol / avgVol : null;
        let volHeadline = 'Normal Activity';
        let volDesc = 'Volume is close to recent average participation.';
        if (volRatio != null) {
            if (volRatio >= 1.4) {
                volHeadline = `High Activity (${volRatio.toFixed(2)}x Avg)`;
                volDesc = 'Noticeably heavier trading than usual — price moves carry stronger market conviction.';
            } else if (volRatio <= 0.7) {
                volHeadline = `Quiet / Low (${volRatio.toFixed(2)}x Avg)`;
                volDesc = 'Lighter participation than usual — breakouts on low volume can be less reliable.';
            } else {
                volHeadline = `Steady (${volRatio.toFixed(2)}x Avg)`;
                volDesc = 'Healthy, normal trading volume compared to the recent 20 bars.';
            }
        }

        // Support & Resistance (Lookback window of recent 25 bars)
        const swingWindow = candles.slice(-Math.min(25, candles.length));
        const support = Math.min(...swingWindow.map(c => Number(c.low)));
        const resistance = Math.max(...swingWindow.map(c => Number(c.high)));
        const distToSupportPct = cmp > 0 ? ((cmp - support) / cmp) * 100 : 0;
        const distToResPct = cmp > 0 ? ((resistance - cmp) / cmp) * 100 : 0;

        // Overall Beginner Scorecard
        const totalScore = trendScore + rsiScore;
        let overallBadge = 'Neutral / Wait & Watch';
        let overallTone = 'neutral';
        if (totalScore >= 2) {
            overallBadge = 'Bullish Technical Structure';
            overallTone = 'bullish';
        } else if (totalScore <= -2) {
            overallBadge = 'Bearish / Defensive Setup';
            overallTone = 'bearish';
        }

        // Beginner Actionable Checklist (strictly educational)
        const checklist = [];
        if (distToResPct <= 2.5) {
            checklist.push(`Price is near resistance (${formatINR(resistance)}, only ${distToResPct.toFixed(1)}% away). Watch if it breaks above cleanly on strong volume before assuming further upside.`);
        } else {
            checklist.push(`Nearest swing resistance sits at ${formatINR(resistance)} (+${distToResPct.toFixed(1)}% headroom) and support is at ${formatINR(support)} (-${distToSupportPct.toFixed(1)}% below).`);
        }
        if (trendTone === 'bullish') {
            checklist.push(`Trend is upward on ${timeframe}: dips holding near EMA 20 (${formatINR(ema20)}) or support (${formatINR(support)}) typically act as zones buyers defend.`);
        } else if (trendTone === 'bearish') {
            checklist.push(`Trend is weak on ${timeframe}: wait for price to reclaim EMA 20 (${formatINR(ema20)}) cleanly rather than trying to catch a falling knife.`);
        } else {
            checklist.push(`Price is consolidating on ${timeframe}: clearer direction usually emerges once it breaks above ${formatINR(resistance)} or drops below ${formatINR(support)}.`);
        }
        if (rsi != null && rsi >= 70) {
            checklist.push(`RSI (${rsi.toFixed(1)}) is overbought (>70) — beginners should be cautious about entering right after a steep vertical spike.`);
        } else if (rsi != null && rsi <= 30) {
            checklist.push(`RSI (${rsi.toFixed(1)}) is oversold (<30) — watch for a green confirmation candle or higher low before considering reversal.`);
        }

        return {
            cmp,
            periodRetPct,
            barsCount: candles.length,
            ema20,
            ema50,
            trendLabel,
            trendTone,
            trendExplanation,
            rsi,
            rsiLabel,
            rsiTone,
            rsiExplanation,
            volHeadline,
            volDesc,
            support,
            resistance,
            distToSupportPct,
            distToResPct,
            overallBadge,
            overallTone,
            checklist,
        };
    }, [candles, timeframe]);

    const toneColors = {
        bullish: { bg: 'rgba(16, 185, 129, 0.12)', border: 'rgba(16, 185, 129, 0.35)', text: '#10b981' },
        bearish: { bg: 'rgba(239, 68, 68, 0.12)', border: 'rgba(239, 68, 68, 0.35)', text: '#ef4444' },
        caution: { bg: 'rgba(245, 158, 11, 0.14)', border: 'rgba(245, 158, 11, 0.4)', text: '#f59e0b' },
        neutral: { bg: 'rgba(148, 163, 184, 0.12)', border: 'rgba(148, 163, 184, 0.35)', text: 'var(--color-text-muted)' },
    };

    return (
        <div className="card" style={{ padding: 'var(--space-lg)', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {/* Header + Timeframe Selector */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.75rem' }}>
                <div>
                    <h3 style={{ margin: 0, fontFamily: 'var(--font-heading)', fontSize: '1.02rem', fontWeight: 700, color: 'var(--color-text)', display: 'flex', alignItems: 'center', gap: '7px' }}>
                        <Compass size={18} color="var(--color-gold)" /> Beginner Technical Report ({timeframe})
                    </h3>
                    <p style={{ margin: '3px 0 0', fontSize: '0.76rem', color: 'var(--color-text-dim)' }}>
                        <strong>{tfInfo.name} · {tfInfo.style}:</strong> {tfInfo.desc}
                    </p>
                </div>

                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: '9px', padding: '3px' }}>
                    {tfOptions.map(tf => (
                        <button
                            key={tf}
                            type="button"
                            onClick={() => onSelectTimeframe?.(tf)}
                            style={{
                                padding: '4px 9px',
                                borderRadius: '6px',
                                border: 'none',
                                fontSize: '0.74rem',
                                fontWeight: timeframe === tf ? 700 : 500,
                                cursor: 'pointer',
                                background: timeframe === tf ? 'var(--color-gold)' : 'transparent',
                                color: timeframe === tf ? '#0B0B0D' : 'var(--color-text-dim)',
                            }}
                        >
                            {tf}
                        </button>
                    ))}
                </div>
            </div>

            {loading ? (
                <div style={{ padding: '1rem', fontSize: '0.84rem', color: 'var(--color-text-dim)' }}>
                    Analyzing {symbol} candles on {timeframe} timeframe...
                </div>
            ) : !report ? (
                <div style={{ padding: '1rem', fontSize: '0.84rem', color: 'var(--color-text-dim)' }}>
                    Not enough candle data on {timeframe} yet to generate a beginner summary. Try switching timeframe above (like <strong>1D</strong> or <strong>1W</strong>).
                </div>
            ) : (
                <>
                    {/* Summary Banner */}
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: '0.6rem',
                            padding: '0.75rem 1rem',
                            borderRadius: '10px',
                            background: toneColors[report.overallTone].bg,
                            border: `1px solid ${toneColors[report.overallTone].border}`,
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                            {report.overallTone === 'bullish'
                                ? <TrendingUp size={18} color={toneColors.bullish.text} />
                                : report.overallTone === 'bearish'
                                    ? <TrendingDown size={18} color={toneColors.bearish.text} />
                                    : <Minus size={18} color={toneColors.neutral.text} />}
                            <div>
                                <div style={{ fontSize: '0.86rem', fontWeight: 700, color: toneColors[report.overallTone].text }}>
                                    {report.overallBadge}
                                </div>
                                <div style={{ fontSize: '0.73rem', color: 'var(--color-text-muted)' }}>
                                    Based on last {report.barsCount} candles on the {timeframe} chart · Window Move: {report.periodRetPct >= 0 ? '+' : ''}{report.periodRetPct.toFixed(2)}%
                                </div>
                            </div>
                        </div>
                        <span style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--color-text)' }}>
                            CMP: {formatINR(report.cmp)}
                        </span>
                    </div>

                    {/* 4 Beginner Signal Cards */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
                        {/* Card 1: Trend */}
                        <div style={{ background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: '10px', padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                            <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-dim)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '5px' }}>
                                <TrendingUp size={13} color={toneColors[report.trendTone].text} /> Trend Direction
                            </div>
                            <div style={{ fontSize: '0.92rem', fontWeight: 700, color: toneColors[report.trendTone].text }}>
                                {report.trendLabel}
                            </div>
                            <div style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
                                {report.trendExplanation}
                            </div>
                        </div>

                        {/* Card 2: Momentum (RSI) */}
                        <div style={{ background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: '10px', padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                            <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-dim)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '5px' }}>
                                <Activity size={13} color={toneColors[report.rsiTone].text} /> Momentum (RSI 14)
                            </div>
                            <div style={{ fontSize: '0.92rem', fontWeight: 700, color: toneColors[report.rsiTone].text }}>
                                {report.rsi != null ? `${report.rsi.toFixed(1)} — ${report.rsiLabel}` : 'Needs more bars'}
                            </div>
                            <div style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
                                {report.rsiExplanation}
                            </div>
                        </div>

                        {/* Card 3: Volume */}
                        <div style={{ background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: '10px', padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                            <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-dim)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '5px' }}>
                                <BarChart3 size={13} color="var(--color-gold)" /> Volume Activity
                            </div>
                            <div style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--color-text)' }}>
                                {report.volHeadline}
                            </div>
                            <div style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
                                {report.volDesc}
                            </div>
                        </div>

                        {/* Card 4: Support & Resistance */}
                        <div style={{ background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: '10px', padding: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                            <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-dim)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '5px' }}>
                                <Layers size={13} color="#0ea5e9" /> Key Price Zones (25-Bar)
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', fontWeight: 700 }}>
                                <span style={{ color: '#10b981' }}>Support: {formatINR(report.support)}</span>
                                <span style={{ color: '#ef4444' }}>Resist: {formatINR(report.resistance)}</span>
                            </div>
                            <div style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
                                {report.distToSupportPct.toFixed(1)}% above support · {report.distToResPct.toFixed(1)}% below resistance.
                            </div>
                        </div>
                    </div>

                    {/* Plain-English Beginner Takeaways */}
                    <div style={{ background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: '10px', padding: '0.85rem 1rem' }}>
                        <div style={{ fontSize: '0.74rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-gold)', marginBottom: '0.45rem' }}>
                            What To Watch As A Beginner ({timeframe})
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                            {report.checklist.map((tip, idx) => (
                                <div key={idx} style={{ fontSize: '0.8rem', color: 'var(--color-text)', lineHeight: 1.5, display: 'flex', gap: '0.45rem' }}>
                                    <span style={{ color: 'var(--color-gold)', fontWeight: 700 }}>•</span>
                                    <span>{tip}</span>
                                </div>
                            ))}
                        </div>
                        <div style={{ marginTop: '0.6rem', fontSize: '0.69rem', color: 'var(--color-text-dim)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                            <Info size={12} /> Educational technical breakdown derived from chart candles on the {timeframe} timeframe — not investment advice.
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
