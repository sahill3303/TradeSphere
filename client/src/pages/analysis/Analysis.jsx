import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
    Search, Pin, AlertTriangle, Bot, Globe, BarChart2, Eye, LineChart,
    Building2, CheckCircle, XCircle, Calendar, Landmark, BookOpen, Lock,
    Edit2, Trash2, Plus, X, ArrowLeft, Clock, Sparkles, TrendingUp, PieChart,
    Briefcase, Bookmark, ExternalLink, Layers
} from 'lucide-react';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import StockLogo from '../../components/common/StockLogo';
import StockChart from '../../components/common/StockChart';
import BeginnerTechnicalReport from '../../components/analysis/BeginnerTechnicalReport';
import { fetchBatchPricesCached } from '../../utils/priceClient';
import {
    readUserRecentResearch,
    saveUserRecentResearch,
    clearUserRecentResearch,
} from '../../utils/recentResearch';

// ─── Small reusable components ────────────────────────────────────────────────

function isAvailable(val) {
    if (val === null || val === undefined) return false;
    const s = String(val).trim();
    if (!s || s === '—' || s === '-' || s === 'N/A' || s === '— / —' || s === 'null' || s === 'undefined') {
        return false;
    }
    return true;
}

function RatioCard({ label, value }) {
    if (!isAvailable(value)) return null;
    return (
        <div style={{
            background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)',
            borderRadius: 'var(--radius-md)', padding: '0.75rem 1rem',
        }}>
            <div style={{ fontSize: '0.68rem', color: 'var(--color-text-dim)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.3rem' }}>{label}</div>
            <div style={{ fontSize: '0.98rem', fontWeight: 700, color: 'var(--color-text)' }}>{value}</div>
        </div>
    );
}

function SectionCard({ title, action, children }) {
    return (
        <div className="card" style={{ padding: 'var(--space-lg)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-md)' }}>
                <h3 style={{ margin: 0, fontFamily: 'var(--font-heading)', fontSize: '0.95rem', fontWeight: 700, color: 'var(--color-text)' }}>{title}</h3>
                {action && <div>{action}</div>}
            </div>
            {children}
        </div>
    );
}

const SHAREHOLDING_COLORS = {
    promoter: '#d4af37',
    fii: '#38bdf8',
    dii: '#34d399',
    public: '#a78bfa',
    govt: '#fb923c',
};

function getHolderColor(label = '') {
    const l = label.toLowerCase();
    if (l.includes('promoter')) return SHAREHOLDING_COLORS.promoter;
    if (l.includes('fii')) return SHAREHOLDING_COLORS.fii;
    if (l.includes('dii')) return SHAREHOLDING_COLORS.dii;
    if (l.includes('gov')) return SHAREHOLDING_COLORS.govt;
    return SHAREHOLDING_COLORS.public;
}

