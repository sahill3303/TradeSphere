import { useEffect, useState, useRef } from 'react';
import api from '../../api/axios';
import { fetchBatchPricesCached, startMarketAwarePolling } from '../../utils/priceClient';
import { TickerSkeleton } from '../common/Skeleton';
import StockLogo from '../common/StockLogo';
import './TickerBar.css';

// NIFTY 50, SENSEX, and BANKNIFTY are always shown by default on the market ticker
const DEFAULT_TICKER_ITEMS = [
    { label: 'NIFTY 50', symbol: 'NIFTY 50', category: 'INDEX', prefix: '₹' },
    { label: 'SENSEX', symbol: 'SENSEX', category: 'INDEX', prefix: '₹' },
    { label: 'BANKNIFTY', symbol: 'BANKNIFTY', category: 'INDEX', prefix: '₹' },
];

export default function TickerBar() {
    const [prices, setPrices] = useState([]);
    const [loading, setLoading] = useState(true);
    const itemsRef = useRef(DEFAULT_TICKER_ITEMS);

    useEffect(() => {
        let isMounted = true;

        const loadTickerSymbols = async () => {
            let watchlistItems = [];
            try {
                const wlRes = await api.get('/watchlist/ticker-symbols');
                if (wlRes.data && wlRes.data.success && Array.isArray(wlRes.data.data)) {
                    watchlistItems = wlRes.data.data;
                }
            } catch (err) {
                try {
                    const fallbackRes = await api.get('/watchlist');
                    if (fallbackRes.data && fallbackRes.data.success && Array.isArray(fallbackRes.data.data)) {
                        watchlistItems = fallbackRes.data.data;
                    }
                } catch (_) {}
            }

            const watchlistSymbols = watchlistItems.map(item => {
                const cleanSym = item.symbol.split(':').pop().trim().toUpperCase();
                return {
                    label: cleanSym,
                    symbol: cleanSym,
                    name: item.name || cleanSym,
                    category: item.category || 'WATCHLIST',
                    prefix: '₹'
                };
            });

            const combined = [...DEFAULT_TICKER_ITEMS];
            watchlistSymbols.forEach(ws => {
                if (!combined.some(ts => ts.symbol.toUpperCase() === ws.symbol.toUpperCase())) {
                    combined.push(ws);
                }
            });
            itemsRef.current = combined;
            return combined;
        };

        const fetchTickerPrices = async ({ force = false } = {}) => {
            try {
                const allItemsToFetch = itemsRef.current;
                const symbolsList = allItemsToFetch.map(item => item.symbol);
                const priceMap = await fetchBatchPricesCached(symbolsList, { force });

                const results = allItemsToFetch.map(item => {
                    const quote = priceMap[item.symbol] || priceMap[item.label] || priceMap[item.symbol.toUpperCase()];
                    if (!quote || quote.price == null) return null;

                    const rawPct = quote.percentChange != null ? quote.percentChange : quote.changePct;
                    const changeVal = parseFloat(rawPct) || 0;

                    return {
                        symbol: item.symbol,
                        label: item.label,
                        name: item.name,
                        category: item.category,
                        price: quote.price,
                        changePct: changeVal,
                        prefix: item.prefix || '₹'
                    };
                }).filter(Boolean);

                if (isMounted && results.length > 0) {
                    setPrices(results);
                    setLoading(false);
                }
            } catch (err) {
                console.error('Error fetching ticker prices:', err);
            }
        };

        let stopPolling = null;

        // Fetch watchlist symbol list ONCE on mount, then run market-aware & visibility-aware polling (60s)
        loadTickerSymbols().then(() => {
            if (!isMounted) return;
            stopPolling = startMarketAwarePolling(() => fetchTickerPrices(), 60000);
        });

        // Re-fetch symbol list ONLY when watchlist explicitly changes
        const handleWatchlistUpdate = () => {
            loadTickerSymbols().then(() => {
                if (isMounted) fetchTickerPrices({ force: true });
            });
        };
        window.addEventListener('watchlist-updated', handleWatchlistUpdate);

        return () => {
            isMounted = false;
            if (stopPolling) stopPolling();
            window.removeEventListener('watchlist-updated', handleWatchlistUpdate);
        };
    }, []);

    if (loading || prices.length === 0) {
        return (
            <div className="ticker-bar">
                <TickerSkeleton count={8} />
            </div>
        );
    }

    return (
        <div className="ticker-bar">
            <div className="ticker-track">
                <div className="ticker-list">
                    {prices.map((item, idx) => {
                        const isPositive = item.changePct >= 0;
                        return (
                            <div key={`list1-${idx}`} className="ticker-item">
                                {item.category && item.category !== 'INDEX' && (
                                    <span className={`ticker-item__cat cat--${item.category.toLowerCase().replace(/\s+/g, '-')}`}>
                                        {item.category}
                                    </span>
                                )}
                                <StockLogo symbol={item.symbol} size={18} rounded="full" />
                                <span className="ticker-item__label">{item.label}</span>
                                <span className="ticker-item__price">
                                    {item.prefix}{Number(item.price).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                                <span className={`ticker-item__change ${isPositive ? 'ticker-item__change--pos' : 'ticker-item__change--neg'}`}>
                                    {isPositive ? '▲ +' : '▼ -'}{Math.abs(item.changePct).toFixed(2)}%
                                </span>
                            </div>
                        );
                    })}
                </div>
                {/* Duplicate for infinite loop */}
                <div className="ticker-list" aria-hidden="true">
                    {prices.map((item, idx) => {
                        const isPositive = item.changePct >= 0;
                        return (
                            <div key={`list2-${idx}`} className="ticker-item">
                                {item.category && item.category !== 'INDEX' && (
                                    <span className={`ticker-item__cat cat--${item.category.toLowerCase().replace(/\s+/g, '-')}`}>
                                        {item.category}
                                    </span>
                                )}
                                <StockLogo symbol={item.symbol} size={18} rounded="full" />
                                <span className="ticker-item__label">{item.label}</span>
                                <span className="ticker-item__price">
                                    {item.prefix}{Number(item.price).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                                <span className={`ticker-item__change ${isPositive ? 'ticker-item__change--pos' : 'ticker-item__change--neg'}`}>
                                    {isPositive ? '▲ +' : '▼ -'}{Math.abs(item.changePct).toFixed(2)}%
                                </span>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
