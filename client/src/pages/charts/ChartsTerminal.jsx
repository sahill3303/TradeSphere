import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
    Search, CandlestickChart, RefreshCw, PanelRightClose, PanelRightOpen,
    Microscope, Rocket, Bookmark, ScrollText, PieChart, Briefcase, X, Sparkles
} from 'lucide-react';
import api from '../../api/axios';
import { fetchBatchPricesCached, startMarketAwarePolling } from '../../utils/priceClient';
import StockLogo from '../../components/common/StockLogo';
import StockChart from '../../components/common/StockChart';
import './ChartsTerminal.css';

const SOURCE_TABS = [
    { id: 'watchlist', label: 'Watchlist', icon: Bookmark },
    { id: 'research', label: 'Research', icon: Microscope },
    { id: 'trades', label: 'Trades', icon: ScrollText },
    { id: 'portfolio', label: 'Portfolio', icon: PieChart },
    { id: 'paper', label: 'Paper', icon: Briefcase },
];

const QUICK_INDICES = [
    { symbol: 'NIFTY 50', name: 'NIFTY 50 Index' },
    { symbol: 'SENSEX', name: 'BSE SENSEX' },
    { symbol: 'BANKNIFTY', name: 'NIFTY BANK' },
];

function cleanSym(raw) {
    return String(raw || '').split(':').pop().replace(/\.(NS|BO)$/i, '').trim().toUpperCase();
}

function normalizeTradeType(mode) {
    if (!mode) return '';
    return String(mode).trim().toUpperCase().replace(/[\s_-]+/g, '');
}

function isInvestmentHolding(trade) {
    if (!trade) return false;
    if (trade.holding_type === 'INVESTMENT') return true;
    const m = normalizeTradeType(trade.mode);
    const t = normalizeTradeType(trade.trade_type);
    return m === 'LONGTERM' || m === 'INVESTMENT' || t === 'LONGTERM' || t === 'INVESTMENT';
}

