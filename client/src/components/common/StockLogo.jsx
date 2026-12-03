import React, { useState, useEffect, useMemo } from 'react';

// Module-level caches so failed URLs are never re-requested across re-renders/scrolls
const failedLogoUrls = new Set();
const loadedLogoUrls = new Map(); // cleanSym -> winning URL

const SYMBOL_ALIASES = {
    'NIFTY 50': 'NIFTY',
    'NIFTY_50': 'NIFTY',
    'NIFTY50': 'NIFTY',
    'NSE:NIFTY': 'NIFTY',
    '^NSEI': 'NIFTY',
    '%5ENSEI': 'NIFTY',
    'BANK NIFTY': 'BANKNIFTY',
    'NIFTY_BANK': 'BANKNIFTY',
    'NSE:BANKNIFTY': 'BANKNIFTY',
};

const PALETTE = [
    ['#d4af37', 'rgba(212, 175, 55, 0.16)'],
    ['#38bdf8', 'rgba(56, 189, 248, 0.16)'],
    ['#34d399', 'rgba(52, 211, 153, 0.16)'],
    ['#a78bfa', 'rgba(167, 139, 250, 0.16)'],
    ['#fb923c', 'rgba(251, 146, 60, 0.16)'],
    ['#f472b6', 'rgba(244, 114, 182, 0.16)'],
];

export function cleanLogoSymbol(rawSymbol) {
    if (!rawSymbol) return '';
    let sym = String(rawSymbol).trim().toUpperCase();
    if (SYMBOL_ALIASES[sym]) return SYMBOL_ALIASES[sym];
    sym = sym.replace(/^[A-Z0-9]+:/, '');
    sym = sym.replace(/\.(NS|BO)$/i, '');
    return sym.trim();
}

function getCandidateUrls(cleanSym) {
    if (!cleanSym) return [];
    const encoded = encodeURIComponent(cleanSym);
    return [
        `https://images.dhan.co/symbol/${encoded}.png`,
        `https://assets.tickertape.in/stock-logos/${encoded}.png`,
    ];
}

function getFallbackStyle(sym) {
    let hash = 0;
    for (let i = 0; i < sym.length; i++) {
        hash = sym.charCodeAt(i) + ((hash << 5) - hash);
    }
    const [fg, bg] = PALETTE[Math.abs(hash) % PALETTE.length];
    return { fg, bg };
}

/**
 * Displays a company logo for any Indian stock symbol with automatic multi-CDN fallback
 * and a crisp monogram badge when a logo image is unavailable.
 */
export default function StockLogo({
    symbol,
    size = 34,
    rounded = 'md',
    className = '',
    style = {},
}) {
    const cleanSym = useMemo(() => cleanLogoSymbol(symbol), [symbol]);
    const candidates = useMemo(() => getCandidateUrls(cleanSym), [cleanSym]);

    const getInitialIndex = () => {
        if (!cleanSym) return -1;
        const knownUrl = loadedLogoUrls.get(cleanSym);
        if (knownUrl) {
            const idx = candidates.indexOf(knownUrl);
            if (idx !== -1) return idx;
        }
        const firstNonFailed = candidates.findIndex(url => !failedLogoUrls.has(url));
        return firstNonFailed;
    };

    const [urlIndex, setUrlIndex] = useState(getInitialIndex);

    useEffect(() => {
        setUrlIndex(getInitialIndex());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cleanSym]);

    const borderRadius = rounded === 'full' ? '50%' : `${Math.max(5, Math.round(size * 0.22))}px`;
    const activeUrl = urlIndex >= 0 && urlIndex < candidates.length ? candidates[urlIndex] : null;

    if (!cleanSym || !activeUrl) {
        const label = (cleanSym || 'EQ').slice(0, size <= 22 ? 2 : 3);
        const { fg, bg } = getFallbackStyle(cleanSym || 'EQ');
        const fontSize = Math.max(9, Math.round(size * (label.length >= 3 ? 0.28 : 0.36)));

        return (
            <span
                className={`ts-stock-logo ts-stock-logo--fallback ${className}`}
                aria-hidden="true"
                style={{
                    width: `${size}px`,
                    height: `${size}px`,
                    minWidth: `${size}px`,
                    minHeight: `${size}px`,
                    borderRadius,
                    background: bg,
                    border: `1px solid ${fg}44`,
                    color: fg,
                    fontSize: `${fontSize}px`,
                    fontWeight: 800,
                    letterSpacing: '-0.02em',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    userSelect: 'none',
                    lineHeight: 1,
                    ...style,
                }}
            >
                {label}
            </span>
        );
    }

    const padding = size <= 20 ? 1.5 : size <= 28 ? 2.5 : 3.5;

    return (
        <span
            className={`ts-stock-logo ${className}`}
            style={{
                width: `${size}px`,
                height: `${size}px`,
                minWidth: `${size}px`,
                minHeight: `${size}px`,
                borderRadius,
                background: '#ffffff',
                border: '1px solid rgba(148, 163, 184, 0.28)',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.16)',
                padding: `${padding}px`,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                flexShrink: 0,
                boxSizing: 'border-box',
                ...style,
            }}
        >
            <img
                src={activeUrl}
                alt={`${cleanSym} logo`}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onLoad={() => {
                    loadedLogoUrls.set(cleanSym, activeUrl);
                }}
                onError={() => {
                    failedLogoUrls.add(activeUrl);
                    const nextIdx = candidates.findIndex((u, i) => i > urlIndex && !failedLogoUrls.has(u));
                    setUrlIndex(nextIdx);
                }}
                style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    display: 'block',
                }}
            />
        </span>
    );
}
