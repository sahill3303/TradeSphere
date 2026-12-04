import { useState, useEffect, useRef, useMemo } from 'react';
import { Search, TrendingUp, Trash2, X } from 'lucide-react';
import { useConfirm } from '../../context/ConfirmContext';
import { TableSkeleton } from '../../components/common/Skeleton';
import api from '../../api/axios';
import { fetchBatchPricesCached } from '../../utils/priceClient';
import StockLogo from '../../components/common/StockLogo';
import './Watchlist.css';

export default function Watchlist() {
    const confirmAction = useConfirm();
    const [categories, setCategories] = useState([]);
    const [symbols, setSymbols] = useState([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [suggestions, setSuggestions] = useState([]);
    const [isSearching, setIsSearching] = useState(false);
    const [loading, setLoading] = useState(true);
    const [activeCategory, setActiveCategory] = useState('');
    const [selectedForAdd, setSelectedForAdd] = useState(null); // { symbol, name }
    const [isEditing, setIsEditing] = useState(false);
    const [prices, setPrices] = useState({});
    const [pricesLoading, setPricesLoading] = useState(false);

    // New Category Modal
    const [showNewCategoryModal, setShowNewCategoryModal] = useState(false);
    const [newCategoryName, setNewCategoryName] = useState('');

    const searchTimeoutRef = useRef(null);

    useEffect(() => {
        fetchData();
    }, []);

    const fetchData = async () => {
        try {
            setLoading(true);
            const [catsRes, symsRes] = await Promise.all([
                api.get('/watchlist/categories'),
                api.get('/watchlist')
            ]);

            if (catsRes.data.success) {
                setCategories(catsRes.data.data);
                if (catsRes.data.data.length > 0 && !activeCategory) {
                    setActiveCategory(catsRes.data.data[0].name);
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
    };

    const activeSymbols = useMemo(() => {
        return symbols.filter(s => s.category === activeCategory);
    }, [symbols, activeCategory]);

    // Fetch prices when active symbols change
    useEffect(() => {
        if (activeSymbols.length > 0) {
            fetchPrices(activeSymbols);
        } else {
            setPrices({});
        }
    }, [activeSymbols]);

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

        if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);

        if (query.length < 2) {
            setSuggestions([]);
            return;
        }

        searchTimeoutRef.current = setTimeout(async () => {
            try {
                setIsSearching(true);
                const { data } = await api.get(`/watchlist/search?q=${encodeURIComponent(query)}`);
                if (data.success) {
                    setSuggestions(data.data);
                }
            } catch (error) {
                console.error('Search failed', error);
            } finally {
                setIsSearching(false);
            }
        }, 500);
    };

    const confirmAddSymbol = async (category) => {
        if (!selectedForAdd) return;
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
                        setIsEditing(false);
                        window.dispatchEvent(new Event('watchlist-updated'));
                        fetchData();
                    }
                } catch (error) {
                    console.error('Failed to delete watchlist category', error);
                }
            }
        });
    };

    const createNewCategory = async (e) => {
        e.preventDefault();
        if (!newCategoryName.trim()) return;
        try {
            const { data } = await api.post('/watchlist/categories', { name: newCategoryName.trim() });
            if (data.success) {
                setNewCategoryName('');
                setShowNewCategoryModal(false);
                fetchData();
                setActiveCategory(newCategoryName.trim());
            }
        } catch (error) {
            console.error('Failed to create category', error);
        }
    };

    return (
        <div className="page watchlist-page">
            <header className="page__header watchlist-header">
                <div>
                    <h1 className="page__title">Watchlist</h1>
                    <p className="page__subtitle">Live market data categorized by timeline</p>
                </div>
            </header>

            <button className="fab show-mobile" onClick={() => setShowNewCategoryModal(true)} title="New Category">+</button>

            <div className="watchlist-content">
                {/* Sidebar for Search */}
                <div className="watchlist-sidebar">
                    <div className="watchlist-search">
                        <input
                            type="text"
                            placeholder="Search company (e.g. Reliance)..."
                            value={searchQuery}
                            onChange={handleSearch}
                            className="form-input"
                            autoFocus
                        />
                        {isSearching && <div className="watchlist-search__loader"></div>}

                        {suggestions.length > 0 && !selectedForAdd && (
                            <div className="watchlist-suggestions">
                                {suggestions.map((s, i) => (
                                    <button key={i} onClick={() => setSelectedForAdd(s)} className="watchlist-suggestion-btn">
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                                            <StockLogo symbol={s.symbol} size={22} />
                                            <span className="watchlist-suggestion-name">{s.name}</span>
                                        </span>
                                        <span className="watchlist-suggestion-symbol">{s.symbol}</span>
                                    </button>
                                ))}
                            </div>
                        )}

                        {/* Category Selection Modal/Overlay */}
                        {selectedForAdd && (
                            <div className="watchlist-add-modal">
                                <h4>Add to Category</h4>
                                <p className="watchlist-add-stock-name" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <StockLogo symbol={selectedForAdd.symbol} size={26} />
                                    <span>{selectedForAdd.name}</span>
                                </p>
                                <div className="watchlist-add-options">
                                    {categories.length === 0 ? (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setSelectedForAdd(null);
                                                setShowNewCategoryModal(true);
                                            }}
                                            className="btn btn--primary"
                                        >
                                            + Create Watchlist First
                                        </button>
                                    ) : (
                                        categories.map(cat => (
                                            <button key={cat.id} onClick={() => confirmAddSymbol(cat.name)} className="btn btn--secondary">
                                                {cat.name}
                                            </button>
                                        ))
                                    )}
                                </div>
                                <button className="btn btn--ghost mt-2" onClick={() => setSelectedForAdd(null)}>Cancel</button>
                            </div>
                        )}
                    </div>

                    <div className="watchlist-sidebar-info">
                        <div className="watchlist-sidebar-icon"><Search size={20} /></div>
                        <p>
                            {categories.length === 0
                                ? 'Step 1: Create a watchlist on the right. Step 2: Search any company above (e.g. TCS, HDFC) to add it here.'
                                : 'Type a company name above, click it from the list, and pick a watchlist to track its live price.'}
                        </p>
                    </div>
                </div>

                {/* Main Area */}
                <div className="watchlist-main-wrapper">
                    <div className="watchlist-tabs-header">
                        <div className="watchlist-tabs tabs-wrap">
                            {categories.map(cat => (
                                <div key={cat.id} className="watchlist-tab-item">
                                    <button
                                        type="button"
                                        className={`watchlist-tab ${activeCategory === cat.name ? 'active' : ''}`}
                                        onClick={() => { setActiveCategory(cat.name); }}
                                    >
                                        <span>{cat.name}</span>
                                        {isEditing && (
                                            <span
                                                className="watchlist-tab__delete-btn"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    handleDeleteCategory(cat.name);
                                                }}
                                                title={`Delete "${cat.name}" watchlist`}
                                                aria-label={`Delete "${cat.name}" watchlist`}
                                            >
                                                <X size={12} />
                                            </span>
                                        )}
                                    </button>
                                </div>
                            ))}
                            <button className="watchlist-tab watchlist-tab--add hide-mobile" onClick={() => setShowNewCategoryModal(true)}>
                                + New
                            </button>
                        </div>
                        <div className="watchlist-tabs-actions">
                            {lastUpdated && <span className="watchlist-last-updated hide-mobile">Last Updated: {lastUpdated}</span>}
                            
                            {activeCategory && (
                                <button
                                    type="button"
                                    className="btn btn--danger watchlist-action-delete"
                                    onClick={() => handleDeleteCategory(activeCategory)}
                                    title={`Delete entire "${activeCategory}" watchlist`}
                                    style={{ padding: '0.4rem 0.8rem', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                                >
                                    <Trash2 size={13} />
                                    <span>Delete Watchlist</span>
                                </button>
                            )}

                            <button
                                type="button"
                                className={`btn ${isEditing ? 'btn--primary' : 'btn--secondary'}`}
                                onClick={() => setIsEditing(!isEditing)}
                                disabled={categories.length === 0}
                                style={{ padding: '0.4rem 0.8rem', fontSize: '0.75rem' }}
                            >
                                {isEditing ? 'Done' : 'Edit'}
                            </button>
                        </div>
                    </div>

                    <div className="watchlist-main">
                        {loading ? (
                            <div style={{ padding: '0.75rem' }}>
                                <TableSkeleton 
                                    rows={8} 
                                    cols={6} 
                                    caption="Fetching watchlist symbols &amp; real-time market quotes..." 
                                    subcaption="Synchronizing live CMP and day price changes" 
                                />
                            </div>
                        ) : categories.length === 0 ? (
                            <div className="watchlist-placeholder" style={{ padding: '2.5rem 1.5rem', maxWidth: '520px', margin: '0 auto' }}>
                                <div className="watchlist-placeholder-icon"><TrendingUp size={46} /></div>
                                <h3 style={{ margin: '0.5rem 0', fontSize: '1.15rem', color: 'var(--color-text)' }}>
                                    Build Your First Stock Watchlist
                                </h3>
                                <p style={{ fontSize: '0.88rem', lineHeight: 1.6, color: 'var(--color-text-muted)', marginBottom: '1.15rem' }}>
                                    A watchlist helps you follow companies you like and track their live prices every day — without investing any money yet.
                                </p>
                                <div style={{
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
                                    <div><strong style={{ color: 'var(--color-gold)' }}>Step 1:</strong> Click <strong>Create Your First Watchlist</strong> below and name it (e.g. &ldquo;My Top Picks&rdquo; or &ldquo;Long Term&rdquo;).</div>
                                    <div><strong style={{ color: 'var(--color-gold)' }}>Step 2:</strong> Search any stock on the left box (e.g. &ldquo;Reliance&rdquo; or &ldquo;Tata&rdquo;) and add it to start watching live prices.</div>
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
                            <div className="watchlist-placeholder" style={{ padding: '2.5rem 1.5rem', maxWidth: '500px', margin: '0 auto' }}>
                                <div className="watchlist-placeholder-icon"><TrendingUp size={44} /></div>
                                <h3 style={{ margin: '0.5rem 0', fontSize: '1.1rem', color: 'var(--color-text)' }}>
                                    Add Your First Stock to &ldquo;{activeCategory}&rdquo;
                                </h3>
                                <p style={{ fontSize: '0.86rem', lineHeight: 1.6, color: 'var(--color-text-muted)', marginBottom: '1.25rem' }}>
                                    Use the search bar on the left to find any Indian company (like <strong>TCS</strong>, <strong>HDFCBANK</strong>, or <strong>RELIANCE</strong>) and click it to add into <strong>{activeCategory}</strong>.
                                </p>
                                <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                                    <button
                                        type="button"
                                        className="btn btn--primary btn--small"
                                        onClick={() => document.querySelector('.watchlist-search input')?.focus()}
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
                        ) : (
                            <div className="watchlist-table-container">
                                <table className="watchlist-table">
                                    <thead>
                                        <tr>
                                            <th>Company</th>
                                            <th className="hide-col-mobile">Symbol</th>
                                            <th className="text-right">CMP</th>
                                            {isEditing && <th className="text-right">Action</th>}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {activeSymbols.map(item => (
                                            <tr key={item.id}>
                                                <td className="font-medium" style={{ fontSize: '0.85rem' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                        <StockLogo symbol={item.symbol} size={28} />
                                                        <span>{item.name || item.symbol.split(':')[1]}</span>
                                                    </div>
                                                </td>
                                                <td className="text-xs text-zinc-500 hide-col-mobile">{item.symbol}</td>
                                                <td className="text-right watchlist-ltp">
                                                    {pricesLoading ? (
                                                        <span className="pulsing-text">Fetching...</span>
                                                    ) : (
                                                        prices[item.symbol] ? (
                                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '2px' }}>
                                                                <span style={{ fontWeight: 600 }}>₹{prices[item.symbol].price}</span>
                                                                {prices[item.symbol].percentChange && (
                                                                    <span style={{ 
                                                                        fontSize: '0.75rem', 
                                                                        color: Number(prices[item.symbol].change) >= 0 ? 'var(--color-success)' : 'var(--color-danger)' 
                                                                    }}>
                                                                        {Number(prices[item.symbol].change) >= 0 ? '▲' : '▼'} 
                                                                        {Math.abs(prices[item.symbol].change)} ({Math.abs(prices[item.symbol].percentChange)}%)
                                                                    </span>
                                                                )}
                                                            </div>
                                                        ) : <span className="opacity-50">N/A</span>
                                                    )}
                                                </td>
                                                {isEditing && (
                                                    <td className="text-right">
                                                        <button className="btn btn--danger btn--small" onClick={() => removeSymbol(item.id)}>Remove</button>
                                                    </td>
                                                )}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* New Category Modal */}
            {showNewCategoryModal && (
                <div className="modal-overlay">
                    <div className="modal-content">
                        <h3 className="mb-4">Create New Watchlist</h3>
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
                                <button type="submit" className="btn btn--primary" disabled={!newCategoryName.trim()}>Create</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
