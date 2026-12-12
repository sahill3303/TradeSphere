import React, { useState, useRef, useEffect, useMemo } from 'react';
import api from '../../api/axios';
import { fetchBatchPricesCached } from '../../utils/priceClient';
import { useNavigate } from 'react-router-dom';
import { 
    Rocket, Shield, Zap, TrendingUp, TrendingDown, Target, 
    AlertCircle, ArrowLeft, Coins, Scale, CheckCircle2, Info, Lock,
    ChevronDown, ChevronUp, LineChart
} from 'lucide-react';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import Input from '../../components/ui/Input';
import StockLogo from '../../components/common/StockLogo';
import StockChart from '../../components/common/StockChart';
import './PaperTrade.css';

const DEFAULT_STRATEGIES = [
    'Breakout Trading',
    'Reversal / Bottom Fishing',
    'Momentum / Trend Following',
    'Value Investing',
    'Growth Stock Conviction',
    'Swing / EMA Bounce',
    'Experimental / Thesis Testing'
];

const TRADE_TYPES = [
    {
        key: 'INTRADAY',
        name: 'INTRADAY',
        badge: 'Up to 5x',
        desc: 'Day trade with leverage. Auto square-off today.'
    },
    {
        key: 'SWING',
        name: 'SWING',
        badge: '1x Delivery',
        desc: 'Cash CNC trade. Hold for days to weeks.'
    },
    {
        key: 'MTF',
        name: 'MTF (Pay Later)',
        badge: 'Up to 4x',
        desc: 'Margin Trading Facility. Pay 25-33% margin.'
    },
    {
        key: 'LONG TERM',
        name: 'LONG TERM',
        badge: '1x Cash',
        desc: 'Conviction core equity investment portfolio.'
    }
];

const INTRADAY_LEVERAGE_OPTS = [1, 2, 3, 4, 5];
const MTF_LEVERAGE_OPTS = [2, 3, 4];

function today() { return new Date().toISOString().split('T')[0]; }

