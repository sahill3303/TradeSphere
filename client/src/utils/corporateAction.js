/**
 * Layer 3 Watchdog: Heuristic detection of stock splits / bonus issues.
 * Compares entry_price vs CMP to see if it matches standard corporate action ratios.
 */
export function detectPotentialSplit(entryPrice, currentPrice) {
    const entry = Number(entryPrice);
    const cmp = Number(currentPrice);
    if (!entry || !cmp || entry <= 0 || cmp <= 0) return null;
    const ratio = entry / cmp;

    if (ratio >= 8.5 && ratio <= 11.5) {
        return { action: 'STOCK_SPLIT', ratio: { from: 1, to: 10 }, label: '⚡ Split Detected (~1:10)', desc: 'Current price is ~1/10th of entry (likely 1:10 split)' };
    }
    if (ratio >= 4.4 && ratio <= 5.6) {
        return { action: 'STOCK_SPLIT', ratio: { from: 1, to: 5 }, label: '⚡ Split Detected (~1:5)', desc: 'Current price is ~1/5th of entry (likely 1:5 split)' };
    }
    if (ratio >= 3.5 && ratio <= 4.5) {
        return { action: 'STOCK_SPLIT', ratio: { from: 1, to: 4 }, label: '⚡ Split Detected (~1:4)', desc: 'Current price is ~1/4th of entry (likely 1:4 split)' };
    }
    if (ratio >= 2.6 && ratio <= 3.4) {
        return { action: 'STOCK_SPLIT', ratio: { from: 1, to: 3 }, label: '⚡ Split / Bonus (~1:3)', desc: 'Current price is ~1/3rd of entry (likely 1:3 split or 2:1 bonus)' };
    }
    if (ratio >= 1.75 && ratio <= 2.25) {
        return { action: 'STOCK_SPLIT', ratio: { from: 1, to: 2 }, label: '⚡ Split / Bonus (~1:2)', desc: 'Current price is ~1/2 of entry (likely 1:2 split or 1:1 bonus)' };
    }
    return null;
}
