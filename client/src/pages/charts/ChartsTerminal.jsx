import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
    Search, CandlestickChart, RefreshCw, PanelRightClose, PanelRightOpen,
    Microscope, Rocket, Bookmark, ScrollText, PieChart, Briefcase, X, Sparkles,
    Plus, Check
} from 'lucide-react';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import { fetchBatchPricesCached, startMarketAwarePolling } from '../../utils/priceClient';
import { readUserRecentResearch } from '../../utils/recentResearch';
import StockLogo from '../../components/common/StockLogo';
import StockChart from '../../components/common/StockChart';
import './ChartsTerminal.css';

const SOURCE_TABS = [
    { id: 'watchlist', label: 'Watchlist', icon: Bookmark },
    { id: 'trades', label: 'Active Trades', icon: ScrollText },
    { id: 'research', label: 'Research', icon: Microscope },
    { id: 'portfolio', label: 'Portfolio', icon: PieChart },
    { id: 'paper', label: 'Paper', icon: Briefcase },
];

const QUICK_INDICES = [
    { symbol: 'NIFTY 50', name: 'NIFTY 50 Index' },
    { symbol: 'SENSEX', name: 'BSE SENSEX' },
    { symbol: 'BANKNIFTY', name: 'NIFTY BANK' },
];

const FUNDAMENTALS_CACHE_TTL_MS = 15 * 60 * 1000;

function isIndexSymbol(sym) {
    const s = String(sym || '').trim().toUpperCase();
    if (!s) return true;
    if (QUICK_INDICES.some(i => i.symbol === s)) return true;
    return /^(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY|SENSEX|INDIA\s*VIX)/i.test(s);
}