// ─── Stock Analysis Tab ───────────────────────────────────────────────────────
function StockAnalysis() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const [symbol, setSymbol] = useState('');
    const [horizon] = useState('');
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [liveQuote, setLiveQuote] = useState(null);
    const [showChart, setShowChart] = useState(false);

    // Discovery / Landing state — Watchlist stocks grouped by watchlist category
    const [watchlistGroups, setWatchlistGroups] = useState([]);
    const [discoveryPrices, setDiscoveryPrices] = useState({});
    const [expandedCategories, setExpandedCategories] = useState({});
    const [recentSymbols, setRecentSymbols] = useState(() => readUserRecentResearch(user?.id));
    const lastUrlSymbolRef = useRef('');

    useEffect(() => {
        setRecentSymbols(readUserRecentResearch(user?.id));
    }, [user?.id]);

    // Autocomplete state
    const [suggestions, setSuggestions] = useState([]);
    const [isSearching, setIsSearching] = useState(false);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const searchTimeout = useRef(null);
    const inputRef = useRef(null);
    const suggestionsRef = useRef(null);

    // Report section sub-tabs & table toggles
    const [reportTab, setReportTab] = useState('overview'); // 'overview' | 'financials' | 'shareholding'
    const [chartSnapshot, setChartSnapshot] = useState({ timeframe: '1D', candles: [], loading: true });
    const [requestedTimeframe, setRequestedTimeframe] = useState(null);
    const [resultsView, setResultsView] = useState('quarterly');

    const handleChartSnapshot = useCallback((snap) => {
        setChartSnapshot(snap);
        if (snap?.timeframe) {
            setRequestedTimeframe(prev => (prev && prev !== snap.timeframe ? null : prev));
        }
    }, []);

    // Load user's Watchlist symbols grouped by watchlist category
    useEffect(() => {
        let active = true;
        api.get('/watchlist')
            .then((wlRes) => {
                if (!active) return;
                const rows = wlRes.data?.data || [];
                const groupMap = new Map();
                const allSyms = new Set();

                rows.forEach(w => {
                    if (!w?.symbol) return;
                    const clean = String(w.symbol).split(':').pop().trim().toUpperCase();
                    if (!clean || clean === 'NIFTY 50') return;
                    const catName = (w.category || 'Watchlist').trim();
                    if (!groupMap.has(catName)) {
                        groupMap.set(catName, []);
                    }
                    const groupItems = groupMap.get(catName);
                    if (!groupItems.some(item => item.symbol === clean)) {
                        groupItems.push({ symbol: clean, name: w.name || clean, category: catName });
                        allSyms.add(clean);
                    }
                });

                const groups = Array.from(groupMap.entries()).map(([name, items]) => ({ name, items }));
                setWatchlistGroups(groups);

                // Include recently searched stocks in discovery price fetch
                const recentAtLoad = readUserRecentResearch(user?.id);
                recentAtLoad.forEach((r) => {
                    if (r?.symbol) allSyms.add(String(r.symbol).toUpperCase());
                });

                if (allSyms.size > 0) {
                    fetchBatchPricesCached(Array.from(allSyms)).then((pMap) => {
                        if (active && pMap) setDiscoveryPrices(pMap);
                    });
                }
            })
            .catch(() => {
                const recentList = readUserRecentResearch(user?.id).map(r => r?.symbol).filter(Boolean);
                if (recentList.length > 0) {
                    fetchBatchPricesCached(recentList).then((pMap) => {
                        if (active && pMap) setDiscoveryPrices(pMap);
                    });
                }
            });

        return () => { active = false; };
    }, [user?.id]);

    // Close suggestions when clicking outside
    useEffect(() => {
        function handleClickOutside(e) {
            if (
                inputRef.current && !inputRef.current.contains(e.target) &&
                suggestionsRef.current && !suggestionsRef.current.contains(e.target)
            ) {
                setShowSuggestions(false);
            }
        }
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    function handleSymbolInput(e) {
        const value = e.target.value;
        setSymbol(value.toUpperCase());

        if (searchTimeout.current) clearTimeout(searchTimeout.current);

        if (value.trim().length < 2) {
            setSuggestions([]);
            setShowSuggestions(false);
            return;
        }

        searchTimeout.current = setTimeout(async () => {
            try {
                setIsSearching(true);
                const { data: res } = await api.get(`/watchlist/search?q=${encodeURIComponent(value.trim())}`);
                if (res.success && res.data.length > 0) {
                    setSuggestions(res.data);
                    setShowSuggestions(true);
                } else {
                    setSuggestions([]);
                    setShowSuggestions(false);
                }
            } catch (err) {
                console.error('Stock search failed', err);
            } finally {
                setIsSearching(false);
            }
        }, 350);
    }

    const saveRecentSymbol = useCallback((sym, name) => {
        const next = saveUserRecentResearch(user?.id, sym, name, 6);
        setRecentSymbols(next);
    }, [user?.id]);

    const runSearch = useCallback(async (targetSym) => {
        const s = String(targetSym || '').trim().toUpperCase();
        if (!s) return;
        setSymbol(s);
        setShowSuggestions(false);
        setLoading(true);
        setError('');
        setData(null);
        setLiveQuote(null);
        setShowChart(false);
        setChartSnapshot({ timeframe: '1D', candles: [], loading: false });
        setReportTab('overview');

        try {
            const params = horizon ? `?horizon=${encodeURIComponent(horizon)}` : '';
            const [screenerRes, priceMap] = await Promise.all([
                api.get(`/screener/${encodeURIComponent(s)}${params}`),
                fetchBatchPricesCached([s]).catch(() => ({})),
            ]);

            if (screenerRes.data.success) {
                const stockPayload = screenerRes.data.data;
                setData(stockPayload);
                saveRecentSymbol(stockPayload.symbol || s, stockPayload.name || stockPayload.resolvedName);
                const q = priceMap?.[s] || priceMap?.[stockPayload.symbol];
                if (q) setLiveQuote(q);
            } else {
                setError(screenerRes.data.message || 'Failed to fetch data.');
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Stock not found. Try selecting from the search suggestions (e.g. RELIANCE, HDFCBANK, BLUESTARCO).');
        } finally {
            setLoading(false);
        }
    }, [horizon, saveRecentSymbol]);

    function handleSelectSuggestion(s) {
        const cleanSymbol = (s.symbol ? s.symbol.replace(/^[A-Z]+:/, '') : '').toUpperCase();
        setSymbol(cleanSymbol);
        setSuggestions([]);
        setShowSuggestions(false);
        runSearch(cleanSymbol);
    }

    const triggerSearch = (sym) => {
        runSearch(sym || symbol);
    };

    const handleSearch = (e) => {
        e.preventDefault();
        triggerSearch();
    };

    // Auto-research when navigated with ?symbol=TICKER (e.g. from Watchlist)
    useEffect(() => {
        const urlSym = (searchParams.get('symbol') || '').trim().toUpperCase();
        if (urlSym && urlSym !== lastUrlSymbolRef.current) {
            lastUrlSymbolRef.current = urlSym;
            runSearch(urlSym);
        }
    }, [searchParams, runSearch]);

    const ai = data?.aiSummary;

    return (
        <div style={{ minWidth: 0, overflow: 'visible' }}>
            {/* Search Form */}
            <form
                onSubmit={handleSearch}
                style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr auto',
                    gap: 'var(--space-sm)',
                    marginBottom: 'var(--space-xl)',
                    alignItems: 'flex-end',
                    position: 'relative',
                    zIndex: 60,
                }}
                className="analysis-form-grid"
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', minWidth: 0, position: 'relative' }}>
                    <label style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                        Search Company or Stock Symbol
                    </label>
                    <div style={{ position: 'relative' }}>
                        <Search
                            size={16}
                            style={{
                                position: 'absolute',
                                left: '0.9rem',
                                top: '50%',
                                transform: 'translateY(-50%)',
                                color: 'var(--color-text-dim)',
                                pointerEvents: 'none',
                            }}
                        />
                        <input
                            ref={inputRef}
                            type="text"
                            value={symbol}
                            onChange={handleSymbolInput}
                            onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
                            placeholder="Search company name or NSE/BSE ticker (e.g. RELIANCE, HDFCBANK, TITAN)..."
                            autoComplete="off"
                            style={{
                                width: '100%',
                                boxSizing: 'border-box',
                                padding: '0.72rem 2.6rem 0.72rem 2.55rem',
                                background: 'var(--color-surface)',
                                border: '1px solid var(--color-border)',
                                borderRadius: 'var(--radius-md)',
                                color: 'var(--color-text)',
                                fontSize: '0.92rem',
                                outline: 'none',
                            }}
                        />
                        {isSearching && (
                            <div className="stock-search-spinner" style={{ top: '50%', right: '0.85rem', transform: 'translateY(-50%)' }} />
                        )}
                        {!isSearching && symbol && (
                            <button
                                type="button"
                                onClick={() => { setSymbol(''); setSuggestions([]); setShowSuggestions(false); }}
                                title="Clear search"
                                style={{
                                    position: 'absolute',
                                    right: '0.65rem',
                                    top: '50%',
                                    transform: 'translateY(-50%)',
                                    background: 'transparent',
                                    border: 'none',
                                    color: 'var(--color-text-dim)',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    padding: '4px',
                                }}
                            >
                                <X size={15} />
                            </button>
                        )}
                    </div>

                    {/* Suggestions Dropdown (Unclipped) */}
                    {showSuggestions && suggestions.length > 0 && (
                        <div
                            ref={suggestionsRef}
                            className="stock-suggestions-dropdown"
                            style={{ top: 'calc(100% + 6px)', zIndex: 500 }}
                        >
                            {suggestions.map((s, i) => (
                                <button
                                    key={i}
                                    type="button"
                                    className="stock-suggestion-item"
                                    onMouseDown={(e) => { e.preventDefault(); handleSelectSuggestion(s); }}
                                >
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                                        <StockLogo symbol={s.symbol} size={24} />
                                        <span className="stock-suggestion-name">{s.name}</span>
                                    </span>
                                    <span className="stock-suggestion-symbol">{s.symbol}</span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                <button
                    type="submit"
                    disabled={loading || !symbol.trim()}
                    style={{
                        padding: '0.72rem 1.5rem',
                        background: (loading || !symbol.trim()) ? 'var(--color-border)' : 'var(--color-gold)',
                        color: '#0B0B0D',
                        fontWeight: 700,
                        fontSize: '0.88rem',
                        border: 'none',
                        borderRadius: 'var(--radius-md)',
                        cursor: (loading || !symbol.trim()) ? 'not-allowed' : 'pointer',
                        transition: 'all 0.2s',
                        whiteSpace: 'nowrap',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                    }}
                >
                    <Search size={16} />
                    {loading ? 'Analysing…' : 'Analyse'}
                </button>
            </form>

            {error && (
                <div style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid var(--color-danger)', borderRadius: 'var(--radius-md)', padding: '0.9rem 1.2rem', color: 'var(--color-danger)', marginBottom: 'var(--space-lg)', fontSize: '0.88rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <AlertTriangle size={16} /> {error}
                </div>
            )}

            {/* Loading State */}
            {loading && (
                <div className="card" style={{ padding: 'var(--space-2xl)', textAlign: 'center' }}>
                    <div style={{ fontSize: '2.2rem', marginBottom: '0.85rem', animation: 'spin 2s linear infinite', display: 'inline-block' }}>⏳</div>
                    <h4 style={{ margin: '0 0 0.4rem 0', color: 'var(--color-text)' }}>Analysing {symbol}…</h4>
                    <p style={{ color: 'var(--color-text-dim)', margin: 0, fontSize: '0.86rem', lineHeight: 1.7 }}>
                        Loading price history, financial ratios, quarterly P&L, and shareholding data
                    </p>
                </div>
            )}

            {/* Empty / Discovery Landing State — Recently Researched + Watchlists (3-4 per category) */}
            {!data && !loading && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>
                    {recentSymbols.length > 0 && (
                        <div className="card" style={{ padding: 'var(--space-lg)', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.65rem' }}>
                                <span style={{ fontSize: '0.86rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text)', display: 'flex', alignItems: 'center', gap: '7px' }}>
                                    <Clock size={15} color="var(--color-gold)" /> Recently Searched
                                </span>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setRecentSymbols([]);
                                        clearUserRecentResearch(user?.id);
                                    }}
                                    style={{
                                        background: 'transparent',
                                        border: 'none',
                                        color: 'var(--color-text-dim)',
                                        fontSize: '0.73rem',
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        padding: '2px 6px',
                                    }}
                                >
                                    Clear History
                                </button>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))', gap: '0.75rem' }}>
                                {recentSymbols.slice(0, 6).map((st) => {
                                    const q = discoveryPrices[st.symbol];
                                    const pct = q?.percentChange != null ? Number(q.percentChange) : null;
                                    const isPos = (pct ?? 0) >= 0;
                                    return (
                                        <button
                                            key={`recent-${st.symbol}`}
                                            type="button"
                                            onClick={() => triggerSearch(st.symbol)}
                                            style={{
                                                textAlign: 'left',
                                                padding: '0.8rem',
                                                background: 'var(--color-surface-alt)',
                                                border: '1px solid var(--color-border)',
                                                borderRadius: '10px',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                gap: '0.6rem',
                                                transition: 'border-color 0.15s',
                                            }}
                                            onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'var(--color-gold)'; }}
                                            onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'var(--color-border)'; }}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
                                                <StockLogo symbol={st.symbol} size={30} />
                                                <div style={{ minWidth: 0 }}>
                                                    <div style={{ fontWeight: 700, fontSize: '0.86rem', color: 'var(--color-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        {st.symbol}
                                                    </div>
                                                    <div style={{ fontSize: '0.7rem', color: 'var(--color-text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        {st.name && st.name !== st.symbol ? st.name : 'Recent Search'}
                                                    </div>
                                                </div>
                                            </div>
                                            {q?.price && (
                                                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                                    <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--color-text)' }}>₹{Number(q.price).toLocaleString('en-IN')}</div>
                                                    {pct != null && (
                                                        <div style={{ fontSize: '0.69rem', fontWeight: 600, color: isPos ? '#10b981' : '#ef4444' }}>
                                                            {isPos ? '+' : ''}{pct.toFixed(2)}%
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    <div className="card" style={{ padding: 'var(--space-lg)', display: 'flex', flexDirection: 'column', gap: '1.35rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.75rem' }}>
                            <span style={{ fontSize: '0.88rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text)', display: 'flex', alignItems: 'center', gap: '7px' }}>
                                <Sparkles size={16} color="var(--color-gold)" /> Quick Research — Your Watchlists
                            </span>
                            <span style={{ fontSize: '0.76rem', color: 'var(--color-text-dim)' }}>Showing top stocks per list · click any stock to view chart, profits &amp; ratios</span>
                        </div>

                        {watchlistGroups.length === 0 ? (
                            <div style={{ padding: '1.25rem 1.15rem', background: 'var(--color-surface-alt)', borderRadius: '10px', border: '1px dashed var(--color-border)', fontSize: '0.86rem', color: 'var(--color-text-muted)', lineHeight: 1.55 }}>
                                You have no stocks in your Watchlist yet. Use the search box above (e.g. type <strong>Reliance</strong> or <strong>TCS</strong>) to research any company right away, or save stocks in <strong>Watchlist</strong> to see them grouped here.
                            </div>
                        ) : (
                            watchlistGroups.map((group) => {
                                const isCatExpanded = Boolean(expandedCategories[group.name]);
                                const visibleItems = isCatExpanded ? group.items : group.items.slice(0, 4);
                                const hasMore = group.items.length > 4;
                                return (
                                    <div key={group.name}>
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem', gap: '0.5rem' }}>
                                            <div style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#0ea5e9', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <Bookmark size={14} /> {group.name} ({group.items.length})
                                            </div>
                                            {hasMore && (
                                                <button
                                                    type="button"
                                                    onClick={() => setExpandedCategories(prev => ({ ...prev, [group.name]: !prev[group.name] }))}
                                                    style={{
                                                        background: 'transparent',
                                                        border: '1px solid var(--color-border)',
                                                        borderRadius: '999px',
                                                        padding: '2px 10px',
                                                        fontSize: '0.71rem',
                                                        fontWeight: 600,
                                                        color: 'var(--color-text-dim)',
                                                        cursor: 'pointer',
                                                    }}
                                                >
                                                    {isCatExpanded ? 'Show less' : `View all ${group.items.length}`}
                                                </button>
                                            )}
                                        </div>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))', gap: '0.75rem' }}>
                                            {visibleItems.map((st) => {
                                                const q = discoveryPrices[st.symbol];
                                                const pct = q?.percentChange != null ? Number(q.percentChange) : null;
                                                const isPos = (pct ?? 0) >= 0;
                                                return (
                                                    <button
                                                        key={`wl-${group.name}-${st.symbol}`}
                                                        type="button"
                                                        onClick={() => triggerSearch(st.symbol)}
                                                        style={{
                                                            textAlign: 'left',
                                                            padding: '0.85rem',
                                                            background: 'var(--color-surface-alt)',
                                                            border: '1px solid var(--color-border)',
                                                            borderRadius: '10px',
                                                            cursor: 'pointer',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'space-between',
                                                            gap: '0.6rem',
                                                            transition: 'border-color 0.15s',
                                                        }}
                                                        onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#0ea5e9'; }}
                                                        onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'var(--color-border)'; }}
                                                    >
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
                                                            <StockLogo symbol={st.symbol} size={32} />
                                                            <div style={{ minWidth: 0 }}>
                                                                <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--color-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                    {st.symbol}
                                                                </div>
                                                                <div style={{ fontSize: '0.7rem', color: 'var(--color-text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                    {st.name !== st.symbol ? st.name : group.name}
                                                                </div>
                                                            </div>
                                                        </div>
                                                        {q?.price && (
                                                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                                                <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--color-text)' }}>₹{Number(q.price).toLocaleString('en-IN')}</div>
                                                                {pct != null && (
                                                                    <div style={{ fontSize: '0.7rem', fontWeight: 600, color: isPos ? '#10b981' : '#ef4444' }}>
                                                                        {isPos ? '+' : ''}{pct.toFixed(2)}%
                                                                    </div>
                                                                )}
                                                            </div>
                                                        )}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            )}

            {/* Loaded Institutional Stock Report */}
            {data && !loading && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>

                    {/* Clear, Prominent Back Bar */}
                    <div>
                        <button
                            type="button"
                            onClick={() => {
                                setData(null);
                                setSymbol('');
                                setLiveQuote(null);
                                lastUrlSymbolRef.current = '';
                                if (searchParams.has('symbol')) setSearchParams({});
                            }}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '7px',
                                padding: '0.52rem 1.05rem',
                                borderRadius: '8px',
                                border: '1px solid rgba(212, 175, 55, 0.5)',
                                background: 'rgba(212, 175, 55, 0.14)',
                                color: 'var(--color-gold)',
                                fontSize: '0.84rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                                transition: 'all 0.15s',
                            }}
                        >
                            <ArrowLeft size={16} /> Back to Research
                        </button>
                    </div>

                    {/* Hero Header Card */}
                    <div className="card" style={{ padding: 'var(--space-lg)', position: 'relative', overflow: 'hidden' }}>
                        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, background: 'linear-gradient(90deg, var(--color-gold), transparent)' }} />
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.95rem', flexWrap: 'wrap' }}>
                                <StockLogo symbol={data.symbol || symbol} size={48} />
                                <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                        <h2 style={{ margin: 0, fontFamily: 'var(--font-heading)', fontSize: '1.4rem', color: 'var(--color-text)' }}>
                                            {data.name || data.resolvedName}
                                        </h2>
                                        <span className="stock-suggestion-symbol">{data.symbol}</span>
                                        {data.companyInfo?.fnoEnabled && (
                                            <span style={{ fontSize: '0.68rem', fontWeight: 700, padding: '2px 7px', borderRadius: '5px', background: 'rgba(56, 189, 248, 0.14)', color: '#38bdf8', border: '1px solid rgba(56, 189, 248, 0.3)' }}>
                                                F&O
                                            </span>
                                        )}
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', flexWrap: 'wrap', marginTop: '0.35rem', fontSize: '0.78rem', color: 'var(--color-text-dim)' }}>
                                        {data.companyInfo?.sector && (
                                            <span style={{ color: 'var(--color-text)', fontWeight: 600 }}>
                                                Sector: {data.companyInfo.sector}
                                            </span>
                                        )}
                                        {data.companyInfo?.industry && data.companyInfo.industry !== data.companyInfo.sector && (
                                            <>
                                                <span>•</span>
                                                <span>{data.companyInfo.industry}</span>
                                            </>
                                        )}
                                        {data.companyInfo?.isin && data.companyInfo.isin !== '—' && (
                                            <>
                                                <span>•</span>
                                                <span>ISIN: {data.companyInfo.isin}</span>
                                            </>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* Live / Current Price Pill */}
                            {(liveQuote?.price || data.valuation?.cmp != null) && (() => {
                                const displayCmp = liveQuote?.price != null ? Number(liveQuote.price) : Number(data.valuation.cmp);
                                const chg = liveQuote?.change != null ? Number(liveQuote.change) : data.valuation?.change;
                                const pct = liveQuote?.percentChange != null ? Number(liveQuote.percentChange) : data.valuation?.percentChange;
                                return (
                                    <div style={{ textAlign: 'right' }}>
                                        <div style={{ fontSize: '1.5rem', fontWeight: 800, color: 'var(--color-text)', lineHeight: 1.1 }}>
                                            ₹{displayCmp.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                        </div>
                                        {pct != null && (
                                            <span style={{ fontSize: '0.8rem', fontWeight: 700, color: (chg ?? pct) >= 0 ? '#10b981' : '#ef4444' }}>
                                                {(chg ?? pct) >= 0 ? '▲ +' : '▼ -'}
                                                {chg != null ? `₹${Math.abs(chg).toFixed(2)} (` : ''}
                                                {Math.abs(pct).toFixed(2)}%
                                                {chg != null ? ')' : ''} today
                                            </span>
                                        )}
                                    </div>
                                );
                            })()}
                        </div>
                    </div>

                    {/* Institutional Headline Metrics Strip (only displays available metrics) */}
                    {(() => {
                        const stripItems = [
                            { label: 'Market Cap', value: data.ratios?.['Market Cap'] },
                            {
                                label: 'Stock P/E vs Sector',
                                value: data.valuation?.stockPE != null
                                    ? `${data.valuation.stockPE}x${data.valuation?.sectorPE != null ? ` / ${data.valuation.sectorPE}x` : ''}`
                                    : data.ratios?.['Stock P/E'],
                            },
                            {
                                label: 'EBITDA & Margin',
                                value: data.valuation?.ebitda
                                    ? `${data.valuation.ebitda}${data.valuation?.ebitdaMarginPct != null ? ` (${data.valuation.ebitdaMarginPct}%)` : ''}`
                                    : data.ratios?.['EBITDA'],
                            },
                            { label: 'Sales Growth', value: data.ratios?.['Sales Growth'] },
                            { label: 'Face Value', value: data.ratios?.['Face Value'] },
                            { label: 'ROE', value: data.ratios?.['ROE'] },
                        ].filter(item => isAvailable(item.value));

                        if (stripItems.length === 0) return null;
                        return (
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem' }}>
                                {stripItems.map(item => (
                                    <RatioCard key={item.label} label={item.label} value={item.value} />
                                ))}
                            </div>
                        );
                    })()}

                    {/* Interactive Price & Volume Chart — hidden by default until user asks */}
                    {!showChart ? (
                        <div
                            className="card"
                            style={{
                                padding: '1rem 1.25rem',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                flexWrap: 'wrap',
                                gap: '0.85rem',
                                borderRadius: '14px',
                                border: '1px dashed var(--color-border)',
                                background: 'var(--color-surface-alt)',
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
                                <div style={{
                                    width: 38,
                                    height: 38,
                                    borderRadius: '10px',
                                    background: 'var(--color-gold-soft)',
                                    color: 'var(--color-gold)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    flexShrink: 0,
                                }}>
                                    <LineChart size={18} />
                                </div>
                                <div>
                                    <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--color-text)' }}>
                                        Interactive Chart &amp; Technical Report
                                    </div>
                                    <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>
                                        Hidden by default so fundamentals stay clean. Would you like to show the chart for {data.symbol || symbol}?
                                    </div>
                                </div>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setChartSnapshot(prev => ({ ...prev, loading: true }));
                                        setShowChart(true);
                                    }}
                                    className="btn btn--primary btn--sm"
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700 }}
                                >
                                    <LineChart size={14} /> Show Chart
                                </button>
                                <button
                                    type="button"
                                    onClick={() => navigate(`/charts?symbol=${encodeURIComponent(data.symbol || symbol)}`)}
                                    className="btn btn--outline btn--sm"
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.78rem' }}
                                >
                                    <ExternalLink size={13} /> Open Terminal
                                </button>
                            </div>
                        </div>
                    ) : (
                        <>
                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginBottom: '-0.35rem' }}>
                                <button
                                    type="button"
                                    onClick={() => setShowChart(false)}
                                    className="btn btn--outline btn--sm"
                                    style={{ fontSize: '0.76rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                                >
                                    <X size={13} /> Hide Chart
                                </button>
                                <button
                                    type="button"
                                    onClick={() => navigate(`/charts?symbol=${encodeURIComponent(data.symbol || symbol)}`)}
                                    className="btn btn--outline btn--sm"
                                    style={{ fontSize: '0.76rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                                >
                                    <ExternalLink size={13} /> Open Terminal
                                </button>
                            </div>

                            <StockChart
                                symbol={data.symbol || symbol}
                                height={470}
                                requestedTimeframe={requestedTimeframe}
                                onChartSnapshot={handleChartSnapshot}
                            />

                            {/* Custom Beginner Technical Report synced with Chart Timeframe */}
                            <BeginnerTechnicalReport
                                symbol={data.symbol || symbol}
                                timeframe={chartSnapshot.timeframe || '1D'}
                                candles={chartSnapshot.candles || []}
                                loading={Boolean(chartSnapshot.loading)}
                                onSelectTimeframe={(tf) => setRequestedTimeframe(tf)}
                            />
                        </>
                    )}

                    {/* Clean Institutional Report Section Tabs */}
                    <div style={{
                        display: 'flex',
                        gap: '0.5rem',
                        flexWrap: 'wrap',
                        borderBottom: '1px solid var(--color-border)',
                        paddingBottom: '0.65rem',
                    }}>
                        {[
                            { id: 'overview', label: 'Overview & Company Info' },
                            { id: 'financials', label: 'Quarterly & Yearly P&L' },
                            { id: 'sector', label: 'Sector & Peers' },
                            { id: 'shareholding', label: 'Shareholding, Dividends & Dates' },
                        ].map(tab => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setReportTab(tab.id)}
                                style={{
                                    padding: '0.48rem 1.05rem',
                                    borderRadius: '8px',
                                    border: reportTab === tab.id ? '1px solid var(--color-gold)' : '1px solid var(--color-border)',
                                    background: reportTab === tab.id ? 'rgba(212, 175, 55, 0.14)' : 'var(--color-surface-alt)',
                                    color: reportTab === tab.id ? 'var(--color-gold)' : 'var(--color-text-dim)',
                                    fontWeight: reportTab === tab.id ? 700 : 500,
                                    fontSize: '0.82rem',
                                    cursor: 'pointer',
                                    transition: 'all 0.15s',
                                }}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {/* TAB 1: OVERVIEW & KEY RATIOS */}
                    {reportTab === 'overview' && (
                        <>
                            {/* Key Ratios (only available ratios shown) */}
                            {(() => {
                                const availableRatios = Object.entries(data.ratios || {})
                                    .filter(([k, v]) => !k.toLowerCase().includes('promoter') && isAvailable(v));
                                if (availableRatios.length === 0) return null;
                                return (
                                    <SectionCard title={<span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><LineChart size={18} /> Key Financial Ratios</span>}>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 'var(--space-sm)' }}>
                                            {availableRatios.map(([k, v]) => (
                                                <RatioCard key={k} label={k} value={v} />
                                            ))}
                                        </div>
                                    </SectionCard>
                                );
                            })()}

                            {/* AI Factual Summary */}
                            {ai && (
                                <SectionCard title={<span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Bot size={18} color="var(--color-gold)" /> TradeSphere AI — Factual Summary</span>}>
                                    <p style={{ margin: '0 0 var(--space-md) 0', color: 'var(--color-text)', lineHeight: 1.75, fontSize: '0.9rem', background: 'var(--color-surface-alt)', padding: '1rem', borderRadius: 'var(--radius-md)', borderLeft: '3px solid var(--color-gold)', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                                        {ai.summary}
                                    </p>

                                    {ai.futurePotential && (
                                        <div style={{ background: 'rgba(55, 125, 212, 0.06)', border: '1px solid #377DD4', borderRadius: 'var(--radius-md)', padding: '0.9rem 1rem', marginBottom: 'var(--space-md)', fontSize: '0.85rem', color: 'var(--color-text)' }}>
                                            <div style={{ fontSize: '0.72rem', color: '#377DD4', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.4rem' }}><Globe size={12} style={{display:'inline', marginRight:'4px'}}/> Global Context & Future Potential</div>
                                            {ai.futurePotential}
                                        </div>
                                    )}

                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 'var(--space-md)', minWidth: 0 }}>
                                        {ai.keyMetrics && ai.keyMetrics.length > 0 && (
                                            <div style={{ minWidth: 0 }}>
                                                <div style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.5rem' }}><BarChart2 size={12} style={{display:'inline', marginRight:'4px'}}/> Key Metrics Context</div>
                                                {ai.keyMetrics.slice(0, 4).map((m, i) => (
                                                    <div key={i} style={{ marginBottom: '0.5rem', fontSize: '0.82rem', minWidth: 0 }}>
                                                        <span style={{ color: 'var(--color-gold)', fontWeight: 600, display: 'block', wordBreak: 'break-word' }}>{m.label}: {m.value}</span>
                                                        <span style={{ color: 'var(--color-text-dim)', display: 'block', paddingLeft: '0.8rem', borderLeft: '2px solid var(--color-border)', wordBreak: 'break-word' }}>{m.context}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                        {ai.watchPoints && ai.watchPoints.length > 0 && (
                                            <div style={{ minWidth: 0 }}>
                                                <div style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.5rem' }}><Eye size={12} style={{display:'inline', marginRight:'4px'}}/> Watch Points</div>
                                                {ai.watchPoints.map((p, i) => (
                                                    <div key={i} style={{ fontSize: '0.82rem', color: 'var(--color-text)', marginBottom: '0.4rem', display: 'flex', gap: '0.5rem', alignItems: 'flex-start', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                                                        <span style={{ color: 'var(--color-gold)', marginTop: '1px', flexShrink: 0 }}>›</span> {p}
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                    <div style={{ marginTop: 'var(--space-sm)', fontSize: '0.68rem', color: 'var(--color-text-muted)', fontStyle: 'italic' }}>
                                        <AlertTriangle size={14} style={{display:'inline', marginRight:'4px'}}/> TradeSphere AI provides factual data context only. This is not investment advice.
                                    </div>
                                </SectionCard>
                            )}

                            {/* About & Detailed Company Profile */}
                            {(() => {
                                const exchangeCodes = [data.companyInfo?.nseCode, data.companyInfo?.bseCode].filter(isAvailable).join(' / ');
                                const profileCards = [
                                    { label: 'Sector', value: data.companyInfo?.sector },
                                    { label: 'Industry', value: data.companyInfo?.industry },
                                    { label: 'CEO / MD', value: isAvailable(data.companyInfo?.ceo) ? data.companyInfo.ceo : data.companyInfo?.managingDirector },
                                    { label: 'Founded', value: data.companyInfo?.foundedYear },
                                    { label: 'NSE / BSE', value: exchangeCodes },
                                    { label: 'ISIN', value: data.companyInfo?.isin },
                                    { label: 'Employees', value: data.companyInfo?.employees },
                                    { label: 'Headquarters', value: data.companyInfo?.headquarters },
                                ].filter(c => isAvailable(c.value));

                                if (profileCards.length === 0 && !data.about && !data.companyInfo?.website) return null;

                                return (
                                    <SectionCard title={<span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Building2 size={18} /> About & Company Profile</span>}>
                                        {profileCards.length > 0 && (
                                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(155px, 100%), 1fr))', gap: '0.75rem', marginBottom: data.about ? '1rem' : 0 }}>
                                                {profileCards.map(c => (
                                                    <RatioCard key={c.label} label={c.label} value={c.value} />
                                                ))}
                                            </div>
                                        )}
                                        {data.about && (
                                            <p style={{ margin: 0, fontSize: '0.87rem', lineHeight: 1.75, color: 'var(--color-text-dim)', wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                                                {data.about}
                                            </p>
                                        )}
                                        {data.companyInfo?.website && (
                                            <div style={{ marginTop: '0.85rem' }}>
                                                <a
                                                    href={data.companyInfo.website}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.8rem', color: 'var(--color-gold)', textDecoration: 'none', fontWeight: 600 }}
                                                >
                                                    Official Company Website <ExternalLink size={13} />
                                                </a>
                                            </div>
                                        )}
                                    </SectionCard>
                                );
                            })()}

                            {/* Pros & Cons (only show blocks with actual points) */}
                            {(data.pros?.length > 0 || data.cons?.length > 0) && (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 'var(--space-md)' }}>
                                    {data.pros?.length > 0 && (
                                        <SectionCard title={<span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><CheckCircle size={18} color="#10b981" /> Key Strengths (Pros)</span>}>
                                            {data.pros.map((p, i) => (
                                                <div key={i} style={{ fontSize: '0.83rem', color: 'var(--color-text)', marginBottom: '0.5rem', display: 'flex', gap: '0.5rem', paddingBottom: '0.4rem', borderBottom: i < data.pros.length - 1 ? '1px solid var(--color-border)' : 'none' }}>
                                                    <span style={{ color: 'var(--color-success)', fontWeight: 700, flexShrink: 0 }}>+</span> {p}
                                                </div>
                                            ))}
                                        </SectionCard>
                                    )}
                                    {data.cons?.length > 0 && (
                                        <SectionCard title={<span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><AlertTriangle size={18} color="#ef4444" /> Risks & Watch-outs (Cons)</span>}>
                                            {data.cons.map((c, i) => (
                                                <div key={i} style={{ fontSize: '0.83rem', color: 'var(--color-text)', marginBottom: '0.5rem', display: 'flex', gap: '0.5rem', paddingBottom: '0.4rem', borderBottom: i < data.cons.length - 1 ? '1px solid var(--color-border)' : 'none' }}>
                                                    <span style={{ color: 'var(--color-danger)', fontWeight: 700, flexShrink: 0 }}>–</span> {c}
                                                </div>
                                            ))}
                                        </SectionCard>
                                    )}
                                </div>
                            )}
                        </>
                    )}

                    {/* TAB 2: QUARTERLY & YEARLY FINANCIALS */}
                    {reportTab === 'financials' && (data.quarterly?.rows?.length > 0 || data.annual?.rows?.length > 0) && (() => {
                        const resultsData = resultsView === 'quarterly' ? data.quarterly : data.annual;
                        const visibleRows = (resultsData?.rows || []).filter(row => row.slice(1).some(isAvailable));
                        const headers = resultsData?.headers || [];
                        const latestPeriodHeader = headers.length > 1 ? headers[headers.length - 1] : '';
                        const findLatestRowVal = (matchStr) => {
                            const found = visibleRows.find(r => String(r[0] || '').toLowerCase().includes(matchStr));
                            return found && found.length > 1 ? found[found.length - 1] : null;
                        };
                        const s = resultsData?.summary || {
                            period: latestPeriodHeader,
                            salesCr: findLatestRowVal('sales / revenue'),
                            salesGrowthPct: resultsData?.latestGrowthPct ?? null,
                            ebitdaCr: findLatestRowVal('ebitda'),
                            ebitdaMarginPct: resultsData?.latestEbitdaMarginPct ?? null,
                            patCr: findLatestRowVal('net profit (pat)'),
                            patMarginPct: resultsData?.latestPatMarginPct ?? null,
                            patGrowthPct: resultsData?.latestPatGrowthPct ?? null,
                        };
                        const periodModeTag = resultsView === 'quarterly' ? 'QoQ' : 'YoY';
                        const hasSnapshot = isAvailable(s?.salesCr) || isAvailable(s?.ebitdaCr) || isAvailable(s?.patCr);

                        return (
                            <SectionCard
                                title={<span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Calendar size={18} /> {resultsView === 'quarterly' ? 'Quarterly' : 'Yearly'} P&amp;L Comparison (₹ Cr)</span>}
                                action={
                                    <div style={{ display: 'flex', gap: '4px', background: 'var(--color-surface)', padding: '2px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--color-border)' }}>
                                        <button onClick={() => setResultsView('quarterly')} style={{ background: resultsView === 'quarterly' ? 'var(--color-surface-alt)' : 'transparent', color: resultsView === 'quarterly' ? 'var(--color-text)' : 'var(--color-text-dim)', border: 'none', padding: '4px 10px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer' }}>Quarterly</button>
                                        <button onClick={() => setResultsView('yearly')} style={{ background: resultsView === 'yearly' ? 'var(--color-surface-alt)' : 'transparent', color: resultsView === 'yearly' ? 'var(--color-text)' : 'var(--color-text-dim)', border: 'none', padding: '4px 10px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer' }}>Yearly</button>
                                    </div>
                                }
                            >
                                {hasSnapshot && (
                                    <div style={{
                                        display: 'grid',
                                        gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                                        gap: '0.65rem',
                                        marginBottom: '1rem',
                                    }}>
                                        <div style={{ background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '0.65rem 0.85rem' }}>
                                            <div style={{ fontSize: '0.66rem', color: 'var(--color-text-dim)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.22rem' }}>
                                                Sales {s?.period ? `(${s.period})` : ''}
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.45rem', flexWrap: 'wrap' }}>
                                                <span style={{ fontSize: '0.96rem', fontWeight: 800, color: 'var(--color-text)' }}>
                                                    {isAvailable(s?.salesCr) ? `₹${s.salesCr} Cr` : '—'}
                                                </span>
                                                {s?.salesGrowthPct != null && (
                                                    <span style={{
                                                        fontSize: '0.7rem',
                                                        fontWeight: 700,
                                                        padding: '1px 6px',
                                                        borderRadius: '999px',
                                                        background: s.salesGrowthPct >= 0 ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
                                                        color: s.salesGrowthPct >= 0 ? '#34d399' : '#f87171',
                                                    }}>
                                                        {s.salesGrowthPct >= 0 ? '+' : ''}{Number(s.salesGrowthPct).toFixed(1)}% {periodModeTag}
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        <div style={{ background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '0.65rem 0.85rem' }}>
                                            <div style={{ fontSize: '0.66rem', color: 'var(--color-text-dim)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.22rem' }}>
                                                EBITDA &amp; Margin
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.45rem', flexWrap: 'wrap' }}>
                                                <span style={{ fontSize: '0.96rem', fontWeight: 800, color: 'var(--color-text)' }}>
                                                    {isAvailable(s?.ebitdaCr) ? `₹${s.ebitdaCr} Cr` : '—'}
                                                </span>
                                                {s?.ebitdaMarginPct != null && (
                                                    <span style={{
                                                        fontSize: '0.7rem',
                                                        fontWeight: 700,
                                                        padding: '1px 6px',
                                                        borderRadius: '999px',
                                                        background: 'rgba(56, 189, 248, 0.14)',
                                                        color: '#38bdf8',
                                                    }}>
                                                        {Number(s.ebitdaMarginPct).toFixed(1)}% Margin
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        <div style={{ background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)', padding: '0.65rem 0.85rem' }}>
                                            <div style={{ fontSize: '0.66rem', color: 'var(--color-text-dim)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.22rem' }}>
                                                PAT &amp; Net Margin
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.45rem', flexWrap: 'wrap' }}>
                                                <span style={{ fontSize: '0.96rem', fontWeight: 800, color: 'var(--color-text)' }}>
                                                    {isAvailable(s?.patCr) ? `₹${s.patCr} Cr` : '—'}
                                                </span>
                                                {s?.patMarginPct != null && (
                                                    <span style={{
                                                        fontSize: '0.7rem',
                                                        fontWeight: 700,
                                                        padding: '1px 6px',
                                                        borderRadius: '999px',
                                                        background: 'rgba(56, 189, 248, 0.14)',
                                                        color: '#38bdf8',
                                                    }}>
                                                        {Number(s.patMarginPct).toFixed(1)}%
                                                    </span>
                                                )}
                                                {s?.patGrowthPct != null && (
                                                    <span style={{
                                                        fontSize: '0.7rem',
                                                        fontWeight: 700,
                                                        padding: '1px 6px',
                                                        borderRadius: '999px',
                                                        background: s.patGrowthPct >= 0 ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
                                                        color: s.patGrowthPct >= 0 ? '#34d399' : '#f87171',
                                                    }}>
                                                        {s.patGrowthPct >= 0 ? '+' : ''}{Number(s.patGrowthPct).toFixed(1)}% {periodModeTag}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                )}

                                <div className="table-container">
                                    <table className="data-table">
                                        <thead>
                                            <tr>
                                                {headers.map((h, i) => (
                                                    <th
                                                        key={i}
                                                        style={{
                                                            textAlign: i === 0 ? 'left' : 'right',
                                                            ...(i === 0 ? { position: 'sticky', left: 0, zIndex: 2, background: 'var(--color-surface)' } : {}),
                                                            ...(i === headers.length - 1 && headers.length > 1 ? { color: 'var(--color-gold)' } : {}),
                                                        }}
                                                    >
                                                        {h}
                                                    </th>
                                                ))}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {visibleRows.map((row, i) => {
                                                const labelLower = String(row[0] || '').toLowerCase();
                                                const isGrowthRow = labelLower.includes('growth');
                                                const isMarginRow = labelLower.includes('margin');
                                                const isKeyRow = labelLower.includes('ebitda') || labelLower.includes('sales') || labelLower.includes('net profit') || labelLower.includes('operating profit');
                                                const isSubRow = isGrowthRow || isMarginRow;
                                                return (
                                                    <tr key={i} style={isSubRow ? { background: 'rgba(255,255,255,0.018)' } : undefined}>
                                                        {row.map((cell, j) => {
                                                            let cellColor = j === 0
                                                                ? (isSubRow ? 'var(--color-text-dim)' : 'var(--color-text)')
                                                                : 'var(--color-text)';
                                                            if (j > 0 && isGrowthRow && cell !== '—') {
                                                                cellColor = String(cell).startsWith('-') ? '#f87171' : '#4ade80';
                                                            } else if (j > 0 && isMarginRow && cell !== '—') {
                                                                cellColor = '#38bdf8';
                                                            } else if (j > 0 && !isKeyRow && !isSubRow) {
                                                                cellColor = 'var(--color-text-dim)';
                                                            }
                                                            return (
                                                                <td
                                                                    key={j}
                                                                    style={{
                                                                        textAlign: j === 0 ? 'left' : 'right',
                                                                        fontVariantNumeric: j > 0 ? 'tabular-nums' : undefined,
                                                                        fontWeight: j === 0 ? (isKeyRow && !isSubRow ? 700 : 600) : (isKeyRow || isSubRow ? 600 : 400),
                                                                        fontSize: isSubRow ? '0.8rem' : undefined,
                                                                        color: cellColor,
                                                                        ...(j === 0 ? {
                                                                            position: 'sticky',
                                                                            left: 0,
                                                                            zIndex: 1,
                                                                            background: 'var(--color-surface)',
                                                                            paddingLeft: isSubRow ? '1.35rem' : undefined,
                                                                        } : {}),
                                                                    }}
                                                                >
                                                                    {j === 0 && isSubRow ? `↳ ${cell}` : cell}
                                                                </td>
                                                            );
                                                        })}
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </SectionCard>
                        );
                    })()}

                    {reportTab === 'financials' && !(data.quarterly?.rows?.length > 0 || data.annual?.rows?.length > 0) && (
                        <div className="card" style={{ padding: 'var(--space-lg)', color: 'var(--color-text-dim)', fontSize: '0.86rem' }}>
                            Quarterly & yearly financial statements are currently unavailable for this symbol.
                        </div>
                    )}

                    {/* TAB 3: SECTOR ANALYSIS & PEER COMPARISON */}
                    {reportTab === 'sector' && (
                        <>
                            <SectionCard title={<span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Layers size={18} color="var(--color-gold)" /> Sector Valuation & Relative Positioning</span>}>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '0.85rem', marginBottom: ai?.sectorAnalysis ? '1rem' : 0 }}>
                                    <RatioCard label="Sector" value={data.sectorAnalysis?.sector || data.companyInfo?.sector} />
                                    <RatioCard label="Industry" value={data.sectorAnalysis?.industry || data.companyInfo?.industry} />
                                    <RatioCard label="Stock P/E" value={data.sectorAnalysis?.stockPE != null ? `${data.sectorAnalysis.stockPE}x` : null} />
                                    <RatioCard label="Sector / Industry P/E" value={data.sectorAnalysis?.sectorPE != null ? `${data.sectorAnalysis.sectorPE}x` : null} />
                                    {data.sectorAnalysis?.peDiffPct != null && (
                                        <div style={{
                                            background: 'var(--color-surface-alt)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: 'var(--radius-md)',
                                            padding: '0.75rem 1rem',
                                        }}>
                                            <div style={{ fontSize: '0.68rem', color: 'var(--color-text-dim)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.3rem' }}>
                                                Valuation vs Sector
                                            </div>
                                            <div style={{
                                                fontSize: '0.94rem',
                                                fontWeight: 700,
                                                color: data.sectorAnalysis.peDiffPct <= 0 ? '#10b981' : '#f59e0b',
                                            }}>
                                                {data.sectorAnalysis.peDiffPct > 0 ? `+${data.sectorAnalysis.peDiffPct}% Premium` : `${data.sectorAnalysis.peDiffPct}% Discount`}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {ai?.sectorAnalysis && (
                                    <div style={{ background: 'var(--color-surface-alt)', borderLeft: '3px solid #38bdf8', borderRadius: 'var(--radius-md)', padding: '0.9rem 1rem', fontSize: '0.86rem', lineHeight: 1.7, color: 'var(--color-text)' }}>
                                        <div style={{ fontSize: '0.7rem', color: '#38bdf8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.35rem' }}>
                                            Sector Desk Note
                                        </div>
                                        {ai.sectorAnalysis}
                                    </div>
                                )}
                            </SectionCard>

                            {data.sectorAnalysis?.peers?.length > 0 && (
                                <SectionCard title={<span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><TrendingUp size={18} /> Listed Sector Peers (Click to Compare)</span>}>
                                    <div className="table-container">
                                        <table className="data-table">
                                            <thead>
                                                <tr>
                                                    <th>Company</th>
                                                    <th style={{ textAlign: 'right' }}>Market Cap</th>
                                                    <th style={{ textAlign: 'right' }}>P/E Ratio</th>
                                                    <th style={{ textAlign: 'right' }}>P/B Ratio</th>
                                                    <th style={{ textAlign: 'right' }}>52W Range</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {data.sectorAnalysis.peers.map((peer) => (
                                                    <tr
                                                        key={peer.symbol}
                                                        onClick={() => triggerSearch(peer.symbol)}
                                                        style={{ cursor: 'pointer' }}
                                                        title={`Click to analyse ${peer.name}`}
                                                    >
                                                        <td>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                                <StockLogo symbol={peer.symbol} size={26} />
                                                                <div>
                                                                    <div style={{ fontWeight: 700, color: 'var(--color-text)', fontSize: '0.85rem' }}>{peer.name}</div>
                                                                    <div style={{ fontSize: '0.72rem', color: 'var(--color-gold)' }}>{peer.symbol}</div>
                                                                </div>
                                                            </div>
                                                        </td>
                                                        <td style={{ textAlign: 'right', fontWeight: 600 }}>
                                                            {peer.marketCapCr != null ? `₹${Math.round(peer.marketCapCr).toLocaleString('en-IN')} Cr` : '—'}
                                                        </td>
                                                        <td style={{ textAlign: 'right', fontWeight: 600 }}>
                                                            {peer.peRatio != null ? `${peer.peRatio.toFixed(1)}x` : '—'}
                                                        </td>
                                                        <td style={{ textAlign: 'right' }}>
                                                            {peer.pbRatio != null ? `${peer.pbRatio.toFixed(2)}x` : '—'}
                                                        </td>
                                                        <td style={{ textAlign: 'right', fontSize: '0.8rem', color: 'var(--color-text-dim)' }}>
                                                            {(peer.yearLow != null && peer.yearHigh != null)
                                                                ? `₹${Number(peer.yearLow).toLocaleString('en-IN')} – ₹${Number(peer.yearHigh).toLocaleString('en-IN')}`
                                                                : '—'}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </SectionCard>
                            )}
                        </>
                    )}

                    {/* TAB 4: SHAREHOLDING, DIVIDENDS & IMPORTANT DATES */}
                    {reportTab === 'shareholding' && (
                        <>
                            {data.corporateEvents && (() => {
                                const ce = data.corporateEvents;
                                const splitStr = isAvailable(ce.lastSplitFactor)
                                    ? (isAvailable(ce.lastSplitDate) ? `${ce.lastSplitFactor} (${ce.lastSplitDate})` : ce.lastSplitFactor)
                                    : null;
                                const eventCards = [
                                    { label: 'Dividend Yield', value: ce.dividendYield },
                                    { label: 'Annual Dividend', value: ce.dividendRate },
                                    { label: 'Payout Ratio', value: ce.payoutRatio },
                                    { label: 'Ex-Dividend Date', value: ce.exDividendDate },
                                    { label: 'Dividend Date', value: ce.dividendDate },
                                    { label: 'Next Earnings Window', value: ce.nextEarningsDate },
                                    { label: 'Last Stock Split', value: splitStr },
                                ].filter(c => isAvailable(c.value));

                                if (eventCards.length === 0) return null;
                                return (
                                    <SectionCard title={<span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Calendar size={18} color="var(--color-gold)" /> Dividends & Important Corporate Dates</span>}>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '0.75rem' }}>
                                            {eventCards.map(c => (
                                                <RatioCard key={c.label} label={c.label} value={c.value} />
                                            ))}
                                        </div>
                                    </SectionCard>
                                );
                            })()}

                            {data.shareholding?.rows?.length > 0 ? (() => {
                                let displayShareholding = data.shareholding;

                                // Build latest-quarter visual split bar from the last column
                                const latestSlices = data.shareholding.rows
                                    .filter(r => !String(r[0] || '').toLowerCase().includes('no. of'))
                                    .map(r => {
                                        const label = String(r[0] || '').replace(/\+/g, '').trim();
                                        const rawVal = String(r[r.length - 1] || '').replace(/[^0-9.]/g, '');
                                        const pct = parseFloat(rawVal);
                                        return (!isNaN(pct) && pct > 0) ? { label, pct, color: getHolderColor(label) } : null;
                                    })
                                    .filter(Boolean);

                                return (
                                    <SectionCard title={<span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Landmark size={18} /> Shareholding Pattern Trends</span>}>
                                        {latestSlices.length > 0 && (
                                            <div style={{ marginBottom: 'var(--space-md)', padding: '0.9rem 1rem', background: 'var(--color-surface-alt)', borderRadius: '10px', border: '1px solid var(--color-border)' }}>
                                                <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-dim)', marginBottom: '0.6rem' }}>
                                                    Latest Ownership Split ({data.shareholding.headers?.[data.shareholding.headers.length - 1] || 'Current'})
                                                </div>
                                                <div style={{ display: 'flex', height: '10px', borderRadius: '999px', overflow: 'hidden', background: 'rgba(255,255,255,0.06)', marginBottom: '0.65rem' }}>
                                                    {latestSlices.map((s, idx) => (
                                                        <div key={idx} title={`${s.label}: ${s.pct}%`} style={{ width: `${Math.min(100, s.pct)}%`, background: s.color }} />
                                                    ))}
                                                </div>
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem' }}>
                                                    {latestSlices.map((s, idx) => (
                                                        <span key={idx} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem', color: 'var(--color-text)' }}>
                                                            <span style={{ width: '9px', height: '9px', borderRadius: '50%', background: s.color, display: 'inline-block' }} />
                                                            <span style={{ color: 'var(--color-text-dim)' }}>{s.label}:</span>
                                                            <strong>{s.pct.toFixed(2)}%</strong>
                                                        </span>
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {ai && ai.shareholdingAnalysis && (
                                            <div style={{ background: 'var(--color-surface-alt)', borderLeft: '3px solid var(--color-gold)', borderRadius: 'var(--radius-md)', padding: '0.8rem 1rem', marginBottom: 'var(--space-md)', fontSize: '0.85rem', color: 'var(--color-text)' }}>
                                                <div style={{ fontSize: '0.68rem', color: 'var(--color-text-dim)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.3rem' }}>Institutional & Promoter Activity</div>
                                                {ai.shareholdingAnalysis}
                                            </div>
                                        )}

                                        <div className="table-container">
                                            <table className="data-table">
                                                <thead>
                                                    <tr>
                                                        {displayShareholding.headers.map((h, i) => <th key={i}>{h}</th>)}
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {displayShareholding.rows.map((row, i) => (
                                                        <tr key={i}>
                                                            {row.map((cell, j) => {
                                                                let cellColor = j === 0 ? 'var(--color-text)' : 'var(--color-text-dim)';
                                                                let changeContent = null;

                                                                if (j > 1) {
                                                                    const currentStr = String(cell || '').replace(/[^0-9.-]/g, '');
                                                                    const prevStr = String(row[j - 1] || '').replace(/[^0-9.-]/g, '');
                                                                    const current = parseFloat(currentStr);
                                                                    const prev = parseFloat(prevStr);
                                                                    if (!isNaN(current) && !isNaN(prev)) {
                                                                        const diff = current - prev;
                                                                        if (diff > 0.009) {
                                                                            cellColor = '#4ade80';
                                                                            changeContent = <span style={{ fontSize: '0.75em', marginLeft: '6px', whiteSpace: 'nowrap' }}>(+{diff.toFixed(2)}%)</span>;
                                                                        } else if (diff < -0.009) {
                                                                            cellColor = '#f87171';
                                                                            changeContent = <span style={{ fontSize: '0.75em', marginLeft: '6px', whiteSpace: 'nowrap' }}>({diff.toFixed(2)}%)</span>;
                                                                        }
                                                                    }
                                                                }

                                                                return (
                                                                    <td key={j} style={{ fontWeight: j === 0 ? 600 : 400, color: cellColor }}>
                                                                        {cell}
                                                                        {changeContent}
                                                                    </td>
                                                                );
                                                            })}
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    </SectionCard>
                                );
                            })() : (
                                <div className="card" style={{ padding: 'var(--space-lg)', color: 'var(--color-text-dim)', fontSize: '0.86rem' }}>
                                    Shareholding breakdown is currently unavailable for this company.
                                </div>
                            )}

                            {data.fundsInvested?.length > 0 && (
                                <SectionCard title={<span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><PieChart size={18} color="#34d399" /> Top Mutual Funds Invested</span>}>
                                    <div className="table-container">
                                        <table className="data-table">
                                            <thead>
                                                <tr>
                                                    <th>Mutual Fund Scheme</th>
                                                    <th style={{ textAlign: 'right' }}>AUM %</th>
                                                    <th style={{ textAlign: 'right' }}>1Y Return</th>
                                                    <th style={{ textAlign: 'right' }}>3Y Return</th>
                                                    <th style={{ textAlign: 'right' }}>5Y Return</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {data.fundsInvested.map((f, idx) => (
                                                    <tr key={idx}>
                                                        <td style={{ fontWeight: 600, color: 'var(--color-text)' }}>{f.name}</td>
                                                        <td style={{ textAlign: 'right', color: 'var(--color-gold)', fontWeight: 700 }}>
                                                            {f.investedAumPercent != null ? `${f.investedAumPercent}%` : '—'}
                                                        </td>
                                                        <td style={{ textAlign: 'right', color: (f.return1y ?? 0) >= 0 ? '#4ade80' : '#f87171' }}>
                                                            {f.return1y != null ? `${f.return1y.toFixed(1)}%` : '—'}
                                                        </td>
                                                        <td style={{ textAlign: 'right' }}>
                                                            {f.return3y != null ? `${f.return3y.toFixed(1)}%` : '—'}
                                                        </td>
                                                        <td style={{ textAlign: 'right' }}>
                                                            {f.return5y != null ? `${f.return5y.toFixed(1)}%` : '—'}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </SectionCard>
                            )}
                        </>
                    )}
                </div>
            )}

            <style jsx="true">{`
                @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
                @media (max-width: 680px) {
                    .analysis-form-grid { grid-template-columns: 1fr !important; }
                }
            `}</style>
        </div>
    );
}

// ─── Notes Tab ────────────────────────────────────────────────────────────────
function AnalysisNotes() {
    const STORAGE_KEY = 'tradesphere_analysis_notes_v2';
    const [notes, setNotes] = useState([]);
    const [loading, setLoading] = useState(true);
    const [prices, setPrices] = useState({});
    const [pricesLoading, setPricesLoading] = useState(false);

    // Form state
    const [showForm, setShowForm] = useState(false);
    const [editingId, setEditingId] = useState(null);
    const [formTitle, setFormTitle] = useState('');
    const [formSymbol, setFormSymbol] = useState('');
    const [formContent, setFormContent] = useState('');
    const [formSaving, setFormSaving] = useState(false);

    // Autocomplete for symbol in form
    const [suggestions, setSuggestions] = useState([]);
    const [isSearching, setIsSearching] = useState(false);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const searchTimeout = useRef(null);
    const inputRef = useRef(null);
    const suggestionsRef = useRef(null);

    const fetchNotes = async () => {
        setLoading(true);
        try {
            const { data } = await api.get('/analysis-notes');
            if (data.success) {
                setNotes(data.data);
            }
        } catch (error) {
            console.error('Failed to fetch notes from server', error);
        } finally {
            setLoading(false);
        }
    };

    const migrateLocalToBackend = async () => {
        try {
            const token = localStorage.getItem('token');
            if (!token) return;

            const v2Stored = localStorage.getItem(STORAGE_KEY);
            let localNotes = [];

            if (v2Stored) {
                localNotes = JSON.parse(v2Stored);
            } else {
                const legacy = localStorage.getItem('tradesphere_analysis_notes');
                if (legacy && legacy.trim()) {
                    localNotes = [{
                        title: 'Legacy Note',
                        symbol: '',
                        content: legacy,
                        savedPrice: null,
                        createdAt: new Date().toISOString()
                    }];
                }
            }

            if (localNotes.length > 0) {
                console.log('Migrating local notes to backend...', localNotes);
                const { data } = await api.post('/analysis-notes/bulk', { notes: localNotes });
                if (data.success) {
                    localStorage.removeItem(STORAGE_KEY);
                    localStorage.removeItem('tradesphere_analysis_notes');
                }
            }
        } catch (err) {
            console.error('Migration failed:', err);
        }
    };

    useEffect(() => {
        const initNotes = async () => {
            // First migrate if needed
            await migrateLocalToBackend();
            // Then fetch from server
            await fetchNotes();
        };
        initNotes();
    }, []);

    // Fetch CMPs for all symbols in notes
    useEffect(() => {
        const uniqueSymbols = [...new Set(notes.map(n => n.symbol).filter(Boolean))];
        if (uniqueSymbols.length > 0) {
            fetchPrices(uniqueSymbols);
        }
    }, [notes]);

    const fetchPrices = async (symbols) => {
        setPricesLoading(true);
        try {
            const priceMap = await fetchBatchPricesCached(symbols);
            if (priceMap) {
                const pricesFlat = {};
                for (const [k, v] of Object.entries(priceMap)) {
                    pricesFlat[k] = typeof v === 'object' ? v.price : v;
                }
                setPrices(prev => ({ ...prev, ...pricesFlat }));
            }
        } catch (error) {
            console.error('Failed to fetch prices', error);
        } finally {
            setPricesLoading(false);
        }
    };

    // Close suggestions
    useEffect(() => {
        function handleClickOutside(e) {
            if (
                inputRef.current && !inputRef.current.contains(e.target) &&
                suggestionsRef.current && !suggestionsRef.current.contains(e.target)
            ) {
                setShowSuggestions(false);
            }
        }
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const handleSymbolInput = (e) => {
        const value = e.target.value;
        setFormSymbol(value.toUpperCase());

        if (searchTimeout.current) clearTimeout(searchTimeout.current);

        if (value.length < 2) {
            setSuggestions([]);
            setShowSuggestions(false);
            return;
        }

        searchTimeout.current = setTimeout(async () => {
            try {
                setIsSearching(true);
                const { data: res } = await api.get(`/watchlist/search?q=${encodeURIComponent(value)}`);
                if (res.success && res.data.length > 0) {
                    setSuggestions(res.data);
                    setShowSuggestions(true);
                } else {
                    setSuggestions([]);
                    setShowSuggestions(false);
                }
            } catch (err) {
                console.error('Stock search failed', err);
            } finally {
                setIsSearching(false);
            }
        }, 400);
    };

    const handleSelectSuggestion = (s) => {
        const cleanSymbol = s.symbol ? s.symbol.replace(/^[A-Z]+:/, '') : s.symbol;
        setFormSymbol(cleanSymbol.toUpperCase());
        setSuggestions([]);
        setShowSuggestions(false);
    };

    const handleSaveNote = async () => {
        if (!formTitle.trim()) {
            alert('Title is required');
            return;
        }

        setFormSaving(true);
        let savedPrice = null;

        if (formSymbol.trim()) {
            try {
                const { data } = await api.get(`/watchlist/prices?symbols=${formSymbol.trim().toUpperCase()}`);
                if (data.success && data.data[formSymbol.trim().toUpperCase()]) {
                    const priceData = data.data[formSymbol.trim().toUpperCase()];
                    savedPrice = typeof priceData === 'object' ? priceData.price : priceData;
                }
            } catch (err) {
                console.error('Failed to fetch price for note', err);
            }
        }

        const payload = {
            title: formTitle.trim(),
            symbol: formSymbol.trim().toUpperCase(),
            content: formContent.trim(),
            savedPrice: savedPrice
        };

        try {
            if (editingId) {
                const { data } = await api.put(`/analysis-notes/${editingId}`, payload);
                if (data.success) {
                    setNotes(notes.map(n => n.id === editingId ? data.data : n));
                }
            } else {
                const { data } = await api.post('/analysis-notes', payload);
                if (data.success) {
                    setNotes([data.data, ...notes]);
                }
            }

            // Reset form
            setFormTitle('');
            setFormSymbol('');
            setFormContent('');
            setEditingId(null);
            setShowForm(false);
        } catch (error) {
            console.error('Failed to save note', error);
            alert('Failed to save note');
        } finally {
            setFormSaving(false);
        }
    };

    const handleEdit = (note) => {
        setFormTitle(note.title);
        setFormSymbol(note.symbol || '');
        setFormContent(note.content);
        setEditingId(note.id);
        setShowForm(true);
    };

    const handleDelete = async (id) => {
        if (confirm('Are you sure you want to delete this note?')) {
            try {
                const { data } = await api.delete(`/analysis-notes/${id}`);
                if (data.success) {
                    setNotes(notes.filter(n => n.id !== id));
                }
            } catch (error) {
                console.error('Failed to delete note', error);
                alert('Failed to delete note');
            }
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-md)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', color: 'var(--color-text)', fontSize: '0.95rem', fontWeight: 600 }}>
                        <Lock size={15} style={{ color: 'var(--color-gold)' }} />
                        <span>Private Research Notes</span>
                    </div>
                    <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.8rem', color: 'var(--color-text-dim)' }}>
                        Isolated strictly to your personal account. Never visible to any other users.
                    </p>
                </div>
                {!showForm && (
                    <button 
                        onClick={() => {
                            setFormTitle(''); setFormSymbol(''); setFormContent(''); setEditingId(null); setShowForm(true);
                        }} 
                        className="btn btn--primary"
                        style={{
                            padding: '0.55rem 1.25rem',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.4rem',
                            fontSize: '0.85rem',
                            whiteSpace: 'nowrap'
                        }}
                    >
                        <Plus size={16} /> New Note
                    </button>
                )}
            </div>

            {showForm ? (
                <div className="card" style={{ padding: 'var(--space-lg)', border: '1px solid var(--color-gold)' }}>
                    <h3 style={{ marginTop: 0, marginBottom: 'var(--space-md)', color: 'var(--color-gold)', fontSize: '1.1rem' }}>
                        {editingId ? 'Edit Note' : 'Create New Note'}
                    </h3>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-md)', marginBottom: 'var(--space-md)' }}>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--color-text-dim)', marginBottom: '0.3rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Title *</label>
                            <input
                                type="text" value={formTitle} onChange={e => setFormTitle(e.target.value)}
                                placeholder="e.g. Q3 Earnings Setup"
                                style={{ width: '100%', padding: '0.6rem 0.8rem', background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', color: 'var(--color-text)' }}
                            />
                        </div>
                        <div style={{ position: 'relative' }}>
                            <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--color-text-dim)', marginBottom: '0.3rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Stock Symbol</label>
                            <input
                                ref={inputRef}
                                type="text" value={formSymbol} onChange={handleSymbolInput}
                                onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
                                placeholder="Search symbol..." autoComplete="off"
                                style={{ width: '100%', padding: '0.6rem 0.8rem', background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', color: 'var(--color-text)', paddingRight: isSearching ? '2.5rem' : '0.8rem' }}
                            />
                            {isSearching && <div className="stock-search-spinner" style={{ top: '65%', transform: 'translateY(-50%)' }} />}
                            {/* Suggestions Dropdown */}
                            {showSuggestions && suggestions.length > 0 && (
                                <div ref={suggestionsRef} className="stock-suggestions-dropdown" style={{ top: 'calc(100% + 4px)', zIndex: 100 }}>
                                    {suggestions.map((s, i) => (
                                        <button key={i} type="button" className="stock-suggestion-item" onMouseDown={(e) => { e.preventDefault(); handleSelectSuggestion(s); }}>
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                                                <StockLogo symbol={s.symbol} size={20} />
                                                <span className="stock-suggestion-name">{s.name}</span>
                                            </span>
                                            <span className="stock-suggestion-symbol">{s.symbol}</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>

                    <div style={{ marginBottom: 'var(--space-md)' }}>
                        <label style={{ display: 'block', fontSize: '0.75rem', color: 'var(--color-text-dim)', marginBottom: '0.3rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Description</label>
                        <textarea
                            value={formContent} onChange={e => setFormContent(e.target.value)}
                            placeholder="Write your analysis thesis here..."
                            style={{ width: '100%', minHeight: '150px', padding: '0.8rem', background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', color: 'var(--color-text)', resize: 'vertical', fontFamily: 'inherit' }}
                        />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-sm)' }}>
                        <button type="button" onClick={() => setShowForm(false)} style={{ padding: '0.5rem 1rem', background: 'transparent', border: '1px solid var(--color-border)', color: 'var(--color-text)', borderRadius: 'var(--radius-sm)', cursor: 'pointer' }}>Cancel</button>
                        <button type="button" onClick={handleSaveNote} disabled={formSaving} className="btn btn--primary" style={{ padding: '0.55rem 1.25rem', fontSize: '0.88rem' }}>
                            {formSaving ? 'Saving...' : 'Save Note'}
                        </button>
                    </div>
                </div>
            ) : loading ? (
                <div style={{ padding: 'var(--space-xl)', textAlign: 'center', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)' }}>
                    <p style={{ color: 'var(--color-text-dim)', margin: 0 }}>Loading your notes...</p>
                </div>
            ) : (
                <div style={{ display: 'grid', gap: 'var(--space-md)', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
                    {notes.length === 0 ? (
                        <div style={{ gridColumn: '1 / -1', padding: 'var(--space-xl)', textAlign: 'center', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)' }}>
                            <p style={{ color: 'var(--color-text-dim)', margin: 0 }}>No research notes created yet. Click "+ New Note" to start writing your private notes.</p>
                        </div>
                    ) : notes.map(note => (
                        <div key={note.id} className="card" style={{ display: 'flex', flexDirection: 'column', padding: 'var(--space-md)', borderTop: '3px solid var(--color-gold)' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 'var(--space-sm)', gap: '0.5rem' }}>
                                <h4 style={{ margin: 0, fontSize: '1.05rem', color: 'var(--color-text)' }}>{note.title}</h4>
                                <div style={{ display: 'flex', gap: '0.35rem', flexShrink: 0 }}>
                                    <button 
                                        onClick={() => handleEdit(note)} 
                                        style={{ 
                                            background: 'transparent', 
                                            border: '1px solid var(--color-border)', 
                                            borderRadius: 'var(--radius-sm)',
                                            color: 'var(--color-gold)', 
                                            cursor: 'pointer', 
                                            fontSize: '0.75rem', 
                                            padding: '3px 7px',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '3px'
                                        }}
                                        title="Edit Note"
                                    >
                                        <Edit2 size={12} /> Edit
                                    </button>
                                    <button 
                                        onClick={() => handleDelete(note.id)} 
                                        style={{ 
                                            background: 'transparent', 
                                            border: '1px solid rgba(239, 68, 68, 0.3)', 
                                            borderRadius: 'var(--radius-sm)',
                                            color: 'var(--color-danger)', 
                                            cursor: 'pointer', 
                                            fontSize: '0.75rem', 
                                            padding: '3px 7px',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '3px'
                                        }}
                                        title="Delete Note"
                                    >
                                        <Trash2 size={12} /> Del
                                    </button>
                                </div>
                            </div>

                            {note.symbol && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)', marginBottom: 'var(--space-md)', flexWrap: 'wrap' }}>
                                    <span style={{ padding: '0.2rem 0.5rem', background: 'var(--color-surface-alt)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-sm)', fontSize: '0.75rem', fontWeight: 600, color: 'var(--color-text)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                        <StockLogo symbol={note.symbol} size={18} />
                                        {note.symbol}
                                    </span>
                                    {note.saved_price && (
                                        <span style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)' }}>
                                            Saved @ ₹{note.saved_price}
                                        </span>
                                    )}
                                    <span style={{ fontSize: '0.75rem', color: 'var(--color-text)', display: 'flex', alignItems: 'center', gap: '0.3rem', marginLeft: 'auto' }}>
                                        CMP: {prices[note.symbol] ? <strong style={{ color: 'var(--color-success)' }}>₹{prices[note.symbol]}</strong> : (pricesLoading ? '...' : 'N/A')}
                                    </span>
                                </div>
                            )}

                            <div style={{ flex: 1, fontSize: '0.88rem', color: 'var(--color-text-dim)', whiteSpace: 'pre-wrap', lineHeight: 1.6, marginBottom: 'var(--space-sm)', overflowWrap: 'break-word' }}>
                                {note.content}
                            </div>

                            <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', textAlign: 'right', marginTop: 'auto', paddingTop: 'var(--space-sm)', borderTop: '1px solid var(--color-border)' }}>
                                {new Date(note.created_at || note.createdAt).toLocaleString()}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

// ─── Main Page ─────────────────────────────────────────────────────────────────
export default function Analysis() {
    const [activeTab, setActiveTab] = useState('analysis');

    const tabs = [
        { id: 'analysis', label: 'Stock Analysis' },
        { id: 'notes', label: 'Analysis Notes' },
    ];

    return (
        <div className="page">
            <div className="page__header">
                <div>
                    <h2 className="page__title">Stock Research</h2>
                    <p className="page__subtitle">Institutional fundamentals, charts, sector valuation & shareholding · Your private notes</p>
                </div>
            </div>

            {/* Tab Nav */}
            <div style={{ display: 'flex', borderBottom: '2px solid var(--color-border)', marginBottom: 'var(--space-xl)', gap: 'var(--space-xs)' }}>
                {tabs.map(tab => (
                    <button key={tab.id} onClick={() => setActiveTab(tab.id)} style={{
                        padding: '0.65rem 1.4rem', background: 'transparent', border: 'none',
                        borderBottom: activeTab === tab.id ? '2px solid var(--color-gold)' : '2px solid transparent',
                        marginBottom: '-2px',
                        color: activeTab === tab.id ? 'var(--color-gold)' : 'var(--color-text-dim)',
                        fontWeight: activeTab === tab.id ? 700 : 500,
                        fontSize: '0.9rem', cursor: 'pointer', transition: 'all 0.2s'
                    }}>
                        {tab.label}
                    </button>
                ))}
            </div>

            <div style={{ display: activeTab === 'analysis' ? 'block' : 'none' }}>
                <StockAnalysis />
            </div>
            <div style={{ display: activeTab === 'notes' ? 'block' : 'none' }}>
                <AnalysisNotes />
            </div>
        </div>
    );
}
