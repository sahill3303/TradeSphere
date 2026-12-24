import { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Globe, RefreshCw, TrendingUp, TrendingDown, Activity, Flame,
    ArrowUpCircle, ArrowDownCircle, BarChart3, SlidersHorizontal,
    Search, CandlestickChart, Microscope, X, RotateCcw, Clock, LayoutGrid
} from 'lucide-react';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import {
    resolveMarketCacheKey,
    getMarketOverviewCache,
    setMarketOverviewCache,
} from '../../utils/marketOverviewCache';
import StockLogo from '../../components/common/StockLogo';
import { KpiSkeleton, TableSkeleton } from '../../components/common/Skeleton';
import './MarketOverview.css';

const CAP_OPTIONS = [
    { id: 'all', label: 'All Caps' },
    { id: 'Large', label: 'Large Cap' },
    { id: 'Mid', label: 'Mid Cap' },
    { id: 'Small', label: 'Small Cap' },
];

const PULSE_TABS = [
    { id: 'movers', label: 'Top Movers', icon: Flame },
    { id: '52w', label: '52W High & Low', icon: ArrowUpCircle },
    { id: 'volume', label: 'Volume', icon: BarChart3 },
    { id: 'screener', label: 'Screener', icon: SlidersHorizontal },
];

function fmtPrice(val, currency = '₹') {
    if (val == null || isNaN(Number(val))) return '—';
    const num = Number(val);
    const formatted = num.toLocaleString('en-IN', {
        minimumFractionDigits: num < 100 ? 2 : 2,
        maximumFractionDigits: 2,
    });
    return currency ? `${currency}${formatted}` : formatted;
}