function formatCompactPrice(val) {
    if (val == null || isNaN(Number(val))) return '—';
    const num = Number(val);
    return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: num >= 100 ? 0 : 2 })}`;
}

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

function formatTradeLabel(trade) {
    const raw = normalizeTradeType(trade?.mode || trade?.trade_type);
    if (raw === 'INTRADAY') return 'INTRADAY';
    if (raw === 'MTF') return 'MTF';
    if (raw === 'SWING') return 'SWING';
    return 'ACTIVE';
}

export default function ChartsTerminal() {
    const { user } = useAuth();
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
    const [watchPickerTarget, setWatchPickerTarget] = useState(null); // { symbol, name }
    const [addingWatchlistCat, setAddingWatchlistCat] = useState(false);
    const [newWlName, setNewWlName] = useState('');
    const [watchFeedback, setWatchFeedback] = useState('');
    const [activeFundamentals, setActiveFundamentals] = useState(null);
    const [fundamentalsLoading, setFundamentalsLoading] = useState(false);
    const searchWrapRef = useRef(null);
    const searchTimerRef = useRef(null);
    const autoPickedInitialRef = useRef(Boolean(searchParams.get('symbol')));
    const fundamentalsCacheRef = useRef(new Map());

    const [chartHeight, setChartHeight] = useState(() =>
        typeof window !== 'undefined'
            ? (window.innerWidth <= 768 ? 360 : Math.max(520, Math.min(720, window.innerHeight - 205)))
            : 580
    );

    useEffect(() => {
        const onResize = () => {
            setChartHeight(
                window.innerWidth <= 768 ? 360 : Math.max(520, Math.min(720, window.innerHeight - 205))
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
        const recentLocal = readUserRecentResearch(user?.id);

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

        // Separate Active Trades (OPEN) vs Long-Term Portfolio (OPEN)
        const realTradesSeen = new Set();
        const portSeen = new Set();
        const mappedTrades = [];
        const mappedPortfolio = [];

        for (const t of allTrades) {
            const sym = cleanSym(t.stock_name || t.symbol);
            if (!sym) continue;
            const status = String(t.status || 'OPEN').toUpperCase();
            if (status !== 'OPEN') continue;

            if (isInvestmentHolding(t)) {
                if (portSeen.has(sym)) continue;
                portSeen.add(sym);
                mappedPortfolio.push({
                    key: `port-${t.trade_id || sym}`,
                    symbol: sym,
                    name: t.company_name || t.stock_name || sym,
                    tag: 'HOLDING',
                    isOpen: true,
                });
            } else {
                if (realTradesSeen.has(sym)) continue;
                realTradesSeen.add(sym);
                mappedTrades.push({
                    key: `trd-${t.trade_id || sym}`,
                    symbol: sym,
                    name: t.company_name || t.stock_name || sym,
                    tag: formatTradeLabel(t),
                    isOpen: true,
                });
            }
        }
        setTradeRows(mappedTrades);
        setPortfolioRows(mappedPortfolio);

        // Active Paper Portfolio (OPEN positions)
        const paperSeen = new Set();
        const mappedPaper = [];
        for (const p of papers) {
            const sym = cleanSym(p.stock_name || p.symbol);
            if (!sym || paperSeen.has(sym)) continue;
            const status = String(p.status || 'OPEN').toUpperCase();
            if (status !== 'OPEN') continue;
            paperSeen.add(sym);
            mappedPaper.push({
                key: `pap-${p.trade_id || sym}`,
                symbol: sym,
                name: p.company_name || p.stock_name || sym,
                tag: 'PAPER',
                isOpen: true,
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
    }, [user?.id]);

    useEffect(() => {
        loadAllSources();
    }, [loadAllSources]);

    useEffect(() => {
        if (!watchFeedback) return undefined;
        const timer = setTimeout(() => setWatchFeedback(''), 3500);
        return () => clearTimeout(timer);
    }, [watchFeedback]);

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
        setWatchFeedback('');
        setSearchParams({ symbol: clean }, { replace: true });
    };

    const handleAddSymbolToWatchlist = async (categoryName, target = watchPickerTarget) => {
        if (!target?.symbol || !categoryName || addingWatchlistCat) return;
        setAddingWatchlistCat(true);
        setWatchFeedback('');
        try {
            const payloadSym = target.rawSymbol || `NSE:${cleanSym(target.symbol)}`;
            const { data } = await api.post('/watchlist', {
                symbol: payloadSym,
                name: target.name || cleanSym(target.symbol),
                category: categoryName,
            });
            if (data?.success) {
                setWatchFeedback(`Added ${cleanSym(target.symbol)} to ${categoryName}`);
                setWatchPickerTarget(null);
                await loadAllSources();
                window.dispatchEvent(new Event('watchlist-updated'));
            }
        } catch (err) {
            console.error('Failed to add stock to watchlist from Charts:', err);
        } finally {
            setAddingWatchlistCat(false);
        }
    };

    const handleCreateAndAddWatchlist = async (e) => {
        e.preventDefault();
        const trimmed = newWlName.trim();
        if (!trimmed || !watchPickerTarget || addingWatchlistCat) return;
        setAddingWatchlistCat(true);
        try {
            const { data } = await api.post('/watchlist/categories', { name: trimmed });
            if (data?.success) {
                setNewWlName('');
                await api.post('/watchlist', {
                    symbol: watchPickerTarget.rawSymbol || `NSE:${cleanSym(watchPickerTarget.symbol)}`,
                    name: watchPickerTarget.name || cleanSym(watchPickerTarget.symbol),
                    category: trimmed,
                });
                setWatchFeedback(`Added ${cleanSym(watchPickerTarget.symbol)} to ${trimmed}`);
                setWatchPickerTarget(null);
                await loadAllSources();
                window.dispatchEvent(new Event('watchlist-updated'));
            }
        } catch (err) {
            console.error('Create & add watchlist failed:', err);
        } finally {
            setAddingWatchlistCat(false);
        }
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

    // Fetch & cache lightweight stock fundamentals (Market Cap, P/E, Face Value, Sector, ROE, 52W Range)
    useEffect(() => {
        const sym = cleanSym(activeSymbol);
        if (!sym || isIndexSymbol(sym)) {
            setActiveFundamentals(null);
            setFundamentalsLoading(false);
            return;
        }

        const cached = fundamentalsCacheRef.current.get(sym);
        if (cached && Date.now() - cached.ts < FUNDAMENTALS_CACHE_TTL_MS) {
            setActiveFundamentals(cached.data);
            setFundamentalsLoading(false);
            return;
        }

        let ignore = false;
        setFundamentalsLoading(true);
        setActiveFundamentals(null);

        api.get(`/screener/${encodeURIComponent(sym)}?lite=1`)
            .then(({ data }) => {
                if (ignore) return;
                if (data?.success && data.data) {
                    fundamentalsCacheRef.current.set(sym, { data: data.data, ts: Date.now() });
                    setActiveFundamentals(data.data);
                    if (data.data.name) {
                        setActiveStockName(prev => (!prev || prev === sym ? data.data.name : prev));
                    }
                }
            })
            .catch(() => {
                if (!ignore) setActiveFundamentals(null);
            })
            .finally(() => {
                if (!ignore) setFundamentalsLoading(false);
            });

        return () => { ignore = true; };
    }, [activeSymbol]);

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
                                        const inWatch = watchlistRows.some(w => w.symbol === sym);
                                        return (
                                            <div key={s.symbol} className="charts-terminal__search-option-row">
                                                <button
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
                                                <button
                                                    type="button"
                                                    className={`charts-terminal__opt-watch-btn ${inWatch ? 'is-in' : ''}`}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setShowDropdown(false);
                                                        setWatchPickerTarget({
                                                            symbol: sym,
                                                            rawSymbol: s.symbol,
                                                            name: s.name || sym,
                                                        });
                                                    }}
                                                    title={inWatch ? 'Already in Watchlist (add to another list)' : `Add ${sym} to Watchlist`}
                                                >
                                                    {inWatch ? <Check size={12} /> : <Plus size={12} />}
                                                </button>
                                            </div>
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
                        className="watchlist-chart-btn"
                        onClick={() => setWatchPickerTarget({
                            symbol: activeSymbol,
                            rawSymbol: `NSE:${activeSymbol}`,
                            name: activeStockName || activeSymbol,
                        })}
                        title={`Add ${activeSymbol} to Watchlist`}
                    >
                        {watchlistRows.some(w => w.symbol === activeSymbol) ? <Check size={13} /> : <Plus size={13} />}
                        <span>Watchlist</span>
                    </button>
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
                                        <div
                                            className="charts-terminal__inspector-name"
                                            title={activeStockName !== activeSymbol ? activeStockName : activeFundamentals?.companyInfo?.name || activeSymbol}
                                        >
                                            {activeStockName !== activeSymbol
                                                ? activeStockName
                                                : (activeFundamentals?.companyInfo?.name || (isIndexSymbol(activeSymbol) ? 'Benchmark Index' : 'NSE / BSE Equity'))}
                                        </div>
                                    </div>
                                </div>
                                <div className="charts-terminal__inspector-badges">
                                    {activeFundamentals?.companyInfo?.fnoEnabled && (
                                        <span className="charts-terminal__fno-badge">F&amp;O</span>
                                    )}
                                    <span className="charts-terminal__live-badge">
                                        {isIndexSymbol(activeSymbol)
                                            ? 'Index'
                                            : (activeFundamentals?.companyInfo?.sector && activeFundamentals.companyInfo.sector !== 'Equity'
                                                ? activeFundamentals.companyInfo.sector
                                                : <><Sparkles size={10} /> Terminal</>)}
                                    </span>
                                </div>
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

                            {/* Stock Fundamentals Snapshot (Market Cap, P/E, Face Value, Sector, Book Value / ROE, 52W Range) */}
                            {!isIndexSymbol(activeSymbol) && (
                                fundamentalsLoading && !activeFundamentals ? (
                                    <div className="charts-terminal__fund-grid is-loading" aria-label="Loading stock details">
                                        {[1, 2, 3, 4, 5, 6].map(i => (
                                            <div key={i} className="charts-terminal__fund-cell">
                                                <span className="charts-terminal__fund-skel-k" />
                                                <span className="charts-terminal__fund-skel-v" />
                                            </div>
                                        ))}
                                    </div>
                                ) : activeFundamentals ? (
                                    <div className="charts-terminal__fund-grid">
                                        <div className="charts-terminal__fund-cell">
                                            <span className="charts-terminal__fund-k">Market Cap</span>
                                            <span className="charts-terminal__fund-v">
                                                {activeFundamentals.ratios?.['Market Cap'] || activeFundamentals.valuation?.marketCap || '—'}
                                            </span>
                                        </div>
                                        <div className="charts-terminal__fund-cell">
                                            <span className="charts-terminal__fund-k">
                                                P/E {activeFundamentals.valuation?.sectorPE != null ? `(Sec ${activeFundamentals.valuation.sectorPE})` : '(TTM)'}
                                            </span>
                                            <span className="charts-terminal__fund-v">
                                                {activeFundamentals.valuation?.stockPE != null
                                                    ? `${activeFundamentals.valuation.stockPE}x`
                                                    : (activeFundamentals.ratios?.['Stock P/E'] || '—')}
                                            </span>
                                        </div>
                                        <div className="charts-terminal__fund-cell">
                                            <span className="charts-terminal__fund-k">Face Value</span>
                                            <span className="charts-terminal__fund-v">
                                                {activeFundamentals.ratios?.['Face Value'] || '—'}
                                            </span>
                                        </div>
                                        <div className="charts-terminal__fund-cell">
                                            <span className="charts-terminal__fund-k">Book Value</span>
                                            <span className="charts-terminal__fund-v">
                                                {activeFundamentals.ratios?.['Book Value'] || '—'}
                                            </span>
                                        </div>
                                        <div className="charts-terminal__fund-cell">
                                            <span className="charts-terminal__fund-k">ROE / Div Yld</span>
                                            <span className="charts-terminal__fund-v">
                                                {activeFundamentals.ratios?.ROE && activeFundamentals.ratios.ROE !== '—'
                                                    ? `${activeFundamentals.ratios.ROE} / ${activeFundamentals.ratios?.['Dividend Yield'] || '0%'}`
                                                    : (activeFundamentals.ratios?.['Dividend Yield'] || '—')}
                                            </span>
                                        </div>
                                        <div className="charts-terminal__fund-cell">
                                            <span className="charts-terminal__fund-k">52W Low – High</span>
                                            <span className="charts-terminal__fund-v">
                                                {activeFundamentals.corporateEvents?.week52Low != null && activeFundamentals.corporateEvents?.week52High != null
                                                    ? `${formatCompactPrice(activeFundamentals.corporateEvents.week52Low)} – ${formatCompactPrice(activeFundamentals.corporateEvents.week52High)}`
                                                    : '—'}
                                            </span>
                                        </div>
                                        {activeFundamentals.companyInfo?.industry && activeFundamentals.companyInfo.industry !== '—' && (
                                            <div className="charts-terminal__fund-sector-row" title={`${activeFundamentals.companyInfo.sector} • ${activeFundamentals.companyInfo.industry}`}>
                                                <span>Sector</span>
                                                <strong>{activeFundamentals.companyInfo.industry}</strong>
                                            </div>
                                        )}
                                    </div>
                                ) : null
                            )}

                            <div className="charts-terminal__inspector-actions">
                                <button
                                    type="button"
                                    className="charts-terminal__insp-btn"
                                    onClick={() => setWatchPickerTarget({
                                        symbol: activeSymbol,
                                        rawSymbol: `NSE:${activeSymbol}`,
                                        name: activeStockName || activeSymbol,
                                    })}
                                >
                                    {watchlistRows.some(w => w.symbol === activeSymbol) ? <Check size={12} /> : <Plus size={12} />} Watchlist
                                </button>
                                <button
                                    type="button"
                                    className="charts-terminal__insp-btn"
                                    onClick={() => navigate(`/analysis?symbol=${encodeURIComponent(activeSymbol)}`)}
                                >
                                    <Microscope size={12} /> Research
                                </button>
                                <button
                                    type="button"
                                    className="charts-terminal__insp-btn is-gold"
                                    onClick={() => navigate(`/trades/open?symbol=${encodeURIComponent(activeSymbol)}&from=charts`)}
                                >
                                    <Rocket size={12} /> Trade
                                </button>
                            </div>
                        </div>
                    </aside>
                )}
            </div>

            {watchFeedback && (
                <div className="charts-terminal__toast">
                    <Check size={14} /> {watchFeedback}
                </div>
            )}

            {/* Quick Add to Watchlist Modal */}
            {watchPickerTarget && (
                <div className="modal-overlay" style={{ zIndex: 10055 }} onClick={() => !addingWatchlistCat && setWatchPickerTarget(null)}>
                    <div className="modal-content charts-terminal__wl-modal" onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                                <StockLogo symbol={watchPickerTarget.symbol} size={26} />
                                <div>
                                    <h4 style={{ margin: 0, fontSize: '0.96rem', color: 'var(--color-text)' }}>
                                        Add {watchPickerTarget.symbol} to Watchlist
                                    </h4>
                                    <span style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)' }}>
                                        {watchPickerTarget.name}
                                    </span>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setWatchPickerTarget(null)}
                                style={{ background: 'none', border: 'none', color: 'var(--color-text-dim)', cursor: 'pointer' }}
                            >
                                <X size={17} />
                            </button>
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', marginBottom: '0.95rem' }}>
                            {watchlistCategories.map(cat => {
                                const alreadyIn = watchlistRows.some(
                                    w => w.category === cat.name && w.symbol === cleanSym(watchPickerTarget.symbol)
                                );
                                return (
                                    <button
                                        key={cat.id}
                                        type="button"
                                        disabled={addingWatchlistCat}
                                        onClick={() => handleAddSymbolToWatchlist(cat.name)}
                                        className={`btn btn--small ${alreadyIn ? 'btn--primary' : 'btn--secondary'}`}
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                    >
                                        {alreadyIn ? <Check size={12} /> : <Plus size={12} />} {cat.name}
                                    </button>
                                );
                            })}
                        </div>

                        <form onSubmit={handleCreateAndAddWatchlist} style={{ display: 'flex', gap: '0.45rem', borderTop: '1px solid var(--color-border-soft)', paddingTop: '0.75rem' }}>
                            <input
                                type="text"
                                className="form-input"
                                placeholder="Or create new watchlist..."
                                value={newWlName}
                                onChange={(e) => setNewWlName(e.target.value)}
                                style={{ fontSize: '0.8rem', padding: '0.42rem 0.65rem' }}
                            />
                            <button
                                type="submit"
                                className="btn btn--primary btn--small"
                                disabled={!newWlName.trim() || addingWatchlistCat}
                            >
                                + Create
                            </button>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