function readRecentResearch() {
    try {
        const raw = localStorage.getItem('ts_recent_research_symbols');
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export default function ChartsTerminal() {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const initialSymbol = cleanSym(searchParams.get('symbol')) || 'NIFTY 50';

    const [activeSymbol, setActiveSymbol] = useState(initialSymbol);
    const [activeStockName, setActiveStockName] = useState(initialSymbol);
    const [showRightPanel, setShowRightPanel] = useState(true);
    const [sourceTab, setSourceTab] = useState('watchlist');
    const [watchlistCatFilter, setWatchlistCatFilter] = useState('ALL');
    const [listFilterQuery, setListFilterQuery] = useState('');

    // Data buckets for all 5 right-sidebar sources
    const [watchlistCategories, setWatchlistCategories] = useState([]);
    const [watchlistRows, setWatchlistRows] = useState([]);
    const [researchRows, setResearchRows] = useState([]);
    const [tradeRows, setTradeRows] = useState([]);
    const [portfolioRows, setPortfolioRows] = useState([]);
    const [paperRows, setPaperRows] = useState([]);
    const [listsLoading, setListsLoading] = useState(true);

    // Live price cache for sidebar items
    const [quotesMap, setQuotesMap] = useState({});
    const [quotesLoading, setQuotesLoading] = useState(false);

    // Top TradingView-style symbol search box
    const [symbolQuery, setSymbolQuery] = useState('');
    const [searchSuggestions, setSearchSuggestions] = useState([]);
    const [searching, setSearching] = useState(false);
    const [showDropdown, setShowDropdown] = useState(false);
    const searchWrapRef = useRef(null);
    const searchTimerRef = useRef(null);
    const autoPickedInitialRef = useRef(Boolean(searchParams.get('symbol')));

    const [chartHeight, setChartHeight] = useState(() =>
        typeof window !== 'undefined'
            ? (window.innerWidth <= 768 ? 360 : Math.max(460, Math.min(640, window.innerHeight - 230)))
            : 540
    );

    useEffect(() => {
        const onResize = () => {
            setChartHeight(
                window.innerWidth <= 768 ? 360 : Math.max(460, Math.min(640, window.innerHeight - 230))
            );
        };
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);

    // Close search suggestions on outside click
    useEffect(() => {
        const onDocClick = (e) => {
            if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) {
                setShowDropdown(false);
            }
        };
        document.addEventListener('mousedown', onDocClick);
        return () => document.removeEventListener('mousedown', onDocClick);
    }, []);

    // Load Watchlist, Research, Trades, Portfolio & Paper Portfolio sources
    const loadAllSources = useCallback(async () => {
        setListsLoading(true);
        const recentLocal = readRecentResearch();

        const [wlCatRes, wlRes, tradesRes, paperRes, notesRes] = await Promise.allSettled([
            api.get('/watchlist/categories'),
            api.get('/watchlist'),
            api.get('/trades?limit=300'),
            api.get('/paper-trades'),
            api.get('/analysis-notes'),
        ]);

        const cats = wlCatRes.status === 'fulfilled' ? (wlCatRes.value.data?.data || []) : [];
        const wl = wlRes.status === 'fulfilled' ? (wlRes.value.data?.data || []) : [];
        const allTrades = tradesRes.status === 'fulfilled' ? (tradesRes.value.data?.trades || []) : [];
        const papers = paperRes.status === 'fulfilled' ? (paperRes.value.data?.data || []) : [];
        const notes = notesRes.status === 'fulfilled' ? (notesRes.value.data?.data || notesRes.value.data?.notes || []) : [];

        setWatchlistCategories(cats);
        const mappedWl = wl.map(w => ({
            key: `wl-${w.id}`,
            symbol: cleanSym(w.symbol),
            name: w.name || cleanSym(w.symbol),
            tag: w.category || 'Watchlist',
            category: w.category || 'Watchlist',
        })).filter(x => Boolean(x.symbol));
        setWatchlistRows(mappedWl);

        // Research = recently researched stocks + analysis note symbols (deduplicated)
        const researchSeen = new Set();
        const mappedResearch = [];
        for (const r of recentLocal) {
            const sym = cleanSym(r?.symbol);
            if (!sym || researchSeen.has(sym)) continue;
            researchSeen.add(sym);
            mappedResearch.push({
                key: `res-${sym}`,
                symbol: sym,
                name: r.name || sym,
                tag: 'Recent',
            });
        }
        if (Array.isArray(notes)) {
            for (const n of notes) {
                const sym = cleanSym(n?.symbol || n?.stock_symbol);
                if (!sym || researchSeen.has(sym)) continue;
                researchSeen.add(sym);
                mappedResearch.push({
                    key: `res-note-${sym}`,
                    symbol: sym,
                    name: n.company_name || sym,
                    tag: 'Saved Note',
                });
            }
        }
        setResearchRows(mappedResearch);

        // Separate Trades vs Long-Term Portfolio
        const realTradesSeen = new Set();
        const portSeen = new Set();
        const mappedTrades = [];
        const mappedPortfolio = [];

        // Prioritize OPEN trades first
        const sortedReal = [...allTrades].sort((a, b) => {
            const aOpen = String(a.status || '').toUpperCase() === 'OPEN' ? 0 : 1;
            const bOpen = String(b.status || '').toUpperCase() === 'OPEN' ? 0 : 1;
            return aOpen - bOpen;
        });

        for (const t of sortedReal) {
            const sym = cleanSym(t.symbol);
            if (!sym) continue;
            const status = String(t.status || 'OPEN').toUpperCase();
            if (isInvestmentHolding(t)) {
                if (portSeen.has(sym)) continue;
                portSeen.add(sym);
                mappedPortfolio.push({
                    key: `port-${t.trade_id || sym}`,
                    symbol: sym,
                    name: t.stock_name || t.company_name || sym,
                    tag: status === 'OPEN' ? 'HOLDING' : 'EXITED',
                    isOpen: status === 'OPEN',
                });
            } else {
                if (realTradesSeen.has(sym)) continue;
                realTradesSeen.add(sym);
                mappedTrades.push({
                    key: `trd-${t.trade_id || sym}`,
                    symbol: sym,
                    name: t.stock_name || t.company_name || sym,
                    tag: status,
                    isOpen: status === 'OPEN',
                });
            }
        }
        setTradeRows(mappedTrades);
        setPortfolioRows(mappedPortfolio);

        // Paper Portfolio
        const paperSeen = new Set();
        const mappedPaper = [];
        const sortedPaper = [...papers].sort((a, b) => {
            const aOpen = String(a.status || '').toUpperCase() === 'OPEN' ? 0 : 1;
            const bOpen = String(b.status || '').toUpperCase() === 'OPEN' ? 0 : 1;
            return aOpen - bOpen;
        });
        for (const p of sortedPaper) {
            const sym = cleanSym(p.symbol);
            if (!sym || paperSeen.has(sym)) continue;
            paperSeen.add(sym);
            const status = String(p.status || 'OPEN').toUpperCase();
            mappedPaper.push({
                key: `pap-${p.trade_id || sym}`,
                symbol: sym,
                name: p.stock_name || p.company_name || sym,
                tag: status,
                isOpen: status === 'OPEN',
            });
        }
        setPaperRows(mappedPaper);
        setListsLoading(false);

        // If user opened /charts without a ?symbol= query param, auto-select first stock from their watchlist/trades
        if (!autoPickedInitialRef.current) {
            autoPickedInitialRef.current = true;
            const firstPick = mappedWl[0] || mappedTrades[0] || mappedPortfolio[0] || mappedPaper[0] || mappedResearch[0];
            if (firstPick?.symbol) {
                setActiveSymbol(firstPick.symbol);
                setActiveStockName(firstPick.name || firstPick.symbol);
            }
        }
    }, []);

    useEffect(() => {
        loadAllSources();
    }, [loadAllSources]);

    // Active source list items based on selected section
    const currentSourceItems = useMemo(() => {
        let base = [];
        if (sourceTab === 'watchlist') {
            if (watchlistCatFilter === 'ALL') {
                const seen = new Set();
                for (const item of watchlistRows) {
                    if (!seen.has(item.symbol)) {
                        seen.add(item.symbol);
                        base.push(item);
                    }
                }
            } else {
                base = watchlistRows.filter(w => w.category === watchlistCatFilter);
            }
        } else if (sourceTab === 'research') {
            base = researchRows;
        } else if (sourceTab === 'trades') {
            base = tradeRows;
        } else if (sourceTab === 'portfolio') {
            base = portfolioRows;
        } else if (sourceTab === 'paper') {
            base = paperRows;
        }

        const q = listFilterQuery.trim().toUpperCase();
        if (!q) return base;
        return base.filter(
            item => item.symbol.includes(q) || String(item.name || '').toUpperCase().includes(q)
        );
    }, [sourceTab, watchlistCatFilter, watchlistRows, researchRows, tradeRows, portfolioRows, paperRows, listFilterQuery]);

    // Symbols needing live quotes (all visible list items + active symbol)
    const symbolsToQuote = useMemo(() => {
        const set = new Set([activeSymbol]);
        currentSourceItems.forEach(i => set.add(i.symbol));
        return Array.from(set).filter(Boolean);
    }, [activeSymbol, currentSourceItems]);

    const refreshQuotes = useCallback(async (force = false) => {
        if (symbolsToQuote.length === 0) return;
        setQuotesLoading(true);
        try {
            const pMap = await fetchBatchPricesCached(symbolsToQuote, { force });
            if (pMap && Object.keys(pMap).length > 0) {
                setQuotesMap(prev => ({ ...prev, ...pMap }));
            }
        } catch {
            // Keep cached quotes
        } finally {
            setQuotesLoading(false);
        }
    }, [symbolsToQuote]);

    useEffect(() => {
        const stopPolling = startMarketAwarePolling(() => refreshQuotes(false), 60000);
        return () => stopPolling?.();
    }, [refreshQuotes]);

    const selectSymbol = (sym, displayName) => {
        const clean = cleanSym(sym);
        if (!clean) return;
        setActiveSymbol(clean);
        setActiveStockName(displayName || clean);
        setSearchParams({ symbol: clean }, { replace: true });
    };

    const handleTopSearchChange = (e) => {
        const val = e.target.value;
        setSymbolQuery(val);
        if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
        if (val.trim().length < 2) {
            setSearchSuggestions([]);
            setShowDropdown(false);
            return;
        }
        searchTimerRef.current = setTimeout(async () => {
            setSearching(true);
            try {
                const { data } = await api.get(`/watchlist/search?q=${encodeURIComponent(val.trim())}`);
                if (data?.success && Array.isArray(data.data)) {
                    setSearchSuggestions(data.data);
                    setShowDropdown(true);
                } else {
                    setSearchSuggestions([]);
                }
            } catch {
                setSearchSuggestions([]);
            } finally {
                setSearching(false);
            }
        }, 320);
    };

    const activeQuote = quotesMap[activeSymbol] || null;
    const activePct = activeQuote?.percentChange != null ? Number(activeQuote.percentChange) : null;
    const activeChg = activeQuote?.change != null ? Number(activeQuote.change) : null;
    const activeIsUp = (activeChg ?? activePct ?? 0) >= 0;

    const sourceCounts = {
        watchlist: new Set(watchlistRows.map(w => w.symbol)).size,
        research: researchRows.length,
        trades: tradeRows.length,
        portfolio: portfolioRows.length,
        paper: paperRows.length,
    };

    return (
        <div className="charts-terminal">
            {/* Top TradingView-style Bar */}
            <header className="charts-terminal__topbar">
                <div className="charts-terminal__symbol-group">
                    <div className="charts-terminal__search-wrap" ref={searchWrapRef}>
                        <Search size={14} className="charts-terminal__search-icon" />
                        <input
                            type="text"
                            className="charts-terminal__search-input"
                            placeholder="Search symbol (e.g. STLTECH, RELIANCE, TCS)..."
                            value={symbolQuery}
                            onChange={handleTopSearchChange}
                            onFocus={() => searchSuggestions.length > 0 && setShowDropdown(true)}
                        />
                        {symbolQuery && (
                            <button
                                type="button"
                                className="charts-terminal__search-clear"
                                onClick={() => {
                                    setSymbolQuery('');
                                    setSearchSuggestions([]);
                                    setShowDropdown(false);
                                }}
                                aria-label="Clear search"
                            >
                                <X size={13} />
                            </button>
                        )}
                        {showDropdown && (
                            <div className="charts-terminal__search-dropdown">
                                {searching ? (
                                    <div className="charts-terminal__search-empty">Searching stocks...</div>
                                ) : searchSuggestions.length === 0 ? (
                                    <div className="charts-terminal__search-empty">No stocks matched</div>
                                ) : (
                                    searchSuggestions.map((s) => {
                                        const sym = cleanSym(s.symbol);
                                        return (
                                            <button
                                                key={s.symbol}
                                                type="button"
                                                className="charts-terminal__search-option"
                                                onClick={() => {
                                                    selectSymbol(sym, s.name || sym);
                                                    setSymbolQuery('');
                                                    setShowDropdown(false);
                                                }}
                                            >
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                                                    <StockLogo symbol={sym} size={22} />
                                                    <span className="charts-terminal__opt-name">{s.name || sym}</span>
                                                </div>
                                                <span className="charts-terminal__opt-sym">{sym}</span>
                                            </button>
                                        );
                                    })
                                )}
                            </div>
                        )}
                    </div>

                    <div className="charts-terminal__quick-indices hide-mobile">
                        {QUICK_INDICES.map(idx => (
                            <button
                                key={idx.symbol}
                                type="button"
                                className={`charts-terminal__idx-chip ${activeSymbol === idx.symbol ? 'active' : ''}`}
                                onClick={() => selectSymbol(idx.symbol, idx.name)}
                            >
                                {idx.symbol}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="charts-terminal__top-actions">
                    <button
                        type="button"
                        className="watchlist-research-btn"
                        onClick={() => navigate(`/analysis?symbol=${encodeURIComponent(activeSymbol)}`)}
                        title={`Full fundamental & technical research for ${activeSymbol}`}
                    >
                        <Microscope size={13} /> <span className="hide-mobile">Research</span>
                    </button>
                    <button
                        type="button"
                        className="watchlist-trade-btn"
                        onClick={() => navigate(`/trades/open?symbol=${encodeURIComponent(activeSymbol)}&from=charts`)}
                        title={`Open trade for ${activeSymbol}`}
                    >
                        <Rocket size={13} /> Trade
                    </button>
                    <button
                        type="button"
                        className="charts-terminal__panel-toggle"
                        onClick={() => setShowRightPanel(p => !p)}
                        title={showRightPanel ? 'Hide Right Panel' : 'Show Right Panel'}
                    >
                        {showRightPanel ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
                        <span className="hide-mobile">{showRightPanel ? 'Hide List' : 'Show List'}</span>
                    </button>
                </div>
            </header>

            {/* Main Split Workspace: Full TradingView Chart Left + Source Panel Right */}
            <div className={`charts-terminal__workspace ${!showRightPanel ? 'is-full-chart' : ''}`}>
                {/* Left / Main Chart Canvas */}
                <section className="charts-terminal__canvas">
                    <StockChart symbol={activeSymbol} height={chartHeight} />
                </section>

                {/* Right TradingView-style Source Sidebar */}
                {showRightPanel && (
                    <aside className="charts-terminal__right-panel" aria-label="Stocks sidebar">
                        {/* Source Switcher Tabs: Watchlist | Research | Trades | Portfolio | Paper */}
                        <div className="charts-terminal__source-tabs" role="tablist">
                            {SOURCE_TABS.map((tab) => {
                                const Icon = tab.icon;
                                const isActive = sourceTab === tab.id;
                                return (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        role="tab"
                                        aria-selected={isActive}
                                        className={`charts-terminal__source-tab ${isActive ? 'active' : ''}`}
                                        onClick={() => setSourceTab(tab.id)}
                                    >
                                        <Icon size={12} />
                                        <span>{tab.label}</span>
                                        <span className="charts-terminal__tab-count">{sourceCounts[tab.id]}</span>
                                    </button>
                                );
                            })}
                        </div>

                        {/* Secondary Filter Strip (Watchlist category dropdown + quick text filter + refresh) */}
                        <div className="charts-terminal__panel-controls">
                            {sourceTab === 'watchlist' && watchlistCategories.length > 0 && (
                                <select
                                    className="charts-terminal__cat-select"
                                    value={watchlistCatFilter}
                                    onChange={(e) => setWatchlistCatFilter(e.target.value)}
                                    aria-label="Filter watchlist"
                                >
                                    <option value="ALL">All Watchlists ({sourceCounts.watchlist})</option>
                                    {watchlistCategories.map(c => (
                                        <option key={c.id} value={c.name}>{c.name}</option>
                                    ))}
                                </select>
                            )}

                            <div className="charts-terminal__filter-box">
                                <Search size={12} />
                                <input
                                    type="text"
                                    placeholder={`Filter ${sourceTab}...`}
                                    value={listFilterQuery}
                                    onChange={(e) => setListFilterQuery(e.target.value)}
                                />
                                {listFilterQuery && (
                                    <button type="button" onClick={() => setListFilterQuery('')} aria-label="Clear filter">
                                        <X size={11} />
                                    </button>
                                )}
                            </div>

                            <button
                                type="button"
                                className="charts-terminal__refresh-btn"
                                onClick={() => refreshQuotes(true)}
                                disabled={quotesLoading}
                                title="Refresh quotes"
                            >
                                <RefreshCw size={12} className={quotesLoading ? 'ts-spin' : ''} />
                            </button>
                        </div>

                        {/* Column Headers (TradingView style: Symbol | Last | Chg | Chg%) */}
                        <div className="charts-terminal__list-head">
                            <span>Symbol</span>
                            <span>Last</span>
                            <span>Chg</span>
                            <span>Chg%</span>
                        </div>

                        {/* Stock Rows */}
                        <div className="charts-terminal__list-body">
                            {listsLoading ? (
                                <div className="charts-terminal__list-empty">Loading stocks...</div>
                            ) : currentSourceItems.length === 0 ? (
                                <div className="charts-terminal__list-empty">
                                    No stocks in <strong>{SOURCE_TABS.find(t => t.id === sourceTab)?.label}</strong> yet.
                                    {sourceTab === 'watchlist' && ' Add stocks in Watchlist or search above.'}
                                    {sourceTab === 'research' && ' Search any stock in Research to see it here.'}
                                </div>
                            ) : (
                                currentSourceItems.map((row) => {
                                    const q = quotesMap[row.symbol];
                                    const price = q?.price != null ? Number(q.price) : null;
                                    const chg = q?.change != null ? Number(q.change) : null;
                                    const pct = q?.percentChange != null ? Number(q.percentChange) : null;
                                    const isUp = (chg ?? pct ?? 0) >= 0;
                                    const isSelected = activeSymbol === row.symbol;

                                    return (
                                        <button
                                            key={row.key}
                                            type="button"
                                            className={`charts-terminal__row ${isSelected ? 'is-selected' : ''}`}
                                            onClick={() => selectSymbol(row.symbol, row.name)}
                                        >
                                            <div className="charts-terminal__row-sym">
                                                <StockLogo symbol={row.symbol} size={20} rounded="full" />
                                                <div style={{ minWidth: 0, textAlign: 'left' }}>
                                                    <div className="charts-terminal__row-ticker">{row.symbol}</div>
                                                    {row.tag && (
                                                        <div className={`charts-terminal__row-tag ${row.isOpen === true ? 'is-open' : ''}`}>
                                                            {row.tag}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                            <span className="charts-terminal__row-num">
                                                {price != null ? price.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—'}
                                            </span>
                                            <span className={`charts-terminal__row-num ${chg != null ? (isUp ? 'is-up' : 'is-down') : ''}`}>
                                                {chg != null ? `${isUp ? '+' : ''}${chg.toFixed(2)}` : '—'}
                                            </span>
                                            <span className={`charts-terminal__row-num ${pct != null ? (isUp ? 'is-up' : 'is-down') : ''}`}>
                                                {pct != null ? `${isUp ? '+' : ''}${pct.toFixed(2)}%` : '—'}
                                            </span>
                                        </button>
                                    );
                                })
                            )}
                        </div>

                        {/* Bottom Selected-Stock Inspector Card (TradingView bottom-right panel) */}
                        <div className="charts-terminal__inspector">
                            <div className="charts-terminal__inspector-head">
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', minWidth: 0 }}>
                                    <StockLogo symbol={activeSymbol} size={28} />
                                    <div style={{ minWidth: 0 }}>
                                        <div className="charts-terminal__inspector-sym">{activeSymbol}</div>
                                        <div className="charts-terminal__inspector-name">
                                            {activeStockName !== activeSymbol ? activeStockName : 'NSE / BSE Equity'}
                                        </div>
                                    </div>
                                </div>
                                <span className="charts-terminal__live-badge">
                                    <Sparkles size={10} /> Terminal
                                </span>
                            </div>

                            {activeQuote?.price != null && (
                                <div className="charts-terminal__inspector-price">
                                    <span className="charts-terminal__inspector-cmp">
                                        ₹{Number(activeQuote.price).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                    {activePct != null && (
                                        <span className={`charts-terminal__inspector-chg ${activeIsUp ? 'is-up' : 'is-down'}`}>
                                            {activeChg != null ? `${activeIsUp ? '+' : ''}${activeChg.toFixed(2)} ` : ''}
                                            ({activeIsUp ? '+' : ''}{activePct.toFixed(2)}%)
                                        </span>
                                    )}
                                </div>
                            )}

                            <div className="charts-terminal__inspector-actions">
                                <button
                                    type="button"
                                    className="charts-terminal__insp-btn"
                                    onClick={() => navigate(`/analysis?symbol=${encodeURIComponent(activeSymbol)}`)}
                                >
                                    <Microscope size={12} /> Full Research
                                </button>
                                <button
                                    type="button"
                                    className="charts-terminal__insp-btn is-gold"
                                    onClick={() => navigate(`/trades/open?symbol=${encodeURIComponent(activeSymbol)}&from=charts`)}
                                >
                                    <Rocket size={12} /> Open Trade
                                </button>
                            </div>
                        </div>
                    </aside>
                )}
            </div>
        </div>
    );
}
