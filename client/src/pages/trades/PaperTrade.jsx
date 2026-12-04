import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/axios';
import { fetchBatchPricesCached, startMarketAwarePolling } from '../../utils/priceClient';
import { useConfirm } from '../../context/ConfirmContext';
import { KpiSkeleton, CardSkeleton, TableSkeleton } from '../../components/common/Skeleton';
import StockLogo from '../../components/common/StockLogo';
import { 
    Coins, Rocket, Landmark, TrendingUp, TrendingDown, Zap, Target, 
    Shield, Scale, ScrollText, Globe, Plus, X, Trash2, Edit3, 
    History, CheckCircle2, ChevronRight, Sliders, ArrowUpRight, ArrowDownRight, Layers,
    LayoutGrid, Table as TableIcon, LogOut
} from 'lucide-react';
import './PaperTrade.css';

const STRATEGY_OPTIONS = [
    'Breakout Trading',
    'Reversal / Bottom Fishing',
    'Momentum / Trend Following',
    'Value Investing',
    'Growth Stock Conviction',
    'Swing Swing / EMA Bounce',
    'Experimental / Thesis Testing'
];

export default function PaperTrade() {
    const confirm = useConfirm();
    const navigate = useNavigate();
    
    // Core state
    const [summary, setSummary] = useState({
        available_cash: 0,
        total_added_capital: 0,
        invested_capital: 0,
        open_trades_count: 0,
        closed_trades_count: 0,
        realized_pnl: 0,
        total_portfolio_value: 0
    });
    const [trades, setTrades] = useState([]);
    const [prices, setPrices] = useState({});
    const [priceDetails, setPriceDetails] = useState({});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [activeTab, setActiveTab] = useState('ALL'); // 'ALL' | 'INTRADAY' | 'SWING' | 'MTF' | 'INVESTMENT' | 'CLOSED'
    const [viewMode, setViewMode] = useState(() => {
        try {
            return localStorage.getItem('paper_trade_view_mode') || 'table';
        } catch (_) {
            return 'table';
        }
    });

    // UI Toggle state
    const [showFundsModal, setShowFundsModal] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    // Fund Management form
    const [fundForm, setFundForm] = useState({ amount: 100000, action: 'ADD' });
    const [fundMessage, setFundMessage] = useState('');
    const [fundError, setFundError] = useState('');

    // Exit Trade modal state (Partial & Full Exits)
    const [exitTradeModal, setExitTradeModal] = useState(null);
    const [exitForm, setExitForm] = useState({
        exit_price: '',
        quantity: '',
        exit_reason: 'Profit Target Reached / Thesis Played Out',
        exit_date: new Date().toISOString().split('T')[0],
        exit_notes: ''
    });

    // Add Quantity (Partial Buying / Averaging) modal state
    const [addModalTrade, setAddModalTrade] = useState(null);
    const [addForm, setAddForm] = useState({
        quantity: '',
        price: '',
        execution_date: new Date().toISOString().split('T')[0],
        notes: ''
    });
    const [addSubmitting, setAddSubmitting] = useState(false);

    // Edit Trade modal state
    const [editModalTrade, setEditModalTrade] = useState(null);
    const [editForm, setEditForm] = useState({
        entry_price: '',
        quantity: '',
        trade_date: '',
        exit_price: '',
        target: '',
        stop_loss: '',
        strategy: '',
        conviction_level: 7,
        notes: ''
    });
    const [editSubmitting, setEditSubmitting] = useState(false);

    // Ledger / Order History modal state
    const [ledgerModalTrade, setLedgerModalTrade] = useState(null);
    const [ledgerTransactions, setLedgerTransactions] = useState([]);
    const [loadingLedger, setLoadingLedger] = useState(false);

    // Fetch account summary and trades
    const fetchData = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const [summaryRes, tradesRes] = await Promise.all([
                api.get('/paper-trades/summary'),
                api.get('/paper-trades')
            ]);
            if (summaryRes.data.success) {
                setSummary(summaryRes.data.data);
            }
            if (tradesRes.data.success) {
                setTrades(tradesRes.data.data || []);
            }
        } catch (err) {
            console.error('Failed to load paper trading data:', err);
            setError('Could not load Paper Trading dashboard. Please refresh.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const openSymbolKey = useMemo(() => {
        const syms = [...new Set(trades.filter(t => t.status === 'OPEN').map(t => t.stock_name).filter(Boolean))];
        return syms.sort().join(',');
    }, [trades]);

    // Live Prices & Unrealized PnL polling for OPEN trades (market-hours & visibility aware)
    useEffect(() => {
        if (!openSymbolKey) {
            setPrices({});
            return;
        }
        const uniqueSymbols = openSymbolKey.split(',').filter(Boolean);

        const fetchLivePrices = async () => {
            try {
                const priceMap = await fetchBatchPricesCached(uniqueSymbols);
                if (priceMap) {
                    const pricesFlat = {};
                    for (const [k, v] of Object.entries(priceMap)) {
                        pricesFlat[k] = typeof v === 'object' ? Number(v.price) : Number(v);
                    }
                    setPrices(pricesFlat);
                    setPriceDetails(priceMap);
                }
            } catch (err) {
                console.error('Failed to fetch live quotes for paper trades:', err);
            }
        };
        
        return startMarketAwarePolling(fetchLivePrices, 60000); // 60s only during market hours & visible tab
    }, [openSymbolKey]);

    // Compute live unrealized metrics with leverage accounting
    const liveMetrics = useMemo(() => {
        let totalUnrealizedPnl = 0;
        let activeInvestedMargin = 0;
        let totalExposureValue = 0;
        let totalBrokerFunding = 0;
        let totalClosedCost = 0;

        trades.filter(t => t.status === 'OPEN').forEach(t => {
            const totalCost = Number(t.entry_price) * Number(t.quantity);
            const lev = Number(t.leverage) || 1;
            const marginUsed = t.margin_used !== null ? Number(t.margin_used) : Number((totalCost / lev).toFixed(2));
            const brokerFund = t.broker_funding !== null ? Number(t.broker_funding) : Math.max(0, totalCost - marginUsed);

            activeInvestedMargin += marginUsed;
            totalExposureValue += totalCost;
            totalBrokerFunding += brokerFund;

            const currentPrice = prices[t.stock_name];
            if (currentPrice !== undefined && !isNaN(currentPrice)) {
                const isShort = t.trade_mode === 'SELL';
                const pnl = isShort
                    ? (Number(t.entry_price) - currentPrice) * Number(t.quantity)
                    : (currentPrice - Number(t.entry_price)) * Number(t.quantity);
                totalUnrealizedPnl += pnl;
            }
        });

        trades.filter(t => t.status === 'CLOSED').forEach(t => {
            const totalCost = Number(t.entry_price) * Number(t.quantity);
            const lev = Number(t.leverage) || 1;
            const marginUsed = t.margin_used !== null ? Number(t.margin_used) : Number((totalCost / lev).toFixed(2));
            totalClosedCost += marginUsed;
        });

        const liveNetWorth = Number(summary.available_cash) + activeInvestedMargin + totalUnrealizedPnl;
        const unrealizedPnlPct = activeInvestedMargin > 0 ? (totalUnrealizedPnl / activeInvestedMargin) * 100 : 0;
        const totalReturnPct = Number(summary.total_added_capital) > 0 ? ((liveNetWorth - Number(summary.total_added_capital)) / Number(summary.total_added_capital)) * 100 : 0;
        const realizedPnlPct = totalClosedCost > 0 ? (Number(summary.realized_pnl) / totalClosedCost) * 100 : 0;

        return {
            unrealizedPnl: totalUnrealizedPnl,
            unrealizedPnlPct,
            activeInvested: activeInvestedMargin,
            totalExposureValue,
            totalBrokerFunding,
            liveNetWorth,
            totalReturnPct,
            totalClosedCost,
            realizedPnlPct
        };
    }, [trades, prices, summary]);

    // Fund management submission
    const handleFundsSubmit = async (e) => {
        e.preventDefault();
        setSubmitting(true);
        setFundMessage('');
        setFundError('');
        try {
            const { data } = await api.post('/paper-trades/funds', {
                action: fundForm.action,
                amount: Number(fundForm.amount)
            });
            if (data.success) {
                setFundMessage(data.message || 'Funds updated successfully!');
                fetchData();
                setTimeout(() => {
                    setShowFundsModal(false);
                    setFundMessage('');
                    setFundError('');
                }, 1000);
            }
        } catch (err) {
            setFundError(err.response?.data?.message || 'Error managing funds');
        } finally {
            setSubmitting(false);
        }
    };

    // Open Exit Modal
    const handleOpenExitModal = (trade) => {
        const defaultExitPrice = prices[trade.stock_name] 
            ? prices[trade.stock_name].toFixed(2) 
            : Number(trade.entry_price).toFixed(2);
        setExitForm({
            exit_price: defaultExitPrice,
            quantity: trade.quantity,
            exit_reason: 'Profit Target Reached / Thesis Played Out',
            exit_date: new Date().toISOString().split('T')[0],
            exit_notes: ''
        });
        setExitTradeModal(trade);
    };

    // Exit Trade submission (supports partial & full exits)
    const handleExitSubmit = async (e) => {
        e.preventDefault();
        if (!exitTradeModal || !exitForm.exit_price) return;
        const exitQty = exitForm.quantity ? Number(exitForm.quantity) : exitTradeModal.quantity;
        if (isNaN(exitQty) || exitQty <= 0 || exitQty > exitTradeModal.quantity) {
            confirm({ title: 'Invalid Exit Quantity', message: `Please enter a quantity between 1 and ${exitTradeModal.quantity} shares.`, variant: 'danger', alertOnly: true });
            return;
        }

        setSubmitting(true);
        try {
            const { data } = await api.patch(`/paper-trades/${exitTradeModal.trade_id}/exit`, {
                exit_price: Number(exitForm.exit_price),
                quantity: exitQty,
                exit_reason: exitForm.exit_reason,
                exit_date: exitForm.exit_date,
                exit_notes: exitForm.exit_notes
            });
            if (data.success) {
                setExitTradeModal(null);
                fetchData();
            }
        } catch (err) {
            confirm({ title: 'Exit Failed', message: err.response?.data?.message || 'Failed to close paper trade', variant: 'danger', alertOnly: true });
        } finally {
            setSubmitting(false);
        }
    };

    // Open Add Quantity Modal
    const handleOpenAddModal = (trade) => {
        const defaultPrice = prices[trade.stock_name] 
            ? prices[trade.stock_name].toFixed(2) 
            : Number(trade.entry_price).toFixed(2);
        setAddForm({
            quantity: '',
            price: defaultPrice,
            execution_date: new Date().toISOString().split('T')[0],
            notes: ''
        });
        setAddModalTrade(trade);
    };

    // Add Quantity submission (pyramiding / averaging)
    const handleAddQuantitySubmit = async (e) => {
        e.preventDefault();
        if (!addModalTrade || !addForm.quantity || !addForm.price) return;
        const addQty = Number(addForm.quantity);
        const addPrice = Number(addForm.price);
        if (isNaN(addQty) || addQty <= 0) {
            confirm({ title: 'Invalid Quantity', message: 'Quantity to add must be greater than 0.', variant: 'danger', alertOnly: true });
            return;
        }
        if (isNaN(addPrice) || addPrice <= 0) {
            confirm({ title: 'Invalid Price', message: 'Purchase price must be greater than 0.', variant: 'danger', alertOnly: true });
            return;
        }

        setAddSubmitting(true);
        try {
            const { data } = await api.post(`/paper-trades/${addModalTrade.trade_id}/add-quantity`, {
                quantity: addQty,
                price: addPrice,
                execution_date: addForm.execution_date,
                notes: addForm.notes
            });
            if (data.success) {
                setAddModalTrade(null);
                fetchData();
            }
        } catch (err) {
            confirm({ title: 'Add Position Failed', message: err.response?.data?.message || 'Failed to add quantity to paper trade', variant: 'danger', alertOnly: true });
        } finally {
            setAddSubmitting(false);
        }
    };

    // Open Edit Trade Modal
    const handleOpenEditModal = (trade) => {
        let formattedDate = '';
        const rawDate = trade.trade_date || trade.created_at;
        if (rawDate) {
            try {
                formattedDate = new Date(rawDate).toISOString().split('T')[0];
            } catch (_) {}
        }

        setEditForm({
            entry_price: trade.entry_price !== null && trade.entry_price !== undefined ? trade.entry_price : '',
            quantity: trade.quantity !== null && trade.quantity !== undefined ? trade.quantity : '',
            trade_date: formattedDate,
            exit_price: trade.exit_price !== null && trade.exit_price !== undefined ? trade.exit_price : '',
            target: trade.target !== null && trade.target !== undefined ? trade.target : '',
            stop_loss: trade.stop_loss !== null && trade.stop_loss !== undefined ? trade.stop_loss : '',
            strategy: trade.strategy || STRATEGY_OPTIONS[0],
            conviction_level: trade.conviction_level || 7,
            notes: trade.notes || ''
        });
        setEditModalTrade(trade);
    };

    // Edit Trade submission
    const handleEditTradeSubmit = async (e) => {
        e.preventDefault();
        if (!editModalTrade) return;

        const ep = Number(editForm.entry_price);
        const qty = Number(editForm.quantity);
        if (isNaN(ep) || ep <= 0) {
            confirm({ title: 'Invalid Price', message: 'Entry price must be greater than ₹0.', variant: 'danger', alertOnly: true });
            return;
        }
        if (isNaN(qty) || qty <= 0) {
            confirm({ title: 'Invalid Quantity', message: 'Quantity must be at least 1 share.', variant: 'danger', alertOnly: true });
            return;
        }

        setEditSubmitting(true);
        try {
            const { data } = await api.patch(`/paper-trades/${editModalTrade.trade_id}`, {
                entry_price: ep,
                quantity: qty,
                trade_date: editForm.trade_date || null,
                exit_price: editForm.exit_price !== '' && editForm.exit_price !== null ? Number(editForm.exit_price) : null,
                target: editForm.target !== '' ? Number(editForm.target) : null,
                stop_loss: editForm.stop_loss !== '' ? Number(editForm.stop_loss) : null,
                strategy: editForm.strategy,
                conviction_level: Number(editForm.conviction_level),
                notes: editForm.notes
            });
            if (data.success) {
                setEditModalTrade(null);
                fetchData();
            }
        } catch (err) {
            confirm({ title: 'Update Failed', message: err.response?.data?.message || 'Failed to update trade parameters', variant: 'danger', alertOnly: true });
        } finally {
            setEditSubmitting(false);
        }
    };

    // Open Ledger / Tranche History Modal
    const handleOpenLedgerModal = async (trade) => {
        setLedgerModalTrade(trade);
        setLoadingLedger(true);
        setLedgerTransactions([]);
        try {
            const { data } = await api.get(`/paper-trades/${trade.trade_id}/transactions`);
            if (data.success && data.data) {
                setLedgerTransactions(data.data);
            }
        } catch (err) {
            console.error('Failed to load transaction ledger:', err);
        } finally {
            setLoadingLedger(false);
        }
    };

    // Delete trade helper
    const handleDeleteTrade = (t) => {
        confirm({
            title: 'Delete Simulated Trade?',
            message: `Are you sure you want to completely remove this practice record for ${t.stock_name}? Any simulated cash consumed will be refunded to your virtual wallet.`,
            variant: 'danger',
            onConfirm: async () => {
                try {
                    await api.delete(`/paper-trades/${t.trade_id}`);
                    fetchData();
                } catch {
                    confirm({ title: 'Error', message: 'Failed to delete paper trade', variant: 'danger', alertOnly: true });
                }
            }
        });
    };

    // Convert position category between Active Trading and Long-Term Conviction
    const handleCategorySwitch = async (trade) => {
        const newType = trade.holding_type === 'INVESTMENT' ? 'TRADING' : 'INVESTMENT';
        try {
            await api.patch(`/paper-trades/${trade.trade_id}/category`, { holding_type: newType });
            setTrades(prev => prev.map(t => t.trade_id === trade.trade_id ? { ...t, holding_type: newType } : t));
        } catch (err) {
            confirm({ title: 'Error', message: err.response?.data?.message || 'Failed to switch position category', variant: 'danger', alertOnly: true });
        }
    };

    // Filter trades based on active tab
    const filteredTrades = useMemo(() => {
        if (activeTab === 'INTRADAY') return trades.filter(t => t.status === 'OPEN' && t.trade_type === 'INTRADAY');
        if (activeTab === 'SWING') return trades.filter(t => t.status === 'OPEN' && (t.trade_type === 'SWING' || (!t.trade_type && t.holding_type === 'TRADING')));
        if (activeTab === 'MTF') return trades.filter(t => t.status === 'OPEN' && t.trade_type === 'MTF');
        if (activeTab === 'INVESTMENT') return trades.filter(t => t.status === 'OPEN' && (t.holding_type === 'INVESTMENT' || t.trade_type === 'LONG TERM'));
        if (activeTab === 'CLOSED') return trades.filter(t => t.status === 'CLOSED');
        return trades.filter(t => t.status === 'OPEN'); // 'ALL'
    }, [trades, activeTab]);

    const formatCurrency = (val) => {
        if (val === undefined || val === null || isNaN(val)) return '₹0';
        return `₹${Number(val).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
    };

    return (
        <div className="page paper-trade-container">
            {/* Hero & Title Banner */}
            <header className="page__header" style={{ alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 'var(--space-lg)' }}>
                <div>
                    <h1 className="page__title" style={{ marginBottom: '0.4rem' }}>
                        Paper Trading & Conviction Portfolio
                    </h1>
                    <p className="page__subtitle" style={{ lineHeight: '1.6', maxWidth: '800px' }}>
                        Test high-conviction trade ideas, fine-tune strategies without capital risk, and manage your practice portfolio with real-time margin accounting.
                    </p>
                </div>
                <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <button
                        className="btn-paper-action btn-add-funds"
                        onClick={() => {
                            setFundMessage('');
                            setFundError('');
                            setShowFundsModal(true);
                        }}
                    >
                        <span><Coins size={18} /></span> Manage Virtual Funds
                    </button>
                    <button 
                        className="btn-paper-action btn-new-trade" 
                        onClick={() => {
                            if (Number(summary.available_cash) <= 0 && trades.length === 0) {
                                setFundMessage('');
                                setFundError('');
                                setShowFundsModal(true);
                            } else {
                                navigate('/paper-trade/open');
                            }
                        }}
                    >
                        <Rocket size={16} /> <span>+ Open Position</span>
                    </button>
                </div>
            </header>

            {!loading && Number(summary.available_cash) <= 0 && Number(summary.open_trades_count) === 0 && (
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '1rem',
                    flexWrap: 'wrap',
                    padding: '1.15rem 1.4rem',
                    marginBottom: '1.5rem',
                    borderRadius: '12px',
                    background: 'linear-gradient(135deg, rgba(212, 175, 55, 0.14), rgba(212, 175, 55, 0.04))',
                    border: '1px solid rgba(212, 175, 55, 0.45)',
                    boxShadow: '0 6px 24px rgba(212, 175, 55, 0.08)'
                }}>
                    <div style={{ maxWidth: '720px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, fontSize: '0.98rem', color: 'var(--color-gold)', marginBottom: '0.3rem' }}>
                            <Coins size={18} />
                            <span>Start Paper Trading: Add Virtual Cash (Currently ₹0)</span>
                        </div>
                        <p style={{ margin: 0, fontSize: '0.84rem', lineHeight: 1.5, color: 'var(--color-text-muted)' }}>
                            Paper trading lets you practice buying and selling real NSE/BSE stocks with <strong>fake (virtual) money</strong> — zero risk to your bank account! Add any starting amount (like ₹1,00,000) to begin.
                        </p>
                    </div>
                    <button
                        type="button"
                        className="btn-paper-action btn-add-funds"
                        onClick={() => {
                            setFundForm({ amount: 100000, action: 'ADD' });
                            setFundMessage('');
                            setFundError('');
                            setShowFundsModal(true);
                        }}
                        style={{ padding: '0.72rem 1.35rem', fontSize: '0.9rem' }}
                    >
                        + Add Virtual Cash
                    </button>
                </div>
            )}

            {error && (
                <div style={{ padding: '1rem', background: 'rgba(239, 68, 68, 0.15)', border: '1px solid #ef4444', color: '#f87171', borderRadius: '12px', marginBottom: '1.5rem' }}>
                    {error}
                </div>
            )}

            {/* Top Summary KPI Cards */}
            {loading ? (
                <div style={{ marginBottom: '1.5rem' }}>
                    <KpiSkeleton count={4} />
                </div>
            ) : (
                <div className="kpi-grid">
                    {/* Card 1: Total Net Worth */}
                    <div className="kpi-card kpi-card--networth">
                        <div>
                            <div className="kpi-header">
                                <span className="kpi-label">Simulated Net Worth</span>
                                <span className="kpi-icon"><Landmark size={24} /></span>
                            </div>
                            <div className="kpi-value" style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem', flexWrap: 'wrap' }}>
                                <span>{formatCurrency(liveMetrics.liveNetWorth)}</span>
                                {Number(summary.total_added_capital) > 0 && (
                                    <span style={{ fontSize: '1.05rem', fontWeight: 700, color: liveMetrics.totalReturnPct >= 0 ? '#34d399' : '#f87171', background: 'rgba(255,255,255,0.08)', padding: '0.15rem 0.5rem', borderRadius: '6px' }}>
                                        {liveMetrics.totalReturnPct >= 0 ? '+' : ''}{liveMetrics.totalReturnPct.toFixed(2)}%
                                    </span>
                                )}
                            </div>
                        </div>
                        <div className="kpi-subtext">
                            <span>Available Cash + Open Position Margins + Unrealized P&L</span>
                        </div>
                    </div>

                    {/* Card 2: Available Virtual Cash */}
                    <div className="kpi-card kpi-card--cash">
                        <div>
                            <div className="kpi-header">
                                <span className="kpi-label">Available Virtual Cash</span>
                                <span className="kpi-icon"><Coins size={24} /></span>
                            </div>
                            <div className="kpi-value" style={{ color: '#34d399' }}>{formatCurrency(summary.available_cash)}</div>
                        </div>
                        <div className="kpi-subtext">
                            <span>Total Deposited: {formatCurrency(summary.total_added_capital)}</span>
                        </div>
                    </div>

                    {/* Card 3: Invested Margin Capital */}
                    <div className="kpi-card">
                        <div>
                            <div className="kpi-header">
                                <span className="kpi-label">Deployed Capital (Open)</span>
                                <span className="kpi-icon"><TrendingUp size={24} /></span>
                            </div>
                            <div className="kpi-value">{formatCurrency(liveMetrics.activeInvested)}</div>
                        </div>
                        <div className="kpi-subtext" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
                            <span>{summary.open_trades_count} Active Open Positions</span>
                            {liveMetrics.totalExposureValue > liveMetrics.activeInvested && (
                                <span style={{ color: '#38bdf8', fontWeight: 600 }}>
                                    Exposure: {formatCurrency(liveMetrics.totalExposureValue)}
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Card 4: Live & Realized Performance */}
                    <div className="kpi-card">
                        <div>
                            <div className="kpi-header">
                                <span className="kpi-label">Live Unrealized P&L</span>
                                <span className="kpi-icon"><Zap size={24} /></span>
                            </div>
                            <div 
                                className="kpi-value" 
                                style={{ color: liveMetrics.unrealizedPnl > 0 ? '#34d399' : liveMetrics.unrealizedPnl < 0 ? '#f87171' : '#cbd5e1', display: 'flex', alignItems: 'baseline', gap: '0.6rem', flexWrap: 'wrap' }}
                            >
                                <span>{liveMetrics.unrealizedPnl >= 0 ? '+' : ''}{formatCurrency(liveMetrics.unrealizedPnl)}</span>
                                {liveMetrics.activeInvested > 0 && (
                                    <span style={{ fontSize: '1.15rem', fontWeight: 700, background: liveMetrics.unrealizedPnl >= 0 ? 'rgba(52,211,153,0.15)' : 'rgba(248,113,113,0.15)', padding: '0.15rem 0.6rem', borderRadius: '8px', border: `1px solid ${liveMetrics.unrealizedPnl >= 0 ? 'rgba(52,211,153,0.3)' : 'rgba(248,113,113,0.3)'}` }}>
                                        {liveMetrics.unrealizedPnl >= 0 ? '+' : ''}{liveMetrics.unrealizedPnlPct.toFixed(2)}%
                                    </span>
                                )}
                            </div>
                        </div>
                        <div className="kpi-subtext" style={{ marginTop: '0.4rem', flexWrap: 'wrap' }}>
                            <span className={`pnl-badge ${summary.realized_pnl >= 0 ? 'pnl-positive' : 'pnl-negative'}`} style={{ fontWeight: 700 }}>
                                Realized: {summary.realized_pnl >= 0 ? '+' : ''}{formatCurrency(summary.realized_pnl)}
                            </span>
                            <span>({summary.closed_trades_count} Closed)</span>
                        </div>
                    </div>
                </div>
            )}

            {/* Main Workspace Navigation Bar */}
            <div className="workspace-section">
                <div className="workspace-nav-bar">
                    <div className="tab-group" style={{ overflowX: 'auto', flexWrap: 'nowrap' }}>
                        <button 
                            className={`paper-tab-btn ${activeTab === 'ALL' ? 'active' : ''}`}
                            onClick={() => setActiveTab('ALL')}
                        >
                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Globe size={15} /> All Open</span>
                            <span style={{ opacity: 0.7, fontSize: '0.8rem' }}>
                                ({loading ? '…' : trades.filter(t => t.status === 'OPEN').length})
                            </span>
                        </button>

                        <button 
                            className={`paper-tab-btn ${activeTab === 'INTRADAY' ? 'active' : ''}`}
                            onClick={() => setActiveTab('INTRADAY')}
                        >
                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Zap size={15} color="#f59e0b" /> Intraday (MIS)</span>
                            <span style={{ opacity: 0.7, fontSize: '0.8rem' }}>
                                ({loading ? '…' : trades.filter(t => t.status === 'OPEN' && t.trade_type === 'INTRADAY').length})
                            </span>
                        </button>

                        <button 
                            className={`paper-tab-btn ${activeTab === 'SWING' ? 'active' : ''}`}
                            onClick={() => setActiveTab('SWING')}
                        >
                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><TrendingUp size={15} color="#10b981" /> Swing (CNC)</span>
                            <span style={{ opacity: 0.7, fontSize: '0.8rem' }}>
                                ({loading ? '…' : trades.filter(t => t.status === 'OPEN' && (t.trade_type === 'SWING' || (!t.trade_type && t.holding_type === 'TRADING'))).length})
                            </span>
                        </button>

                        <button 
                            className={`paper-tab-btn ${activeTab === 'MTF' ? 'active' : ''}`}
                            onClick={() => setActiveTab('MTF')}
                        >
                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Scale size={15} color="#38bdf8" /> MTF Pay Later</span>
                            <span style={{ opacity: 0.7, fontSize: '0.8rem' }}>
                                ({loading ? '…' : trades.filter(t => t.status === 'OPEN' && t.trade_type === 'MTF').length})
                            </span>
                        </button>

                        <button 
                            className={`paper-tab-btn ${activeTab === 'INVESTMENT' ? 'active-green' : ''}`}
                            onClick={() => setActiveTab('INVESTMENT')}
                        >
                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Shield size={15} color="#c084fc" /> Long-Term Portfolio</span>
                            <span style={{ opacity: 0.7, fontSize: '0.8rem' }}>
                                ({loading ? '…' : trades.filter(t => t.status === 'OPEN' && (t.holding_type === 'INVESTMENT' || t.trade_type === 'LONG TERM')).length})
                            </span>
                        </button>

                        <button 
                            className={`paper-tab-btn ${activeTab === 'CLOSED' ? 'active' : ''}`}
                            onClick={() => setActiveTab('CLOSED')}
                        >
                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><ScrollText size={15} /> Closed Log</span>
                            <span style={{ opacity: 0.7, fontSize: '0.8rem' }}>
                                ({loading ? '…' : trades.filter(t => t.status === 'CLOSED').length})
                            </span>
                        </button>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
                        <div className="view-mode-toggle">
                            <button 
                                type="button" 
                                className={`view-mode-btn ${viewMode === 'table' ? 'active' : ''}`}
                                onClick={() => {
                                    setViewMode('table');
                                    try { localStorage.setItem('paper_trade_view_mode', 'table'); } catch (_) {}
                                }}
                                title="Table View"
                            >
                                <TableIcon size={14} /> Table
                            </button>
                            <button 
                                type="button" 
                                className={`view-mode-btn ${viewMode === 'cards' ? 'active' : ''}`}
                                onClick={() => {
                                    setViewMode('cards');
                                    try { localStorage.setItem('paper_trade_view_mode', 'cards'); } catch (_) {}
                                }}
                                title="List / Cards View"
                            >
                                <LayoutGrid size={14} /> List View
                            </button>
                        </div>
                        <div style={{ fontSize: '0.85rem', color: '#64748b', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span className="live-indicator-dot"></span>
                            Live prices syncing via Watchlist API
                        </div>
                    </div>
                </div>

                {loading ? (
                    viewMode === 'cards' ? (
                        <CardSkeleton 
                            count={6} 
                            caption="Synchronizing simulated conviction holdings & live quotes..." 
                            subcaption="Fetching real-time quotes, calculated targets & paper returns" 
                        />
                    ) : (
                        <TableSkeleton 
                            rows={5} 
                            cols={activeTab === 'CLOSED' ? 7 : 8} 
                            caption={
                                activeTab === 'CLOSED'
                                    ? "Loading historical paper trade journal & executions..."
                                    : "Loading active simulated trading positions & live prices..."
                            } 
                            subcaption="Updating simulated market values, P&L and risk metrics" 
                        />
                    )
                ) : filteredTrades.length === 0 ? (
                    <div className="empty-state-box">
                        <div className="empty-state-icon">
                            {activeTab === 'INVESTMENT' ? <Shield size={36} /> : activeTab === 'CLOSED' ? <ScrollText size={36} /> : <Target size={36} />}
                        </div>
                        <h4>
                            {activeTab !== 'CLOSED' && Number(summary.available_cash) <= 0 && Number(summary.open_trades_count) === 0
                                ? 'Add Virtual Cash to Start Practicing'
                                : `No ${activeTab === 'INVESTMENT' ? 'Long-Term Investments' : activeTab === 'CLOSED' ? 'Closed Practice Trades' : 'Active Practice Trades'} Yet`}
                        </h4>
                        <p>
                            {activeTab !== 'CLOSED' && Number(summary.available_cash) <= 0 && Number(summary.open_trades_count) === 0
                                ? 'Your paper trading wallet starts at ₹0. Add fake virtual funds (like ₹1,00,000) first, then practice buying and selling real stocks risk-free!'
                                : activeTab === 'INVESTMENT' 
                                    ? 'Build your simulated dream conviction portfolio without taking capital risk. Click "+ Open Position" above and choose "Long-Term Conviction".'
                                    : activeTab === 'CLOSED'
                                        ? 'When you exit or lock in profits on your practice trades, they will be preserved here in your simulated trading log.'
                                        : 'Practice breakout setups, test your timing, and watch your simulated profit & loss live without risking real capital.'}
                        </p>
                        {activeTab !== 'CLOSED' && (
                            Number(summary.available_cash) <= 0 && Number(summary.open_trades_count) === 0 ? (
                                <button
                                    type="button"
                                    className="btn-paper-action btn-add-funds"
                                    onClick={() => {
                                        setFundForm({ amount: 100000, action: 'ADD' });
                                        setFundMessage('');
                                        setFundError('');
                                        setShowFundsModal(true);
                                    }}
                                >
                                    <Coins size={16} /> Add Virtual Cash First
                                </button>
                            ) : (
                                <button className="btn-paper-action btn-new-trade" onClick={() => navigate('/paper-trade/open')}>
                                    + Place First Simulated Order
                                </button>
                            )
                        )}
                    </div>
                ) : viewMode === 'cards' ? (
                    /* Cards / List View across all sections */
                    <div className="portfolio-grid">
                        {filteredTrades.map(t => {
                            const totalVal = Number(t.entry_price) * Number(t.quantity);
                            const lev = Number(t.leverage) || 1;
                            const isLeveragedProduct = t.trade_type === 'INTRADAY' || t.trade_type === 'MTF' || lev > 1;
                            const marginUsed = t.margin_used !== null ? Number(t.margin_used) : Number((totalVal / lev).toFixed(2));
                            const brokerFund = t.broker_funding !== null ? Number(t.broker_funding) : Math.max(0, totalVal - marginUsed);
                            const adjustedPrice = lev > 1 ? Number((Number(t.entry_price) / lev).toFixed(2)) : Number(t.entry_price);

                            const cmp = prices[t.stock_name] ?? (t.status === 'CLOSED' ? Number(t.exit_price) : Number(t.entry_price));
                            const isShort = t.trade_mode === 'SELL';
                            const pnl = t.status === 'CLOSED' 
                                ? Number(t.realized_pnl) 
                                : (isShort ? Number(t.entry_price) - cmp : cmp - Number(t.entry_price)) * Number(t.quantity);
                            const roiPct = marginUsed > 0 ? (pnl / marginUsed) * 100 : 0;
                            const isPos = pnl >= 0;
                            const tradeType = t.trade_type || (t.holding_type === 'INVESTMENT' ? 'LONG TERM' : 'SWING');

                            return (
                                <div key={t.trade_id} className="portfolio-asset-card asset-card">
                                    <div>
                                        <div className="asset-card-top">
                                            <div className="symbol-badge-cell">
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                                    <StockLogo symbol={t.stock_name} size={36} />
                                                    <div>
                                                        <span 
                                                            className="symbol-ticker clickable-symbol" 
                                                            onClick={() => handleOpenLedgerModal(t)}
                                                            title="Click to view full order history & tranche ledger"
                                                            style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 700 }}
                                                        >
                                                            {t.stock_name} <History size={13} style={{ opacity: 0.7 }} />
                                                        </span>
                                                        <div style={{ display: 'flex', gap: '4px', alignItems: 'center', marginTop: '4px', flexWrap: 'wrap' }}>
                                                    {isShort ? (
                                                        <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '1px 5px', borderRadius: '4px', background: 'rgba(239, 68, 68, 0.15)', color: '#f87171', border: '1px solid rgba(239, 68, 68, 0.35)', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                                                            <TrendingDown size={11} /> SHORT
                                                        </span>
                                                    ) : (
                                                        <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '1px 5px', borderRadius: '4px', background: 'rgba(16, 185, 129, 0.12)', color: '#34d399', border: '1px solid rgba(16, 185, 129, 0.25)' }}>
                                                            BUY
                                                        </span>
                                                    )}
                                                    {tradeType === 'INTRADAY' && (
                                                        <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '1px 6px', borderRadius: '4px', background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b', border: '1px solid rgba(245, 158, 11, 0.3)' }}>
                                                            <Zap size={11} style={{ marginRight: '2px' }} /> MIS {lev}x
                                                        </span>
                                                    )}
                                                    {tradeType === 'MTF' && (
                                                        <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '1px 6px', borderRadius: '4px', background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', border: '1px solid rgba(56, 189, 248, 0.3)' }}>
                                                            <Scale size={11} style={{ marginRight: '2px' }} /> MTF {lev}x
                                                        </span>
                                                    )}
                                                    {tradeType === 'SWING' && (
                                                        <span 
                                                            className="symbol-type-tag"
                                                            style={{ cursor: t.status === 'OPEN' ? 'pointer' : 'default', fontSize: '0.7rem', padding: '1px 6px', background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', border: '1px solid rgba(16, 185, 129, 0.3)' }}
                                                            onClick={() => t.status === 'OPEN' && handleCategorySwitch(t)}
                                                            title={t.status === 'OPEN' ? "Click to convert to Long-Term Portfolio" : ""}
                                                        >
                                                            <TrendingUp size={11} style={{ marginRight: '2px' }} /> Swing 1x {t.status === 'OPEN' && '⇄'}
                                                        </span>
                                                    )}
                                                    {tradeType === 'LONG TERM' && (
                                                        <span 
                                                            className="symbol-type-tag tag-investment"
                                                            style={{ cursor: t.status === 'OPEN' ? 'pointer' : 'default', fontSize: '0.7rem', padding: '1px 6px' }}
                                                            onClick={() => t.status === 'OPEN' && handleCategorySwitch(t)}
                                                            title={t.status === 'OPEN' ? "Click to convert to Active Swing Trading" : ""}
                                                        >
                                                            <Shield size={11} style={{ marginRight: '2px' }} /> Long-Term {t.status === 'OPEN' && '⇄'}
                                                        </span>
                                                    )}
                                                    {t.status === 'CLOSED' && (
                                                        <span style={{ fontSize: '0.7rem', fontWeight: 700, padding: '1px 6px', borderRadius: '4px', background: 'rgba(148, 163, 184, 0.15)', color: '#94a3b8', border: '1px solid rgba(148, 163, 184, 0.25)' }}>
                                                            Closed
                                                        </span>
                                                    )}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                            <div style={{ textAlign: 'right' }}>
                                                <span style={{ fontSize: '1.3rem', fontWeight: 800, color: isPos ? '#34d399' : '#f87171', display: 'block' }}>
                                                    {isPos ? '+' : ''}{formatCurrency(pnl)}
                                                </span>
                                                <span style={{ fontSize: '0.78rem', fontWeight: 700, color: isPos ? '#34d399' : '#f87171' }}>
                                                    {isPos ? '+' : ''}{roiPct.toFixed(2)}% ROI
                                                </span>
                                            </div>
                                        </div>

                                        <div className="asset-metrics">
                                            <div>
                                                <div className="metric-item-label">{t.status === 'CLOSED' ? 'Exit Price' : 'Current Quote'}</div>
                                                <div className="metric-item-val" style={{ color: prices[t.stock_name] ? '#38bdf8' : '#e2e8f0' }}>
                                                    ₹{cmp.toFixed(2)}
                                                    {priceDetails[t.stock_name] && typeof priceDetails[t.stock_name] === 'object' && priceDetails[t.stock_name].percentChange !== undefined && (
                                                        <span style={{ fontSize: '0.72rem', fontWeight: 600, color: Number(priceDetails[t.stock_name].change) >= 0 ? '#10b981' : '#ef4444', display: 'block' }}>
                                                            {Number(priceDetails[t.stock_name].change) >= 0 ? '▲' : '▼'} {Math.abs(priceDetails[t.stock_name].percentChange)}%
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                            <div>
                                                <div className="metric-item-label">Avg Buy Price</div>
                                                <div className="metric-item-val">
                                                    ₹{Number(t.entry_price).toFixed(2)}
                                                    {isLeveragedProduct && lev > 1 && (
                                                        <span style={{ fontSize: '0.7rem', color: '#ffd700', display: 'block' }}>
                                                            (Eff: ₹{adjustedPrice.toFixed(2)})
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                            <div>
                                                <div className="metric-item-label">Holding Size</div>
                                                <div className="metric-item-val">
                                                    {t.quantity} Shares
                                                </div>
                                            </div>
                                            <div>
                                                <div className="metric-item-label">{isLeveragedProduct && lev > 1 ? 'Margin Invested' : 'Capital Invested'}</div>
                                                <div className="metric-item-val">
                                                    {formatCurrency(marginUsed)}
                                                    {isLeveragedProduct && lev > 1 && (
                                                        <span style={{ fontSize: '0.7rem', color: '#94a3b8', display: 'block' }}>
                                                            Exp: {formatCurrency(totalVal)}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Strategy & Target/SL strip */}
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem', padding: '0.45rem 0.65rem', background: 'rgba(255,255,255,0.02)', borderRadius: '6px', marginBottom: '0.75rem', border: '1px solid rgba(255,255,255,0.04)', flexWrap: 'wrap', gap: '4px' }}>
                                            <div style={{ color: '#cbd5e1' }}>
                                                <span style={{ color: '#94a3b8' }}>Setup: </span><strong>{t.strategy || 'Conviction'}</strong> {t.conviction_level && `(${t.conviction_level}/10)`}
                                            </div>
                                            {t.status === 'CLOSED' ? (
                                                <div style={{ color: '#94a3b8' }}>
                                                    Exit: {t.exit_date ? new Date(t.exit_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—'}
                                                </div>
                                            ) : (
                                                <div style={{ display: 'flex', gap: '8px' }}>
                                                    {t.target && <span style={{ color: '#34d399' }}>Tgt: ₹{Number(t.target).toFixed(2)}</span>}
                                                    {t.stop_loss && <span style={{ color: '#f87171' }}>SL: ₹{Number(t.stop_loss).toFixed(2)}</span>}
                                                </div>
                                            )}
                                        </div>

                                        {t.status === 'CLOSED' && t.exit_reason && (
                                            <div style={{ fontSize: '0.8rem', color: '#cbd5e1', marginBottom: '0.75rem', background: 'rgba(0,0,0,0.18)', padding: '0.45rem 0.65rem', borderRadius: '6px' }}>
                                                <span style={{ color: '#94a3b8' }}>Reason: </span>{t.exit_reason}
                                            </div>
                                        )}

                                        {t.notes && (
                                            <div style={{ fontSize: '0.82rem', color: '#94a3b8', background: 'rgba(0,0,0,0.15)', padding: '0.6rem 0.75rem', borderRadius: '8px', marginBottom: '1rem', borderLeft: '3px solid #10b981', fontStyle: 'italic' }}>
                                                "{t.notes}"
                                            </div>
                                        )}
                                    </div>

                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '0.85rem', marginTop: 'auto', flexWrap: 'wrap', gap: '0.5rem' }}>
                                        <span style={{ fontSize: '0.78rem', color: '#64748b' }}>
                                            {new Date(t.trade_date || t.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                                        </span>
                                        <div className="pt-action-group">
                                            {t.status === 'OPEN' && (
                                                <>
                                                    <button 
                                                        className="pt-action-btn pt-btn-add"
                                                        onClick={() => handleOpenAddModal(t)}
                                                        title="Add more shares (averaging / pyramiding)"
                                                    >
                                                        <Plus size={13} /> Add
                                                    </button>
                                                    <button 
                                                        className="pt-action-btn pt-btn-exit"
                                                        onClick={() => handleOpenExitModal(t)}
                                                        title="Book profit / exit position"
                                                    >
                                                        <LogOut size={13} /> Exit
                                                    </button>
                                                    <button 
                                                        className="pt-action-btn pt-btn-edit"
                                                        onClick={() => handleOpenEditModal(t)}
                                                        title="Edit price, quantity, target, SL, thesis"
                                                    >
                                                        <Edit3 size={13} /> Edit
                                                    </button>
                                                </>
                                            )}
                                            {t.status === 'CLOSED' && (
                                                <button 
                                                    className="pt-action-btn pt-btn-edit"
                                                    onClick={() => handleOpenEditModal(t)}
                                                    title="Edit closed trade record"
                                                >
                                                    <Edit3 size={13} /> Edit
                                                </button>
                                            )}
                                            <button 
                                                className="pt-action-btn pt-btn-ledger"
                                                onClick={() => handleOpenLedgerModal(t)}
                                                title="View Tranche History & Ledger"
                                            >
                                                <History size={13} /> Ledger
                                            </button>
                                            <button 
                                                className="pt-action-btn pt-btn-delete"
                                                onClick={() => handleDeleteTrade(t)} 
                                                title="Delete practice record"
                                            >
                                                <Trash2 size={13} /> Delete
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    /* Table View across all sections */
                        /* Table View for All, Intraday, Swing, MTF, or Closed */
                        <div className="table-responsive-container">
                            <table className="paper-table">
                                <thead>
                                    <tr>
                                        <th>Stock Symbol</th>
                                        <th>Product & Leverage</th>
                                        <th>Stock Price (CMP / Adj)</th>
                                        <th>Qty & Capital</th>
                                        {activeTab === 'CLOSED' ? (
                                            <>
                                                <th>Exit Price</th>
                                                <th>Exit Date</th>
                                                <th>Realized P&L & ROI</th>
                                                <th>Exit Reason</th>
                                            </>
                                        ) : (
                                            <>
                                                <th>Current Quote (CMP)</th>
                                                <th>Live Unrealized P&L</th>
                                                <th>Target & Stop</th>
                                                <th>Strategy / Conviction</th>
                                            </>
                                        )}
                                        <th style={{ textAlign: 'right' }}>Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredTrades.map(t => {
                                        const totalVal = Number(t.entry_price) * Number(t.quantity);
                                        const lev = Number(t.leverage) || 1;
                                        const isLeveragedProduct = t.trade_type === 'INTRADAY' || t.trade_type === 'MTF' || lev > 1;
                                        const marginUsed = t.margin_used !== null ? Number(t.margin_used) : Number((totalVal / lev).toFixed(2));
                                        const brokerFund = t.broker_funding !== null ? Number(t.broker_funding) : Math.max(0, totalVal - marginUsed);
                                        const adjustedPrice = lev > 1 ? Number((Number(t.entry_price) / lev).toFixed(2)) : Number(t.entry_price);

                                        const cmp = prices[t.stock_name] ?? (t.status === 'CLOSED' ? Number(t.exit_price) : Number(t.entry_price));
                                        const isShort = t.trade_mode === 'SELL';
                                        const pnl = t.status === 'CLOSED' 
                                            ? Number(t.realized_pnl) 
                                            : (isShort ? Number(t.entry_price) - cmp : cmp - Number(t.entry_price)) * Number(t.quantity);
                                        const roiPct = marginUsed > 0 ? (pnl / marginUsed) * 100 : 0;
                                        const stockMovePct = Number(t.entry_price) > 0 
                                            ? (isShort ? ((Number(t.entry_price) - cmp) / Number(t.entry_price)) * 100 : ((cmp - Number(t.entry_price)) / Number(t.entry_price)) * 100) 
                                            : 0;
                                        const isPos = pnl >= 0;

                                        const tradeType = t.trade_type || (t.holding_type === 'INVESTMENT' ? 'LONG TERM' : 'SWING');

                                        return (
                                            <tr key={t.trade_id}>
                                                <td data-label="Stock Symbol">
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                                                        <StockLogo symbol={t.stock_name} size={30} />
                                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                                                            <span 
                                                                className="symbol-ticker clickable-symbol" 
                                                                onClick={() => handleOpenLedgerModal(t)}
                                                                title="Click to view execution ledger & tranche history"
                                                                style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontWeight: 700 }}
                                                            >
                                                                {t.stock_name} <History size={12} style={{ opacity: 0.65 }} />
                                                            </span>
                                                            <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                                                                {new Date(t.trade_date || t.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </td>

                                                <td data-label="Product & Leverage">
                                                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', alignItems: 'center' }}>
                                                        {isShort ? (
                                                            <span style={{
                                                                fontSize: '0.72rem', fontWeight: 700, padding: '0.2rem 0.45rem', borderRadius: '6px',
                                                                background: 'rgba(239, 68, 68, 0.15)', color: '#f87171', border: '1px solid rgba(239, 68, 68, 0.35)',
                                                                display: 'inline-flex', alignItems: 'center', gap: '3px'
                                                            }}>
                                                                <TrendingDown size={12} /> SHORT SELL
                                                            </span>
                                                        ) : (
                                                            <span style={{
                                                                fontSize: '0.72rem', fontWeight: 700, padding: '0.2rem 0.45rem', borderRadius: '6px',
                                                                background: 'rgba(16, 185, 129, 0.12)', color: '#34d399', border: '1px solid rgba(16, 185, 129, 0.25)',
                                                                display: 'inline-flex', alignItems: 'center', gap: '3px'
                                                            }}>
                                                                BUY
                                                            </span>
                                                        )}
                                                        {tradeType === 'INTRADAY' && (
                                                            <span style={{
                                                                fontSize: '0.72rem', fontWeight: 700, padding: '0.2rem 0.55rem', borderRadius: '6px',
                                                                background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b', border: '1px solid rgba(245, 158, 11, 0.3)',
                                                                display: 'inline-flex', alignItems: 'center', gap: '3px'
                                                            }}>
                                                                <Zap size={12} /> INTRADAY {lev}x
                                                            </span>
                                                        )}
                                                        {tradeType === 'MTF' && (
                                                            <span style={{
                                                                fontSize: '0.72rem', fontWeight: 700, padding: '0.2rem 0.55rem', borderRadius: '6px',
                                                                background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', border: '1px solid rgba(56, 189, 248, 0.3)',
                                                                display: 'inline-flex', alignItems: 'center', gap: '3px'
                                                            }}>
                                                                <Scale size={12} /> MTF {lev}x
                                                            </span>
                                                        )}
                                                        {tradeType === 'SWING' && (
                                                            <span style={{
                                                                fontSize: '0.72rem', fontWeight: 700, padding: '0.2rem 0.55rem', borderRadius: '6px',
                                                                background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', border: '1px solid rgba(16, 185, 129, 0.3)',
                                                                display: 'inline-flex', alignItems: 'center', gap: '3px'
                                                            }}>
                                                                <TrendingUp size={12} /> SWING 1x
                                                            </span>
                                                        )}
                                                        {tradeType === 'LONG TERM' && (
                                                            <span style={{
                                                                fontSize: '0.72rem', fontWeight: 700, padding: '0.2rem 0.55rem', borderRadius: '6px',
                                                                background: 'rgba(168, 85, 247, 0.15)', color: '#c084fc', border: '1px solid rgba(168, 85, 247, 0.3)',
                                                                display: 'inline-flex', alignItems: 'center', gap: '3px'
                                                            }}>
                                                                <Shield size={12} /> LONG TERM
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>

                                                <td data-label="Stock Price">
                                                    <div style={{ fontWeight: 700, color: 'var(--color-text)' }}>
                                                        ₹{Number(t.entry_price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                    </div>
                                                    {isLeveragedProduct && lev > 1 && (
                                                        <div style={{ fontSize: '0.74rem', color: '#ffd700', fontWeight: 600 }}>
                                                            Eff: ₹{adjustedPrice.toFixed(2)}/sh ({lev}x)
                                                        </div>
                                                    )}
                                                </td>

                                                <td data-label="Qty & Capital">
                                                    <div style={{ fontWeight: 700, color: 'var(--color-text)' }}>{t.quantity} qty</div>
                                                    {isLeveragedProduct && lev > 1 ? (
                                                        <div>
                                                            <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#ffd700' }}>
                                                                Margin: {formatCurrency(marginUsed)}
                                                            </div>
                                                            <div style={{ fontSize: '0.7rem', color: '#94a3b8' }}>
                                                                Exp: {formatCurrency(totalVal)} (Broker: {formatCurrency(brokerFund)})
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <div style={{ fontSize: '0.76rem', color: '#94a3b8' }}>
                                                            Invested: {formatCurrency(marginUsed)}
                                                        </div>
                                                    )}
                                                </td>

                                                {activeTab === 'CLOSED' || t.status === 'CLOSED' ? (
                                                    <>
                                                        <td data-label="Exit Price" style={{ fontWeight: 700, color: '#38bdf8' }}>
                                                            ₹{Number(t.exit_price || 0).toFixed(2)}
                                                        </td>
                                                        <td data-label="Exit Date" style={{ fontSize: '0.85rem', color: '#94a3b8' }}>
                                                            {t.exit_date ? new Date(t.exit_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
                                                        </td>
                                                        <td data-label="Realized P&L">
                                                            <span className={`pnl-badge ${isPos ? 'pnl-positive' : 'pnl-negative'}`} style={{ display: 'inline-block', fontSize: '0.88rem', fontWeight: 700 }}>
                                                                {isPos ? '+' : ''}{formatCurrency(pnl)} ({isPos ? '+' : ''}{roiPct.toFixed(2)}% ROI)
                                                            </span>
                                                        </td>
                                                        <td data-label="Exit Reason" style={{ fontSize: '0.85rem', color: '#cbd5e1', maxWidth: '200px' }}>
                                                            {t.exit_reason || 'Manual closure'}
                                                        </td>
                                                    </>
                                                ) : (
                                                    <>
                                                        <td data-label="Current Quote (CMP)">
                                                            <div style={{ fontWeight: 700, color: prices[t.stock_name] ? '#38bdf8' : '#e2e8f0' }}>
                                                                ₹{cmp.toFixed(2)}
                                                            </div>
                                                            {priceDetails[t.stock_name] && typeof priceDetails[t.stock_name] === 'object' && priceDetails[t.stock_name].percentChange !== undefined && (
                                                                <span style={{ fontSize: '0.75rem', fontWeight: 600, color: Number(priceDetails[t.stock_name].change) >= 0 ? '#10b981' : '#ef4444' }}>
                                                                    {Number(priceDetails[t.stock_name].change) >= 0 ? '▲' : '▼'} {Math.abs(priceDetails[t.stock_name].percentChange)}%
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td data-label="Live Unrealized P&L">
                                                            <div style={{ fontWeight: 700, fontSize: '1.05rem', color: isPos ? '#34d399' : '#f87171' }}>
                                                                {isPos ? '+' : ''}{formatCurrency(pnl)}
                                                            </div>
                                                            <div style={{ fontSize: '0.76rem', fontWeight: 700, color: isPos ? '#34d399' : '#f87171' }}>
                                                                {isPos ? '+' : ''}{roiPct.toFixed(2)}% ROI {lev > 1 ? `(${isPos ? '+' : ''}${stockMovePct.toFixed(1)}% stock)` : ''}
                                                            </div>
                                                        </td>
                                                        <td data-label="Target & Stop">
                                                            <div style={{ fontSize: '0.82rem', color: '#34d399' }}>Tgt: {t.target ? `₹${Number(t.target).toFixed(2)}` : '—'}</div>
                                                            <div style={{ fontSize: '0.82rem', color: '#f87171' }}>SL: {t.stop_loss ? `₹${Number(t.stop_loss).toFixed(2)}` : '—'}</div>
                                                        </td>
                                                        <td data-label="Strategy / Conviction">
                                                            <div style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--color-text)' }}>{t.strategy || 'Conviction'}</div>
                                                            <div style={{ fontSize: '0.76rem', color: '#94a3b8' }}>{t.conviction_level ? `${t.conviction_level}/10 Conviction` : 'Conviction'}</div>
                                                        </td>
                                                    </>
                                                )}

                                                <td data-label="Actions" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                                                    <div className="pt-action-group">
                                                        {t.status === 'OPEN' && (
                                                            <>
                                                                <button 
                                                                    className="pt-action-btn pt-btn-add"
                                                                    onClick={() => handleOpenAddModal(t)}
                                                                    title="Add Quantity (Pyramiding / Averaging)"
                                                                >
                                                                    <Plus size={12} /> Add
                                                                </button>
                                                                <button 
                                                                    className="pt-action-btn pt-btn-exit"
                                                                    onClick={() => handleOpenExitModal(t)}
                                                                    title="Book Profit / Exit Position"
                                                                >
                                                                    <LogOut size={12} /> Exit
                                                                </button>
                                                                <button 
                                                                    className="pt-action-btn pt-btn-edit"
                                                                    onClick={() => handleOpenEditModal(t)}
                                                                    title="Edit Price, Quantity, Target, SL"
                                                                >
                                                                    <Edit3 size={12} /> Edit
                                                                </button>
                                                            </>
                                                        )}
                                                        {t.status === 'CLOSED' && (
                                                            <button 
                                                                className="pt-action-btn pt-btn-edit"
                                                                onClick={() => handleOpenEditModal(t)}
                                                                title="Edit Closed Record"
                                                            >
                                                                <Edit3 size={12} /> Edit
                                                            </button>
                                                        )}
                                                        <button 
                                                            className="pt-action-btn pt-btn-ledger"
                                                            onClick={() => handleOpenLedgerModal(t)}
                                                            title="View Order History & Tranche Ledger"
                                                        >
                                                            <History size={12} /> Ledger
                                                        </button>
                                                        <button 
                                                            className="pt-action-btn pt-btn-delete"
                                                            onClick={() => handleDeleteTrade(t)} 
                                                            title="Delete Practice Record"
                                                        >
                                                            <Trash2 size={12} /> Delete
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )
                }
            </div>

            {/* Fund Management Modal */}
            {showFundsModal && (
                <div className="paper-modal-overlay" onClick={() => setShowFundsModal(false)}>
                    <div className="paper-modal-box" style={{ maxWidth: '500px' }} onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
                                <Coins size={20} color="var(--color-gold)" /> Manage Virtual Wallet &amp; Funds
                            </h3>
                            <button type="button" className="btn-close-pad" onClick={() => setShowFundsModal(false)}><X size={16} /></button>
                        </div>

                        <div style={{
                            marginBottom: '1.25rem',
                            padding: '1rem 1.15rem',
                            background: 'var(--color-surface-alt)',
                            borderRadius: '12px',
                            border: '1px solid var(--color-border)',
                            display: 'grid',
                            gridTemplateColumns: 'repeat(3, 1fr)',
                            gap: '0.75rem'
                        }}>
                            <div>
                                <div style={{ fontSize: '0.7rem', color: 'var(--color-text-dim)', marginBottom: '2px', textTransform: 'uppercase' }}>Available Cash</div>
                                <div style={{ color: Number(summary.available_cash) > 0 ? '#34d399' : '#f59e0b', fontWeight: 700, fontSize: '0.96rem' }}>
                                    {formatCurrency(summary.available_cash)}
                                </div>
                            </div>
                            <div>
                                <div style={{ fontSize: '0.7rem', color: 'var(--color-text-dim)', marginBottom: '2px', textTransform: 'uppercase' }}>Total Deposited</div>
                                <div style={{ fontWeight: 700, fontSize: '0.96rem', color: 'var(--color-text)' }}>
                                    {formatCurrency(summary.total_added_capital)}
                                </div>
                            </div>
                            <div>
                                <div style={{ fontSize: '0.7rem', color: 'var(--color-text-dim)', marginBottom: '2px', textTransform: 'uppercase' }}>In Open Trades</div>
                                <div style={{ fontWeight: 700, fontSize: '0.96rem', color: '#38bdf8' }}>
                                    {formatCurrency(liveMetrics.activeInvested)}
                                </div>
                            </div>
                        </div>

                        {fundError && (
                            <div style={{ padding: '0.75rem 1rem', background: 'rgba(239, 68, 68, 0.14)', border: '1px solid rgba(239, 68, 68, 0.45)', color: '#f87171', borderRadius: '10px', marginBottom: '1rem', fontSize: '0.84rem', fontWeight: 600 }}>
                                {fundError}
                            </div>
                        )}
                        {fundMessage && (
                            <div style={{ padding: '0.75rem 1rem', background: 'rgba(16, 185, 129, 0.16)', border: '1px solid #10b981', color: '#34d399', borderRadius: '10px', marginBottom: '1rem', fontSize: '0.84rem', fontWeight: 600 }}>
                                {fundMessage}
                            </div>
                        )}

                        <form onSubmit={handleFundsSubmit}>
                            <div className="form-field-group" style={{ marginBottom: '1.15rem' }}>
                                <label className="form-label">Choose Action</label>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.5rem' }}>
                                    {[
                                        { id: 'ADD', label: '+ Add Cash', color: '#10b981' },
                                        { id: 'WITHDRAW', label: '− Withdraw', color: '#f59e0b' },
                                        { id: 'RESET', label: '↺ Reset Wallet', color: '#38bdf8' },
                                    ].map(act => {
                                        const isActive = fundForm.action === act.id;
                                        return (
                                            <button
                                                key={act.id}
                                                type="button"
                                                onClick={() => {
                                                    setFundError('');
                                                    setFundForm(prev => ({
                                                        ...prev,
                                                        action: act.id,
                                                        amount: act.id === 'RESET' ? 0 : (Number(prev.amount) > 0 ? prev.amount : 100000)
                                                    }));
                                                }}
                                                style={{
                                                    padding: '0.55rem 0.6rem',
                                                    borderRadius: '8px',
                                                    border: `1.5px solid ${isActive ? act.color : 'var(--color-border)'}`,
                                                    background: isActive ? `${act.color}18` : 'var(--color-surface-alt)',
                                                    color: isActive ? act.color : 'var(--color-text-muted)',
                                                    fontSize: '0.78rem',
                                                    fontWeight: 700,
                                                    cursor: 'pointer',
                                                    transition: 'all 0.15s'
                                                }}
                                            >
                                                {act.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="form-field-group" style={{ marginBottom: '1rem' }}>
                                <label className="form-label">Quick Presets</label>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                                    {[
                                        ...(fundForm.action === 'RESET' ? [{ label: '₹0 (Clear)', val: 0 }] : []),
                                        { label: '₹25,000', val: 25000 },
                                        { label: '₹50,000', val: 50000 },
                                        { label: '₹1,00,000', val: 100000 },
                                        { label: '₹5,00,000', val: 500000 },
                                        { label: '₹10,00,000', val: 1000000 },
                                    ].map(preset => (
                                        <button
                                            key={preset.val}
                                            type="button"
                                            onClick={() => setFundForm(prev => ({ ...prev, amount: preset.val }))}
                                            style={{
                                                padding: '0.35rem 0.7rem',
                                                borderRadius: '999px',
                                                border: `1px solid ${Number(fundForm.amount) === preset.val ? 'var(--color-gold)' : 'var(--color-border)'}`,
                                                background: Number(fundForm.amount) === preset.val ? 'var(--color-gold-soft)' : 'var(--color-surface-alt)',
                                                color: Number(fundForm.amount) === preset.val ? 'var(--color-gold)' : 'var(--color-text-muted)',
                                                fontSize: '0.75rem',
                                                fontWeight: 600,
                                                cursor: 'pointer'
                                            }}
                                        >
                                            {preset.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="form-field-group" style={{ marginBottom: '1.35rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <label className="form-label" style={{ margin: 0 }}>Amount (₹) *</label>
                                    <span style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--color-gold)' }}>
                                        {formatCurrency(Number(fundForm.amount) || 0)}
                                    </span>
                                </div>
                                <input 
                                    type="number"
                                    min={fundForm.action === 'RESET' ? 0 : 100}
                                    step="500"
                                    placeholder="Enter virtual amount (e.g. 100000)"
                                    className="form-input" 
                                    value={fundForm.amount}
                                    onChange={(e) => setFundForm(prev => ({ ...prev, amount: e.target.value }))}
                                    required
                                />
                                <span style={{ fontSize: '0.76rem', color: 'var(--color-text-dim)', lineHeight: 1.45 }}>
                                    {fundForm.action === 'ADD'
                                        ? 'Virtual money only — adds to your practice cash so you can test buying/selling real stocks.'
                                        : fundForm.action === 'WITHDRAW'
                                            ? 'Deducts unused virtual cash from your available wallet balance.'
                                            : 'Sets your available cash and starting deposited capital exactly to this amount.'}
                                </span>
                            </div>

                            <div className="modal-footer">
                                <button type="button" className="btn-paper-action btn-secondary" onClick={() => setShowFundsModal(false)}>
                                    Cancel
                                </button>
                                <button type="submit" className="btn-paper-action btn-add-funds" disabled={submitting}>
                                    {submitting
                                        ? 'Updating...'
                                        : fundForm.action === 'ADD'
                                            ? 'Add Virtual Funds'
                                            : fundForm.action === 'WITHDRAW'
                                                ? 'Withdraw Funds'
                                                : 'Reset Wallet'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Add Quantity Modal (Partial Buying / Averaging / Pyramiding) */}
            {addModalTrade && (() => {
                const curQty = Number(addModalTrade.quantity) || 0;
                const curPrice = Number(addModalTrade.entry_price) || 0;
                const addQty = Number(addForm.quantity) || 0;
                const addPrice = Number(addForm.price) || 0;
                const lev = Number(addModalTrade.leverage) || 1;
                const isShort = addModalTrade.trade_mode === 'SELL';
                const isLeveragedProduct = addModalTrade.trade_type === 'INTRADAY' || addModalTrade.trade_type === 'MTF' || lev > 1;

                const newTotalQty = curQty + addQty;
                const newAvgPrice = newTotalQty > 0 
                    ? ((curQty * curPrice) + (addQty * addPrice)) / newTotalQty 
                    : curPrice;

                const addedExposure = addQty * addPrice;
                const addedMarginReq = isLeveragedProduct && lev > 0 ? (addedExposure / lev) : addedExposure;
                const hasSufficientCash = Number(summary.available_cash) >= addedMarginReq;

                return (
                    <div className="paper-modal-overlay" onClick={() => setAddModalTrade(null)}>
                        <div className="paper-modal-box" style={{ maxWidth: '540px' }} onClick={(e) => e.stopPropagation()}>
                            <div className="modal-header">
                                <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <StockLogo symbol={addModalTrade.stock_name} size={26} /> Add Position / Pyramiding ({addModalTrade.stock_name})
                                </h3>
                                <button className="btn-close-pad" onClick={() => setAddModalTrade(null)}><X size={16} /></button>
                            </div>

                            <form onSubmit={handleAddQuantitySubmit}>
                                <div style={{ background: 'rgba(0,0,0,0.25)', padding: '1rem', borderRadius: '12px', marginBottom: '1.25rem', border: '1px solid rgba(255,255,255,0.08)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem', fontSize: '0.88rem' }}>
                                        <span style={{ color: '#94a3b8' }}>Position:</span>
                                        <span style={{ fontWeight: 700, color: isShort ? '#f87171' : '#34d399' }}>
                                            {addModalTrade.trade_type || 'SWING'} • {isShort ? 'SHORT SELL' : 'BUY'} ({lev}x)
                                        </span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem', fontSize: '0.88rem' }}>
                                        <span style={{ color: '#94a3b8' }}>Current Holding:</span>
                                        <span style={{ fontWeight: 700, color: 'var(--color-text)' }}>
                                            {curQty} shares @ Avg ₹{curPrice.toFixed(2)}
                                        </span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '0.4rem', marginTop: '0.3rem' }}>
                                        <span style={{ color: '#94a3b8' }}>Available Virtual Cash:</span>
                                        <span style={{ fontWeight: 700, color: '#34d399' }}>{formatCurrency(summary.available_cash)}</span>
                                    </div>
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.25rem' }}>
                                    <div className="form-field-group">
                                        <label className="form-label">Add Quantity (Shares) *</label>
                                        <input 
                                            type="number"
                                            min="1"
                                            step="1"
                                            className="form-input" 
                                            placeholder="e.g. 50"
                                            value={addForm.quantity}
                                            onChange={(e) => setAddForm(prev => ({ ...prev, quantity: e.target.value }))}
                                            required
                                            autoFocus
                                        />
                                    </div>
                                    <div className="form-field-group">
                                        <label className="form-label">Purchase Price (₹) *</label>
                                        <input 
                                            type="number"
                                            step="0.05"
                                            min="0.05"
                                            className="form-input" 
                                            value={addForm.price}
                                            onChange={(e) => setAddForm(prev => ({ ...prev, price: e.target.value }))}
                                            required
                                        />
                                    </div>
                                </div>

                                <div className="form-field-group" style={{ marginBottom: '1.25rem' }}>
                                    <label className="form-label">Execution Date</label>
                                    <input 
                                        type="date"
                                        className="form-input" 
                                        value={addForm.execution_date}
                                        onChange={(e) => setAddForm(prev => ({ ...prev, execution_date: e.target.value }))}
                                        required
                                    />
                                </div>

                                <div className="form-field-group" style={{ marginBottom: '1.25rem' }}>
                                    <label className="form-label">Tranche Reason / Journal Note</label>
                                    <input 
                                        type="text"
                                        className="form-input"
                                        placeholder="e.g. Averaging down on support / Breakout pyramiding"
                                        value={addForm.notes}
                                        onChange={(e) => setAddForm(prev => ({ ...prev, notes: e.target.value }))}
                                    />
                                </div>

                                {/* Live Impact Calculations */}
                                {addQty > 0 && addPrice > 0 && (
                                    <div style={{ padding: '0.85rem 1rem', background: 'rgba(56, 189, 248, 0.08)', borderRadius: '10px', border: '1px solid rgba(56, 189, 248, 0.25)', marginBottom: '1.25rem' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.35rem' }}>
                                            <span style={{ color: '#94a3b8' }}>Added Exposure:</span>
                                            <span style={{ fontWeight: 600, color: 'var(--color-text)' }}>{formatCurrency(addedExposure)}</span>
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.35rem' }}>
                                            <span style={{ color: '#94a3b8' }}>Virtual Cash Needed:</span>
                                            <span style={{ fontWeight: 700, color: hasSufficientCash ? '#ffd700' : '#ef4444' }}>
                                                {formatCurrency(addedMarginReq)} {!hasSufficientCash && '(Insufficient Cash!)'}
                                            </span>
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', fontWeight: 700, borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '0.4rem', marginTop: '0.3rem' }}>
                                            <span style={{ color: '#38bdf8' }}>New Resulting Avg Price:</span>
                                            <span style={{ color: '#34d399', fontSize: '1rem' }}>₹{newAvgPrice.toFixed(2)} ({newTotalQty} Total Shares)</span>
                                        </div>
                                    </div>
                                )}

                                <div className="modal-footer">
                                    <button type="button" className="btn-paper-action btn-secondary" onClick={() => setAddModalTrade(null)}>
                                        Cancel
                                    </button>
                                    <button 
                                        type="submit" 
                                        className="btn-paper-action btn-new-trade" 
                                        disabled={addSubmitting || (addQty > 0 && !hasSufficientCash)}
                                    >
                                        {addSubmitting ? 'Adding Shares...' : 'Confirm Add Position'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                );
            })()}

            {/* Exit Trade Modal (Enhanced with Quick % Buttons & Partial Exit) */}
            {exitTradeModal && (() => {
                const totalHoldingQty = Number(exitTradeModal.quantity);
                const exitTotalCost = Number(exitTradeModal.entry_price) * totalHoldingQty;
                const exitLev = Number(exitTradeModal.leverage) || 1;
                const isShort = exitTradeModal.trade_mode === 'SELL';
                const isLeveragedProduct = exitTradeModal.trade_type === 'INTRADAY' || exitTradeModal.trade_type === 'MTF' || exitLev > 1;

                const exitMarginUsed = exitTradeModal.margin_used !== null ? Number(exitTradeModal.margin_used) : Number((exitTotalCost / exitLev).toFixed(2));
                const exitBrokerFund = exitTradeModal.broker_funding !== null ? Number(exitTradeModal.broker_funding) : Math.max(0, exitTotalCost - exitMarginUsed);

                const currentExitQty = exitForm.quantity ? Number(exitForm.quantity) : totalHoldingQty;
                const estExitP = Number(exitForm.exit_price) || 0;

                const isPartial = currentExitQty < totalHoldingQty;
                const remainingQty = Math.max(0, totalHoldingQty - currentExitQty);

                // Proportional margin freed
                const marginFreed = totalHoldingQty > 0 ? (exitMarginUsed * (currentExitQty / totalHoldingQty)) : 0;

                // Realized PnL on exited shares
                const estPnl = estExitP > 0 
                    ? (isShort ? (Number(exitTradeModal.entry_price) - estExitP) * currentExitQty : (estExitP - Number(exitTradeModal.entry_price)) * currentExitQty)
                    : 0;
                const estRoi = marginFreed > 0 ? (estPnl / marginFreed) * 100 : 0;
                const returnedCash = Math.max(0, marginFreed + estPnl);
                const isProfit = estPnl >= 0;

                const setExitPercentage = (pct) => {
                    const calculatedQty = Math.max(1, Math.round((totalHoldingQty * pct) / 100));
                    setExitForm(prev => ({ ...prev, quantity: calculatedQty }));
                };

                return (
                    <div className="paper-modal-overlay" onClick={() => setExitTradeModal(null)}>
                        <div className="paper-modal-box" style={{ maxWidth: '540px' }} onClick={(e) => e.stopPropagation()}>
                            <div className="modal-header">
                                <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <StockLogo symbol={exitTradeModal.stock_name} size={26} /> Settle & Exit Position ({exitTradeModal.stock_name})
                                </h3>
                                <button className="btn-close-pad" onClick={() => setExitTradeModal(null)}><X size={16} /></button>
                            </div>

                            <form onSubmit={handleExitSubmit}>
                                <div style={{ background: 'rgba(0,0,0,0.25)', padding: '1rem', borderRadius: '12px', marginBottom: '1.25rem', border: '1px solid rgba(255,255,255,0.08)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem', fontSize: '0.88rem' }}>
                                        <span style={{ color: '#94a3b8' }}>Product & Direction:</span>
                                        <span style={{ fontWeight: 700, color: isShort ? '#f87171' : 'var(--color-gold)' }}>
                                            {exitTradeModal.trade_type || 'SWING'} • {isShort ? 'SHORT SELL' : 'BUY'} ({exitLev}x Multiplier)
                                        </span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.4rem', fontSize: '0.88rem' }}>
                                        <span style={{ color: '#94a3b8' }}>Entry Price & Total Shares:</span>
                                        <span style={{ fontWeight: 700, color: 'var(--color-text)' }}>
                                            ₹{Number(exitTradeModal.entry_price).toFixed(2)} × {totalHoldingQty} shares
                                        </span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '0.4rem', marginTop: '0.2rem' }}>
                                        <span style={{ color: '#94a3b8' }}>Live Quote (CMP):</span>
                                        <span style={{ fontWeight: 700, color: '#38bdf8' }}>
                                            ₹{(prices[exitTradeModal.stock_name] || Number(exitTradeModal.entry_price)).toFixed(2)}
                                        </span>
                                    </div>
                                </div>

                                {/* Partial Exit Quantity Selector */}
                                <div className="form-field-group" style={{ marginBottom: '1.25rem' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                                        <label className="form-label" style={{ margin: 0 }}>Exit Quantity (Shares) *</label>
                                        <div style={{ display: 'flex', gap: '0.35rem' }}>
                                            {[25, 50, 75, 100].map(pct => (
                                                <button
                                                    key={pct}
                                                    type="button"
                                                    onClick={() => setExitPercentage(pct)}
                                                    style={{
                                                        fontSize: '0.75rem',
                                                        padding: '0.2rem 0.5rem',
                                                        borderRadius: '6px',
                                                        border: currentExitQty === Math.round((totalHoldingQty * pct) / 100) ? '1px solid #ffd700' : '1px solid rgba(255,255,255,0.15)',
                                                        background: currentExitQty === Math.round((totalHoldingQty * pct) / 100) ? 'rgba(255, 215, 0, 0.15)' : 'rgba(255,255,255,0.05)',
                                                        color: currentExitQty === Math.round((totalHoldingQty * pct) / 100) ? '#ffd700' : '#cbd5e1',
                                                        cursor: 'pointer',
                                                        fontWeight: 600
                                                    }}
                                                >
                                                    {pct === 100 ? '100% (All)' : `${pct}%`}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <input 
                                        type="number"
                                        min="1"
                                        max={totalHoldingQty}
                                        step="1"
                                        className="form-input" 
                                        value={exitForm.quantity}
                                        onChange={(e) => setExitForm(prev => ({ ...prev, quantity: e.target.value }))}
                                        required
                                    />
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: '#94a3b8', marginTop: '0.3rem' }}>
                                        <span>Exiting: <strong style={{ color: '#f8fafc' }}>{currentExitQty}</strong> shares</span>
                                        <span>Remaining After Exit: <strong style={{ color: remainingQty > 0 ? '#38bdf8' : '#94a3b8' }}>{remainingQty}</strong> shares</span>
                                    </div>
                                </div>

                                <div className="form-field-group" style={{ marginBottom: '1.25rem' }}>
                                    <label className="form-label">Exit Price (₹) *</label>
                                    <input 
                                        type="number"
                                        step="0.05"
                                        min="0.05"
                                        className="form-input" 
                                        value={exitForm.exit_price}
                                        onChange={(e) => setExitForm(prev => ({ ...prev, exit_price: e.target.value }))}
                                        required
                                    />
                                    {estExitP > 0 && (
                                        <div style={{ marginTop: '0.5rem', padding: '0.65rem 0.85rem', background: isProfit ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)', borderRadius: '8px', border: `1px solid ${isProfit ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}` }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', fontWeight: 700, color: isProfit ? '#34d399' : '#f87171' }}>
                                                <span>Realized P&L ({isPartial ? 'Partial Booking' : 'Full Exit'}):</span>
                                                <span>{isProfit ? '+' : ''}{formatCurrency(estPnl)} ({isProfit ? '+' : ''}{estRoi.toFixed(2)}% ROI)</span>
                                            </div>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', fontWeight: 700, color: 'var(--color-text)', marginTop: '0.35rem', borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '0.35rem' }}>
                                                <span>Cash Returned to Wallet:</span>
                                                <span style={{ color: '#ffd700' }}>{formatCurrency(returnedCash)}</span>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                <div className="form-field-group" style={{ marginBottom: '1.25rem' }}>
                                    <label className="form-label">Exit Date</label>
                                    <input 
                                        type="date"
                                        className="form-input" 
                                        value={exitForm.exit_date}
                                        onChange={(e) => setExitForm(prev => ({ ...prev, exit_date: e.target.value }))}
                                        required
                                    />
                                </div>

                                <div className="form-field-group" style={{ marginBottom: '1.25rem' }}>
                                    <label className="form-label">Exit Reason / Setup Reflection</label>
                                    <select 
                                        className="form-select"
                                        value={exitForm.exit_reason}
                                        onChange={(e) => setExitForm(prev => ({ ...prev, exit_reason: e.target.value }))}
                                    >
                                        <option value="Profit Target Reached / Thesis Played Out">Profit Target Reached / Thesis Played Out</option>
                                        <option value="Target 1 Hit (Partial)">Target 1 Hit (Partial Booking)</option>
                                        <option value="Partial Profit Booking">Partial Profit Booking / De-risking</option>
                                        <option value="Target 2 Hit">Target 2 Hit</option>
                                        <option value="Trailing Stop Hit">Trailing Stop Hit</option>
                                        <option value="Stop Loss Triggered">Stop Loss Triggered</option>
                                        <option value="Manual Exit / Thesis Invalidated">Manual Exit / Thesis Invalidated</option>
                                    </select>
                                </div>

                                <div className="form-field-group" style={{ marginBottom: '1.5rem' }}>
                                    <label className="form-label">Notes & Comments (Optional)</label>
                                    <textarea 
                                        rows="2"
                                        className="form-textarea"
                                        placeholder="Tranche notes, market condition, or emotional state..."
                                        value={exitForm.exit_notes}
                                        onChange={(e) => setExitForm(prev => ({ ...prev, exit_notes: e.target.value }))}
                                    ></textarea>
                                </div>

                                <div className="modal-footer">
                                    <button type="button" className="btn-paper-action btn-secondary" onClick={() => setExitTradeModal(null)}>
                                        Cancel
                                    </button>
                                    <button type="submit" className="btn-paper-action btn-exit-trade" style={{ background: '#f59e0b', color: '#0f172a', fontWeight: 700 }} disabled={submitting}>
                                        {submitting ? 'Closing Trade...' : isPartial ? 'Lock In Partial Booking' : 'Lock In Profits & Settle'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                );
            })()}

            {/* Edit Trade Modal */}
            {editModalTrade && (() => {
                const ep = Number(editForm.entry_price) || 0;
                const qty = Number(editForm.quantity) || 0;
                const lev = Number(editModalTrade.leverage) || 1;
                const totalVal = ep * qty;
                const marginReq = lev > 1 ? totalVal / lev : totalVal;
                const brokerFund = totalVal - marginReq;
                const isShort = editModalTrade.trade_type === 'INTRADAY' && (editModalTrade.order_type === 'SELL' || editModalTrade.mode === 'SHORT');

                return (
                    <div className="paper-modal-overlay" onClick={() => setEditModalTrade(null)}>
                        <div className="paper-modal-box" style={{ maxWidth: '580px', width: '95%' }} onClick={(e) => e.stopPropagation()}>
                            <div className="modal-header">
                                <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <StockLogo symbol={editModalTrade.stock_name} size={26} /> Edit Position ({editModalTrade.stock_name})
                                </h3>
                                <button className="btn-close-pad" onClick={() => setEditModalTrade(null)}><X size={16} /></button>
                            </div>

                            <form onSubmit={handleEditTradeSubmit}>
                                {/* Live Position Impact Summary */}
                                <div style={{ 
                                    background: 'rgba(56, 189, 248, 0.06)', 
                                    border: '1px solid rgba(56, 189, 248, 0.2)', 
                                    borderRadius: '10px', 
                                    padding: '0.85rem 1rem', 
                                    marginBottom: '1.25rem',
                                    display: 'grid',
                                    gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                                    gap: '0.75rem'
                                }}>
                                    <div>
                                        <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Total Position Value</div>
                                        <div style={{ fontSize: '1rem', fontWeight: 700, color: '#f8fafc' }}>{formatCurrency(totalVal)}</div>
                                    </div>
                                    <div>
                                        <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                                            {lev > 1 ? `Your Margin (${lev}x Lev)` : 'Your Capital'}
                                        </div>
                                        <div style={{ fontSize: '1rem', fontWeight: 700, color: '#34d399' }}>{formatCurrency(marginReq)}</div>
                                    </div>
                                    {lev > 1 && (
                                        <div>
                                            <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Broker Funding</div>
                                            <div style={{ fontSize: '1rem', fontWeight: 700, color: '#38bdf8' }}>{formatCurrency(brokerFund)}</div>
                                        </div>
                                    )}
                                </div>

                                {/* Price and Quantity */}
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.1rem' }}>
                                    <div className="form-field-group">
                                        <label className="form-label">
                                            {isShort ? 'Sell / Short Price ₹ *' : 'Buy / Entry Price ₹ *'}
                                        </label>
                                        <input 
                                            type="number"
                                            step="0.05"
                                            required
                                            className="form-input" 
                                            placeholder="e.g. 165.75"
                                            value={editForm.entry_price}
                                            onChange={(e) => setEditForm(prev => ({ ...prev, entry_price: e.target.value }))}
                                        />
                                    </div>
                                    <div className="form-field-group">
                                        <label className="form-label">Quantity (Shares) *</label>
                                        <input 
                                            type="number"
                                            step="1"
                                            required
                                            className="form-input" 
                                            placeholder="e.g. 100"
                                            value={editForm.quantity}
                                            onChange={(e) => setEditForm(prev => ({ ...prev, quantity: e.target.value }))}
                                        />
                                    </div>
                                </div>

                                {/* Execution Date & (if CLOSED) Exit Price */}
                                <div style={{ display: 'grid', gridTemplateColumns: editModalTrade.status === 'CLOSED' ? '1fr 1fr' : '1fr', gap: '1rem', marginBottom: '1.1rem' }}>
                                    <div className="form-field-group">
                                        <label className="form-label">Execution / Trade Date</label>
                                        <input 
                                            type="date"
                                            className="form-input" 
                                            value={editForm.trade_date}
                                            onChange={(e) => setEditForm(prev => ({ ...prev, trade_date: e.target.value }))}
                                        />
                                    </div>
                                    {editModalTrade.status === 'CLOSED' && (
                                        <div className="form-field-group">
                                            <label className="form-label">Exit / Square-Off Price ₹</label>
                                            <input 
                                                type="number"
                                                step="0.05"
                                                className="form-input" 
                                                placeholder="e.g. 180"
                                                value={editForm.exit_price}
                                                onChange={(e) => setEditForm(prev => ({ ...prev, exit_price: e.target.value }))}
                                            />
                                        </div>
                                    )}
                                </div>

                                {/* Target & Stop Loss */}
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.1rem' }}>
                                    <div className="form-field-group">
                                        <label className="form-label">Profit Target ₹ (Optional)</label>
                                        <input 
                                            type="number"
                                            step="0.05"
                                            className="form-input" 
                                            placeholder="e.g. 450"
                                            value={editForm.target}
                                            onChange={(e) => setEditForm(prev => ({ ...prev, target: e.target.value }))}
                                        />
                                    </div>
                                    <div className="form-field-group">
                                        <label className="form-label">Stop Loss ₹ (Optional)</label>
                                        <input 
                                            type="number"
                                            step="0.05"
                                            className="form-input" 
                                            placeholder="e.g. 380"
                                            value={editForm.stop_loss}
                                            onChange={(e) => setEditForm(prev => ({ ...prev, stop_loss: e.target.value }))}
                                        />
                                    </div>
                                </div>

                                <div className="form-field-group" style={{ marginBottom: '1.1rem' }}>
                                    <label className="form-label">Strategy / Setup Used</label>
                                    <select 
                                        className="form-select"
                                        value={editForm.strategy}
                                        onChange={(e) => setEditForm(prev => ({ ...prev, strategy: e.target.value }))}
                                    >
                                        {STRATEGY_OPTIONS.map(s => (
                                            <option key={s} value={s}>{s}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="form-field-group" style={{ marginBottom: '1.1rem' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                                        <label className="form-label" style={{ margin: 0 }}>Conviction Level: {editForm.conviction_level}/10</label>
                                        <span style={{ fontSize: '0.8rem', color: editForm.conviction_level >= 8 ? '#34d399' : editForm.conviction_level >= 5 ? '#f59e0b' : '#94a3b8' }}>
                                            {editForm.conviction_level >= 8 ? 'High Conviction' : editForm.conviction_level >= 5 ? 'Moderate Setup' : 'Experimental'}
                                        </span>
                                    </div>
                                    <input 
                                        type="range"
                                        min="1"
                                        max="10"
                                        step="1"
                                        className="form-range"
                                        value={editForm.conviction_level}
                                        onChange={(e) => setEditForm(prev => ({ ...prev, conviction_level: e.target.value }))}
                                        style={{ width: '100%', accentColor: '#ffd700' }}
                                    />
                                </div>

                                <div className="form-field-group" style={{ marginBottom: '1.5rem' }}>
                                    <label className="form-label">Pre-Trade Thesis & Notes</label>
                                    <textarea 
                                        rows="3"
                                        className="form-textarea"
                                        placeholder="Technical triggers, volume profile, or quarterly catalysts..."
                                        value={editForm.notes}
                                        onChange={(e) => setEditForm(prev => ({ ...prev, notes: e.target.value }))}
                                    ></textarea>
                                </div>

                                <div className="modal-footer">
                                    <button type="button" className="btn-paper-action btn-secondary" onClick={() => setEditModalTrade(null)}>
                                        Cancel
                                    </button>
                                    <button type="submit" className="btn-paper-action btn-new-trade" disabled={editSubmitting}>
                                        {editSubmitting ? 'Saving...' : 'Save Changes'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                );
            })()}

            {/* Order History & Execution Ledger Modal */}
            {ledgerModalTrade && (
                <div className="paper-modal-overlay" onClick={() => setLedgerModalTrade(null)}>
                    <div className="paper-modal-box" style={{ maxWidth: '780px', width: '95%' }} onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <div>
                                <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <StockLogo symbol={ledgerModalTrade.stock_name} size={26} /> Order History & Tranches ({ledgerModalTrade.stock_name})
                                </h3>
                                <p style={{ fontSize: '0.82rem', color: '#94a3b8', margin: '0.25rem 0 0' }}>
                                    {ledgerModalTrade.trade_type || 'SWING'} • {ledgerModalTrade.trade_mode === 'SELL' ? 'SHORT SELL' : 'BUY'} ({ledgerModalTrade.leverage || 1}x) • Status: <strong style={{ color: ledgerModalTrade.status === 'OPEN' ? '#34d399' : '#94a3b8' }}>{ledgerModalTrade.status}</strong>
                                </p>
                            </div>
                            <button className="btn-close-pad" onClick={() => setLedgerModalTrade(null)}><X size={16} /></button>
                        </div>

                        {/* Top Tranche Summary Strip */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem', marginBottom: '1.25rem' }}>
                            <div style={{ background: 'rgba(255,255,255,0.03)', padding: '0.75rem', borderRadius: '10px', border: '1px solid var(--color-border)' }}>
                                <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Current Remaining Qty</div>
                                <div style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--color-text)' }}>
                                    {ledgerModalTrade.quantity} shares
                                </div>
                            </div>
                            <div style={{ background: 'rgba(255,255,255,0.03)', padding: '0.75rem', borderRadius: '10px', border: '1px solid var(--color-border)' }}>
                                <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Weighted Avg Entry</div>
                                <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#ffd700' }}>
                                    ₹{Number(ledgerModalTrade.entry_price).toFixed(2)}
                                </div>
                            </div>
                            <div style={{ background: 'rgba(255,255,255,0.03)', padding: '0.75rem', borderRadius: '10px', border: '1px solid var(--color-border)' }}>
                                <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Current CMP</div>
                                <div style={{ fontSize: '1.15rem', fontWeight: 700, color: '#38bdf8' }}>
                                    ₹{(prices[ledgerModalTrade.stock_name] || Number(ledgerModalTrade.entry_price)).toFixed(2)}
                                </div>
                            </div>
                            <div style={{ background: 'rgba(255,255,255,0.03)', padding: '0.75rem', borderRadius: '10px', border: '1px solid var(--color-border)' }}>
                                <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Realized P&L Booked</div>
                                <div style={{ fontSize: '1.15rem', fontWeight: 700, color: Number(ledgerModalTrade.realized_pnl) >= 0 ? '#34d399' : '#f87171' }}>
                                    {Number(ledgerModalTrade.realized_pnl) >= 0 ? '+' : ''}{formatCurrency(ledgerModalTrade.realized_pnl || 0)}
                                </div>
                            </div>
                        </div>

                        {/* Transactions Table */}
                        <div style={{ maxHeight: '350px', overflowY: 'auto', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '10px' }}>
                            {loadingLedger ? (
                                <div style={{ padding: '2rem', textAlign: 'center', color: '#94a3b8' }}>
                                    Loading tranche executions...
                                </div>
                            ) : ledgerTransactions.length === 0 ? (
                                <div style={{ padding: '1.5rem', textAlign: 'center', color: '#94a3b8' }}>
                                    <div style={{ marginBottom: '0.5rem', fontWeight: 600 }}>Initial Trade Record:</div>
                                    <div>{ledgerModalTrade.quantity} shares @ ₹{Number(ledgerModalTrade.entry_price).toFixed(2)} executed on {new Date(ledgerModalTrade.trade_date || ledgerModalTrade.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</div>
                                </div>
                            ) : (
                                <table className="paper-table" style={{ margin: 0 }}>
                                    <thead>
                                        <tr style={{ background: 'rgba(0,0,0,0.3)' }}>
                                            <th>Date</th>
                                            <th>Action Type</th>
                                            <th>Tranche Qty</th>
                                            <th>Executed Price</th>
                                            <th>Tranche Value</th>
                                            <th>Realized P&L</th>
                                            <th>Notes / Rationale</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {ledgerTransactions.map((tx, idx) => {
                                            const isAdd = tx.action_type === 'ADD_BUY' || tx.action_type === 'INITIAL_ENTRY';
                                            const isExit = tx.action_type === 'PARTIAL_EXIT' || tx.action_type === 'FULL_EXIT';
                                            const txVal = Number(tx.price) * Number(tx.quantity);
                                            const hasPnl = tx.realized_pnl !== null && tx.realized_pnl !== undefined;
                                            const pnlVal = hasPnl ? Number(tx.realized_pnl) : 0;

                                            return (
                                                <tr key={tx.transaction_id || idx}>
                                                    <td style={{ fontSize: '0.82rem', color: '#94a3b8', whiteSpace: 'nowrap' }}>
                                                        {tx.execution_date ? new Date(tx.execution_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
                                                    </td>
                                                    <td>
                                                        {tx.action_type === 'INITIAL_ENTRY' && (
                                                            <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '0.15rem 0.45rem', borderRadius: '4px', background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', border: '1px solid rgba(56, 189, 248, 0.3)' }}>
                                                                Initial Entry
                                                            </span>
                                                        )}
                                                        {tx.action_type === 'ADD_BUY' && (
                                                            <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '0.15rem 0.45rem', borderRadius: '4px', background: 'rgba(52, 211, 153, 0.15)', color: '#34d399', border: '1px solid rgba(52, 211, 153, 0.3)' }}>
                                                                + Added Qty
                                                            </span>
                                                        )}
                                                        {tx.action_type === 'PARTIAL_EXIT' && (
                                                            <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '0.15rem 0.45rem', borderRadius: '4px', background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b', border: '1px solid rgba(245, 158, 11, 0.3)' }}>
                                                                ✂ Partial Booking
                                                            </span>
                                                        )}
                                                        {tx.action_type === 'FULL_EXIT' && (
                                                            <span style={{ fontSize: '0.72rem', fontWeight: 700, padding: '0.15rem 0.45rem', borderRadius: '4px', background: 'rgba(168, 85, 247, 0.15)', color: '#c084fc', border: '1px solid rgba(168, 85, 247, 0.3)' }}>
                                                                Full Exit
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td style={{ fontWeight: 700, color: isAdd ? '#34d399' : '#f87171' }}>
                                                        {isAdd ? '+' : '-'}{tx.quantity} shares
                                                    </td>
                                                    <td style={{ fontWeight: 600 }}>
                                                        ₹{Number(tx.price).toFixed(2)}
                                                    </td>
                                                    <td style={{ color: '#cbd5e1' }}>
                                                        {formatCurrency(txVal)}
                                                    </td>
                                                    <td>
                                                        {hasPnl ? (
                                                            <span style={{ fontWeight: 700, color: pnlVal >= 0 ? '#34d399' : '#f87171' }}>
                                                                {pnlVal >= 0 ? '+' : ''}{formatCurrency(pnlVal)}
                                                            </span>
                                                        ) : (
                                                            <span style={{ color: '#64748b' }}>—</span>
                                                        )}
                                                    </td>
                                                    <td style={{ fontSize: '0.82rem', color: '#94a3b8', maxWidth: '200px' }}>
                                                        {tx.notes || '—'}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            )}
                        </div>

                        <div className="modal-footer" style={{ marginTop: '1.25rem' }}>
                            <button type="button" className="btn-paper-action btn-secondary" onClick={() => setLedgerModalTrade(null)}>
                                Close Ledger
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
