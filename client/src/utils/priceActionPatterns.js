// Multi-timeframe Price Action & Candlestick Pattern Detection Engine
// Works uniformly across 5m, 15m, 1h, 1D, 1W, and 1M OHLCV bars.

function fmtRs(val) {
    if (val == null || isNaN(Number(val))) return '—';
    return `₹${Number(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function detectCandlestickPattern(candles, idx) {
    if (!Array.isArray(candles) || idx == null || idx < 0 || idx >= candles.length) {
        return { name: 'Candle', tone: 'neutral', bars: 1, meaning: '' };
    }
    const c = candles[idx];
    const prev = idx > 0 ? candles[idx - 1] : null;
    const prev2 = idx > 1 ? candles[idx - 2] : null;

    const o = Number(c.open);
    const h = Number(c.high);
    const l = Number(c.low);
    const cl = Number(c.close);
    const range = h - l;
    if (range <= 0) {
        return {
            name: 'Flat / Zero Range',
            tone: 'neutral',
            bars: 1,
            meaning: 'Open, high, low, and close clustered at the exact same price.',
        };
    }

    const body = Math.abs(cl - o);
    const upperWick = h - Math.max(o, cl);
    const lowerWick = Math.min(o, cl) - l;
    const bodyRatio = body / range;
    const upperRatio = upperWick / range;
    const lowerRatio = lowerWick / range;
    const isBull = cl >= o;

    // 3-Candle Reversal & Continuation Patterns
    if (prev && prev2) {
        const o1 = Number(prev2.open), h1 = Number(prev2.high), l1 = Number(prev2.low), c1 = Number(prev2.close);
        const o2 = Number(prev.open), h2 = Number(prev.high), l2 = Number(prev.low), c2 = Number(prev.close);
        const r1 = Math.max(0.0001, h1 - l1);
        const r2 = Math.max(0.0001, h2 - l2);
        const b1 = Math.abs(c1 - o1) / r1;
        const b2 = Math.abs(c2 - o2) / r2;

        // Morning Star (Bearish bar -> small indecision -> strong Bullish recovery past midpoint)
        if (c1 < o1 && b1 >= 0.45 && b2 <= 0.35 && isBull && bodyRatio >= 0.45 && cl > (o1 + c1) / 2) {
            return {
                name: 'Morning Star',
                tone: 'bull',
                bars: 3,
                meaning: '3-bar bullish reversal: selling slowed into a small pause candle before strong buyers took control.',
            };
        }
        // Evening Star (Bullish bar -> small indecision -> strong Bearish reversal past midpoint)
        if (c1 > o1 && b1 >= 0.45 && b2 <= 0.35 && !isBull && bodyRatio >= 0.45 && cl < (o1 + c1) / 2) {
            return {
                name: 'Evening Star',
                tone: 'bear',
                bars: 3,
                meaning: '3-bar bearish reversal: upward momentum stalled before strong selling broke back down.',
            };
        }
        // Three White Soldiers
        if (c1 > o1 && c2 > o2 && isBull && c2 > c1 && cl > c2 && b1 >= 0.5 && b2 >= 0.5 && bodyRatio >= 0.5) {
            return {
                name: 'Three White Soldiers',
                tone: 'bull',
                bars: 3,
                meaning: 'Three consecutive strong green candles closing progressively higher — steady buying conviction.',
            };
        }
        // Three Black Crows
        if (c1 < o1 && c2 < o2 && !isBull && c2 < c1 && cl < c2 && b1 >= 0.5 && b2 >= 0.5 && bodyRatio >= 0.5) {
            return {
                name: 'Three Black Crows',
                tone: 'bear',
                bars: 3,
                meaning: 'Three consecutive strong red candles closing lower — sustained selling pressure.',
            };
        }
    }

    // 2-Candle Patterns
    if (prev) {
        const po = Number(prev.open);
        const ph = Number(prev.high);
        const pl = Number(prev.low);
        const pc = Number(prev.close);
        const pr = Math.max(0.0001, ph - pl);
        const prevBodyRatio = Math.abs(pc - po) / pr;
        const prevMid = (po + pc) / 2;

        if (pc < po && isBull && cl > po && o <= pc && bodyRatio >= 0.45) {
            return {
                name: 'Bullish Engulfing',
                tone: 'bull',
                bars: 2,
                meaning: 'Green candle completely engulfs the prior red candle body, signaling buyers overwhelmed sellers.',
            };
        }
        if (pc > po && !isBull && cl < po && o >= pc && bodyRatio >= 0.45) {
            return {
                name: 'Bearish Engulfing',
                tone: 'bear',
                bars: 2,
                meaning: 'Red candle completely engulfs the prior green candle body, warning of near-term supply.',
            };
        }
        if (pc < po && prevBodyRatio >= 0.5 && isBull && cl > prevMid && cl < po && o < pc) {
            return {
                name: 'Piercing Line',
                tone: 'bull',
                bars: 2,
                meaning: 'Opened weak below prior close then rallied past the midpoint of the previous red bar.',
            };
        }
        if (pc > po && prevBodyRatio >= 0.5 && !isBull && cl < prevMid && cl > po && o > pc) {
            return {
                name: 'Dark Cloud Cover',
                tone: 'bear',
                bars: 2,
                meaning: 'Opened above prior high then reversed deep into the prior green candle — buyers lost momentum.',
            };
        }
        if (pc < po && prevBodyRatio >= 0.5 && isBull && Math.max(o, cl) <= po && Math.min(o, cl) >= pc && bodyRatio <= 0.45) {
            return {
                name: 'Bullish Harami',
                tone: 'bull',
                bars: 2,
                meaning: 'Small green bar contained inside a large red bar — bearish pressure may be pausing.',
            };
        }
        if (pc > po && prevBodyRatio >= 0.5 && !isBull && Math.max(o, cl) <= pc && Math.min(o, cl) >= po && bodyRatio <= 0.45) {
            return {
                name: 'Bearish Harami',
                tone: 'bear',
                bars: 2,
                meaning: 'Small red bar contained inside a large green bar — rally momentum may be cooling.',
            };
        }
        if (Math.abs(l - pl) / range <= 0.08 && pc < po && isBull) {
            return {
                name: 'Tweezers Bottom',
                tone: 'bull',
                bars: 2,
                meaning: 'Two back-to-back bars held almost the same floor price, showing demand support.',
            };
        }
        if (Math.abs(h - ph) / range <= 0.08 && pc > po && !isBull) {
            return {
                name: 'Tweezers Top',
                tone: 'bear',
                bars: 2,
                meaning: 'Two consecutive bars rejected the same ceiling level, hinting at overhead resistance.',
            };
        }
        if (h <= ph && l >= pl) {
            return {
                name: 'Inside Bar',
                tone: isBull ? 'bull' : 'bear',
                bars: 2,
                meaning: 'Entire range stays inside the previous bar — price compression often precedes a breakout.',
            };
        }
    }

    // Single-Candle Patterns
    if (bodyRatio <= 0.1) {
        if (lowerRatio >= 0.6) {
            return {
                name: 'Dragonfly Doji',
                tone: 'bull',
                bars: 1,
                meaning: 'Long lower tail with open/close near the high — sellers pushed down but buyers recovered completely.',
            };
        }
        if (upperRatio >= 0.6) {
            return {
                name: 'Gravestone Doji',
                tone: 'bear',
                bars: 1,
                meaning: 'Long upper shadow with close back at the low — rally attempt was rejected by sellers.',
            };
        }
        return {
            name: 'Doji (Indecision)',
            tone: 'neutral',
            bars: 1,
            meaning: 'Open and close finished nearly identical — neither bulls nor bears won this bar.',
        };
    }
    if (bodyRatio >= 0.78) {
        return {
            name: isBull ? 'Bullish Marubozu' : 'Bearish Marubozu',
            tone: isBull ? 'bull' : 'bear',
            bars: 1,
            meaning: isBull
                ? 'Full-bodied green bar with tiny wicks — strong directional buying from open to close.'
                : 'Full-bodied red bar with tiny wicks — strong directional selling from open to close.',
        };
    }
    if (lowerRatio >= 0.55 && upperRatio <= 0.15) {
        return {
            name: isBull ? 'Hammer (Lower Rejection)' : 'Hanging Man',
            tone: isBull ? 'bull' : 'bear',
            bars: 1,
            meaning: 'Long lower wick shows dip-buyers stepped in aggressively off the bar low.',
        };
    }
    if (upperRatio >= 0.55 && lowerRatio <= 0.15) {
        return {
            name: isBull ? 'Inverted Hammer' : 'Shooting Star (Upper Rejection)',
            tone: 'bear',
            bars: 1,
            meaning: 'Long upper wick indicates sellers faded the intraday/bar spike.',
        };
    }
    if (bodyRatio <= 0.3) {
        return {
            name: 'Spinning Top',
            tone: 'neutral',
            bars: 1,
            meaning: 'Small real body with both upper and lower shadows — tug-of-war / pause candle.',
        };
    }
    return {
        name: isBull ? 'Bullish Candle' : 'Bearish Candle',
        tone: isBull ? 'bull' : 'bear',
        bars: 1,
        meaning: isBull ? 'Closed higher than it opened on this timeframe.' : 'Closed lower than it opened on this timeframe.',
    };
}

function findSwingPivots(candles, startIdx, endIdx, lookback = 3) {
    const highs = [];
    const lows = [];
    const safeStart = Math.max(startIdx + lookback, lookback);
    const safeEnd = Math.min(endIdx - lookback, candles.length - 1 - lookback);

    for (let i = safeStart; i <= safeEnd; i++) {
        const hi = Number(candles[i].high);
        const lo = Number(candles[i].low);
        let isSwingHigh = true;
        let isSwingLow = true;

        for (let k = 1; k <= lookback; k++) {
            if (Number(candles[i - k].high) > hi || Number(candles[i + k].high) >= hi) {
                isSwingHigh = false;
            }
            if (Number(candles[i - k].low) < lo || Number(candles[i + k].low) <= lo) {
                isSwingLow = false;
            }
            if (!isSwingHigh && !isSwingLow) break;
        }

        if (isSwingHigh) highs.push({ idx: i, time: candles[i].time, price: hi });
        if (isSwingLow) lows.push({ idx: i, time: candles[i].time, price: lo });
    }

    return { highs, lows };
}

/**
 * Analyzes candles on the active timeframe (5m, 15m, 1h, 1D, 1W, 1M) up to endIndex
 * and returns multi-bar price action chart patterns (Double Bottom/Top, Triangles,
 * Channels, Support/Resistance Breakouts, and HH/HL / LH/LL Trend Structure).
 */
export function detectPriceActionPatterns(candles, timeframe = '1D', endIndex = null) {
    if (!Array.isArray(candles) || candles.length < 15) return [];

    const lastIdx = endIndex != null ? Math.min(Math.max(14, endIndex), candles.length - 1) : candles.length - 1;
    const windowSize = Math.min(110, lastIdx + 1);
    const startIdx = Math.max(0, lastIdx - windowSize + 1);
    const lookback = windowSize >= 75 ? 4 : 3;

    const { highs, lows } = findSwingPivots(candles, startIdx, lastIdx, lookback);
    const patterns = [];

    const curBar = candles[lastIdx];
    const curClose = Number(curBar.close);

    // 1. Market Structure: Higher Highs & Higher Lows vs Lower Highs & Lower Lows
    if (highs.length >= 2 && lows.length >= 2) {
        const shPrev = highs[highs.length - 2];
        const shLast = highs[highs.length - 1];
        const slPrev = lows[lows.length - 2];
        const slLast = lows[lows.length - 1];

        const hh = shLast.price > shPrev.price * 1.004;
        const hl = slLast.price > slPrev.price * 1.004;
        const lh = shLast.price < shPrev.price * 0.996;
        const ll = slLast.price < slPrev.price * 0.996;

        if (hh && hl) {
            patterns.push({
                id: 'structure-hh-hl',
                name: 'Higher Highs & Higher Lows',
                shortName: 'HH + HL Uptrend',
                category: 'Market Structure',
                bias: 'bullish',
                timeframe,
                startIdx: Math.min(shPrev.idx, slPrev.idx),
                endIdx: lastIdx,
                anchorIdx: slLast.idx,
                keyLevelLabel: 'Higher Low Support',
                keyLevelPrice: slLast.price,
                lines: [
                    { p1: { time: slPrev.time, price: slPrev.price }, p2: { time: slLast.time, price: slLast.price }, color: '#10b981', dashed: false },
                    { p1: { time: shPrev.time, price: shPrev.price }, p2: { time: shLast.time, price: shLast.price }, color: '#10b981', dashed: true },
                ],
                explanation: `Swings are stepping upward on ${timeframe}: Higher High (${fmtRs(shPrev.price)} → ${fmtRs(shLast.price)}) and Higher Low (${fmtRs(slPrev.price)} → ${fmtRs(slLast.price)}).`,
                tradingTip: `Structure stays bullish while ${timeframe} holds above the higher low at ${fmtRs(slLast.price)}.`,
            });
        } else if (lh && ll) {
            patterns.push({
                id: 'structure-lh-ll',
                name: 'Lower Highs & Lower Lows',
                shortName: 'LH + LL Downtrend',
                category: 'Market Structure',
                bias: 'bearish',
                timeframe,
                startIdx: Math.min(shPrev.idx, slPrev.idx),
                endIdx: lastIdx,
                anchorIdx: shLast.idx,
                keyLevelLabel: 'Lower High Resistance',
                keyLevelPrice: shLast.price,
                lines: [
                    { p1: { time: shPrev.time, price: shPrev.price }, p2: { time: shLast.time, price: shLast.price }, color: '#ef4444', dashed: false },
                    { p1: { time: slPrev.time, price: slPrev.price }, p2: { time: slLast.time, price: slLast.price }, color: '#ef4444', dashed: true },
                ],
                explanation: `Swings are stepping lower on ${timeframe}: Lower High (${fmtRs(shPrev.price)} → ${fmtRs(shLast.price)}) and Lower Low (${fmtRs(slPrev.price)} → ${fmtRs(slLast.price)}).`,
                tradingTip: `Bears remain in control until price reclaims the lower high at ${fmtRs(shLast.price)}.`,
            });
        }
    }

    // 2. Double Bottom (W-Reversal)
    if (lows.length >= 2) {
        const b2 = lows[lows.length - 1];
        const b1 = lows[lows.length - 2];
        const gapBars = b2.idx - b1.idx;
        const diffPct = Math.abs(b2.price - b1.price) / Math.max(0.01, b1.price);

        if (gapBars >= 5 && gapBars <= 60 && diffPct <= 0.022 && lastIdx - b2.idx <= 20) {
            let peak = -Infinity;
            let peakIdx = b1.idx;
            for (let k = b1.idx + 1; k < b2.idx; k++) {
                if (Number(candles[k].high) > peak) {
                    peak = Number(candles[k].high);
                    peakIdx = k;
                }
            }
            const depthPct = ((peak - Math.min(b1.price, b2.price)) / Math.min(b1.price, b2.price)) * 100;
            if (depthPct >= 2.0) {
                const necklineBroken = curClose > peak;
                patterns.push({
                    id: 'chart-double-bottom',
                    name: 'Double Bottom (W-Pattern)',
                    shortName: necklineBroken ? 'Double Bottom Breakout' : 'Double Bottom (W)',
                    category: 'Chart Pattern',
                    bias: 'bullish',
                    timeframe,
                    startIdx: b1.idx,
                    endIdx: lastIdx,
                    anchorIdx: peakIdx,
                    keyLevelLabel: necklineBroken ? 'Neckline Cleared' : 'Breakout Neckline',
                    keyLevelPrice: peak,
                    lines: [
                        { p1: { time: b1.time, price: b1.price }, p2: { time: b2.time, price: b2.price }, color: '#10b981', dashed: false },
                        { p1: { time: b1.time, price: peak }, p2: { time: curBar.time, price: peak }, color: '#f59e0b', dashed: true },
                    ],
                    explanation: `Price tested the floor near ${fmtRs((b1.price + b2.price) / 2)} twice (${gapBars} bars apart) with intervening neckline resistance at ${fmtRs(peak)}.${necklineBroken ? ` Price has broken above the neckline at ${fmtRs(curClose)}!` : ''}`,
                    tradingTip: necklineBroken
                        ? `Neckline (${fmtRs(peak)}) flipped into support. Classic measured move projects ~${fmtRs(peak + (peak - b1.price))}.`
                        : `Watch for a strong close above ${fmtRs(peak)} with volume to confirm the Double Bottom breakout.`,
                });
            }
        }
    }

    // 3. Double Top (M-Reversal)
    if (highs.length >= 2) {
        const t2 = highs[highs.length - 1];
        const t1 = highs[highs.length - 2];
        const gapBars = t2.idx - t1.idx;
        const diffPct = Math.abs(t2.price - t1.price) / Math.max(0.01, t1.price);

        if (gapBars >= 5 && gapBars <= 60 && diffPct <= 0.022 && lastIdx - t2.idx <= 20) {
            let trough = Infinity;
            let troughIdx = t1.idx;
            for (let k = t1.idx + 1; k < t2.idx; k++) {
                if (Number(candles[k].low) < trough) {
                    trough = Number(candles[k].low);
                    troughIdx = k;
                }
            }
            const depthPct = ((Math.max(t1.price, t2.price) - trough) / Math.max(t1.price, t2.price)) * 100;
            if (depthPct >= 2.0) {
                const necklineBroken = curClose < trough;
                patterns.push({
                    id: 'chart-double-top',
                    name: 'Double Top (M-Pattern)',
                    shortName: necklineBroken ? 'Double Top Breakdown' : 'Double Top (M)',
                    category: 'Chart Pattern',
                    bias: 'bearish',
                    timeframe,
                    startIdx: t1.idx,
                    endIdx: lastIdx,
                    anchorIdx: troughIdx,
                    keyLevelLabel: necklineBroken ? 'Neckline Broken' : 'Support Neckline',
                    keyLevelPrice: trough,
                    lines: [
                        { p1: { time: t1.time, price: t1.price }, p2: { time: t2.time, price: t2.price }, color: '#ef4444', dashed: false },
                        { p1: { time: t1.time, price: trough }, p2: { time: curBar.time, price: trough }, color: '#f59e0b', dashed: true },
                    ],
                    explanation: `Price met resistance twice near ${fmtRs((t1.price + t2.price) / 2)} (${gapBars} bars apart) with neckline support at ${fmtRs(trough)}.${necklineBroken ? ` Support has broken down at ${fmtRs(curClose)}.` : ''}`,
                    tradingTip: necklineBroken
                        ? `Loss of neckline support at ${fmtRs(trough)} signals downside risk unless quickly reclaimed.`
                        : `Watch ${fmtRs(trough)} closely — breaking below confirms the Double Top breakdown.`,
                });
            }
        }
    }

    // 4. Triangles & Channels (Comparing Upper Resistance Line & Lower Support Line)
    if (highs.length >= 2 && lows.length >= 2) {
        const h1 = highs[highs.length - 2];
        const h2 = highs[highs.length - 1];
        const l1 = lows[lows.length - 2];
        const l2 = lows[lows.length - 1];

        const highSpan = Math.max(1, h2.idx - h1.idx);
        const lowSpan = Math.max(1, l2.idx - l1.idx);
        const highDriftPct = ((h2.price - h1.price) / Math.max(0.01, h1.price)) * 100;
        const lowDriftPct = ((l2.price - l1.price) / Math.max(0.01, l1.price)) * 100;
        const highSlopeBar = highDriftPct / highSpan;
        const lowSlopeBar = lowDriftPct / lowSpan;

        const flatHigh = Math.abs(highDriftPct) <= 1.6;
        const flatLow = Math.abs(lowDriftPct) <= 1.6;
        const risingLow = lowDriftPct >= 1.8 && lowSlopeBar >= 0.05;
        const fallingHigh = highDriftPct <= -1.8 && highSlopeBar <= -0.05;
        const risingHigh = highDriftPct >= 1.8 && highSlopeBar >= 0.05;
        const fallingLow = lowDriftPct <= -1.8 && lowSlopeBar <= -0.05;

        const minPatternIdx = Math.min(h1.idx, l1.idx);
        const recencyOk = lastIdx - Math.max(h2.idx, l2.idx) <= 22;

        if (recencyOk && flatHigh && risingLow && h2.price > l2.price) {
            const resPrice = (h1.price + h2.price) / 2;
            patterns.push({
                id: 'chart-ascending-triangle',
                name: 'Ascending Triangle',
                shortName: 'Ascending Triangle',
                category: 'Chart Pattern',
                bias: 'bullish',
                timeframe,
                startIdx: minPatternIdx,
                endIdx: lastIdx,
                anchorIdx: h2.idx,
                keyLevelLabel: 'Flat Resistance Ceiling',
                keyLevelPrice: resPrice,
                lines: [
                    { p1: { time: h1.time, price: h1.price }, p2: { time: curBar.time, price: h2.price }, color: '#f59e0b', dashed: false },
                    { p1: { time: l1.time, price: l1.price }, p2: { time: l2.time, price: l2.price }, color: '#10b981', dashed: false },
                ],
                explanation: `Buyers are stepping in at higher lows (${fmtRs(l1.price)} → ${fmtRs(l2.price)}) against a flat resistance ceiling around ${fmtRs(resPrice)}.`,
                tradingTip: `Usually resolves upward: look for a strong close above ${fmtRs(resPrice)} with above-average volume.`,
            });
        } else if (recencyOk && flatLow && fallingHigh && h2.price > l2.price) {
            const supPrice = (l1.price + l2.price) / 2;
            patterns.push({
                id: 'chart-descending-triangle',
                name: 'Descending Triangle',
                shortName: 'Descending Triangle',
                category: 'Chart Pattern',
                bias: 'bearish',
                timeframe,
                startIdx: minPatternIdx,
                endIdx: lastIdx,
                anchorIdx: l2.idx,
                keyLevelLabel: 'Flat Support Floor',
                keyLevelPrice: supPrice,
                lines: [
                    { p1: { time: h1.time, price: h1.price }, p2: { time: h2.time, price: h2.price }, color: '#ef4444', dashed: false },
                    { p1: { time: l1.time, price: l1.price }, p2: { time: curBar.time, price: l2.price }, color: '#f59e0b', dashed: false },
                ],
                explanation: `Sellers are pressing price down with lower highs (${fmtRs(h1.price)} → ${fmtRs(h2.price)}) onto flat floor support near ${fmtRs(supPrice)}.`,
                tradingTip: `Breakdown risk rises if ${fmtRs(supPrice)} fails; a push above ${fmtRs(h2.price)} invalidates the bearish squeeze.`,
            });
        } else if (recencyOk && fallingHigh && risingLow && h2.price > l2.price) {
            patterns.push({
                id: 'chart-symmetrical-triangle',
                name: 'Symmetrical Triangle / Coiling',
                shortName: 'Symmetrical Triangle',
                category: 'Chart Pattern',
                bias: 'neutral',
                timeframe,
                startIdx: minPatternIdx,
                endIdx: lastIdx,
                anchorIdx: Math.max(h2.idx, l2.idx),
                keyLevelLabel: 'Coil Range',
                keyLevelPrice: (h2.price + l2.price) / 2,
                lines: [
                    { p1: { time: h1.time, price: h1.price }, p2: { time: h2.time, price: h2.price }, color: '#38bdf8', dashed: false },
                    { p1: { time: l1.time, price: l1.price }, p2: { time: l2.time, price: l2.price }, color: '#38bdf8', dashed: false },
                ],
                explanation: `Volatility is compressing between falling highs (${fmtRs(h2.price)}) and rising lows (${fmtRs(l2.price)}) as the stock coils.`,
                tradingTip: `Wait for expansion outside the coil — above ${fmtRs(h2.price)} favors bulls; below ${fmtRs(l2.price)} favors bears.`,
            });
        } else if (recencyOk && flatHigh && flatLow && Math.max(h2.idx, l2.idx) - minPatternIdx >= 12) {
            const boxHigh = Math.max(h1.price, h2.price);
            const boxLow = Math.min(l1.price, l2.price);
            patterns.push({
                id: 'chart-consolidation-box',
                name: 'Sideways Range / Rectangle Box',
                shortName: 'Consolidation Box',
                category: 'Chart Pattern',
                bias: 'neutral',
                timeframe,
                startIdx: minPatternIdx,
                endIdx: lastIdx,
                anchorIdx: lastIdx,
                keyLevelLabel: 'Range Bounds',
                keyLevelPrice: boxHigh,
                lines: [
                    { p1: { time: candles[minPatternIdx].time, price: boxHigh }, p2: { time: curBar.time, price: boxHigh }, color: '#a855f7', dashed: true },
                    { p1: { time: candles[minPatternIdx].time, price: boxLow }, p2: { time: curBar.time, price: boxLow }, color: '#a855f7', dashed: true },
                ],
                explanation: `Price is trading sideways in a horizontal box between support ${fmtRs(boxLow)} and resistance ${fmtRs(boxHigh)}.`,
                tradingTip: `Range-bound until a decisive close breaks above ${fmtRs(boxHigh)} or below ${fmtRs(boxLow)}.`,
            });
        } else if (recencyOk && risingHigh && risingLow && !patterns.some(p => p.id === 'structure-hh-hl')) {
            patterns.push({
                id: 'chart-rising-channel',
                name: 'Rising Trend Channel',
                shortName: 'Rising Channel',
                category: 'Chart Pattern',
                bias: 'bullish',
                timeframe,
                startIdx: minPatternIdx,
                endIdx: lastIdx,
                anchorIdx: l2.idx,
                keyLevelLabel: 'Channel Floor',
                keyLevelPrice: l2.price,
                lines: [
                    { p1: { time: h1.time, price: h1.price }, p2: { time: h2.time, price: h2.price }, color: '#10b981', dashed: true },
                    { p1: { time: l1.time, price: l1.price }, p2: { time: l2.time, price: l2.price }, color: '#10b981', dashed: false },
                ],
                explanation: `Price is climbing steadily inside an upward sloping trend channel on ${timeframe}.`,
                tradingTip: `Pullbacks toward the lower channel trendline often attract buyers while upper line acts as supply.`,
            });
        } else if (recencyOk && fallingHigh && fallingLow && !patterns.some(p => p.id === 'structure-lh-ll')) {
            patterns.push({
                id: 'chart-falling-channel',
                name: 'Falling Trend Channel',
                shortName: 'Falling Channel',
                category: 'Chart Pattern',
                bias: 'bearish',
                timeframe,
                startIdx: minPatternIdx,
                endIdx: lastIdx,
                anchorIdx: h2.idx,
                keyLevelLabel: 'Channel Ceiling',
                keyLevelPrice: h2.price,
                lines: [
                    { p1: { time: h1.time, price: h1.price }, p2: { time: h2.time, price: h2.price }, color: '#ef4444', dashed: false },
                    { p1: { time: l1.time, price: l1.price }, p2: { time: l2.time, price: l2.price }, color: '#ef4444', dashed: true },
                ],
                explanation: `Price is drifting lower inside a descending trend channel on ${timeframe}.`,
                tradingTip: `Wait for a clean breakout above the upper descending trendline (${fmtRs(h2.price)}) before calling a trend reversal.`,
            });
        }
    }

    // 5. Recent Resistance Breakout / Support Breakdown (comparing last 3 bars vs prior 25-bar range)
    if (lastIdx >= 25) {
        const priorStart = Math.max(0, lastIdx - 35);
        const priorEnd = lastIdx - 3;
        let priorHigh = -Infinity;
        let priorHighIdx = priorStart;
        let priorLow = Infinity;
        let priorLowIdx = priorStart;

        for (let i = priorStart; i <= priorEnd; i++) {
            const hi = Number(candles[i].high);
            const lo = Number(candles[i].low);
            if (hi > priorHigh) { priorHigh = hi; priorHighIdx = i; }
            if (lo < priorLow) { priorLow = lo; priorLowIdx = i; }
        }

        if (curClose > priorHigh * 1.003) {
            patterns.push({
                id: 'breakout-resistance',
                name: 'Resistance Breakout',
                shortName: 'Resistance Breakout',
                category: 'Breakout',
                bias: 'bullish',
                timeframe,
                startIdx: priorHighIdx,
                endIdx: lastIdx,
                anchorIdx: lastIdx,
                keyLevelLabel: 'Cleared Resistance',
                keyLevelPrice: priorHigh,
                lines: [
                    { p1: { time: candles[priorHighIdx].time, price: priorHigh }, p2: { time: curBar.time, price: priorHigh }, color: '#10b981', dashed: true },
                ],
                explanation: `Close (${fmtRs(curClose)}) cleared prior multi-bar ${timeframe} resistance at ${fmtRs(priorHigh)}.`,
                tradingTip: `Watch if ${fmtRs(priorHigh)} holds on any retest as new support.`,
            });
        } else if (curClose < priorLow * 0.997) {
            patterns.push({
                id: 'breakdown-support',
                name: 'Support Breakdown',
                shortName: 'Support Breakdown',
                category: 'Breakout',
                bias: 'bearish',
                timeframe,
                startIdx: priorLowIdx,
                endIdx: lastIdx,
                anchorIdx: lastIdx,
                keyLevelLabel: 'Broken Support',
                keyLevelPrice: priorLow,
                lines: [
                    { p1: { time: candles[priorLowIdx].time, price: priorLow }, p2: { time: curBar.time, price: priorLow }, color: '#ef4444', dashed: true },
                ],
                explanation: `Close (${fmtRs(curClose)}) slipped below recent ${timeframe} support at ${fmtRs(priorLow)}.`,
                tradingTip: `Weakness persists until buyers reclaim ${fmtRs(priorLow)}.`,
            });
        }
    }

    return patterns;
}
