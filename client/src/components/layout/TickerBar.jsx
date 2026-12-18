import { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { X, CandlestickChart, BarChart3, Rocket, Microscope, Building2 } from 'lucide-react';
import api from '../../api/axios';
import { fetchBatchPricesCached, startMarketAwarePolling } from '../../utils/priceClient';
import { TickerSkeleton } from '../common/Skeleton';
import StockLogo from '../common/StockLogo';
import StockChart from '../common/StockChart';
import { useScrollLock } from '../../utils/useScrollLock';
import './TickerBar.css';

const INDEX_SYMBOLS = new Set(['NIFTY 50', 'SENSEX', 'BANKNIFTY', 'NIFTY', 'BANK NIFTY']);

function isMetricAvailable(v) {
    if (v === null || v === undefined) return false;
    const s = String(v).trim();
    return Boolean(s && s !== '—' && s !== '-' && s !== 'N/A' && s !== 'null' && s !== 'undefined');
}

// NIFTY 50, SENSEX, and BANKNIFTY are always shown by default on the market ticker
const DEFAULT_TICKER_ITEMS = [
    { label: 'NIFTY 50', symbol: 'NIFTY 50', category: 'INDEX', prefix: '₹' },
    { label: 'SENSEX', symbol: 'SENSEX', category: 'INDEX', prefix: '₹' },
    { label: 'BANKNIFTY', symbol: 'BANKNIFTY', category: 'INDEX', prefix: '₹' },
];

export default function TickerBar() {
    const navigate = useNavigate();
    const [prices, setPrices] = useState([]);
    const [loading, setLoading] = useState(true);
    const [selectedItem, setSelectedItem] = useState(null);
    const [fundData, setFundData] = useState(null);
    const [fundLoading, setFundLoading] = useState(false);
    const [fundError, setFundError] = useState('');
    const [modalTab, setModalTab] = useState('both'); // 'both' | 'chart' | 'fundamentals'
    const itemsRef = useRef(DEFAULT_TICKER_ITEMS);
    const fundReqSeqRef = useRef(0);

    useScrollLock(Boolean(selectedItem));

    useEffect(() => {
        let isMounted = true;

        const loadTickerSymbols = async () => {
            let watchlistItems = [];
            try {
                const wlRes = await api.get('/watchlist/ticker-symbols');
                if (wlRes.data && wlRes.data.success && Array.isArray(wlRes.data.data)) {
                    watchlistItems = wlRes.data.data;
                }
            } catch {
                try {
                    const fallbackRes = await api.get('/watchlist');
                    if (fallbackRes.data && fallbackRes.data.success && Array.isArray(fallbackRes.data.data)) {
                        watchlistItems = fallbackRes.data.data;
                    }
                } catch {
                    /* fallback to default indices only */
                }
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

    const closeTickerModal = () => {
        fundReqSeqRef.current += 1;
        setSelectedItem(null);
        setFundData(null);
        setFundError('');
        setFundLoading(false);
    };

    const openTickerModal = (item) => {
        setModalTab('both');
        setSelectedItem(item);
        const symUpper = String(item?.symbol || '').toUpperCase();
        const reqSeq = ++fundReqSeqRef.current;

        if (!symUpper || INDEX_SYMBOLS.has(symUpper)) {
            setFundData(null);
            setFundError('');
            setFundLoading(false);
            return;
        }

        setFundLoading(true);
        setFundError('');
        setFundData(null);

        api.get(`/screener/${encodeURIComponent(symUpper)}`)
            .then(({ data }) => {
                if (fundReqSeqRef.current !== reqSeq) return;
                if (data?.success && data?.data) {
                    setFundData(data.data);
                } else {
                    setFundError('Fundamental snapshot unavailable for this symbol.');
                }
            })
            .catch(() => {
                if (fundReqSeqRef.current === reqSeq) {
                    setFundError('Fundamental snapshot unavailable right now.');
                }
            })
            .finally(() => {
                if (fundReqSeqRef.current === reqSeq) {
                    setFundLoading(false);
                }
            });
    };

    if (loading || prices.length === 0) {
        return (
            <div className="ticker-bar">
                <TickerSkeleton count={8} />
            </div>
        );
    }

    const renderTickerItems = (prefixKey, ariaHidden = false) => (
        <div className="ticker-list" aria-hidden={ariaHidden || undefined}>
            {prices.map((item, idx) => {
                const isPositive = item.changePct >= 0;
                return (
                    <button
                        key={`${prefixKey}-${idx}`}
                        type="button"
                        className="ticker-item ticker-item--clickable"
                        onClick={() => openTickerModal(item)}
                        title={`View chart & fundamentals for ${item.label}`}
                    >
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
                    </button>
                );
            })}
        </div>
    );

    const isSelectedIndex = selectedItem ? INDEX_SYMBOLS.has(String(selectedItem.symbol || '').toUpperCase()) : false;
    const isSelPos = selectedItem ? selectedItem.changePct >= 0 : true;
    const fundamentalCards = fundData
        ? [
            { label: 'Market Cap', value: fundData.ratios?.['Market Cap'] },
            {
                label: 'Stock P/E',
                value: fundData.valuation?.stockPE != null
                    ? `${fundData.valuation.stockPE}x${fundData.valuation?.sectorPE != null ? ` (Sec: ${fundData.valuation.sectorPE}x)` : ''}`
                    : fundData.ratios?.['Stock P/E'],
            },
            { label: 'ROE', value: fundData.ratios?.['ROE'] },
            { label: 'ROCE', value: fundData.ratios?.['ROCE'] },
            { label: 'Book Value', value: fundData.ratios?.['Book Value'] },
            { label: 'Div. Yield', value: fundData.ratios?.['Dividend Yield'] },
            { label: '52W High / Low', value: fundData.ratios?.['High / Low'] },
            { label: 'Sales Growth', value: fundData.ratios?.['Sales Growth'] },
            {
                label: 'EBITDA',
                value: fundData.valuation?.ebitda
                    ? `${fundData.valuation.ebitda}${fundData.valuation?.ebitdaMarginPct != null ? ` (${fundData.valuation.ebitdaMarginPct}%)` : ''}`
                    : fundData.ratios?.['EBITDA'],
            },
            { label: 'Face Value', value: fundData.ratios?.['Face Value'] },
        ].filter(c => isMetricAvailable(c.value))
        : [];

    return (
        <>
            <div className="ticker-bar">
                <div className={`ticker-track ${selectedItem ? 'ticker-track--paused' : ''}`}>
                    {renderTickerItems('list1', false)}
                    {renderTickerItems('list2', true)}
                </div>
            </div>

            {selectedItem && createPortal(
                <div
                    className="ticker-modal-overlay"
                    onClick={closeTickerModal}
                >
                    <div
                        className="ticker-modal"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="ticker-modal__header">
                            <div className="ticker-modal__identity">
                                <StockLogo symbol={selectedItem.symbol} size={34} />
                                <div style={{ minWidth: 0 }}>
                                    <div className="ticker-modal__title-row">
                                        <h3>{fundData?.name || selectedItem.name || selectedItem.label}</h3>
                                        <span className="ticker-modal__sym-badge">{selectedItem.symbol}</span>
                                        {fundData?.companyInfo?.sector && (
                                            <span className="ticker-modal__sector-badge">
                                                <Building2 size={11} /> {fundData.companyInfo.sector}
                                            </span>
                                        )}
                                    </div>
                                    <div className="ticker-modal__price-row">
                                        <span className="ticker-modal__cmp">
                                            {selectedItem.prefix}{Number(selectedItem.price).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </span>
                                        <span className={`ticker-item__change ${isSelPos ? 'ticker-item__change--pos' : 'ticker-item__change--neg'}`}>
                                            {isSelPos ? '▲ +' : '▼ -'}{Math.abs(selectedItem.changePct).toFixed(2)}%
                                        </span>
                                    </div>
                                </div>
                            </div>

                            <div className="ticker-modal__actions">
                                {!isSelectedIndex && (
                                    <>
                                        <button
                                            type="button"
                                            className="ticker-modal__btn ticker-modal__btn--research"
                                            onClick={() => {
                                                const sym = selectedItem.symbol;
                                                closeTickerModal();
                                                navigate(`/analysis?symbol=${encodeURIComponent(sym)}`);
                                            }}
                                        >
                                            <Microscope size={13} /> Full Research
                                        </button>
                                        <button
                                            type="button"
                                            className="ticker-modal__btn ticker-modal__btn--trade"
                                            onClick={() => {
                                                const sym = selectedItem.symbol;
                                                closeTickerModal();
                                                navigate(`/trades/open?symbol=${encodeURIComponent(sym)}&from=ticker`);
                                            }}
                                        >
                                            <Rocket size={13} /> Trade
                                        </button>
                                    </>
                                )}
                                <button
                                    type="button"
                                    className="ticker-modal__close"
                                    onClick={closeTickerModal}
                                    aria-label="Close stock details popup"
                                >
                                    <X size={18} />
                                </button>
                            </div>
                        </div>

                        {/* View Tabs inside Popup */}
                        <div className="ticker-modal__tabs">
                            {[
                                { id: 'both', label: 'Chart & Fundamentals' },
                                { id: 'chart', label: 'Chart Only', icon: CandlestickChart },
                                { id: 'fundamentals', label: 'Fundamentals Only', icon: BarChart3 },
                            ].map(t => (
                                <button
                                    key={t.id}
                                    type="button"
                                    className={`ticker-modal__tab ${modalTab === t.id ? 'active' : ''}`}
                                    onClick={() => setModalTab(t.id)}
                                >
                                    {t.label}
                                </button>
                            ))}
                        </div>

                        <div className="ticker-modal__body">
                            {(modalTab === 'both' || modalTab === 'chart') && (
                                <div className="ticker-modal__chart-wrap">
                                    <StockChart symbol={selectedItem.symbol} height={modalTab === 'chart' ? 420 : 320} />
                                </div>
                            )}

                            {(modalTab === 'both' || modalTab === 'fundamentals') && (
                                <div className="ticker-modal__fundamentals">
                                    <div className="ticker-modal__section-head">
                                        <BarChart3 size={15} color="var(--color-gold)" />
                                        <span>Fundamental Snapshot</span>
                                    </div>

                                    {isSelectedIndex ? (
                                        <div className="ticker-modal__info-box">
                                            <strong>{selectedItem.label}</strong> is an Indian market benchmark index. Fundamental company ratios (P/E, ROE, Market Cap) apply to individual listed companies — use the interactive chart above to track index trends across timeframes.
                                        </div>
                                    ) : fundLoading ? (
                                        <div className="ticker-modal__fund-grid">
                                            {[1, 2, 3, 4, 5, 6].map(i => (
                                                <div key={i} className="ticker-modal__fund-card ticker-modal__fund-skeleton" />
                                            ))}
                                        </div>
                                    ) : fundError ? (
                                        <div className="ticker-modal__info-box">{fundError}</div>
                                    ) : (
                                        <>
                                            {fundamentalCards.length > 0 && (
                                                <div className="ticker-modal__fund-grid">
                                                    {fundamentalCards.map(c => (
                                                        <div key={c.label} className="ticker-modal__fund-card">
                                                            <span className="ticker-modal__fund-label">{c.label}</span>
                                                            <span className="ticker-modal__fund-value">{c.value}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            )}

                                            {fundData?.aiSummary?.summary && (
                                                <div className="ticker-modal__summary">
                                                    <strong>Overview:</strong> {fundData.aiSummary.summary}
                                                </div>
                                            )}

                                            {fundData?.shareholding?.latest && (
                                                <div className="ticker-modal__shareholding">
                                                    {Object.entries(fundData.shareholding.latest)
                                                        .filter(([, v]) => isMetricAvailable(v))
                                                        .slice(0, 5)
                                                        .map(([k, v]) => (
                                                            <span key={k} className="ticker-modal__sh-pill">
                                                                {k}: <strong>{v}</strong>
                                                            </span>
                                                        ))}
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </>
    );
}