export default function OpenPaperTrade() {
    const navigate = useNavigate();
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState('');
    const [errors, setErrors] = useState({});
    
    // Account Balance info
    const [accountBalance, setAccountBalance] = useState({
        available_cash: 0,
        total_added_capital: 0,
        invested_capital: 0
    });

    // Autocomplete state
    const [stockSuggestions, setStockSuggestions] = useState([]);
    const [isSearchingStock, setIsSearchingStock] = useState(false);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const [previewSymbol, setPreviewSymbol] = useState('');
    const [showChartPreview, setShowChartPreview] = useState(false);
    const stockSearchTimeout = useRef(null);
    const stockInputRef = useRef(null);
    const suggestionsRef = useRef(null);

    // Dynamic Strategies Management (Add / Remove)
    const [strategies, setStrategies] = useState(() => {
        try {
            const saved = localStorage.getItem('tradesphere_custom_strategies');
            return saved ? JSON.parse(saved) : DEFAULT_STRATEGIES;
        } catch (_) {
            return DEFAULT_STRATEGIES;
        }
    });
    const [newStrategyInput, setNewStrategyInput] = useState('');
    const [showAddStrategy, setShowAddStrategy] = useState(false);

    const handleAddStrategy = (e) => {
        e?.preventDefault();
        const clean = newStrategyInput.trim();
        if (clean && !strategies.includes(clean)) {
            const updated = [...strategies, clean];
            setStrategies(updated);
            localStorage.setItem('tradesphere_custom_strategies', JSON.stringify(updated));
            setOrderForm(prev => ({ ...prev, strategy: clean }));
            setNewStrategyInput('');
            setShowAddStrategy(false);
        }
    };

    const handleRemoveStrategy = (e, stratToRemove) => {
        e.stopPropagation();
        const updated = strategies.filter(s => s !== stratToRemove);
        setStrategies(updated);
        localStorage.setItem('tradesphere_custom_strategies', JSON.stringify(updated));
        if (orderForm.strategy === stratToRemove) {
            setOrderForm(prev => ({ ...prev, strategy: '' }));
        }
    };

    const [orderForm, setOrderForm] = useState({
        stock_name: '',
        mode: 'BUY', // 'BUY' | 'SELL'
        trade_type: '', // Selected by user
        holding_type: 'TRADING', // 'TRADING' | 'INVESTMENT'
        leverage: '1',
        entry_price: '',
        quantity: '',
        target: '',
        stop_loss: '',
        strategy: DEFAULT_STRATEGIES[0],
        conviction_level: '7',
        notes: '',
        trade_date: today()
    });

    // Fetch account balance on load
    useEffect(() => {
        const fetchAccountSummary = async () => {
            try {
                const { data } = await api.get('/paper-trades/summary');
                if (data.success && data.data) {
                    setAccountBalance({
                        available_cash: Number(data.data.available_cash) || 0,
                        total_added_capital: Number(data.data.total_added_capital) || 0,
                        invested_capital: Number(data.data.invested_capital) || 0
                    });
                }
            } catch (e) {
                console.error('Failed to load paper balance:', e);
            }
        };
        fetchAccountSummary();
    }, []);

    // Close suggestions when clicking outside
    useEffect(() => {
        function handleClickOutside(e) {
            if (
                stockInputRef.current && !stockInputRef.current.contains(e.target) &&
                suggestionsRef.current && !suggestionsRef.current.contains(e.target)
            ) {
                setShowSuggestions(false);
            }
        }
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    function handleChange(e) {
        const { id, value } = e.target;
        setOrderForm(prev => ({ ...prev, [id]: value }));
        if (errors[id]) setErrors(prev => ({ ...prev, [id]: '' }));
    }

    // Trade Type Selector Handler
    const handleTradeTypeSelect = (typeKey) => {
        let newLeverage = '1';
        let newHolding = 'TRADING';

        if (typeKey === 'INTRADAY') {
            newLeverage = '5'; // Standard default for Intraday MIS
            newHolding = 'TRADING';
        } else if (typeKey === 'MTF') {
            newLeverage = '3'; // Standard default for MTF Margin
            newHolding = 'TRADING';
        } else if (typeKey === 'LONG TERM') {
            newLeverage = '1';
            newHolding = 'INVESTMENT';
        } else {
            // SWING
            newLeverage = '1';
            newHolding = 'TRADING';
        }

        setOrderForm(prev => ({
            ...prev,
            trade_type: typeKey,
            holding_type: newHolding,
            leverage: newLeverage,
            // Short Selling (SELL without buying) is only permitted in INTRADAY
            mode: typeKey === 'INTRADAY' ? prev.mode : 'BUY'
        }));
    };

    const fetchAndApplyPaperQuote = async (cleanSym) => {
        if (!cleanSym) return false;
        try {
            const priceMap = await fetchBatchPricesCached([cleanSym]);
            const q = priceMap?.[cleanSym];
            const rawP = typeof q === 'object' ? q?.price : q;
            const parsed = rawP ? parseFloat(String(rawP).replace(/,/g, '')) : NaN;
            if (!isNaN(parsed) && parsed > 0) {
                setOrderForm(prev => ({ ...prev, stock_name: cleanSym, entry_price: parsed.toFixed(2) }));
                setPreviewSymbol(cleanSym);
                return true;
            }
        } catch (_) {}
        return false;
    };

    // Symbol autocompletion handler
    const handleStockInput = async (e) => {
        const value = e.target.value;
        setOrderForm(prev => ({ ...prev, stock_name: value }));
        setPreviewSymbol('');
        setShowChartPreview(false);
        if (errors.stock_name) setErrors(prev => ({ ...prev, stock_name: '' }));

        if (stockSearchTimeout.current) clearTimeout(stockSearchTimeout.current);

        const trimmed = value.trim().toUpperCase();
        if (trimmed.length < 2) {
            setStockSuggestions([]);
            setShowSuggestions(false);
            return;
        }

        stockSearchTimeout.current = setTimeout(async () => {
            try {
                setIsSearchingStock(true);
                const { data } = await api.get(`/watchlist/search?q=${encodeURIComponent(value.trim())}`);
                const list = (data.success && data.data) ? data.data : (Array.isArray(data) ? data : []);
                if (list.length > 0) {
                    setStockSuggestions(list.slice(0, 6));
                    setShowSuggestions(true);
                    const exactMatch = list.find(s => {
                        const symClean = (s.symbol || s.ticker || '').replace(/^[A-Z]+:/, '').toUpperCase();
                        return symClean === trimmed;
                    });
                    if (exactMatch) {
                        const cleanSym = (exactMatch.symbol || exactMatch.ticker || trimmed).replace(/^[A-Z]+:/, '').toUpperCase();
                        fetchAndApplyPaperQuote(cleanSym);
                    }
                } else {
                    setStockSuggestions([]);
                    setShowSuggestions(false);
                }
            } catch (err) {
                console.error('Search error:', err);
            } finally {
                setIsSearchingStock(false);
            }
        }, 300);
    };

    const handleSelectStock = async (sym) => {
        const cleanSym = (sym.symbol ? sym.symbol.replace(/^[A-Z]+:/, '') : (sym.ticker || sym.name || sym)).trim().toUpperCase();
        setOrderForm(prev => ({ ...prev, stock_name: cleanSym }));
        setStockSuggestions([]);
        setShowSuggestions(false);
        setPreviewSymbol(cleanSym);
        setShowChartPreview(false);
        if (errors.stock_name) setErrors(prev => ({ ...prev, stock_name: '' }));

        await fetchAndApplyPaperQuote(cleanSym);
    };

    const handleStockBlur = async () => {
        const clean = String(orderForm.stock_name || '').trim().toUpperCase().replace(/^[A-Z]+:/, '');
        if (clean.length < 2 || (clean === previewSymbol && orderForm.entry_price)) return;
        await fetchAndApplyPaperQuote(clean);
    };

    // ── Financial Calculations ──────────────────────────────────────────────────
    const entryPrice = parseFloat(orderForm.entry_price) || 0;
    const qty = parseFloat(orderForm.quantity) || 0;
    const target = parseFloat(orderForm.target) || 0;
    const stopLoss = parseFloat(orderForm.stop_loss) || 0;
    const isShortSell = orderForm.mode === 'SELL';

    const isLeveraged = orderForm.trade_type === 'INTRADAY' || orderForm.trade_type === 'MTF';
    const leverage = isLeveraged ? Math.max(1, parseFloat(orderForm.leverage) || 1) : 1;

    // 1. Total Position Value (Exposure / Buying Power used)
    const totalExposure = entryPrice * qty;

    // 2. Adjusted Margin Price per Share (User request: e.g. stock is 400 and 4x leverage -> adjusted price is 100)
    const adjustedSharePrice = leverage > 0 ? (entryPrice / leverage) : entryPrice;

    // 3. Margin Required from User's Account (Your Capital Invested)
    const marginRequired = leverage > 0 ? (totalExposure / leverage) : totalExposure;

    // 4. Broker Margin Funded (Broker's Pay Later contribution)
    const brokerFunding = Math.max(0, totalExposure - marginRequired);

    // 5. Ratio Split (%)
    const userPct = totalExposure > 0 ? ((marginRequired / totalExposure) * 100).toFixed(1) : '100.0';
    const brokerPct = totalExposure > 0 ? ((brokerFunding / totalExposure) * 100).toFixed(1) : '0.0';

    // 6. Margin balance sufficiency
    const hasEnoughMargin = accountBalance.available_cash >= marginRequired;
    const remainingCashAfterTrade = accountBalance.available_cash - marginRequired;

    // 7. P&L & Leveraged ROI Analysis
    // BUY: Profit when target > entry, Loss when stopLoss < entry
    // SELL (Short): Profit when target < entry, Loss when stopLoss > entry
    const maxProfitVal = entryPrice && target 
        ? (isShortSell ? (entryPrice - target) * qty : (target - entryPrice) * qty)
        : 0;
    const maxLossVal = entryPrice && stopLoss 
        ? (isShortSell ? (stopLoss - entryPrice) * qty : (entryPrice - stopLoss) * qty)
        : 0;

    const targetStockMovePct = entryPrice && target 
        ? (isShortSell ? (((entryPrice - target) / entryPrice) * 100).toFixed(2) : (((target - entryPrice) / entryPrice) * 100).toFixed(2))
        : null;
    const slStockMovePct = entryPrice && stopLoss 
        ? (isShortSell ? (((stopLoss - entryPrice) / entryPrice) * 100).toFixed(2) : (((entryPrice - stopLoss) / entryPrice) * 100).toFixed(2))
        : null;

    // Leveraged return on invested margin capital
    const leveragedProfitRoiPct = marginRequired > 0 && maxProfitVal > 0 
        ? ((maxProfitVal / marginRequired) * 100).toFixed(2) : null;
    const leveragedLossRoiPct = marginRequired > 0 && maxLossVal > 0 
        ? ((maxLossVal / marginRequired) * 100).toFixed(2) : null;

    const rr = maxLossVal > 0 && maxProfitVal > 0 
        ? (maxProfitVal / maxLossVal).toFixed(2) : null;

    // ── Submit Order ────────────────────────────────────────────────────────────
    const handleOrderSubmit = async (e) => {
        e.preventDefault();
        setSubmitError('');
        const errs = {};
        if (!orderForm.stock_name.trim()) errs.stock_name = 'Stock Symbol is required.';
        if (!orderForm.entry_price || isNaN(orderForm.entry_price) || +orderForm.entry_price <= 0) errs.entry_price = 'Invalid entry price.';
        if (!orderForm.quantity || isNaN(orderForm.quantity) || +orderForm.quantity <= 0) errs.quantity = 'Invalid quantity.';
        
        if (isLeveraged) {
            if (!orderForm.leverage || isNaN(orderForm.leverage) || +orderForm.leverage < 1) {
                errs.leverage = 'Valid leverage multiplier required.';
            }
        }

        if (Object.keys(errs).length > 0) { 
            setErrors(errs); 
            return; 
        }

        if (!hasEnoughMargin && marginRequired > 0) {
            setSubmitError(`Insufficient virtual cash margin. You need ₹${marginRequired.toLocaleString('en-IN', { maximumFractionDigits: 2 })} but only have ₹${accountBalance.available_cash.toLocaleString('en-IN', { maximumFractionDigits: 2 })} available.`);
            return;
        }

        setSubmitting(true);
        try {
            const { data } = await api.post('/paper-trades', {
                stock_name: orderForm.stock_name.trim().toUpperCase(),
                trade_type: orderForm.trade_type,
                holding_type: orderForm.trade_type === 'LONG TERM' ? 'INVESTMENT' : 'TRADING',
                trade_mode: orderForm.mode || 'BUY',
                mode: orderForm.mode || 'BUY',
                leverage: isLeveraged ? Number(orderForm.leverage) : 1,
                entry_price: Number(orderForm.entry_price),
                quantity: Number(orderForm.quantity),
                target: orderForm.target ? Number(orderForm.target) : null,
                stop_loss: orderForm.stop_loss ? Number(orderForm.stop_loss) : null,
                strategy: orderForm.strategy,
                conviction_level: Number(orderForm.conviction_level) >= 8 ? 'High' : (Number(orderForm.conviction_level) <= 3 ? 'Low' : 'Medium'),
                notes: orderForm.notes.trim(),
                trade_date: orderForm.trade_date
            });
            if (data.success) {
                navigate('/paper-trade');
            }
        } catch (err) {
            setSubmitError(err.response?.data?.message || 'Failed to open paper trade position.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="page paper-trade-container">
            {/* Header */}
            <div className="page__header open-trade-header" style={{ alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--space-md)' }}>
                <div className="open-trade-header__left">
                    <button
                        type="button"
                        onClick={() => navigate('/paper-trade')}
                        className="ts-back-icon-btn"
                        title="Back to Paper Trading"
                        aria-label="Back to Paper Trading"
                    >
                        <ArrowLeft size={20} />
                    </button>
                    <div className="open-trade-header__titles">
                        <h2 className="open-trade-header__title">
                            {isShortSell ? 'Execute Simulated Short Sell Position' : 'Execute Simulated Buy Position'}
                        </h2>
                        <p className="open-trade-header__subtitle">
                            Simulate institutional trading with leverage, margin accounting, and risk management
                        </p>
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                    <div style={{
                        padding: '0.45rem 0.85rem',
                        borderRadius: '8px',
                        background: 'var(--color-gold-soft)',
                        border: '1px solid rgba(var(--color-accent-rgb, 212, 175, 55), 0.3)',
                        fontSize: '0.82rem',
                        fontWeight: 600,
                        color: 'var(--color-gold)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.4rem'
                    }}>
                        <Coins size={15} />
                        Available Cash: ₹{accountBalance.available_cash.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                    </div>
                </div>
            </div>

            {submitError && (
                <div className="alert alert--error" style={{ marginBottom: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <AlertCircle size={18} style={{ flexShrink: 0 }} />
                    <span>{submitError}</span>
                </div>
            )}

            <form onSubmit={handleOrderSubmit} noValidate>
                <div
                    className="trade-form-layout"
                    style={!orderForm.trade_type ? { gridTemplateColumns: '1fr', maxWidth: '940px', margin: '0 auto' } : undefined}
                >

                    {/* ── Left Column: Controls & Setup ──────────────────────── */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-md)' }}>

                        {/* Trade Product Type Selection */}
                        <Card>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                                <label className="form-label" style={{ marginBottom: 0, fontWeight: 700 }}>
                                    Select Product & Trade Horizon <span className="required-mark">*</span>
                                </label>
                                {!orderForm.trade_type && (
                                    <span style={{ fontSize: '0.78rem', color: 'var(--color-text-dim)' }}>
                                        Step 1 of 2 — Pick a mode to open the simulated order form
                                    </span>
                                )}
                            </div>

                            <div className="trade-type-grid">
                                {TRADE_TYPES.map(t => (
                                    <div
                                        key={t.key}
                                        className={`trade-type-card-btn ${orderForm.trade_type === t.key ? 'active' : ''}`}
                                        onClick={() => handleTradeTypeSelect(t.key)}
                                    >
                                        <div className="type-title">
                                            {t.key === 'INTRADAY' && <Zap size={14} color="#f59e0b" />}
                                            {t.key === 'SWING' && <TrendingUp size={14} color="#10b981" />}
                                            {t.key === 'MTF' && <Scale size={14} color="#38bdf8" />}
                                            {t.key === 'LONG TERM' && <Shield size={14} color="#a855f7" />}
                                            <span>{t.name}</span>
                                        </div>
                                        <span className="type-badge">{t.badge}</span>
                                        <div className="type-desc">{t.desc}</div>
                                    </div>
                                ))}
                            </div>

                            {!orderForm.trade_type && (
                                <p style={{
                                    margin: '0.9rem 0 0 0',
                                    fontSize: '0.82rem',
                                    color: 'var(--color-text-muted)',
                                    textAlign: 'center',
                                    paddingTop: '0.75rem',
                                    borderTop: '1px solid var(--color-border)'
                                }}>
                                    Choose <strong>INTRADAY</strong>, <strong>SWING</strong>, <strong>MTF (Pay Later)</strong>, or <strong>LONG TERM</strong> above to configure your simulated position.
                                </p>
                            )}

                            {/* Trade Direction / Action Selector */}
                            {orderForm.trade_type && (
                                <div style={{ marginTop: '0.95rem', paddingTop: '0.85rem', borderTop: '1px solid var(--color-border)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                                        <label className="form-label" style={{ marginBottom: 0, fontWeight: 700 }}>
                                            Trade Direction (Action) <span className="required-mark">*</span>
                                        </label>
                                        <span style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)' }}>
                                            {orderForm.trade_type === 'INTRADAY' 
                                                ? 'Intraday allows both BUY & SHORT SELL without owning' 
                                                : `${orderForm.trade_type} is BUY only (Cash / Delivery / Pay Later)`}
                                        </span>
                                    </div>

                                    {orderForm.trade_type === 'INTRADAY' ? (
                                        <div className="mode-toggle-group">
                                            <button
                                                type="button"
                                                className={`mode-btn mode-btn--buy ${orderForm.mode === 'BUY' ? 'active' : ''}`}
                                                onClick={() => setOrderForm(prev => ({ ...prev, mode: 'BUY' }))}
                                            >
                                                <TrendingUp size={15} /> ▲ BUY (LONG)
                                            </button>
                                            <button
                                                type="button"
                                                className={`mode-btn mode-btn--sell ${orderForm.mode === 'SELL' ? 'active' : ''}`}
                                                onClick={() => setOrderForm(prev => ({ ...prev, mode: 'SELL' }))}
                                            >
                                                <TrendingDown size={15} /> ▼ SELL (SHORT SELL)
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="mode-locked-pill">
                                            <TrendingUp size={14} /> ▲ BUY ONLY ({orderForm.trade_type === 'MTF' ? 'Pay Later Margin' : 'Cash Delivery CNC'})
                                        </div>
                                    )}
                                </div>
                            )}
                        </Card>

                        {orderForm.trade_type && (
                        <>
                        {/* Live Chart Overview for Selected Stock — placed ABOVE Order Specification */}
                        {previewSymbol && (
                            <Card>
                                <div style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: '0.75rem',
                                    paddingBottom: showChartPreview ? '0.65rem' : 0,
                                    marginBottom: showChartPreview ? '0.85rem' : 0,
                                    borderBottom: showChartPreview ? '1px solid var(--color-border)' : 'none',
                                }}>
                                    <h3 style={{ fontSize: '0.92rem', fontWeight: 700, margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                                        <LineChart size={18} color="var(--color-gold)" /> {previewSymbol} Chart Overview
                                    </h3>
                                    <button
                                        type="button"
                                        onClick={() => setShowChartPreview(p => !p)}
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            padding: '0.32rem 0.7rem',
                                            borderRadius: '7px',
                                            border: '1px solid var(--color-border)',
                                            background: 'var(--color-surface-alt)',
                                            color: 'var(--color-text-muted)',
                                            fontSize: '0.76rem',
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                        }}
                                    >
                                        {showChartPreview ? <><ChevronUp size={14} /> Hide Chart</> : <><ChevronDown size={14} /> Show Chart</>}
                                    </button>
                                </div>
                                {showChartPreview && (
                                    <StockChart symbol={previewSymbol} height={300} />
                                )}
                            </Card>
                        )}

                        {/* Instrument & Price Setup */}
                        <Card>
                            <h3 style={{ fontSize: '0.92rem', fontWeight: 700, marginBottom: '0.85rem', paddingBottom: '0.5rem', borderBottom: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                <Target size={16} color="var(--color-gold)" /> Order Specification
                            </h3>

                            <div className="form-grid">
                                {/* Stock Symbol with Autocomplete */}
                                <div className="form-group stock-autocomplete-wrapper" style={{ position: 'relative' }}>
                                    <label htmlFor="stock_name" className="form-label">
                                        Stock Symbol <span className="required-mark">*</span>
                                    </label>
                                    <div style={{ position: 'relative' }}>
                                        <input
                                            ref={stockInputRef}
                                            id="stock_name"
                                            type="text"
                                            value={orderForm.stock_name}
                                            onChange={handleStockInput}
                                            onBlur={handleStockBlur}
                                            onFocus={() => stockSuggestions.length > 0 && setShowSuggestions(true)}
                                            placeholder="Search e.g. TATASTEEL, RELIANCE..."
                                            autoComplete="off"
                                            className={`form-input${errors.stock_name ? ' form-input--error' : ''}`}
                                            style={{ paddingRight: isSearchingStock ? '2.5rem' : undefined, textTransform: 'uppercase' }}
                                        />
                                        {isSearchingStock && <div className="stock-search-spinner" />}
                                    </div>
                                    {errors.stock_name && <p className="form-error">{errors.stock_name}</p>}

                                    {/* Suggestions Dropdown */}
                                    {showSuggestions && stockSuggestions.length > 0 && (
                                        <div ref={suggestionsRef} className="stock-suggestions-dropdown">
                                            {stockSuggestions.map((s, i) => (
                                                <button
                                                    key={i}
                                                    type="button"
                                                    className="stock-suggestion-item"
                                                    onMouseDown={(e) => { e.preventDefault(); handleSelectStock(s); }}
                                                >
                                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                                                        <StockLogo symbol={s.symbol || s.ticker} size={22} />
                                                        <span className="stock-suggestion-name">{s.name}</span>
                                                    </span>
                                                    <span className="stock-suggestion-symbol">{s.symbol || s.ticker}</span>
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                {/* Leverage Multiplier */}
                                <div className="form-group">
                                    <label className="form-label">
                                        Leverage Multiplier {isLeveraged && <span className="required-mark">*</span>}
                                    </label>
                                    {orderForm.trade_type === 'INTRADAY' ? (
                                        <div className="leverage-pills-container">
                                            {INTRADAY_LEVERAGE_OPTS.map(l => (
                                                <button
                                                    key={l}
                                                    type="button"
                                                    className={`leverage-pill-btn ${orderForm.leverage === String(l) ? 'active' : ''}`}
                                                    onClick={() => setOrderForm(prev => ({ ...prev, leverage: String(l) }))}
                                                >
                                                    {l}x
                                                </button>
                                            ))}
                                            <input
                                                type="number"
                                                min="1"
                                                max="5"
                                                step="1"
                                                value={orderForm.leverage}
                                                onChange={(e) => setOrderForm(prev => ({ ...prev, leverage: e.target.value }))}
                                                placeholder="Custom"
                                                style={{ width: '75px', padding: '0.35rem 0.5rem', borderRadius: '8px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontSize: '0.82rem' }}
                                            />
                                        </div>
                                    ) : orderForm.trade_type === 'MTF' ? (
                                        <div className="leverage-pills-container">
                                            {MTF_LEVERAGE_OPTS.map(l => (
                                                <button
                                                    key={l}
                                                    type="button"
                                                    className={`leverage-pill-btn ${orderForm.leverage === String(l) ? 'active' : ''}`}
                                                    onClick={() => setOrderForm(prev => ({ ...prev, leverage: String(l) }))}
                                                >
                                                    {l}x
                                                </button>
                                            ))}
                                            <input
                                                type="number"
                                                min="1"
                                                max="4"
                                                step="0.5"
                                                value={orderForm.leverage}
                                                onChange={(e) => setOrderForm(prev => ({ ...prev, leverage: e.target.value }))}
                                                placeholder="Custom"
                                                style={{ width: '75px', padding: '0.35rem 0.5rem', borderRadius: '8px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontSize: '0.82rem' }}
                                            />
                                        </div>
                                    ) : (
                                        <div className="leverage-locked-box">
                                            <Lock size={13} />
                                            <span>1x (100% Cash Delivery — No Leverage)</span>
                                        </div>
                                    )}
                                    {errors.leverage && <p className="form-error">{errors.leverage}</p>}
                                </div>
                            </div>

                            <div className="form-grid" style={{ marginTop: '0.75rem' }}>
                                <Input
                                    id="entry_price"
                                    label="Stock Price (CMP / Entry ₹)"
                                    type="number"
                                    step="0.05"
                                    value={orderForm.entry_price}
                                    onChange={handleChange}
                                    placeholder="e.g. 400.00"
                                    error={errors.entry_price}
                                    required
                                />
                                <Input
                                    id="quantity"
                                    label="Number of Shares (Qty)"
                                    type="number"
                                    min="1"
                                    value={orderForm.quantity}
                                    onChange={handleChange}
                                    placeholder="100"
                                    error={errors.quantity}
                                    required
                                />
                                <Input
                                    id="target"
                                    label={isShortSell ? "Profit Target ₹ (Lower Price)" : "Profit Target ₹ (Optional)"}
                                    type="number"
                                    step="0.05"
                                    value={orderForm.target}
                                    onChange={handleChange}
                                    placeholder={isShortSell ? "Lower target e.g. 380.00" : "e.g. 420.00"}
                                />
                                <Input
                                    id="stop_loss"
                                    label={isShortSell ? "Stop Loss ₹ (Protective Stop)" : "Stop Loss ₹ (Optional)"}
                                    type="number"
                                    step="0.05"
                                    value={orderForm.stop_loss}
                                    onChange={handleChange}
                                    placeholder={isShortSell ? "Higher stop e.g. 410.00" : "e.g. 390.00"}
                                />
                            </div>

                            {/* ── Finance Background Designer: Margin & Capital Architecture (Only for INTRADAY & MTF) ── */}
                            {isLeveraged && (
                                <div className="finance-breakdown-card">
                                    <div className="finance-breakdown-card__header">
                                        <h4 className="finance-breakdown-card__title">
                                            <Scale size={16} /> Capital & Margin Architecture
                                        </h4>
                                        <span className="finance-breakdown-card__tag">
                                            {orderForm.trade_type} • {leverage}x Buying Power
                                        </span>
                                    </div>

                                    {/* Adjusted Share Price Hero Banner */}
                                    <div className="adjusted-price-banner">
                                        <div className="adjusted-price-banner__left">
                                            <span className="adjusted-price-banner__label">
                                                Effective Margin Price / Share
                                            </span>
                                            <span className="adjusted-price-banner__sub">
                                                Stock CMP is ₹{entryPrice > 0 ? entryPrice.toFixed(2) : '0.00'}. With {leverage}x leverage, you only put up ₹{adjustedSharePrice.toFixed(2)} per share!
                                            </span>
                                        </div>
                                        <div className="adjusted-price-banner__price">
                                            ₹{adjustedSharePrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            <span className="adjusted-price-banner__unit">/ share</span>
                                        </div>
                                    </div>

                                    {/* Capital Allocation Split Bar */}
                                    <div>
                                        <div className="capital-split-bar">
                                            <div 
                                                className="capital-split-bar__user" 
                                                style={{ width: `${userPct}%` }} 
                                                title={`Your Capital: ₹${marginRequired.toFixed(2)} (${userPct}%)`}
                                            />
                                            <div 
                                                className="capital-split-bar__broker" 
                                                style={{ width: `${brokerPct}%` }} 
                                                title={`Broker Funding: ₹${brokerFunding.toFixed(2)} (${brokerPct}%)`}
                                            />
                                        </div>

                                        <div className="capital-split-legend">
                                            <div className="capital-split-legend__item">
                                                <span className="capital-split-legend__dot capital-split-legend__dot--user" />
                                                <span>
                                                    <strong>Your Capital (Margin):</strong> ₹{marginRequired.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ({userPct}%)
                                                </span>
                                            </div>
                                            <div className="capital-split-legend__item">
                                                <span className="capital-split-legend__dot capital-split-legend__dot--broker" />
                                                <span>
                                                    <strong>Broker Margin Given:</strong> ₹{brokerFunding.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ({brokerPct}%)
                                                </span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Financial Summary Cells */}
                                    <div className="finance-metrics-grid">
                                        <div className="finance-metric-cell">
                                            <div className="finance-metric-cell__label">Total Order Value</div>
                                            <div className="finance-metric-cell__val">
                                                ₹{totalExposure.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                            </div>
                                            <div className="finance-metric-cell__sub">Total Buying Exposure</div>
                                        </div>

                                        <div className="finance-metric-cell" style={{ borderLeft: '3px solid #f59e0b' }}>
                                            <div className="finance-metric-cell__label">Your Cash Invested</div>
                                            <div className="finance-metric-cell__val" style={{ color: '#ffd700' }}>
                                                ₹{marginRequired.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                            </div>
                                            <div className="finance-metric-cell__sub">Deducted from virtual balance</div>
                                        </div>

                                        <div className="finance-metric-cell" style={{ borderLeft: '3px solid #38bdf8' }}>
                                            <div className="finance-metric-cell__label">Broker Funding</div>
                                            <div className="finance-metric-cell__val" style={{ color: '#38bdf8' }}>
                                                ₹{brokerFunding.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                            </div>
                                            <div className="finance-metric-cell__sub">Funded via {orderForm.trade_type}</div>
                                        </div>

                                        <div className="finance-metric-cell" style={{ borderLeft: `3px solid ${hasEnoughMargin ? '#10b981' : '#ef4444'}` }}>
                                            <div className="finance-metric-cell__label">Cash Margin Status</div>
                                            <div className="finance-metric-cell__val" style={{ color: hasEnoughMargin ? '#34d399' : '#f87171', fontSize: '0.85rem' }}>
                                                {hasEnoughMargin ? '✓ Margin Approved' : '✕ Insufficient Funds'}
                                            </div>
                                            <div className="finance-metric-cell__sub">
                                                {hasEnoughMargin 
                                                    ? `Remaining: ₹${remainingCashAfterTrade.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
                                                    : `Short by: ₹${(marginRequired - accountBalance.available_cash).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </Card>

                        {/* Strategy, Thesis & Conviction */}
                        <Card>
                            <h3 style={{ fontSize: '0.92rem', fontWeight: 700, marginBottom: '0.85rem', paddingBottom: '0.5rem', borderBottom: '1px solid var(--color-border)' }}>
                                Strategy & Conviction Thesis
                            </h3>

                            <div className="form-group">
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                                    <label className="form-label" style={{ marginBottom: 0 }}>
                                        Strategy / Setup Used <span style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)' }}>(Click to select, add or remove)</span>
                                    </label>
                                    {orderForm.strategy && (
                                        <button
                                            type="button"
                                            onClick={() => setOrderForm(prev => ({ ...prev, strategy: '' }))}
                                            style={{ background: 'none', border: 'none', color: 'var(--color-text-dim)', fontSize: '0.75rem', cursor: 'pointer' }}
                                        >
                                            Clear Selection
                                        </button>
                                    )}
                                </div>

                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                                    {strategies.map(s => {
                                        const isSelected = orderForm.strategy === s;
                                        return (
                                            <div
                                                key={s}
                                                onClick={() => setOrderForm(prev => ({ ...prev, strategy: isSelected ? '' : s }))}
                                                style={{
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '0.35rem',
                                                    padding: '0.35rem 0.75rem',
                                                    borderRadius: '8px',
                                                    border: `1.5px solid ${isSelected ? 'var(--color-primary)' : 'var(--color-border)'}`,
                                                    background: isSelected ? 'var(--color-primary-soft)' : 'rgba(255,255,255,0.02)',
                                                    color: isSelected ? 'var(--color-primary)' : 'var(--color-text-dim)',
                                                    fontWeight: 600,
                                                    fontSize: '0.8rem',
                                                    cursor: 'pointer',
                                                    transition: 'all 0.15s ease'
                                                }}
                                            >
                                                <span>{s}</span>
                                                <button
                                                    type="button"
                                                    onClick={(e) => handleRemoveStrategy(e, s)}
                                                    title="Remove strategy"
                                                    style={{
                                                        background: 'none',
                                                        border: 'none',
                                                        padding: 0,
                                                        cursor: 'pointer',
                                                        color: 'inherit',
                                                        opacity: 0.6,
                                                        fontSize: '0.9rem',
                                                        display: 'flex',
                                                        alignItems: 'center'
                                                    }}
                                                >
                                                    ×
                                                </button>
                                            </div>
                                        );
                                    })}

                                    {showAddStrategy ? (
                                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                                            <input
                                                type="text"
                                                value={newStrategyInput}
                                                onChange={(e) => setNewStrategyInput(e.target.value)}
                                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddStrategy(); } }}
                                                placeholder="Strategy name..."
                                                style={{
                                                    padding: '0.3rem 0.6rem',
                                                    borderRadius: '6px',
                                                    border: '1px solid var(--color-primary)',
                                                    background: 'var(--color-surface)',
                                                    color: 'var(--color-text)',
                                                    fontSize: '0.8rem',
                                                    width: '140px'
                                                }}
                                                autoFocus
                                            />
                                            <button
                                                type="button"
                                                onClick={handleAddStrategy}
                                                style={{
                                                    padding: '0.3rem 0.6rem',
                                                    borderRadius: '6px',
                                                    border: 'none',
                                                    background: 'var(--color-primary)',
                                                    color: '#000',
                                                    fontSize: '0.78rem',
                                                    fontWeight: 700,
                                                    cursor: 'pointer'
                                                }}
                                            >
                                                Add
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => { setShowAddStrategy(false); setNewStrategyInput(''); }}
                                                style={{
                                                    background: 'none',
                                                    border: 'none',
                                                    color: 'var(--color-text-dim)',
                                                    fontSize: '0.85rem',
                                                    cursor: 'pointer'
                                                }}
                                            >
                                                Cancel
                                            </button>
                                        </div>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => setShowAddStrategy(true)}
                                            style={{
                                                padding: '0.35rem 0.75rem',
                                                borderRadius: '8px',
                                                border: '1px dashed var(--color-border)',
                                                background: 'transparent',
                                                color: 'var(--color-primary)',
                                                fontWeight: 600,
                                                fontSize: '0.8rem',
                                                cursor: 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '4px'
                                            }}
                                        >
                                            + Add Strategy
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="form-grid" style={{ marginTop: '0.75rem' }}>
                                <div className="form-group">
                                    <label htmlFor="conviction_level" className="form-label">
                                        Conviction Level — <strong style={{ color: 'var(--color-primary)' }}>{orderForm.conviction_level}/10</strong>
                                    </label>
                                    <input 
                                        id="conviction_level" 
                                        type="range" 
                                        min="1" 
                                        max="10" 
                                        step="1"
                                        value={orderForm.conviction_level} 
                                        onChange={handleChange}
                                        style={{ width: '100%', accentColor: 'var(--color-primary)' }} 
                                    />
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>
                                        <span>1 — Experimental</span>
                                        <span>5 — Moderate</span>
                                        <span>10 — High Conviction</span>
                                    </div>
                                </div>

                                <Input
                                    id="trade_date"
                                    label="Execution Date"
                                    type="date"
                                    value={orderForm.trade_date}
                                    onChange={handleChange}
                                    required
                                />
                            </div>

                            <div className="form-group" style={{ marginTop: '0.75rem' }}>
                                <label htmlFor="notes" className="form-label">
                                    Pre-Trade Thesis & Trigger (Why this trade now?)
                                </label>
                                <textarea 
                                    id="notes" 
                                    className="form-input"
                                    value={orderForm.notes} 
                                    onChange={handleChange}
                                    placeholder="Write your technical setup, breakout pattern, risk catalyst, or quarterly earnings trigger..."
                                    rows={2} 
                                />
                            </div>
                        </Card>
                        </>
                        )}
                    </div>

                    {/* ── Right Column: Live Institutional Preview ─────────────── */}
                    {orderForm.trade_type && (
                    <div className="trade-form-preview">
                        <Card>
                            <h3 style={{ fontSize: '0.95rem', fontWeight: 700, marginBottom: '0.85rem', paddingBottom: '0.5rem', borderBottom: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                <Rocket size={16} color="var(--color-gold)" /> Order Execution Preview
                            </h3>

                            <dl className="detail-list" style={{ gap: '0.5rem', fontSize: '0.85rem' }}>
                                <dt>Stock Symbol</dt>
                                <dd style={{ fontWeight: 800, color: '#ffffff', display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: 'flex-end' }}>
                                    {orderForm.stock_name && <StockLogo symbol={orderForm.stock_name} size={20} />}
                                    <span>{orderForm.stock_name ? orderForm.stock_name.toUpperCase() : '—'}</span>
                                </dd>

                                <dt>Product Type</dt>
                                <dd>
                                    <span className="badge badge--yellow" style={{ fontSize: '0.72rem', fontWeight: 700 }}>
                                        {orderForm.trade_type} {isLeveraged ? `(${leverage}x)` : ''}
                                    </span>
                                </dd>

                                <dt>Direction</dt>
                                <dd>
                                    <span style={{
                                        fontSize: '0.74rem',
                                        fontWeight: 800,
                                        padding: '0.2rem 0.55rem',
                                        borderRadius: '6px',
                                        background: isShortSell ? 'rgba(239, 68, 68, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                                        color: isShortSell ? '#f87171' : '#34d399',
                                        border: `1px solid ${isShortSell ? 'rgba(239, 68, 68, 0.35)' : 'rgba(16, 185, 129, 0.35)'}`
                                    }}>
                                        {isShortSell ? '▼ SHORT SELL' : '▲ BUY (LONG)'}
                                    </span>
                                </dd>

                                <dt>Stock Price (CMP)</dt>
                                <dd>₹{entryPrice ? entryPrice.toFixed(2) : '0.00'}</dd>

                                <dt>Quantity</dt>
                                <dd>{qty || '0'} shares</dd>

                                {isLeveraged && (
                                    <>
                                        <dt>Effective Price / Sh</dt>
                                        <dd style={{ fontWeight: 700, color: '#ffd700' }}>
                                            ₹{adjustedSharePrice ? adjustedSharePrice.toFixed(2) : '0.00'}
                                        </dd>
                                    </>
                                )}

                                <dt style={{ borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '0.4rem' }}>
                                    {isLeveraged ? 'Total Position Value' : 'Total Order Capital'}
                                </dt>
                                <dd style={{ borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '0.4rem', fontWeight: 700, color: isLeveraged ? undefined : '#ffd700' }}>
                                    ₹{totalExposure.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                </dd>

                                {isLeveraged ? (
                                    <>
                                        <dt style={{ color: '#ffd700', fontWeight: 600 }}>Your Margin Required</dt>
                                        <dd style={{ color: '#ffd700', fontWeight: 800, fontSize: '0.95rem' }}>
                                            ₹{marginRequired.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                        </dd>

                                        <dt style={{ color: '#38bdf8' }}>Broker Funded</dt>
                                        <dd style={{ color: '#38bdf8', fontWeight: 600 }}>
                                            ₹{brokerFunding.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                        </dd>
                                    </>
                                ) : (
                                    <>
                                        <dt style={{ color: 'var(--color-text-dim)' }}>Execution Mode</dt>
                                        <dd style={{ color: 'var(--color-text)' }}>100% Cash Delivery</dd>
                                    </>
                                )}
                            </dl>

                            {/* Leveraged P&L & Target / Stop Loss Impact */}
                            {(maxProfitVal > 0 || maxLossVal > 0) && (
                                <div style={{ marginTop: '0.85rem', paddingTop: '0.85rem', borderTop: '1px solid var(--color-border)' }}>
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem', marginBottom: '0.65rem' }}>
                                        {maxProfitVal > 0 && (
                                            <div style={{ background: 'rgba(16, 185, 129, 0.12)', border: '1px solid rgba(16, 185, 129, 0.3)', borderRadius: '8px', padding: '0.6rem', textAlign: 'center' }}>
                                                <div style={{ fontSize: '0.68rem', color: '#94a3b8' }}>Max Target Profit</div>
                                                <div style={{ fontWeight: 800, color: '#34d399', fontSize: '0.92rem' }}>
                                                    +₹{maxProfitVal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                                </div>
                                                {leveragedProfitRoiPct && (
                                                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#34d399' }}>
                                                        +{leveragedProfitRoiPct}% on margin
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                        {maxLossVal > 0 && (
                                            <div style={{ background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '8px', padding: '0.6rem', textAlign: 'center' }}>
                                                <div style={{ fontSize: '0.68rem', color: '#94a3b8' }}>Max Protective Risk</div>
                                                <div style={{ fontWeight: 800, color: '#f87171', fontSize: '0.92rem' }}>
                                                    -₹{maxLossVal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                                </div>
                                                {leveragedLossRoiPct && (
                                                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#f87171' }}>
                                                        -{leveragedLossRoiPct}% on margin
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                    {rr && (
                                        <div style={{ textAlign: 'center', fontSize: '0.8rem', color: 'var(--color-text-dim)', padding: '0.35rem', background: 'rgba(255,255,255,0.03)', borderRadius: '6px' }}>
                                            Risk : Reward = <strong style={{ color: 'var(--color-gold)' }}>1 : {rr}</strong>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Conviction Bar */}
                            <div style={{ marginTop: '0.85rem' }}>
                                <div style={{ fontSize: '0.78rem', color: 'var(--color-text-dim)', marginBottom: '0.25rem', display: 'flex', justifyContent: 'space-between' }}>
                                    <span>Conviction Rating</span>
                                    <strong>{orderForm.conviction_level}/10</strong>
                                </div>
                                <div style={{ height: 6, borderRadius: 3, background: 'var(--color-border)', overflow: 'hidden' }}>
                                    <div style={{ height: '100%', width: `${(Number(orderForm.conviction_level) / 10) * 100}%`, background: 'var(--color-primary)', borderRadius: 3, transition: 'width 0.3s ease' }} />
                                </div>
                            </div>
                        </Card>

                        {/* Order Placement Action Buttons */}
                        <Button 
                            type="submit" 
                            variant="primary" 
                            disabled={submitting || (!hasEnoughMargin && marginRequired > 0)}
                            style={{ 
                                width: '100%', 
                                padding: '0.75rem', 
                                fontSize: '0.95rem', 
                                fontWeight: 700,
                                background: isShortSell ? 'linear-gradient(135deg, #ef4444 0%, #b91c1c 100%)' : undefined,
                                borderColor: isShortSell ? '#ef4444' : undefined,
                                color: isShortSell ? '#ffffff' : undefined
                            }}
                        >
                            {submitting 
                                ? 'Executing Order…' 
                                : isShortSell
                                    ? <><Rocket size={16} style={{ marginRight: '6px' }} /> Execute INTRADAY Short Sell Order</>
                                    : <><Rocket size={16} style={{ marginRight: '6px' }} /> Execute {orderForm.trade_type} Order</>}
                        </Button>

                        <Button 
                            type="button" 
                            variant="secondary" 
                            onClick={() => navigate('/paper-trade')} 
                            disabled={submitting}
                            style={{ width: '100%' }}
                        >
                            Cancel
                        </Button>
                    </div>
                    )}
                </div>
            </form>
        </div>
    );
}
