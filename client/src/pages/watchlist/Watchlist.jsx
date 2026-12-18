import { Fragment, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
    Search, TrendingUp, TrendingDown, Trash2, X, Plus,
    RefreshCw, Rocket, Check, CandlestickChart, ArrowUpDown, Layers, Microscope,
    CheckSquare, FolderPlus
} from 'lucide-react';
import { useConfirm } from '../../context/ConfirmContext';
import { TableSkeleton } from '../../components/common/Skeleton';
import api from '../../api/axios';
import { fetchBatchPricesCached } from '../../utils/priceClient';
import StockLogo from '../../components/common/StockLogo';
import StockChart from '../../components/common/StockChart';
import { useScrollLock } from '../../utils/useScrollLock';
import './Watchlist.css';

const SECTOR_CACHE_KEY = 'ts_watchlist_sectors_v1';

function readCachedSectors() {
    try {
        const raw = localStorage.getItem(SECTOR_CACHE_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
}

function inferLocalSector(sym, name) {
    const t = `${sym || ''} ${name || ''}`.toLowerCase();
    if (/jewel|diamond|gold|titan|kalyan|png|senco/.test(t)) return 'Jewellery & Consumer';
    if (/bank|financ|capital|groww|paytm|ltf|credit|invest|ventures|insur/.test(t)) return 'Banking & Finance';
    if (/tech|soft|info|tcs|wipro|hcl|e2e|netweb|systems/.test(t)) return 'IT & Technology';
    if (/pharma|health|hospital|cupid|cipla|lupin|medi/.test(t)) return 'Healthcare & Pharma';
    if (/auto|motor|maruti|eicher|hero|bajaj/.test(t)) return 'Automobiles';
    if (/steel|metal|hindalco|vedl|mining|coal/.test(t)) return 'Metals & Mining';
    if (/oil|reliance|ongc|power|energy|solar|ntpc/.test(t)) return 'Energy & Power';
    if (/dairy|food|honasa|itc|nestle|trent|nykaa|consum|fmcg/.test(t)) return 'FMCG & Consumer';
    if (/telecom|hfcl|stl|bharti|fibre|cable/.test(t)) return 'Telecom & Infra';
    if (/defence|aero|hal|bel|mazdock|aeroflex|engineer/.test(t)) return 'Capital Goods';
    return 'General';
}

export default function Watchlist() {
    const navigate = useNavigate();
    const confirmAction = useConfirm();

    const [categories, setCategories] = useState([]);
    const [symbols, setSymbols] = useState([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [suggestions, setSuggestions] = useState([]);
    const [isSearching, setIsSearching] = useState(false);
    const [loading, setLoading] = useState(true);
    const [activeCategory, setActiveCategory] = useState('');
    const [selectedForAdd, setSelectedForAdd] = useState(null); // { symbol, name }
    const [addingToCat, setAddingToCat] = useState(false);
    const [isSelecting, setIsSelecting] = useState(false);
    const [selectedIds, setSelectedIds] = useState([]);
    const [bulkTargetCategory, setBulkTargetCategory] = useState('');
    const [bulkActionLoading, setBulkActionLoading] = useState(false);
    const [bulkNotice, setBulkNotice] = useState('');
    const [prices, setPrices] = useState({});
    const [pricesLoading, setPricesLoading] = useState(false);
    const [sectors, setSectors] = useState(readCachedSectors);
    const [sortBy, setSortBy] = useState('default'); // 'default' | 'pct-desc' | 'pct-asc' | 'sector' | 'price-desc' | 'name-asc'
    const [sectorFilter, setSectorFilter] = useState('ALL');

    // New Category Modal
    const [showNewCategoryModal, setShowNewCategoryModal] = useState(false);
    const [newCategoryName, setNewCategoryName] = useState('');
    const [creatingCategory, setCreatingCategory] = useState(false);

    // Chart Popup Modal
    const [chartModalStock, setChartModalStock] = useState(null); // { symbol, ticker, name }

    useScrollLock(Boolean(chartModalStock || showNewCategoryModal));

    const searchTimeoutRef = useRef(null);
    const searchInputRef = useRef(null);
    const searchContainerRef = useRef(null);

    const fetchData = useCallback(async () => {
        try {
            setLoading(true);
            const [catsRes, symsRes] = await Promise.all([
                api.get('/watchlist/categories'),
                api.get('/watchlist')
            ]);

            if (catsRes.data.success) {
                setCategories(catsRes.data.data);
                if (catsRes.data.data.length > 0) {
                    setActiveCategory(prev => prev || catsRes.data.data[0].name);
                }
            }
            if (symsRes.data.success) {
                setSymbols(symsRes.data.data);
            }
        } catch (error) {
            console.error('Failed to fetch watchlist data', error);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    // Close suggestions/picker when clicking outside search area
    useEffect(() => {
        const handleOutside = (e) => {
            if (searchContainerRef.current && !searchContainerRef.current.contains(e.target)) {
                setSuggestions([]);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, []);

    const categoryCounts = useMemo(() => {
        const counts = {};
        symbols.forEach(s => {
            counts[s.category] = (counts[s.category] || 0) + 1;
        });
        return counts;
    }, [symbols]);

    const activeSymbols = useMemo(() => {
        return symbols.filter(s => s.category === activeCategory);
    }, [symbols, activeCategory]);

    // Fetch prices & sectors when active symbols change
    useEffect(() => {
        if (activeSymbols.length > 0) {
            fetchPrices(activeSymbols);
            fetchSectors(activeSymbols);
        } else {
            setPrices({});
        }
    }, [activeSymbols]);

    // Reset sector filter if switching categories drops that sector
    useEffect(() => {
        setSectorFilter('ALL');
    }, [activeCategory]);

    const fetchSectors = async (syms) => {
        try {
            const symbolList = syms.map(s => s.symbol).filter(Boolean);
            if (!symbolList.length) return;
            const { data } = await api.get(`/watchlist/sectors?symbols=${encodeURIComponent(symbolList.join(','))}`);
            if (data?.success && data?.data) {
                setSectors(prev => {
                    const merged = { ...prev, ...data.data };
                    try {
                        localStorage.setItem(SECTOR_CACHE_KEY, JSON.stringify(merged));
                    } catch { /* ignore storage quota errors */ }
                    return merged;
                });
            }
        } catch (err) {
            console.error('Failed to resolve watchlist sectors', err);
        }
    };

    const fetchPrices = async (syms) => {
        try {
            setPricesLoading(true);
            const symbolList = syms.map(s => s.symbol).filter(Boolean);
            const priceMap = await fetchBatchPricesCached(symbolList);
            if (priceMap) {
                setPrices(priceMap);
            }
        } catch (error) {
            console.error('Failed to fetch prices', error);
        } finally {
            setPricesLoading(false);
        }
    };

    const sectorOptions = useMemo(() => {
        const counts = new Map();
        activeSymbols.forEach(item => {
            const clean = String(item.symbol || '').split(':').pop().trim().toUpperCase();
            const sec = sectors[item.symbol] || sectors[clean] || inferLocalSector(clean, item.name);
            counts.set(sec, (counts.get(sec) || 0) + 1);
        });
        return Array.from(counts.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([name, count]) => ({ name, count }));
    }, [activeSymbols, sectors]);

    const sortedActiveSymbols = useMemo(() => {
        const enriched = activeSymbols.map(item => {
            const clean = String(item.symbol || '').split(':').pop().trim().toUpperCase();
            const quote = prices[item.symbol];
            const pct = quote?.percentChange != null ? Number(quote.percentChange) : null;
            const price = quote?.price != null ? Number(quote.price) : null;
            const sector = sectors[item.symbol] || sectors[clean] || inferLocalSector(clean, item.name);
            return { item, quote, pct, price, sector, ticker: clean };
        });

        const filtered = sectorFilter === 'ALL'
            ? enriched
            : enriched.filter(e => e.sector === sectorFilter);

        const copy = [...filtered];
        if (sortBy === 'pct-desc') {
            copy.sort((a, b) => (b.pct ?? -999999) - (a.pct ?? -999999));
        } else if (sortBy === 'pct-asc') {
            copy.sort((a, b) => (a.pct ?? 999999) - (b.pct ?? 999999));
        } else if (sortBy === 'sector') {
            copy.sort((a, b) => {
                const secCmp = a.sector.localeCompare(b.sector);
                if (secCmp !== 0) return secCmp;
                return (b.pct ?? -999999) - (a.pct ?? -999999);
            });
        } else if (sortBy === 'price-desc') {
            copy.sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
        } else if (sortBy === 'name-asc') {
            copy.sort((a, b) => (a.item.name || a.ticker).localeCompare(b.item.name || b.ticker));
        }
        return copy;
    }, [activeSymbols, prices, sectors, sectorFilter, sortBy]);

    // Market breadth summary for active watchlist
    const listSummary = useMemo(() => {
        let gainers = 0;
        let losers = 0;
        activeSymbols.forEach(item => {
            const p = prices[item.symbol];
            if (p && p.change !== undefined && p.change !== null) {
                if (Number(p.change) >= 0) gainers++;
                else losers++;
            }
        });
        return { total: activeSymbols.length, gainers, losers };
    }, [activeSymbols, prices]);

    const lastUpdated = useMemo(() => {
        if (activeSymbols.length === 0) return null;
        const latest = activeSymbols.reduce((latestDate, current) => {
            const currentDate = new Date(current.created_at);
            return currentDate > latestDate ? currentDate : latestDate;
        }, new Date(0));

        return latest.toLocaleString('en-IN', {
            dateStyle: 'medium',
            timeStyle: 'short'
        });
    }, [activeSymbols]);

    const handleSearch = (e) => {
        const query = e.target.value;
        setSearchQuery(query);
        setSelectedForAdd(null);

        if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

        if (query.trim().length < 2) {
            setSuggestions([]);
            return;
        }

        searchTimeoutRef.current = setTimeout(async () => {
            try {
                setIsSearching(true);
                const { data } = await api.get(`/watchlist/search?q=${encodeURIComponent(query.trim())}`);
                if (data.success) {
                    setSuggestions(data.data || []);
                }
            } catch (error) {
                console.error('Search failed', error);
            } finally {
                setIsSearching(false);
            }
        }, 420);
    };

    const clearSearch = () => {
        setSearchQuery('');
        setSuggestions([]);
        setSelectedForAdd(null);
    };

    const confirmAddSymbol = async (category) => {
        if (!selectedForAdd || addingToCat) return;
        setAddingToCat(true);
        try {
            const { data } = await api.post('/watchlist', {
                symbol: selectedForAdd.symbol,
                name: selectedForAdd.name,
                category
            });
            if (data.success) {
                setSearchQuery('');
                setSuggestions([]);
                setSelectedForAdd(null);
                setActiveCategory(category);
                fetchData();
                window.dispatchEvent(new Event('watchlist-updated'));
            }
        } catch (error) {
            console.error('Failed to add the stock', error);
        } finally {
            setAddingToCat(false);
        }
    };

    const removeSymbol = async (id) => {
        confirmAction({
            title: 'Remove Stock',
            message: 'Are you sure you want to remove this stock from your watchlist?',
            variant: 'danger',
            onConfirm: async () => {
                try {
                    const { data } = await api.delete(`/watchlist/${id}`);
                    if (data.success) {
                        fetchData();
                        window.dispatchEvent(new Event('watchlist-updated'));
                    }
                } catch (error) {
                    console.error('Failed to remove symbol', error);
                }
            }
        });
    };

    const handleDeleteCategory = (categoryName) => {
        const targetCategory = categories.find(c => c.name === categoryName);
        if (!targetCategory) return;

        const count = symbols.filter(s => s.category === categoryName).length;
        const msg = count > 0
            ? `Are you sure you want to delete the "${categoryName}" watchlist? This will permanently delete all ${count} stock${count > 1 ? 's' : ''} in this watchlist.`
            : `Are you sure you want to delete the "${categoryName}" watchlist?`;

        confirmAction({
            title: 'Delete Watchlist',
            message: msg,
            variant: 'danger',
            onConfirm: async () => {
                try {
                    const { data } = await api.delete(`/watchlist/categories/${targetCategory.id}`);
                    if (data.success) {
                        const updatedCats = categories.filter(c => c.id !== targetCategory.id);
                        setCategories(updatedCats);
                        setSymbols(prev => prev.filter(s => s.category !== categoryName));
                        if (activeCategory === categoryName) {
                            setActiveCategory(updatedCats.length > 0 ? updatedCats[0].name : '');
                        }
                        setIsSelecting(false);
                        setSelectedIds([]);
                        window.dispatchEvent(new Event('watchlist-updated'));
                        fetchData();
                    }
                } catch (error) {
                    console.error('Failed to delete watchlist category', error);
                }
            }
        });
    };

    const otherCategories = useMemo(
        () => categories.filter(c => c.name !== activeCategory),
        [categories, activeCategory]
    );

    useEffect(() => {
        setSelectedIds([]);
        setBulkNotice('');
        if (otherCategories.length > 0) {
            setBulkTargetCategory(prev => (otherCategories.some(c => c.name === prev) ? prev : otherCategories[0].name));
        } else {
            setBulkTargetCategory('');
        }
    }, [activeCategory, otherCategories]);

    const toggleSelectId = (rowId) => {
        setSelectedIds(prev => (
            prev.includes(rowId) ? prev.filter(id => id !== rowId) : [...prev, rowId]
        ));
    };

    const allVisibleIds = useMemo(
        () => sortedActiveSymbols.map(e => e.item.id),
        [sortedActiveSymbols]
    );
    const allVisibleSelected = allVisibleIds.length > 0 && allVisibleIds.every(id => selectedIds.includes(id));

    const toggleSelectAll = () => {
        if (allVisibleSelected) {
            setSelectedIds([]);
        } else {
            setSelectedIds(allVisibleIds);
        }
    };

    const handleBulkAddToCategory = async () => {
        if (!bulkTargetCategory || selectedIds.length === 0 || bulkActionLoading) return;
        const selectedRows = activeSymbols.filter(s => selectedIds.includes(s.item?.id ?? s.id));
        const itemsToAdd = selectedRows.map(s => ({ symbol: s.symbol, name: s.name }));
        if (itemsToAdd.length === 0) return;

        setBulkActionLoading(true);
        setBulkNotice('');
        try {
            const { data } = await api.post('/watchlist/bulk-add', {
                items: itemsToAdd,
                category: bulkTargetCategory,
            });
            if (data.success) {
                setBulkNotice(`Added ${itemsToAdd.length} stock${itemsToAdd.length > 1 ? 's' : ''} to ${bulkTargetCategory}`);
                setSelectedIds([]);
                fetchData();
                window.dispatchEvent(new Event('watchlist-updated'));
            }
        } catch (err) {
            console.error('Bulk add failed', err);
        } finally {
            setBulkActionLoading(false);
        }
    };

    const handleBulkDelete = () => {
        if (selectedIds.length === 0 || bulkActionLoading) return;
        const count = selectedIds.length;
        confirmAction({
            title: 'Delete Selected Stocks',
            message: `Remove ${count} selected stock${count > 1 ? 's' : ''} from "${activeCategory}"? Other watchlists containing these stocks will not be affected.`,
            variant: 'danger',
            onConfirm: async () => {
                setBulkActionLoading(true);
                setBulkNotice('');
                try {
                    const { data } = await api.post('/watchlist/bulk-delete', { ids: selectedIds });
                    if (data.success) {
                        setSelectedIds([]);
                        setIsSelecting(false);
                        fetchData();
                        window.dispatchEvent(new Event('watchlist-updated'));
                    }
                } catch (err) {
                    console.error('Bulk delete failed', err);
                } finally {
                    setBulkActionLoading(false);
                }
            },
        });
    };

    const createNewCategory = async (e) => {
        e.preventDefault();
        const trimmed = newCategoryName.trim();
        if (!trimmed || creatingCategory) return;
        setCreatingCategory(true);
        try {
            const { data } = await api.post('/watchlist/categories', { name: trimmed });
            if (data.success) {
                setNewCategoryName('');
                setShowNewCategoryModal(false);
                await fetchData();
                setActiveCategory(trimmed);
            }
        } catch (error) {
            console.error('Failed to create category', error);
        } finally {
            setCreatingCategory(false);
        }
    };

    const cleanTicker = (raw) => String(raw || '').split(':').pop().trim();

    return (
        <div className="page watchlist-page">
            {/* Header */}
            <header className="page__header watchlist-header">
                <h1 className="page__title" style={{ margin: 0 }}>Watchlist</h1>

                <div className="watchlist-header__actions">
                    {activeSymbols.length > 0 && (
                        <button
                            type="button"
                            className="btn btn--secondary btn--small"
                            onClick={() => fetchPrices(activeSymbols)}
                            disabled={pricesLoading}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                        >
                            <RefreshCw size={13} className={pricesLoading ? 'spin' : ''} />
                            <span>{pricesLoading ? 'Refreshing...' : 'Refresh'}</span>
                        </button>
                    )}
                    <button
                        type="button"
                        className="btn btn--primary btn--small"
                        onClick={() => setShowNewCategoryModal(true)}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                    >
                        <Plus size={14} />
                        <span>New Watchlist</span>
                    </button>
                </div>
            </header>

            {/* Top Command Bar: Search + List Breadth Summary */}
            <div className="watchlist-toolbar-card">
                <div className="watchlist-search" ref={searchContainerRef}>
                    <div className="watchlist-search-input-wrap">
                        <span className="watchlist-search-icon"><Search size={16} /></span>
                        <input
                            ref={searchInputRef}
                            type="text"
                            placeholder="Search company to add (e.g. Reliance, TCS, HDFC)..."
                            value={searchQuery}
                            onChange={handleSearch}
                            className="form-input watchlist-search__input"
                        />
                        {isSearching ? (
                            <div className="watchlist-search__loader" />
                        ) : (searchQuery || selectedForAdd) && (
                            <button
                                type="button"
                                className="watchlist-search__clear"
                                onClick={clearSearch}
                                title="Clear search"
                            >
                                <X size={15} />
                            </button>
                        )}
                    </div>

                    {suggestions.length > 0 && !selectedForAdd && (
                        <div className="watchlist-suggestions">
                            {suggestions.map((s, i) => (
                                <button
                                    key={i}
                                    type="button"
                                    onClick={() => {
                                        if (categories.length === 1) {
                                            // Directly select for the single watchlist
                                            setSelectedForAdd(s);
                                        } else {
                                            setSelectedForAdd(s);
                                        }
                                    }}
                                    className="watchlist-suggestion-btn"
                                >
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '9px', minWidth: 0 }}>
                                        <StockLogo symbol={s.symbol} size={24} />
                                        <span className="watchlist-suggestion-name">{s.name}</span>
                                    </span>
                                    <span className="watchlist-suggestion-symbol">{cleanTicker(s.symbol)}</span>
                                </button>
                            ))}
                        </div>
                    )}

                    {/* Category Picker Overlay */}
                    {selectedForAdd && (
                        <div className="watchlist-add-modal">
                            <div className="watchlist-add-modal__header">
                                <h4>Add Stock to Watchlist</h4>
                                <button
                                    type="button"
                                    onClick={() => setSelectedForAdd(null)}
                                    style={{ background: 'none', border: 'none', color: 'var(--color-text-dim)', cursor: 'pointer', padding: 2 }}
                                >
                                    <X size={15} />
                                </button>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <StockLogo symbol={selectedForAdd.symbol} size={26} />
                                <div>
                                    <p className="watchlist-add-stock-name">{selectedForAdd.name}</p>
                                    <span style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)' }}>{selectedForAdd.symbol}</span>
                                </div>
                            </div>
                            <div className="watchlist-add-options">
                                {categories.length === 0 ? (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSelectedForAdd(null);
                                            setShowNewCategoryModal(true);
                                        }}
                                        className="btn btn--primary btn--small"
                                    >
                                        + Create Watchlist First
                                    </button>
                                ) : (
                                    categories.map(cat => {
                                        const targetClean = cleanTicker(selectedForAdd.symbol);
                                        const alreadyInCat = symbols.some(
                                            s => s.category === cat.name && cleanTicker(s.symbol) === targetClean
                                        );
                                        return (
                                            <button
                                                key={cat.id}
                                                type="button"
                                                onClick={() => confirmAddSymbol(cat.name)}
                                                disabled={addingToCat}
                                                className={`btn btn--small ${cat.name === activeCategory ? 'btn--primary' : 'btn--secondary'}`}
                                            >
                                                {alreadyInCat ? `✓ ${cat.name}` : `+ ${cat.name}`}
                                            </button>
                                        );
                                    })
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {/* Live Watchlist Summary Pills — desktop only (keeps mobile uncluttered) */}
                {activeCategory && (
                    <div className="watchlist-summary-pills hide-mobile">
                        <span className="watchlist-stat-pill">
                            <span>{listSummary.total} Stock{listSummary.total === 1 ? '' : 's'}</span>
                        </span>
                        {listSummary.total > 0 && !pricesLoading && (
                            <>
                                <span className="watchlist-stat-pill watchlist-stat-pill--up">
                                    <TrendingUp size={13} /> {listSummary.gainers} Up
                                </span>
                                <span className="watchlist-stat-pill watchlist-stat-pill--down">
                                    <TrendingDown size={13} /> {listSummary.losers} Down
                                </span>
                            </>
                        )}
                    </div>
                )}
            </div>

            {/* Category Tabs + Main Watchlist Table */}
            <div className="watchlist-main-wrapper">
                <div className="watchlist-tabs-header">
                    <div className="watchlist-tabs">
                        {categories.map(cat => (
                            <div key={cat.id} className="watchlist-tab-item">
                                <button
                                    type="button"
                                    className={`watchlist-tab ${activeCategory === cat.name ? 'active' : ''}`}
                                    onClick={() => setActiveCategory(cat.name)}
                                >
                                    <span>{cat.name}</span>
                                    <span className="watchlist-tab__count">{categoryCounts[cat.name] || 0}</span>
                                    {isSelecting && (
                                        <span
                                            className="watchlist-tab__delete-btn"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleDeleteCategory(cat.name);
                                            }}
                                            title={`Delete "${cat.name}" watchlist`}
                                            aria-label={`Delete "${cat.name}" watchlist`}
                                        >
                                            <X size={11} />
                                        </span>
                                    )}
                                </button>
                            </div>
                        ))}
                        <button
                            type="button"
                            className="watchlist-tab watchlist-tab--add"
                            onClick={() => setShowNewCategoryModal(true)}
                        >
                            + New
                        </button>
                    </div>

                    <div className="watchlist-tabs-actions">
                        {lastUpdated && (
                            <span className="watchlist-last-updated hide-mobile">
                                Updated: {lastUpdated}
                            </span>
                        )}

                        {activeCategory && (
                            <button
                                type="button"
                                className="btn btn--danger btn--small"
                                onClick={() => handleDeleteCategory(activeCategory)}
                                title={`Delete entire "${activeCategory}" watchlist`}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                            >
                                <Trash2 size={13} />
                                <span>Delete<span className="hide-mobile"> List</span></span>
                            </button>
                        )}

                        <button
                            type="button"
                            className={`btn btn--small ${isSelecting ? 'btn--primary' : 'btn--secondary'}`}
                            onClick={() => {
                                setIsSelecting(prev => !prev);
                                setSelectedIds([]);
                                setBulkNotice('');
                            }}
                            disabled={categories.length === 0}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                        >
                            {isSelecting ? <><Check size={13} /> Done</> : <><CheckSquare size={13} /> Select</>}
                        </button>
                    </div>
                </div>

                {/* Sort (% High -> Low, Sector-wise) & Sector Filter Bar */}
                {!loading && activeSymbols.length > 0 && (
                    <div className="watchlist-sort-bar">
                        <div className="watchlist-sort-chips" role="group" aria-label="Sort watchlist">
                            <span className="watchlist-sort-label">
                                <ArrowUpDown size={13} /> Sort:
                            </span>
                            {[
                                { id: 'default', label: 'Default' },
                                { id: 'pct-desc', label: '% High → Low' },
                                { id: 'pct-asc', label: '% Low → High' },
                                { id: 'sector', label: 'Sector-wise' },
                                { id: 'price-desc', label: 'CMP' },
                            ].map(opt => (
                                <button
                                    key={opt.id}
                                    type="button"
                                    className={`watchlist-sort-chip ${sortBy === opt.id ? 'active' : ''}`}
                                    onClick={() => setSortBy(opt.id)}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>

                        <div className="watchlist-sector-select-wrap">
                            <Layers size={13} style={{ color: 'var(--color-text-dim)', flexShrink: 0 }} />
                            <select
                                className="watchlist-sector-select"
                                value={sectorFilter}
                                onChange={(e) => setSectorFilter(e.target.value)}
                                aria-label="Filter by sector"
                            >
                                <option value="ALL">All Sectors ({activeSymbols.length})</option>
                                {sectorOptions.map(sec => (
                                    <option key={sec.name} value={sec.name}>
                                        {sec.name} ({sec.count})
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>
                )}

                {/* Selection Bulk Action Bar */}
                {(isSelecting || bulkNotice) && !loading && (
                    <div className="watchlist-select-bar">
                        {isSelecting ? (
                            <>
                                <div className="watchlist-select-bar__left">
                                    <label className="watchlist-select-all-label">
                                        <input
                                            type="checkbox"
                                            className="watchlist-checkbox"
                                            checked={allVisibleSelected}
                                            onChange={toggleSelectAll}
                                        />
                                        <span>{allVisibleSelected ? 'Deselect All' : 'Select All'}</span>
                                    </label>
                                    <span className="watchlist-select-count">
                                        {selectedIds.length} selected
                                    </span>
                                </div>

                                {selectedIds.length > 0 && (
                                    <div className="watchlist-select-bar__actions">
                                        {otherCategories.length > 0 ? (
                                            <div className="watchlist-bulk-add-group">
                                                <select
                                                    className="watchlist-sector-select"
                                                    value={bulkTargetCategory}
                                                    onChange={(e) => setBulkTargetCategory(e.target.value)}
                                                    aria-label="Choose target watchlist"
                                                >
                                                    {otherCategories.map(cat => (
                                                        <option key={cat.id} value={cat.name}>
                                                            Add to: {cat.name}
                                                        </option>
                                                    ))}
                                                </select>
                                                <button
                                                    type="button"
                                                    className="btn btn--primary btn--small"
                                                    onClick={handleBulkAddToCategory}
                                                    disabled={bulkActionLoading || !bulkTargetCategory}
                                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                                >
                                                    <FolderPlus size={13} /> Add ({selectedIds.length})
                                                </button>
                                            </div>
                                        ) : (
                                            <button
                                                type="button"
                                                className="btn btn--secondary btn--small"
                                                onClick={() => setShowNewCategoryModal(true)}
                                            >
                                                + Create 2nd Watchlist
                                            </button>
                                        )}

                                        <button
                                            type="button"
                                            className="btn btn--danger btn--small"
                                            onClick={handleBulkDelete}
                                            disabled={bulkActionLoading}
                                            style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                        >
                                            <Trash2 size={13} /> Delete ({selectedIds.length})
                                        </button>
                                    </div>
                                )}
                            </>
                        ) : null}

                        {bulkNotice && (
                            <span className="watchlist-bulk-notice">{bulkNotice}</span>
                        )}
                    </div>
                )}

                <div className="watchlist-main">
                    {loading ? (
                        <div style={{ padding: '0.85rem' }}>
                            <TableSkeleton
                                rows={7}
                                cols={5}
                                caption="Fetching watchlist symbols & real-time market quotes..."
                                subcaption="Synchronizing live CMP and day price changes"
                            />
                        </div>
                    ) : categories.length === 0 ? (
                        <div className="watchlist-placeholder" style={{ maxWidth: '540px', margin: '0 auto' }}>
                            <div className="watchlist-placeholder-icon"><TrendingUp size={44} /></div>
                            <h3 style={{ margin: '0.35rem 0', fontSize: '1.15rem', color: 'var(--color-text)' }}>
                                Build Your First Stock Watchlist
                            </h3>
                            <p style={{ fontSize: '0.88rem', lineHeight: 1.6, color: 'var(--color-text-muted)', marginBottom: '1.15rem' }}>
                                Follow companies you are tracking and monitor their live market prices daily — before putting in real capital.
                            </p>
                            <div style={{
                                width: '100%',
                                textAlign: 'left',
                                background: 'var(--color-surface-alt)',
                                border: '1px solid var(--color-border)',
                                borderRadius: '10px',
                                padding: '0.9rem 1.1rem',
                                marginBottom: '1.25rem',
                                fontSize: '0.82rem',
                                lineHeight: 1.65,
                                color: 'var(--color-text-dim)'
                            }}>
                                <div><strong style={{ color: 'var(--color-gold)' }}>Step 1:</strong> Click <strong>+ Create Your First Watchlist</strong> below (e.g. &ldquo;Top Picks&rdquo; or &ldquo;Long Term&rdquo;).</div>
                                <div><strong style={{ color: 'var(--color-gold)' }}>Step 2:</strong> Use the search bar above to find any company (e.g. &ldquo;Reliance&rdquo; or &ldquo;Tata&rdquo;) and add it here.</div>
                            </div>
                            <button
                                type="button"
                                className="btn btn--primary"
                                onClick={() => setShowNewCategoryModal(true)}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
                            >
                                + Create Your First Watchlist
                            </button>
                        </div>
                    ) : activeSymbols.length === 0 ? (
                        <div className="watchlist-placeholder" style={{ maxWidth: '500px', margin: '0 auto' }}>
                            <div className="watchlist-placeholder-icon"><TrendingUp size={42} /></div>
                            <h3 style={{ margin: '0.35rem 0', fontSize: '1.1rem', color: 'var(--color-text)' }}>
                                Add Your First Stock to &ldquo;{activeCategory}&rdquo;
                            </h3>
                            <p style={{ fontSize: '0.86rem', lineHeight: 1.6, color: 'var(--color-text-muted)', marginBottom: '1.25rem' }}>
                                Search any Indian stock above (such as <strong>TCS</strong>, <strong>HDFCBANK</strong>, or <strong>RELIANCE</strong>) to add it to <strong>{activeCategory}</strong>.
                            </p>
                            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    className="btn btn--primary btn--small"
                                    onClick={() => searchInputRef.current?.focus()}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                                >
                                    <Search size={14} /> Search &amp; Add First Stock
                                </button>
                                <button
                                    type="button"
                                    className="btn btn--secondary btn--small"
                                    onClick={() => handleDeleteCategory(activeCategory)}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                                >
                                    <Trash2 size={13} />
                                    <span>Delete Watchlist</span>
                                </button>
                            </div>
                        </div>
                    ) : sortedActiveSymbols.length === 0 ? (
                        <div className="watchlist-placeholder" style={{ maxWidth: '460px', margin: '0 auto' }}>
                            <p style={{ fontSize: '0.88rem', color: 'var(--color-text-muted)', marginBottom: '0.85rem' }}>
                                No stocks match the selected sector &ldquo;{sectorFilter}&rdquo;.
                            </p>
                            <button type="button" className="btn btn--secondary btn--small" onClick={() => setSectorFilter('ALL')}>
                                Show All Sectors
                            </button>
                        </div>
                    ) : (
                        <>
                            {/* Desktop Table View */}
                            <div className="watchlist-table-container">
                                <table className="watchlist-table">
                                    <thead>
                                        <tr>
                                            {isSelecting && (
                                                <th style={{ width: '40px', paddingRight: 0 }}>
                                                    <input
                                                        type="checkbox"
                                                        className="watchlist-checkbox"
                                                        checked={allVisibleSelected}
                                                        onChange={toggleSelectAll}
                                                        aria-label="Select all stocks"
                                                    />
                                                </th>
                                            )}
                                            <th>Company</th>
                                            <th className="hide-col-mobile">Ticker</th>
                                            <th className="text-right">CMP</th>
                                            <th className="text-right">Day Change</th>
                                            <th className="text-right">Action</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {sortedActiveSymbols.map((entry, idx) => {
                                            const { item, quote, sector, ticker } = entry;
                                            const hasChange = quote && quote.percentChange !== undefined && quote.percentChange !== null;
                                            const isUp = hasChange && Number(quote.change) >= 0;
                                            const isSelected = selectedIds.includes(item.id);
                                            const prevSector = idx > 0 ? sortedActiveSymbols[idx - 1].sector : null;
                                            const showSectorBanner = sortBy === 'sector' && sector !== prevSector;
                                            const sectorCount = showSectorBanner
                                                ? sortedActiveSymbols.filter(s => s.sector === sector).length
                                                : 0;

                                            return (
                                                <Fragment key={item.id}>
                                                    {showSectorBanner && (
                                                        <tr key={`sec-${sector}`} className="watchlist-sector-group-row">
                                                            <td colSpan={isSelecting ? 6 : 5}>
                                                                <span className="watchlist-sector-group-label">{sector}</span>
                                                                <span className="watchlist-sector-group-count">{sectorCount}</span>
                                                            </td>
                                                        </tr>
                                                    )}
                                                    <tr
                                                        className={isSelected ? 'watchlist-row--selected' : undefined}
                                                        onClick={isSelecting ? () => toggleSelectId(item.id) : undefined}
                                                        style={isSelecting ? { cursor: 'pointer' } : undefined}
                                                    >
                                                        {isSelecting && (
                                                            <td style={{ paddingRight: 0 }} onClick={(e) => e.stopPropagation()}>
                                                                <input
                                                                    type="checkbox"
                                                                    className="watchlist-checkbox"
                                                                    checked={isSelected}
                                                                    onChange={() => toggleSelectId(item.id)}
                                                                    aria-label={`Select ${ticker}`}
                                                                />
                                                            </td>
                                                        )}
                                                        <td>
                                                            <div className="watchlist-company-cell">
                                                                <StockLogo symbol={item.symbol} size={32} />
                                                                <div>
                                                                    <div className="watchlist-company-name">{item.name || ticker}</div>
                                                                    <div className="watchlist-company-meta">{sector}</div>
                                                                </div>
                                                            </div>
                                                        </td>
                                                        <td className="hide-col-mobile">
                                                            <span className="watchlist-symbol-badge">{item.symbol}</span>
                                                        </td>
                                                        <td className="text-right watchlist-ltp">
                                                            {pricesLoading ? (
                                                                <span className="pulsing-text">Fetching...</span>
                                                            ) : quote ? (
                                                                `₹${quote.price}`
                                                            ) : (
                                                                <span className="opacity-50">N/A</span>
                                                            )}
                                                        </td>
                                                        <td className="text-right">
                                                            {pricesLoading ? (
                                                                <span className="pulsing-text" style={{ fontSize: '0.78rem' }}>…</span>
                                                            ) : hasChange ? (
                                                                <span className={`watchlist-change-pill ${isUp ? 'watchlist-change-pill--up' : 'watchlist-change-pill--down'}`}>
                                                                    {isUp ? '▲' : '▼'} {Math.abs(quote.change)} ({Math.abs(quote.percentChange)}%)
                                                                </span>
                                                            ) : (
                                                                <span className="opacity-50" style={{ fontSize: '0.78rem' }}>—</span>
                                                            )}
                                                        </td>
                                                        <td className="text-right" onClick={(e) => isSelecting && e.stopPropagation()}>
                                                            <div className="watchlist-row-actions">
                                                                <button
                                                                    type="button"
                                                                    className="watchlist-chart-btn"
                                                                    onClick={() => setChartModalStock({
                                                                        symbol: item.symbol,
                                                                        ticker,
                                                                        name: item.name || ticker,
                                                                    })}
                                                                    title={`View chart & drawings for ${ticker}`}
                                                                >
                                                                    <CandlestickChart size={12} /> Chart
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="watchlist-research-btn"
                                                                    onClick={() => navigate(`/analysis?symbol=${encodeURIComponent(ticker)}`)}
                                                                    title={`Research & fundamentals for ${ticker}`}
                                                                >
                                                                    <Microscope size={12} /> Research
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="watchlist-trade-btn"
                                                                    onClick={() => navigate(`/trades/open?symbol=${encodeURIComponent(ticker)}&from=watchlist`)}
                                                                    title={`Open trade with ${ticker}`}
                                                                >
                                                                    <Rocket size={12} /> Trade
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="watchlist-delete-btn"
                                                                    onClick={() => removeSymbol(item.id)}
                                                                    title={`Remove ${ticker} from ${activeCategory}`}
                                                                    aria-label={`Remove ${ticker} from ${activeCategory}`}
                                                                >
                                                                    <Trash2 size={13} />
                                                                </button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                </Fragment>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            {/* Zerodha Kite-style Clean Mobile Watchlist List */}
                            <div className="watchlist-mobile-list">
                                {sortedActiveSymbols.map((entry, idx) => {
                                    const { item, quote, sector, ticker } = entry;
                                    const hasChange = quote && quote.percentChange !== undefined && quote.percentChange !== null;
                                    const isUp = hasChange && Number(quote.change) >= 0;
                                    const isSelected = selectedIds.includes(item.id);
                                    const prevSector = idx > 0 ? sortedActiveSymbols[idx - 1].sector : null;
                                    const showSectorBanner = sortBy === 'sector' && sector !== prevSector;
                                    const sectorCount = showSectorBanner
                                        ? sortedActiveSymbols.filter(s => s.sector === sector).length
                                        : 0;

                                    return (
                                        <div key={`mob-${item.id}`}>
                                            {showSectorBanner && (
                                                <div className="watchlist-mobile-sector-banner">
                                                    <span>{sector}</span>
                                                    <span className="watchlist-sector-group-count">{sectorCount}</span>
                                                </div>
                                            )}
                                            <div
                                                className={`watchlist-mobile-row ${isSelected ? 'watchlist-row--selected' : ''}`}
                                                onClick={isSelecting ? () => toggleSelectId(item.id) : undefined}
                                            >
                                                <div className="watchlist-mobile-row__top">
                                                    <div className="watchlist-mobile-row__left">
                                                        {isSelecting && (
                                                            <input
                                                                type="checkbox"
                                                                className="watchlist-checkbox"
                                                                checked={isSelected}
                                                                onClick={(e) => e.stopPropagation()}
                                                                onChange={() => toggleSelectId(item.id)}
                                                                aria-label={`Select ${ticker}`}
                                                            />
                                                        )}
                                                        <StockLogo symbol={item.symbol} size={30} />
                                                        <div style={{ minWidth: 0 }}>
                                                            <div className="watchlist-mobile-row__title">
                                                                {ticker}
                                                            </div>
                                                            <div className="watchlist-mobile-row__sub">
                                                                {item.name || ticker} · {sector}
                                                            </div>
                                                        </div>
                                                    </div>
                                                    <div className="watchlist-mobile-row__right">
                                                        <div className={`watchlist-mobile-row__price ${hasChange ? (isUp ? 'is-up' : 'is-down') : ''}`}>
                                                            {pricesLoading ? '…' : quote ? `₹${quote.price}` : 'N/A'}
                                                        </div>
                                                        <div className={`watchlist-mobile-row__chg ${hasChange ? (isUp ? 'is-up' : 'is-down') : ''}`}>
                                                            {pricesLoading
                                                                ? 'Syncing'
                                                                : hasChange
                                                                    ? `${isUp ? '+' : '-'}${Math.abs(quote.change)} (${isUp ? '+' : '-'}${Math.abs(quote.percentChange)}%)`
                                                                    : '—'}
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="watchlist-mobile-row__actions" onClick={(e) => isSelecting && e.stopPropagation()}>
                                                    <button
                                                        type="button"
                                                        className="watchlist-chart-btn"
                                                        onClick={() => setChartModalStock({
                                                            symbol: item.symbol,
                                                            ticker,
                                                            name: item.name || ticker,
                                                        })}
                                                    >
                                                        <CandlestickChart size={13} /> Chart
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="watchlist-research-btn"
                                                        onClick={() => navigate(`/analysis?symbol=${encodeURIComponent(ticker)}`)}
                                                    >
                                                        <Microscope size={13} /> Research
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="watchlist-trade-btn"
                                                        onClick={() => navigate(`/trades/open?symbol=${encodeURIComponent(ticker)}&from=watchlist`)}
                                                    >
                                                        <Rocket size={13} /> Trade
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="watchlist-delete-btn"
                                                        onClick={() => removeSymbol(item.id)}
                                                        title={`Remove ${ticker} from ${activeCategory}`}
                                                        aria-label={`Remove ${ticker} from ${activeCategory}`}
                                                    >
                                                        <Trash2 size={13} />
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </>
                    )}
                </div>
            </div>

            {/* New Category Modal */}
            {showNewCategoryModal && (
                <div className="modal-overlay" onClick={() => !creatingCategory && setShowNewCategoryModal(false)}>
                    <div className="modal-content" onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                            <h3 style={{ margin: 0 }}>Create New Watchlist</h3>
                            <button
                                type="button"
                                onClick={() => setShowNewCategoryModal(false)}
                                style={{ background: 'none', border: 'none', color: 'var(--color-text-dim)', cursor: 'pointer' }}
                            >
                                <X size={18} />
                            </button>
                        </div>
                        <form onSubmit={createNewCategory}>
                            <input
                                type="text"
                                className="form-input mb-4"
                                placeholder="e.g. My Top Picks, IT Stocks, Long Term..."
                                value={newCategoryName}
                                onChange={(e) => setNewCategoryName(e.target.value)}
                                autoFocus
                            />
                            <div className="flex gap-2 justify-end">
                                <button type="button" className="btn btn--ghost" onClick={() => setShowNewCategoryModal(false)}>Cancel</button>
                                <button type="submit" className="btn btn--primary" disabled={!newCategoryName.trim() || creatingCategory}>
                                    {creatingCategory ? 'Creating...' : 'Create Watchlist'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Interactive Chart Popup Modal */}
            {chartModalStock && createPortal(
                <div
                    className="modal-overlay watchlist-chart-overlay"
                    onClick={() => setChartModalStock(null)}
                >
                    <div
                        className="modal-content watchlist-chart-modal"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="watchlist-chart-modal__header">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
                                <StockLogo symbol={chartModalStock.symbol} size={30} />
                                <div style={{ minWidth: 0 }}>
                                    <div style={{ fontWeight: 700, fontSize: '0.96rem', color: 'var(--color-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                        {chartModalStock.name}
                                    </div>
                                    <div style={{ fontSize: '0.73rem', color: 'var(--color-text-dim)' }}>
                                        {chartModalStock.symbol} · Interactive Technical Chart (Autosaved)
                                    </div>
                                </div>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                                <button
                                    type="button"
                                    className="watchlist-research-btn"
                                    onClick={() => {
                                        const targetTicker = chartModalStock.ticker;
                                        setChartModalStock(null);
                                        navigate(`/analysis?symbol=${encodeURIComponent(targetTicker)}`);
                                    }}
                                    title={`Research ${chartModalStock.ticker}`}
                                >
                                    <Microscope size={12} /> Research
                                </button>
                                <button
                                    type="button"
                                    className="watchlist-trade-btn"
                                    onClick={() => {
                                        const targetTicker = chartModalStock.ticker;
                                        setChartModalStock(null);
                                        navigate(`/trades/open?symbol=${encodeURIComponent(targetTicker)}&from=watchlist`);
                                    }}
                                    title={`Open trade for ${chartModalStock.ticker}`}
                                >
                                    <Rocket size={12} /> Open Trade
                                </button>
                                <button
                                    type="button"
                                    className="watchlist-chart-modal__close"
                                    onClick={() => setChartModalStock(null)}
                                    title="Close Chart"
                                    aria-label="Close Chart"
                                >
                                    <X size={18} />
                                </button>
                            </div>
                        </div>

                        <StockChart symbol={chartModalStock.symbol} height={380} />
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}