function fmtVolume(v) {
    if (v == null || isNaN(v) || v <= 0) return '—';
    if (v >= 10_000_000) return `${(v / 10_000_000).toFixed(2)} Cr`;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)} M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(1)} K`;
    return String(Math.round(v));
}

function fmtMarketCap(cr) {
    if (!cr || cr <= 0) return '—';
    if (cr >= 100000) return `₹${(cr / 100000).toFixed(2)} L Cr`;
    return `₹${Number(cr).toLocaleString('en-IN')} Cr`;
}

function fmtReloadStamp(ts) {
    if (!ts) return 'Not loaded yet';
    try {
        const d = new Date(ts);
        return d.toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true,
            timeZone: 'Asia/Kolkata',
        }) + ' IST';
    } catch {
        return '—';
    }
}

function compute52Pos(price, low, high) {
    if (!price || !low || !high || high <= low) return 50;
    return Math.max(0, Math.min(100, ((price - low) / (high - low)) * 100));
}

function getHeatTierClass(pct) {
    const val = Number(pct) || 0;
    if (val >= 2.5) return 'is-pos-3';
    if (val >= 1.0) return 'is-pos-2';
    if (val >= 0.05) return 'is-pos-1';
    if (val <= -2.5) return 'is-neg-3';
    if (val <= -1.0) return 'is-neg-2';
    if (val <= -0.05) return 'is-neg-1';
    return 'is-flat';
}

function getSectorSpanClass(rank, total) {
    if (total <= 4) return 'is-span-6';
    if (rank < 2) return 'is-span-4';
    if (rank < 6) return 'is-span-3';
    return 'is-span-2';
}

export default function MarketOverview() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const userKey = resolveMarketCacheKey(user);

    const initialCache = getMarketOverviewCache(userKey);
    const [overview, setOverview] = useState(() => initialCache?.data ?? null);
    const [lastReloadedAt, setLastReloadedAt] = useState(() => initialCache?.reloadedAt ?? null);
    const [loading, setLoading] = useState(() => !initialCache?.data);
    const [reloading, setReloading] = useState(false);
    const [error, setError] = useState('');

    // Section tabs & screener filters
    const [pulseTab, setPulseTab] = useState('movers'); // 'movers' | '52w' | 'volume' | 'screener'
    const [capFilter, setCapFilter] = useState('all'); // 'all' | 'Large' | 'Mid' | 'Small'
    const [searchQuery, setSearchQuery] = useState('');
    const [signalFilter, setSignalFilter] = useState('all'); // 'all' | 'gainers' | 'losers' | 'strong_gainers' | 'strong_losers' | 'near_52h' | 'near_52l' | 'vol_spike'
    const [priceBand, setPriceBand] = useState('all'); // 'all' | 'under500' | '500_2000' | 'above2000'
    const [sortField, setSortField] = useState('percentChange');
    const [sortDir, setSortDir] = useState('desc');
    const [indicesExpanded, setIndicesExpanded] = useState(false);

    // Sector Heat Map controls
    const [heatmapMetric, setHeatmapMetric] = useState('weighted'); // 'weighted' | 'equal'
    const [heatmapSort, setHeatmapSort] = useState('mcap'); // 'mcap' | 'gainers' | 'losers' | 'breadth'
    const [selectedSectorName, setSelectedSectorName] = useState(null);
    const [sectorFilter, setSectorFilter] = useState('all');

    const fetchOverview = useCallback(async ({ force = false } = {}) => {
        if (force) setReloading(true);
        else setLoading(true);
        setError('');
        try {
            const url = force ? '/screener/market-overview?force=1' : '/screener/market-overview';
            const { data } = await api.get(url);
            if (data?.success && data.data) {
                const nowTs = Date.now();
                setOverview(data.data);
                setLastReloadedAt(nowTs);
                setMarketOverviewCache(userKey, data.data, nowTs);
            } else {
                setError('Unable to load market overview right now.');
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Failed to fetch live market overview.');
        } finally {
            setLoading(false);
            setReloading(false);
        }
    }, [userKey]);

    // Load ONLY when the Market Overview tab is opened and no snapshot is cached yet
    useEffect(() => {
        const cached = getMarketOverviewCache(userKey);
        if (cached?.data) {
            setOverview(cached.data);
            setLastReloadedAt(cached.reloadedAt);
            setLoading(false);
            return;
        }
        fetchOverview({ force: false });
    }, [userKey, fetchOverview]);

    const handleResetFilters = () => {
        setCapFilter('all');
        setSectorFilter('all');
        setSearchQuery('');
        setSignalFilter('all');
        setPriceBand('all');
        setSortField('percentChange');
        setSortDir('desc');
    };

    const hasActiveScreenerFilter = Boolean(
        capFilter !== 'all' ||
        sectorFilter !== 'all' ||
        searchQuery.trim() ||
        signalFilter !== 'all' ||
        priceBand !== 'all'
    );

    const pool = useMemo(() => overview?.screenerPool || [], [overview]);

    const applyCommonFilters = useCallback((list) => {
        const q = searchQuery.trim().toLowerCase();
        return (list || []).filter(item => {
            if (capFilter !== 'all' && item.capTier !== capFilter) return false;
            if (sectorFilter !== 'all' && item.sector !== sectorFilter) return false;
            if (q && !item.symbol.toLowerCase().includes(q) && !String(item.name || '').toLowerCase().includes(q)) {
                return false;
            }
            if (priceBand === 'under500' && item.price >= 500) return false;
            if (priceBand === '500_2000' && (item.price < 500 || item.price > 2000)) return false;
            if (priceBand === 'above2000' && item.price <= 2000) return false;
            return true;
        });
    }, [capFilter, sectorFilter, searchQuery, priceBand]);

    const activeGainers = useMemo(() => {
        if (!overview) return [];
        const key = capFilter === 'all' ? 'all' : capFilter.toLowerCase();
        const raw = overview.gainers?.[key] || [];
        return applyCommonFilters(raw).slice(0, 12);
    }, [overview, capFilter, applyCommonFilters]);

    const activeLosers = useMemo(() => {
        if (!overview) return [];
        const key = capFilter === 'all' ? 'all' : capFilter.toLowerCase();
        const raw = overview.losers?.[key] || [];
        return applyCommonFilters(raw).slice(0, 12);
    }, [overview, capFilter, applyCommonFilters]);

    const filtered52High = useMemo(() => {
        if (!overview) return [];
        const base = capFilter === 'all'
            ? (overview.high52 || [])
            : pool.filter(s => s.capTier === capFilter && s.high52 && s.pctFrom52High != null && s.pctFrom52High >= -12)
                .sort((a, b) => b.pctFrom52High - a.pctFrom52High);
        return applyCommonFilters(base).slice(0, 15);
    }, [overview, capFilter, pool, applyCommonFilters]);

    const filtered52Low = useMemo(() => {
        if (!overview) return [];
        const base = capFilter === 'all'
            ? (overview.low52 || [])
            : pool.filter(s => s.capTier === capFilter && s.low52 && s.pctFrom52Low != null && s.pctFrom52Low <= 15)
                .sort((a, b) => a.pctFrom52Low - b.pctFrom52Low);
        return applyCommonFilters(base).slice(0, 15);
    }, [overview, capFilter, pool, applyCommonFilters]);

    const filteredVolume = useMemo(() => {
        if (!overview) return { leaders: [], shockers: [] };
        const baseLeaders = capFilter === 'all'
            ? (overview.volumeLeaders || [])
            : pool.filter(s => s.capTier === capFilter && s.volume > 0).sort((a, b) => b.volume - a.volume);
        const baseShockers = capFilter === 'all'
            ? (overview.volumeShockers || [])
            : pool.filter(s => s.capTier === capFilter && s.volRatio != null && s.volRatio >= 1.3).sort((a, b) => b.volRatio - a.volRatio);
        return {
            leaders: applyCommonFilters(baseLeaders).slice(0, 15),
            shockers: applyCommonFilters(baseShockers).slice(0, 15),
        };
    }, [overview, capFilter, pool, applyCommonFilters]);

    const screenerRows = useMemo(() => {
        let rows = applyCommonFilters(pool);
        if (signalFilter === 'gainers') rows = rows.filter(r => r.percentChange > 0);
        else if (signalFilter === 'losers') rows = rows.filter(r => r.percentChange < 0);
        else if (signalFilter === 'strong_gainers') rows = rows.filter(r => r.percentChange >= 3);
        else if (signalFilter === 'strong_losers') rows = rows.filter(r => r.percentChange <= -3);
        else if (signalFilter === 'near_52h') rows = rows.filter(r => r.pctFrom52High != null && r.pctFrom52High >= -5);
        else if (signalFilter === 'near_52l') rows = rows.filter(r => r.pctFrom52Low != null && r.pctFrom52Low <= 10);
        else if (signalFilter === 'vol_spike') rows = rows.filter(r => r.volRatio != null && r.volRatio >= 1.8);

        return [...rows].sort((a, b) => {
            const av = a[sortField] ?? -Infinity;
            const bv = b[sortField] ?? -Infinity;
            if (typeof av === 'string' && typeof bv === 'string') {
                return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
            }
            return sortDir === 'asc' ? Number(av) - Number(bv) : Number(bv) - Number(av);
        });
    }, [applyCommonFilters, pool, signalFilter, sortField, sortDir]);

    const handleSort = (field) => {
        if (sortField === field) {
            setSortDir(prev => (prev === 'desc' ? 'asc' : 'desc'));
        } else {
            setSortField(field);
            setSortDir(field === 'pctFrom52Low' || field === 'symbol' ? 'asc' : 'desc');
        }
    };

    const renderStockActions = (sym) => (
        <div className="mo-row-actions">
            <button
                type="button"
                className="mo-act-btn"
                onClick={() => navigate(`/charts?symbol=${encodeURIComponent(sym)}`)}
                title={`Open ${sym} Chart`}
            >
                <CandlestickChart size={13} />
            </button>
            <button
                type="button"
                className="mo-act-btn"
                onClick={() => navigate(`/analysis?symbol=${encodeURIComponent(sym)}`)}
                title={`Research ${sym}`}
            >
                <Microscope size={13} />
            </button>
        </div>
    );

    const indianIndices = overview?.indianIndices || [];
    const visibleIndianIndices = indicesExpanded ? indianIndices : indianIndices.slice(0, 8);
    const globalIndices = overview?.globalIndices || [];
    const rawSectors = useMemo(() => overview?.sectorHeatmap || [], [overview]);

    const sectorTiles = useMemo(() => {
        const mapped = rawSectors
            .map(sec => {
                const stats = capFilter === 'all' ? sec : sec.byCap?.[capFilter];
                if (!stats || stats.stockCount === 0) return null;
                const stocks = capFilter === 'all'
                    ? (sec.stocks || [])
                    : (sec.stocks || []).filter(s => s.capTier === capFilter);
                const displayChg = heatmapMetric === 'weighted' ? stats.weightedChangePct : stats.avgChangePct;
                return {
                    sector: sec.sector,
                    stockCount: stats.stockCount,
                    totalMarketCapCr: stats.totalMarketCapCr,
                    weightedChangePct: stats.weightedChangePct,
                    avgChangePct: stats.avgChangePct,
                    displayChg,
                    advances: stats.advances,
                    declines: stats.declines,
                    unchanged: stats.unchanged,
                    advancePct: stats.advancePct,
                    topGainer: stats.topGainer,
                    topLoser: stats.topLoser,
                    stocks,
                };
            })
            .filter(Boolean);

        // Keep original MCap rank for proportional block sizing
        const byMcap = [...mapped].sort((a, b) => b.totalMarketCapCr - a.totalMarketCapCr);
        const mcapRankMap = new Map(byMcap.map((item, idx) => [item.sector, idx]));

        const sorted = [...mapped].sort((a, b) => {
            if (heatmapSort === 'gainers') return b.displayChg - a.displayChg;
            if (heatmapSort === 'losers') return a.displayChg - b.displayChg;
            if (heatmapSort === 'breadth') return b.advancePct - a.advancePct;
            return b.totalMarketCapCr - a.totalMarketCapCr;
        });

        return sorted.map(item => ({
            ...item,
            mcapRank: mcapRankMap.get(item.sector) ?? 99,
        }));
    }, [rawSectors, capFilter, heatmapMetric, heatmapSort]);

    const heatmapBreadthSummary = useMemo(() => {
        let adv = 0;
        let dec = 0;
        for (const s of sectorTiles) {
            adv += s.advances || 0;
            dec += s.declines || 0;
        }
        return { adv, dec, sectors: sectorTiles.length };
    }, [sectorTiles]);

    const activeHeatmapSector = useMemo(() => {
        if (!selectedSectorName) return null;
        return sectorTiles.find(s => s.sector === selectedSectorName) || null;
    }, [sectorTiles, selectedSectorName]);

    const availableSectorNames = useMemo(() => {
        const set = new Set(rawSectors.map(s => s.sector));
        pool.forEach(p => { if (p.sector) set.add(p.sector); });
        return Array.from(set).sort();
    }, [rawSectors, pool]);

    return (
        <div className="page market-overview-page">
            {/* Header + Reload & Last Reloaded Timestamp */}
            <header className="mo-header">
                <div className="mo-header__left">
                    <h1 className="mo-title">
                        <Globe size={24} className="text-gold" />
                        Market Overview
                    </h1>
                    <p className="mo-subtitle">
                        Indian &amp; Global indices, Large/Mid/Small Cap movers, 52-week extremes, volume leaders &amp; live screener.
                    </p>
                </div>

                <div className="mo-header__right">
                    <div className="mo-reload-meta" title="Cached in this session until you click Reload">
                        <Clock size={13} />
                        <span>Last reloaded: <strong>{fmtReloadStamp(lastReloadedAt)}</strong></span>
                    </div>
                    <button
                        type="button"
                        className="mo-reload-btn"
                        onClick={() => fetchOverview({ force: true })}
                        disabled={loading || reloading}
                    >
                        <RefreshCw size={14} className={reloading || loading ? 'ts-spin' : ''} />
                        <span>{reloading ? 'Reloading...' : 'Reload'}</span>
                    </button>
                </div>
            </header>

            {error && (
                <div className="alert alert--error" style={{ marginBottom: '1rem' }}>
                    {error}
                </div>
            )}

            {loading ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    <KpiSkeleton count={4} />
                    <TableSkeleton rows={6} cols={5} />
                </div>
            ) : overview && (
                <>
                    {/* 1. Indian Indices Strip */}
                    <section className="mo-section">
                        <div className="mo-section__head">
                            <div className="mo-section__title">
                                <Activity size={16} className="text-gold" />
                                <h2>Indian Indices</h2>
                                <span className="mo-badge-count">{indianIndices.length}</span>
                            </div>
                            {indianIndices.length > 8 && (
                                <button
                                    type="button"
                                    className="mo-link-btn"
                                    onClick={() => setIndicesExpanded(p => !p)}
                                >
                                    {indicesExpanded ? 'Show Less' : `View All (${indianIndices.length})`}
                                </button>
                            )}
                        </div>
                        <div className="mo-index-grid">
                            {visibleIndianIndices.map(idx => {
                                const isUp = idx.percentChange >= 0;
                                const isVix = idx.symbol === 'INDIA VIX';
                                const clickable = Boolean(idx.chartSymbol);
                                return (
                                    <div
                                        key={idx.symbol}
                                        className={`mo-index-card ${clickable ? 'is-clickable' : ''}`}
                                        onClick={() => clickable && navigate(`/charts?symbol=${encodeURIComponent(idx.chartSymbol)}`)}
                                        title={clickable ? `Open ${idx.label} Chart` : idx.label}
                                    >
                                        <div className="mo-index-card__top">
                                            <span className="mo-index-card__name">{idx.label}</span>
                                            <span className="mo-index-card__cat">{idx.category}</span>
                                        </div>
                                        <div className="mo-index-card__price">
                                            {isVix ? idx.price.toFixed(2) : idx.price.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                        </div>
                                        <div className={`mo-index-card__chg ${isUp ? 'is-up' : 'is-down'}`}>
                                            {isUp ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                                            <span>
                                                {idx.change >= 0 ? '+' : ''}{idx.change.toFixed(2)} ({isUp ? '+' : ''}{idx.percentChange.toFixed(2)}%)
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </section>

                    {/* 2. Global Benchmarks, Commodities & Forex */}
                    <section className="mo-section">
                        <div className="mo-section__head">
                            <div className="mo-section__title">
                                <Globe size={16} className="text-gold" />
                                <h2>Global Markets &amp; Commodities</h2>
                                <span className="mo-badge-count">XAU/USD • Brent • NASDAQ</span>
                            </div>
                        </div>
                        <div className="mo-index-grid mo-index-grid--global">
                            {globalIndices.map(g => {
                                const isUp = g.percentChange >= 0;
                                return (
                                    <div key={g.symbol} className="mo-index-card">
                                        <div className="mo-index-card__top">
                                            <span className="mo-index-card__name">{g.label}</span>
                                            <span className="mo-index-card__cat">{g.category}</span>
                                        </div>
                                        <div className="mo-index-card__price">
                                            {fmtPrice(g.price, g.currency)}
                                        </div>
                                        <div className={`mo-index-card__chg ${isUp ? 'is-up' : 'is-down'}`}>
                                            {isUp ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                                            <span>
                                                {g.change >= 0 ? '+' : ''}{g.change.toFixed(2)} ({isUp ? '+' : ''}{g.percentChange.toFixed(2)}%)
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </section>

                    {/* 2B. Sector-Wise Heat Map */}
                    {sectorTiles.length > 0 && (
                        <section className="mo-section">
                            <div className="mo-heatmap-head">
                                <div className="mo-section__title" style={{ flexWrap: 'wrap' }}>
                                    <LayoutGrid size={16} className="text-gold" />
                                    <h2>Sector-Wise Heat Map</h2>
                                    <span className="mo-badge-count">
                                        {heatmapBreadthSummary.sectors} Sectors · {capFilter === 'all' ? 'All Caps' : `${capFilter} Cap`}
                                    </span>
                                    <span className="mo-heatmap-breadth-pill">
                                        <strong className="is-up">{heatmapBreadthSummary.adv}▲</strong>
                                        <span>/</span>
                                        <strong className="is-down">{heatmapBreadthSummary.dec}▼</strong>
                                    </span>
                                </div>

                                <div className="mo-heatmap-controls">
                                    <div className="mo-cap-pills mo-heatmap-toggle">
                                        <button
                                            type="button"
                                            className={`mo-cap-btn ${heatmapMetric === 'weighted' ? 'active' : ''}`}
                                            onClick={() => setHeatmapMetric('weighted')}
                                            title="Weighted by Constituent Market Capitalization"
                                        >
                                            M.Cap Weighted
                                        </button>
                                        <button
                                            type="button"
                                            className={`mo-cap-btn ${heatmapMetric === 'equal' ? 'active' : ''}`}
                                            onClick={() => setHeatmapMetric('equal')}
                                            title="Equal Average Across Sector Constituents"
                                        >
                                            Equal Avg
                                        </button>
                                    </div>

                                    <select
                                        className="mo-filter-select mo-heatmap-sort"
                                        value={heatmapSort}
                                        onChange={(e) => setHeatmapSort(e.target.value)}
                                        aria-label="Sort sector heat map"
                                    >
                                        <option value="mcap">Sort: M.Cap Weight</option>
                                        <option value="gainers">Sort: Top Gaining</option>
                                        <option value="losers">Sort: Top Losing</option>
                                        <option value="breadth">Sort: Breadth %</option>
                                    </select>
                                </div>
                            </div>

                            <div className="mo-heatmap-legend">
                                <span className="mo-heatmap-hint">Click any sector block to inspect constituent stocks</span>
                                <div className="mo-legend-scale">
                                    <span className="mo-legend-chip is-neg-3">≤ -2.5%</span>
                                    <span className="mo-legend-chip is-neg-2">-1%</span>
                                    <span className="mo-legend-chip is-neg-1">&lt; 0%</span>
                                    <span className="mo-legend-chip is-flat">0%</span>
                                    <span className="mo-legend-chip is-pos-1">&gt; 0%</span>
                                    <span className="mo-legend-chip is-pos-2">+1%</span>
                                    <span className="mo-legend-chip is-pos-3">≥ +2.5%</span>
                                </div>
                            </div>

                            <div className="mo-sector-heatmap-grid">
                                {sectorTiles.map((sec) => {
                                    const tierClass = getHeatTierClass(sec.displayChg);
                                    const spanClass = getSectorSpanClass(sec.mcapRank, sectorTiles.length);
                                    const isSelected = selectedSectorName === sec.sector;
                                    const previewStocks = sec.stocks.slice(0, sec.mcapRank < 2 ? 4 : 2);
                                    return (
                                        <button
                                            key={sec.sector}
                                            type="button"
                                            className={`mo-sector-tile ${tierClass} ${spanClass} ${isSelected ? 'is-selected' : ''}`}
                                            onClick={() => setSelectedSectorName(prev => prev === sec.sector ? null : sec.sector)}
                                            aria-expanded={isSelected}
                                        >
                                            <div className="mo-sector-tile__top">
                                                <span className="mo-sector-tile__name">{sec.sector}</span>
                                                <span className="mo-sector-tile__count">{sec.stockCount}</span>
                                            </div>

                                            <div className="mo-sector-tile__pct">
                                                {sec.displayChg >= 0 ? '+' : ''}{sec.displayChg.toFixed(2)}%
                                            </div>

                                            {previewStocks.length > 0 && (
                                                <div className="mo-sector-tile__movers">
                                                    {previewStocks.map(st => (
                                                        <span key={st.symbol} className="mo-mini-ticker">
                                                            <span>{st.symbol}</span>
                                                            <strong className={st.percentChange >= 0 ? 'is-up' : 'is-down'}>
                                                                {st.percentChange >= 0 ? '+' : ''}{st.percentChange.toFixed(1)}%
                                                            </strong>
                                                        </span>
                                                    ))}
                                                </div>
                                            )}

                                            <div className="mo-sector-tile__bottom">
                                                <div className="mo-breadth-track" title={`${sec.advances} Advancing · ${sec.declines} Declining`}>
                                                    <div className="mo-breadth-fill" style={{ width: `${sec.advancePct}%` }} />
                                                </div>
                                                <div className="mo-sector-tile__meta">
                                                    <span>{sec.advances}▲ {sec.declines}▼</span>
                                                    <span>{fmtMarketCap(sec.totalMarketCapCr)}</span>
                                                </div>
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>

                            {/* Selected Sector Constituent Stock Heat Map */}
                            {activeHeatmapSector && (
                                <div className="mo-sector-drilldown">
                                    <div className="mo-sector-drilldown__head">
                                        <div className="mo-sector-drilldown__title">
                                            <h3>{activeHeatmapSector.sector}</h3>
                                            <span className={`mo-pct-pill ${activeHeatmapSector.displayChg >= 0 ? 'is-up' : 'is-down'}`}>
                                                {activeHeatmapSector.displayChg >= 0 ? '+' : ''}{activeHeatmapSector.displayChg.toFixed(2)}%
                                                ({heatmapMetric === 'weighted' ? 'M.Cap Wt' : 'Equal Avg'})
                                            </span>
                                            <span className="mo-panel__count">
                                                {activeHeatmapSector.advances} Advancing · {activeHeatmapSector.declines} Declining · {fmtMarketCap(activeHeatmapSector.totalMarketCapCr)}
                                            </span>
                                        </div>

                                        <div className="mo-sector-drilldown__actions">
                                            <button
                                                type="button"
                                                className="mo-link-btn"
                                                onClick={() => {
                                                    setSectorFilter(activeHeatmapSector.sector);
                                                    setPulseTab('screener');
                                                }}
                                            >
                                                Filter Screener by Sector
                                            </button>
                                            <button
                                                type="button"
                                                className="mo-act-btn"
                                                onClick={() => setSelectedSectorName(null)}
                                                aria-label="Close sector breakdown"
                                            >
                                                <X size={14} />
                                            </button>
                                        </div>
                                    </div>

                                    {activeHeatmapSector.stocks.length === 0 ? (
                                        <div className="mo-empty">No {capFilter} Cap constituents captured in top snapshot for this sector.</div>
                                    ) : (
                                        <div className="mo-stock-heatmap-grid">
                                            {activeHeatmapSector.stocks.map((st, idx) => {
                                                const stTier = getHeatTierClass(st.percentChange);
                                                return (
                                                    <div
                                                        key={st.symbol}
                                                        className={`mo-stock-heat-tile ${stTier} ${idx < 3 ? 'is-leader' : ''}`}
                                                    >
                                                        <div className="mo-stock-heat-tile__head">
                                                            <span className="mo-stock-heat-tile__sym">{st.symbol}</span>
                                                            <span className="mo-stock-heat-tile__cap">{st.capTier[0]}</span>
                                                        </div>
                                                        <div className="mo-stock-heat-tile__chg">
                                                            {st.percentChange >= 0 ? '+' : ''}{st.percentChange.toFixed(2)}%
                                                        </div>
                                                        <div className="mo-stock-heat-tile__foot">
                                                            <span className="mo-stock-heat-tile__price">{fmtPrice(st.price)}</span>
                                                            <div className="mo-stock-heat-tile__btns">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => navigate(`/charts?symbol=${encodeURIComponent(st.symbol)}`)}
                                                                    title={`Chart ${st.symbol}`}
                                                                >
                                                                    <CandlestickChart size={11} />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => navigate(`/analysis?symbol=${encodeURIComponent(st.symbol)}`)}
                                                                    title={`Research ${st.symbol}`}
                                                                >
                                                                    <Microscope size={11} />
                                                                </button>
                                                            </div>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            )}
                        </section>
                    )}

                    {/* 3. Market Movers, 52W Extremes, Volume & Unified Screener */}
                    <section className="mo-section mo-screener-shell">
                        {/* Tabs & Cap Tier Segmented Selector */}
                        <div className="mo-toolbar">
                            <div className="mo-tabs">
                                {PULSE_TABS.map(tab => {
                                    const Icon = tab.icon;
                                    return (
                                        <button
                                            key={tab.id}
                                            type="button"
                                            className={`mo-tab-btn ${pulseTab === tab.id ? 'active' : ''}`}
                                            onClick={() => setPulseTab(tab.id)}
                                        >
                                            <Icon size={14} />
                                            <span>{tab.label}</span>
                                        </button>
                                    );
                                })}
                            </div>

                            <div className="mo-cap-pills">
                                {CAP_OPTIONS.map(opt => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        className={`mo-cap-btn ${capFilter === opt.id ? 'active' : ''}`}
                                        onClick={() => setCapFilter(opt.id)}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Unified Screener Filter Bar */}
                        <div className="mo-filter-bar">
                            <div className="mo-search-box">
                                <Search size={14} />
                                <input
                                    type="text"
                                    placeholder="Filter symbol or company (e.g. RELIANCE, TATAMOTORS)..."
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                />
                                {searchQuery && (
                                    <button type="button" onClick={() => setSearchQuery('')} aria-label="Clear search">
                                        <X size={13} />
                                    </button>
                                )}
                            </div>

                            <select
                                className="mo-filter-select"
                                value={sectorFilter}
                                onChange={(e) => setSectorFilter(e.target.value)}
                                aria-label="Sector filter"
                            >
                                <option value="all">Sector: All Sectors</option>
                                {availableSectorNames.map(sec => (
                                    <option key={sec} value={sec}>{sec}</option>
                                ))}
                            </select>

                            <select
                                className="mo-filter-select"
                                value={signalFilter}
                                onChange={(e) => {
                                    setSignalFilter(e.target.value);
                                    if (e.target.value !== 'all' && pulseTab !== 'screener') {
                                        setPulseTab('screener');
                                    }
                                }}
                                aria-label="Screener signal filter"
                            >
                                <option value="all">Screener: All Signals</option>
                                <option value="gainers">Gainers (&gt; 0%)</option>
                                <option value="strong_gainers">Strong Gainers (≥ +3%)</option>
                                <option value="losers">Losers (&lt; 0%)</option>
                                <option value="strong_losers">Big Losers (≤ -3%)</option>
                                <option value="near_52h">Near 52W High (≤ 5% away)</option>
                                <option value="near_52l">Near 52W Low (≤ 10% above)</option>
                                <option value="vol_spike">Volume Shockers (≥ 1.8x Avg)</option>
                            </select>

                            <select
                                className="mo-filter-select"
                                value={priceBand}
                                onChange={(e) => setPriceBand(e.target.value)}
                                aria-label="Price band filter"
                            >
                                <option value="all">Price: Any</option>
                                <option value="under500">Under ₹500</option>
                                <option value="500_2000">₹500 – ₹2,000</option>
                                <option value="above2000">Above ₹2,000</option>
                            </select>

                            {hasActiveScreenerFilter && (
                                <button type="button" className="mo-reset-btn" onClick={handleResetFilters}>
                                    <RotateCcw size={12} /> Reset
                                </button>
                            )}
                        </div>

                        {/* TAB 1: TOP MOVERS & LOSERS (Small / Mid / Large Cap) */}
                        {pulseTab === 'movers' && (
                            <div className="mo-two-col">
                                {/* Top Gainers */}
                                <div className="mo-panel">
                                    <div className="mo-panel__head">
                                        <span className="mo-panel__title is-up">
                                            <TrendingUp size={15} /> Top Gainers ({capFilter === 'all' ? 'All Caps' : `${capFilter} Cap`})
                                        </span>
                                        <span className="mo-panel__count">{activeGainers.length} stocks</span>
                                    </div>
                                    <div className="mo-stock-list">
                                        {activeGainers.length === 0 ? (
                                            <div className="mo-empty">No gainers match the selected filters.</div>
                                        ) : activeGainers.map(s => (
                                            <div key={s.symbol} className="mo-stock-row">
                                                <div className="mo-stock-row__left">
                                                    <StockLogo symbol={s.symbol} size={26} />
                                                    <div style={{ minWidth: 0 }}>
                                                        <div className="mo-stock-sym">
                                                            <span>{s.symbol}</span>
                                                            <span className={`mo-cap-chip is-${s.capTier.toLowerCase()}`}>{s.capTier}</span>
                                                        </div>
                                                        <div className="mo-stock-sub">
                                                            {fmtMarketCap(s.marketCapCr)} · Vol {fmtVolume(s.volume)}
                                                            {s.volRatio >= 1.5 && <strong className="mo-vol-tag"> ({s.volRatio}x)</strong>}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="mo-stock-row__right">
                                                    <div className="mo-stock-nums">
                                                        <span className="mo-stock-cmp">{fmtPrice(s.price)}</span>
                                                        <span className="mo-pct-pill is-up">+{s.percentChange.toFixed(2)}%</span>
                                                    </div>
                                                    {renderStockActions(s.symbol)}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                {/* Top Losers */}
                                <div className="mo-panel">
                                    <div className="mo-panel__head">
                                        <span className="mo-panel__title is-down">
                                            <TrendingDown size={15} /> Top Losers ({capFilter === 'all' ? 'All Caps' : `${capFilter} Cap`})
                                        </span>
                                        <span className="mo-panel__count">{activeLosers.length} stocks</span>
                                    </div>
                                    <div className="mo-stock-list">
                                        {activeLosers.length === 0 ? (
                                            <div className="mo-empty">No losers match the selected filters.</div>
                                        ) : activeLosers.map(s => (
                                            <div key={s.symbol} className="mo-stock-row">
                                                <div className="mo-stock-row__left">
                                                    <StockLogo symbol={s.symbol} size={26} />
                                                    <div style={{ minWidth: 0 }}>
                                                        <div className="mo-stock-sym">
                                                            <span>{s.symbol}</span>
                                                            <span className={`mo-cap-chip is-${s.capTier.toLowerCase()}`}>{s.capTier}</span>
                                                        </div>
                                                        <div className="mo-stock-sub">
                                                            {fmtMarketCap(s.marketCapCr)} · Vol {fmtVolume(s.volume)}
                                                            {s.volRatio >= 1.5 && <strong className="mo-vol-tag"> ({s.volRatio}x)</strong>}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="mo-stock-row__right">
                                                    <div className="mo-stock-nums">
                                                        <span className="mo-stock-cmp">{fmtPrice(s.price)}</span>
                                                        <span className="mo-pct-pill is-down">{s.percentChange.toFixed(2)}%</span>
                                                    </div>
                                                    {renderStockActions(s.symbol)}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* TAB 2: 52-WEEK HIGH & 52-WEEK LOW */}
                        {pulseTab === '52w' && (
                            <div className="mo-two-col">
                                {/* 52W High */}
                                <div className="mo-panel">
                                    <div className="mo-panel__head">
                                        <span className="mo-panel__title is-up">
                                            <ArrowUpCircle size={15} /> 52-Week High Zone
                                        </span>
                                        <span className="mo-panel__count">{filtered52High.length} stocks</span>
                                    </div>
                                    <div className="mo-stock-list">
                                        {filtered52High.length === 0 ? (
                                            <div className="mo-empty">No stocks near 52W high match current filters.</div>
                                        ) : filtered52High.map(s => (
                                            <div key={s.symbol} className="mo-stock-row">
                                                <div className="mo-stock-row__left">
                                                    <StockLogo symbol={s.symbol} size={26} />
                                                    <div style={{ minWidth: 0 }}>
                                                        <div className="mo-stock-sym">
                                                            <span>{s.symbol}</span>
                                                            <span className={`mo-cap-chip is-${s.capTier.toLowerCase()}`}>{s.capTier}</span>
                                                        </div>
                                                        <div className="mo-stock-sub">
                                                            52H: {fmtPrice(s.high52)} · {s.pctFrom52High >= -0.5 ? 'At 52W High' : `${s.pctFrom52High}% from 52H`}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="mo-stock-row__right">
                                                    <div className="mo-stock-nums">
                                                        <span className="mo-stock-cmp">{fmtPrice(s.price)}</span>
                                                        <span className={`mo-pct-pill ${s.percentChange >= 0 ? 'is-up' : 'is-down'}`}>
                                                            {s.percentChange >= 0 ? '+' : ''}{s.percentChange.toFixed(2)}%
                                                        </span>
                                                    </div>
                                                    {renderStockActions(s.symbol)}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                {/* 52W Low */}
                                <div className="mo-panel">
                                    <div className="mo-panel__head">
                                        <span className="mo-panel__title is-down">
                                            <ArrowDownCircle size={15} /> 52-Week Low Zone
                                        </span>
                                        <span className="mo-panel__count">{filtered52Low.length} stocks</span>
                                    </div>
                                    <div className="mo-stock-list">
                                        {filtered52Low.length === 0 ? (
                                            <div className="mo-empty">No stocks near 52W low match current filters.</div>
                                        ) : filtered52Low.map(s => (
                                            <div key={s.symbol} className="mo-stock-row">
                                                <div className="mo-stock-row__left">
                                                    <StockLogo symbol={s.symbol} size={26} />
                                                    <div style={{ minWidth: 0 }}>
                                                        <div className="mo-stock-sym">
                                                            <span>{s.symbol}</span>
                                                            <span className={`mo-cap-chip is-${s.capTier.toLowerCase()}`}>{s.capTier}</span>
                                                        </div>
                                                        <div className="mo-stock-sub">
                                                            52L: {fmtPrice(s.low52)} · {s.pctFrom52Low <= 0.5 ? 'At 52W Low' : `+${s.pctFrom52Low}% above 52L`}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="mo-stock-row__right">
                                                    <div className="mo-stock-nums">
                                                        <span className="mo-stock-cmp">{fmtPrice(s.price)}</span>
                                                        <span className={`mo-pct-pill ${s.percentChange >= 0 ? 'is-up' : 'is-down'}`}>
                                                            {s.percentChange >= 0 ? '+' : ''}{s.percentChange.toFixed(2)}%
                                                        </span>
                                                    </div>
                                                    {renderStockActions(s.symbol)}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* TAB 3: HIGH VOLUME & VOLUME SHOCKERS */}
                        {pulseTab === 'volume' && (
                            <div className="mo-two-col">
                                <div className="mo-panel">
                                    <div className="mo-panel__head">
                                        <span className="mo-panel__title">
                                            <BarChart3 size={15} className="text-gold" /> Highest Traded Volume
                                        </span>
                                        <span className="mo-panel__count">{filteredVolume.leaders.length} stocks</span>
                                    </div>
                                    <div className="mo-stock-list">
                                        {filteredVolume.leaders.length === 0 ? (
                                            <div className="mo-empty">No volume leaders match current filters.</div>
                                        ) : filteredVolume.leaders.map(s => (
                                            <div key={s.symbol} className="mo-stock-row">
                                                <div className="mo-stock-row__left">
                                                    <StockLogo symbol={s.symbol} size={26} />
                                                    <div style={{ minWidth: 0 }}>
                                                        <div className="mo-stock-sym">
                                                            <span>{s.symbol}</span>
                                                            <span className={`mo-cap-chip is-${s.capTier.toLowerCase()}`}>{s.capTier}</span>
                                                        </div>
                                                        <div className="mo-stock-sub">
                                                            Vol: <strong>{fmtVolume(s.volume)}</strong>
                                                            {s.avgVolume > 0 && ` · Avg ${fmtVolume(s.avgVolume)}`}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="mo-stock-row__right">
                                                    <div className="mo-stock-nums">
                                                        <span className="mo-stock-cmp">{fmtPrice(s.price)}</span>
                                                        <span className={`mo-pct-pill ${s.percentChange >= 0 ? 'is-up' : 'is-down'}`}>
                                                            {s.percentChange >= 0 ? '+' : ''}{s.percentChange.toFixed(2)}%
                                                        </span>
                                                    </div>
                                                    {renderStockActions(s.symbol)}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                <div className="mo-panel">
                                    <div className="mo-panel__head">
                                        <span className="mo-panel__title">
                                            <Flame size={15} className="text-gold" /> Volume Shockers (vs 3M Avg)
                                        </span>
                                        <span className="mo-panel__count">{filteredVolume.shockers.length} stocks</span>
                                    </div>
                                    <div className="mo-stock-list">
                                        {filteredVolume.shockers.length === 0 ? (
                                            <div className="mo-empty">No volume shockers match current filters.</div>
                                        ) : filteredVolume.shockers.map(s => (
                                            <div key={s.symbol} className="mo-stock-row">
                                                <div className="mo-stock-row__left">
                                                    <StockLogo symbol={s.symbol} size={26} />
                                                    <div style={{ minWidth: 0 }}>
                                                        <div className="mo-stock-sym">
                                                            <span>{s.symbol}</span>
                                                            <span className="mo-vol-spike-badge">{s.volRatio}x Avg</span>
                                                        </div>
                                                        <div className="mo-stock-sub">
                                                            {s.capTier} Cap · Vol {fmtVolume(s.volume)}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="mo-stock-row__right">
                                                    <div className="mo-stock-nums">
                                                        <span className="mo-stock-cmp">{fmtPrice(s.price)}</span>
                                                        <span className={`mo-pct-pill ${s.percentChange >= 0 ? 'is-up' : 'is-down'}`}>
                                                            {s.percentChange >= 0 ? '+' : ''}{s.percentChange.toFixed(2)}%
                                                        </span>
                                                    </div>
                                                    {renderStockActions(s.symbol)}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* TAB 4: FULL INTERACTIVE SCREENER TABLE */}
                        {pulseTab === 'screener' && (
                            <div className="mo-panel">
                                <div className="mo-panel__head">
                                    <span className="mo-panel__title">
                                        <SlidersHorizontal size={15} className="text-gold" /> NSE Stock Screener
                                    </span>
                                    <span className="mo-panel__count">
                                        Showing {screenerRows.length} of {pool.length} live NSE stocks
                                    </span>
                                </div>

                                <div className="mo-table-wrap">
                                    <table className="mo-table">
                                        <thead>
                                            <tr>
                                                <th onClick={() => handleSort('symbol')} className="is-sortable">Stock</th>
                                                <th>Cap</th>
                                                <th onClick={() => handleSort('price')} className="is-sortable is-num">CMP ₹</th>
                                                <th onClick={() => handleSort('percentChange')} className="is-sortable is-num">Chg %</th>
                                                <th onClick={() => handleSort('volume')} className="is-sortable is-num">Volume</th>
                                                <th onClick={() => handleSort('marketCapCr')} className="is-sortable is-num">M.Cap</th>
                                                <th onClick={() => handleSort('pctFrom52High')} className="is-sortable">52W Range</th>
                                                <th onClick={() => handleSort('trailingPE')} className="is-sortable is-num">P/E</th>
                                                <th className="is-num">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {screenerRows.length === 0 ? (
                                                <tr>
                                                    <td colSpan={9} className="mo-empty">No stocks match your screener criteria. Try resetting filters.</td>
                                                </tr>
                                            ) : screenerRows.slice(0, 100).map(s => {
                                                const pos = compute52Pos(s.price, s.low52, s.high52);
                                                return (
                                                    <tr key={s.symbol}>
                                                        <td>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                                <StockLogo symbol={s.symbol} size={24} />
                                                                <div style={{ minWidth: 0 }}>
                                                                    <div style={{ fontWeight: 700, fontSize: '0.8rem', color: 'var(--color-text)' }}>{s.symbol}</div>
                                                                    <div style={{ fontSize: '0.67rem', color: 'var(--color-text-dim)', maxWidth: '150px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                        {s.name}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        </td>
                                                        <td>
                                                            <span className={`mo-cap-chip is-${s.capTier.toLowerCase()}`}>{s.capTier}</span>
                                                        </td>
                                                        <td className="is-num" style={{ fontWeight: 700 }}>{fmtPrice(s.price)}</td>
                                                        <td className="is-num">
                                                            <span className={`mo-pct-pill ${s.percentChange >= 0 ? 'is-up' : 'is-down'}`}>
                                                                {s.percentChange >= 0 ? '+' : ''}{s.percentChange.toFixed(2)}%
                                                            </span>
                                                        </td>
                                                        <td className="is-num">
                                                            <div>{fmtVolume(s.volume)}</div>
                                                            {s.volRatio >= 1.5 && (
                                                                <div style={{ fontSize: '0.64rem', color: 'var(--color-gold)', fontWeight: 700 }}>
                                                                    {s.volRatio}x Avg
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td className="is-num">{fmtMarketCap(s.marketCapCr)}</td>
                                                        <td>
                                                            {s.low52 && s.high52 ? (
                                                                <div className="mo-52w-bar-wrap" title={`52W Low ${fmtPrice(s.low52)} — High ${fmtPrice(s.high52)}`}>
                                                                    <div className="mo-52w-labels">
                                                                        <span>{Math.round(s.low52)}</span>
                                                                        <span>{Math.round(s.high52)}</span>
                                                                    </div>
                                                                    <div className="mo-52w-track">
                                                                        <div className="mo-52w-fill" style={{ width: `${pos}%` }} />
                                                                        <span className="mo-52w-dot" style={{ left: `${pos}%` }} />
                                                                    </div>
                                                                </div>
                                                            ) : '—'}
                                                        </td>
                                                        <td className="is-num">{s.trailingPE != null ? `${s.trailingPE}x` : '—'}</td>
                                                        <td className="is-num">{renderStockActions(s.symbol)}</td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}
                    </section>
                </>
            )}
        </div>
    );
}
