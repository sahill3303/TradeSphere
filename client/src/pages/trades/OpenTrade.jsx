import { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../api/axios';
import { fetchBatchPricesCached } from '../../utils/priceClient';
import { 
    Rocket, ArrowLeft, Check, TrendingUp, TrendingDown, Shield, 
    Target, Sparkles, AlertCircle, RefreshCw, Zap, Scale, Lock, Coins, Info,
    ChevronDown, ChevronUp, LineChart
} from 'lucide-react';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import Input from '../../components/ui/Input';
import StockLogo from '../../components/common/StockLogo';
import StockChart from '../../components/common/StockChart';
import './OpenTrade.css';
import './PaperTrade.css';

// ── Constants ─────────────────────────────────────────────────────────────────
const NIFTY_MOODS = ['BULLISH', 'BEARISH', 'SIDEWAYS', 'VOLATILE', 'NEUTRAL'];
const DEFAULT_STRATEGIES = ['BREAKOUT', 'REVERSAL', 'TREND_FOLLOW', 'SCALP', 'SWING', 'NEWS_PLAY', 'VALUE_INVESTING', 'GROWTH', 'OTHER'];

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

function today() {
    return new Date().toISOString().split('T')[0];
}

const BLANK = {
    stock_name: '',
    mode: 'BUY', // 'BUY' | 'SELL'
    trade_type: '', // Selected by user (or preset via ?type=LONG TERM from Portfolio)
    entry_price: '',
    quantity: '',
    target: '',
    stop_loss: '',
    trade_date: today(),
    strategy: '',
    conviction_level: '7',
    entry_nifty_mood: 'NEUTRAL',
    entry_notes: '',
    leverage: '1',
    client_ids: [],
};

function validate(f) {
    const e = {};
    if (!f.trade_type) e.trade_type = 'Please select a Product & Trade Horizon.';
    if (!f.stock_name.trim()) e.stock_name = 'Symbol is required.';
    
    const ep = parseFloat(f.entry_price);
    const tgt = parseFloat(f.target);
    const sl = parseFloat(f.stop_loss);

    if (!f.entry_price) e.entry_price = 'Entry price is required.';
    else if (isNaN(ep) || ep <= 0) e.entry_price = 'Invalid entry price.';
    
    if (!f.quantity) e.quantity = 'Quantity is required.';
    else if (isNaN(f.quantity) || +f.quantity <= 0) e.quantity = 'Invalid quantity.';

    const isLongTermMode = f.trade_type === 'LONG TERM';

    if (!isLongTermMode) {
        if (!f.target) {
            e.target = 'Target is required.';
        } else if (isNaN(tgt) || tgt <= 0) {
            e.target = 'Invalid target price.';
        } else if (ep > 0) {
            if (f.mode === 'BUY' && tgt <= ep) {
                e.target = 'For BUY trades, target must be higher than entry price.';
            } else if (f.mode === 'SELL' && tgt >= ep) {
                e.target = 'For Short Sell trades, target must be lower than entry price.';
            }
        }

        if (!f.stop_loss) {
            e.stop_loss = 'Stop loss is required.';
        } else if (isNaN(sl) || sl <= 0) {
            e.stop_loss = 'Invalid stop loss.';
        } else if (ep > 0) {
            if (f.mode === 'BUY' && sl >= ep) {
                e.stop_loss = 'For BUY trades, stop loss must be lower than entry price.';
            } else if (f.mode === 'SELL' && sl <= ep) {
                e.stop_loss = 'For Short Sell trades, stop loss must be higher than entry price.';
            }
        }
    } else {
        // For LONG TERM Portfolio positions, Target & Stop Loss are optional
        if (f.target) {
            if (isNaN(tgt) || tgt <= 0) e.target = 'Invalid target price.';
            else if (ep > 0 && tgt <= ep) e.target = 'Target must be higher than entry price.';
        }
        if (f.stop_loss) {
            if (isNaN(sl) || sl <= 0) e.stop_loss = 'Invalid stop loss.';
            else if (ep > 0 && sl >= ep) e.stop_loss = 'Stop loss must be lower than entry price.';
        }
    }

    if (!f.trade_date) {
        e.trade_date = 'Date is required.';
    } else {
        const match = String(f.trade_date).trim().match(/^(\d+)-(\d{2})-(\d{2})/);
        if (!match) {
            e.trade_date = 'Invalid date format (YYYY-MM-DD).';
        } else if (match[1].length !== 4) {
            e.trade_date = 'Year must be a 4-digit year (e.g. 2026).';
        } else {
            const year = parseInt(match[1], 10);
            if (year < 2000 || year > 2099) {
                e.trade_date = 'Year must be between 2000 and 2099.';
            }
        }
    }

    // Only entry_notes is mandatory in Strategy & Psychology
    if (!f.entry_notes.trim()) e.entry_notes = 'Entry notes are required.';

    if (f.trade_type === 'INTRADAY' || f.trade_type === 'MTF') {
        if (!f.leverage) e.leverage = 'Leverage is required.';
        else if (isNaN(f.leverage) || +f.leverage < 1) e.leverage = 'Minimum leverage is 1.';
    }

    if (!f.client_ids || f.client_ids.length === 0) e.client_ids = 'Please select at least one Demat account / portfolio.';
    
    return e;
}

export default function OpenTrade() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const [form, setForm] = useState(() => {
        const typeParam = searchParams.get('type');
        const symParam = searchParams.get('symbol');
        let initialType = '';
        let initialLev = '1';
        if (typeParam) {
            const cleanType = typeParam.toUpperCase().trim();
            if (TRADE_TYPES.some(t => t.key === cleanType)) {
                initialType = cleanType;
                if (cleanType === 'INTRADAY') initialLev = '5';
                else if (cleanType === 'MTF') initialLev = '3';
            }
        }
        const cleanSym = symParam ? symParam.trim().toUpperCase().replace(/^[A-Z]+:/, '') : '';
        return {
            ...BLANK,
            trade_type: initialType,
            leverage: initialLev,
            stock_name: cleanSym,
        };
    });
    const [errors, setErrors] = useState({});
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState('');
    const [availableClients, setAvailableClients] = useState([]);
    const [liveQuotePrice, setLiveQuotePrice] = useState(null);
    const [previewSymbol, setPreviewSymbol] = useState(() => {
        const symParam = searchParams.get('symbol');
        return symParam ? symParam.trim().toUpperCase().replace(/^[A-Z]+:/, '') : '';
    });
    const [showChartPreview, setShowChartPreview] = useState(false);

    // Dynamic Strategies Management (Add / Remove)
    const [strategies, setStrategies] = useState(() => {
        try {
            const saved = localStorage.getItem('tradesphere_regular_strategies');
            return saved ? JSON.parse(saved) : DEFAULT_STRATEGIES;
        } catch (_) {
            return DEFAULT_STRATEGIES;
        }
    });
    const [newStrategyInput, setNewStrategyInput] = useState('');
    const [showAddStrategy, setShowAddStrategy] = useState(false);

    const handleAddStrategy = (e) => {
        e?.preventDefault();
        const clean = newStrategyInput.trim().toUpperCase().replace(/\s+/g, '_');
        if (clean && !strategies.includes(clean)) {
            const updated = [...strategies, clean];
            setStrategies(updated);
            localStorage.setItem('tradesphere_regular_strategies', JSON.stringify(updated));
            setForm(prev => ({ ...prev, strategy: clean }));
            setNewStrategyInput('');
            setShowAddStrategy(false);
        }
    };

    const handleRemoveStrategy = (e, stratToRemove) => {
        e.stopPropagation();
        const updated = strategies.filter(s => s !== stratToRemove);
        setStrategies(updated);
        localStorage.setItem('tradesphere_regular_strategies', JSON.stringify(updated));
        if (form.strategy === stratToRemove) {
            setForm(prev => ({ ...prev, strategy: '' }));
        }
    };

    // Stock search autocomplete
    const [stockSuggestions, setStockSuggestions] = useState([]);
    const [isSearchingStock, setIsSearchingStock] = useState(false);
    const [showSuggestions, setShowSuggestions] = useState(false);
    const stockSearchTimeout = useRef(null);
    const stockInputRef = useRef(null);
    const suggestionsRef = useRef(null);

    // Fetch active clients
    useEffect(() => {
        api.get('/clients')
            .then(res => {
                if (res.data?.data) {
                    const activeClients = res.data.data.filter(c => c.status === 'ACTIVE');
                    setAvailableClients(activeClients);
                    if (activeClients.length === 1) {
                        setForm(prev => ({ ...prev, client_ids: [activeClients[0].client_id] }));
                    }
                }
            })
            .catch(err => console.error("Failed to load clients", err));
    }, []);

    // Handle query param preset
    useEffect(() => {
        const typeParam = searchParams.get('type');
        if (typeParam) {
            const cleanType = typeParam.toUpperCase().trim();
            const found = TRADE_TYPES.find(t => t.key === cleanType);
            if (found) {
                let initialLev = '1';
                if (cleanType === 'INTRADAY') initialLev = '5';
                else if (cleanType === 'MTF') initialLev = '3';
                setForm(prev => ({
                    ...prev,
                    trade_type: cleanType,
                    // If not INTRADAY, force BUY (Short Selling is only allowed in INTRADAY)
                    mode: cleanType === 'INTRADAY' ? prev.mode : 'BUY',
                    leverage: initialLev
                }));
            }
        }
        const symParam = searchParams.get('symbol');
        if (symParam && symParam.trim()) {
            const cleanSym = symParam.trim().toUpperCase().replace(/^[A-Z]+:/, '');
            setForm(prev => ({ ...prev, stock_name: cleanSym }));
            setPreviewSymbol(cleanSym);
            fetchBatchPricesCached([cleanSym])
                .then((priceMap) => {
                    const q = priceMap?.[cleanSym];
                    const rawP = typeof q === 'object' ? q?.price : q;
                    const parsed = rawP ? parseFloat(String(rawP).replace(/,/g, '')) : NaN;
                    if (!isNaN(parsed) && parsed > 0) {
                        const priceFormatted = parsed.toFixed(2);
                        setLiveQuotePrice(priceFormatted);
                        setForm(prev => ({ ...prev, entry_price: prev.entry_price || priceFormatted }));
                    }
                })
                .catch(() => {});
        }
    }, [searchParams]);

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
        setForm(prev => ({ ...prev, [id]: value }));
        if (errors[id]) setErrors(prev => ({ ...prev, [id]: '' }));
    }

    function handleTradeTypeSelect(typeKey) {
        let newLeverage = '1';

        if (typeKey === 'INTRADAY') {
            newLeverage = '5';
        } else if (typeKey === 'MTF') {
            newLeverage = '3';
        } else {
            newLeverage = '1';
        }

        setForm(prev => ({
            ...prev,
            trade_type: typeKey,
            leverage: newLeverage,
            // Short Selling (SELL without buying) is only permitted in INTRADAY
            mode: typeKey === 'INTRADAY' ? prev.mode : 'BUY'
        }));

        if (errors.leverage) setErrors(prev => ({ ...prev, leverage: '' }));
    }

    async function fetchAndApplyStockQuote(cleanSym) {
        if (!cleanSym) return false;
        try {
            const priceMap = await fetchBatchPricesCached([cleanSym]);
            const q = priceMap?.[cleanSym];
            const rawP = typeof q === 'object' ? q?.price : q;
            const parsed = rawP ? parseFloat(String(rawP).replace(/,/g, '')) : NaN;
            if (!isNaN(parsed) && parsed > 0) {
                const priceFormatted = parsed.toFixed(2);
                setLiveQuotePrice(priceFormatted);
                setForm(prev => ({ ...prev, stock_name: cleanSym, entry_price: priceFormatted }));
                setPreviewSymbol(cleanSym);
                if (errors.entry_price) setErrors(prev => ({ ...prev, entry_price: '' }));
                return true;
            }
        } catch (_) {}
        return false;
    }

    function handleStockInput(e) {
        const value = e.target.value;
        setForm(prev => ({ ...prev, stock_name: value }));
        setLiveQuotePrice(null);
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
                const { data } = await api.get(`/watchlist/search?q=${encodeURIComponent(value)}`);
                const list = (data.success && data.data) ? data.data : (Array.isArray(data) ? data : []);
                if (list.length > 0) {
                    setStockSuggestions(list.slice(0, 6));
                    setShowSuggestions(true);
                    // If user typed an exact ticker match (e.g. "E2E" or "TCS"), immediately verify quote & enable chart
                    const exactMatch = list.find(s => {
                        const symClean = (s.symbol || s.ticker || '').replace(/^[A-Z]+:/, '').toUpperCase();
                        return symClean === trimmed;
                    });
                    if (exactMatch) {
                        const cleanSym = (exactMatch.symbol || exactMatch.ticker || trimmed).replace(/^[A-Z]+:/, '').toUpperCase();
                        fetchAndApplyStockQuote(cleanSym);
                    }
                } else {
                    setStockSuggestions([]);
                    setShowSuggestions(false);
                }
            } catch (err) {
                console.error('Stock search failed', err);
            } finally {
                setIsSearchingStock(false);
            }
        }, 300);
    }

    async function handleSelectStock(suggestion) {
        const cleanSymbol = (suggestion.symbol ? suggestion.symbol.replace(/^[A-Z]+:/, '') : (suggestion.ticker || suggestion.name)).trim().toUpperCase();
        setForm(prev => ({ ...prev, stock_name: cleanSymbol }));
        setStockSuggestions([]);
        setShowSuggestions(false);
        // Enable Chart Overview bar immediately on explicit stock selection (kept closed by default)
        setPreviewSymbol(cleanSymbol);
        setShowChartPreview(false);
        if (errors.stock_name) setErrors(prev => ({ ...prev, stock_name: '' }));

        await fetchAndApplyStockQuote(cleanSymbol);
    }

    async function handleStockBlur() {
        const clean = String(form.stock_name || '').trim().toUpperCase().replace(/^[A-Z]+:/, '');
        if (clean.length < 2 || (clean === previewSymbol && liveQuotePrice)) return;
        await fetchAndApplyStockQuote(clean);
    }

    // ── Financial Calculations ──────────────────────────────────────────────────
    const entryPrice = parseFloat(form.entry_price) || 0;
    const qty = parseFloat(form.quantity) || 0;
    const target = parseFloat(form.target) || 0;
    const stopLoss = parseFloat(form.stop_loss) || 0;
    const isShortSell = form.mode === 'SELL';

    const isLeveraged = form.trade_type === 'INTRADAY' || form.trade_type === 'MTF';
    const leverage = isLeveraged ? Math.max(1, parseFloat(form.leverage) || 1) : 1;

    // 1. Total Position Value (Exposure / Buying Power used)
    const totalExposure = entryPrice * qty;

    // 2. Adjusted Margin Price per Share (e.g. stock is 400 and 4x leverage -> adjusted price is 100)
    const adjustedSharePrice = leverage > 0 ? (entryPrice / leverage) : entryPrice;

    // 3. Margin Required from Trader (Your Capital Invested)
    const marginRequired = leverage > 0 ? (totalExposure / leverage) : totalExposure;

    // 4. Broker Margin Funded (Broker's Pay Later contribution)
    const brokerFunding = Math.max(0, totalExposure - marginRequired);

    // 5. Ratio Split (%)
    const userPct = totalExposure > 0 ? ((marginRequired / totalExposure) * 100).toFixed(1) : '100.0';
    const brokerPct = totalExposure > 0 ? ((brokerFunding / totalExposure) * 100).toFixed(1) : '0.0';

    // 6. Max Profit & Max Risk
    // BUY: Profit when target > entry, Loss when stopLoss < entry
    // SELL (Short): Profit when target < entry, Loss when stopLoss > entry
    const maxProfitVal = entryPrice && target
        ? (isShortSell ? (entryPrice - target) * qty : (target - entryPrice) * qty)
        : 0;
    const maxLossVal = entryPrice && stopLoss
        ? (isShortSell ? (stopLoss - entryPrice) * qty : (entryPrice - stopLoss) * qty)
        : 0;

    const maxProfit = entryPrice && target ? maxProfitVal.toFixed(2) : null;
    const maxLoss = entryPrice && stopLoss ? maxLossVal.toFixed(2) : null;
    const rr = maxLossVal > 0 && maxProfitVal > 0
        ? (maxProfitVal / maxLossVal).toFixed(2) : null;

    // Percentage moves
    const targetPct = entryPrice && target 
        ? (isShortSell ? (((entryPrice - target) / entryPrice) * 100).toFixed(2) : (((target - entryPrice) / entryPrice) * 100).toFixed(2))
        : null;
    const slPct = entryPrice && stopLoss 
        ? (isShortSell ? (((stopLoss - entryPrice) / entryPrice) * 100).toFixed(2) : (((entryPrice - stopLoss) / entryPrice) * 100).toFixed(2))
        : null;

    // Leveraged return on invested margin capital
    const leveragedProfitRoiPct = marginRequired > 0 && maxProfitVal > 0 
        ? ((maxProfitVal / marginRequired) * 100).toFixed(2) : null;
    const leveragedLossRoiPct = marginRequired > 0 && maxLossVal > 0 
        ? ((maxLossVal / marginRequired) * 100).toFixed(2) : null;

    // ── Order Submission ────────────────────────────────────────────────────────
    async function handleSubmit(e) {
        e.preventDefault();
        setSubmitError('');
        const errs = validate(form);
        if (Object.keys(errs).length > 0) {
            setErrors(errs);
            const firstErrorKey = Object.keys(errs)[0];
            const el = document.getElementById(firstErrorKey);
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }

        setSubmitting(true);
        try {
            await api.post('/trades', {
                stock_name: form.stock_name.trim().toUpperCase(),
                trade_type: form.mode === 'BUY' ? 'LONG' : 'SHORT',
                mode: form.trade_type,
                entry_price: Number(form.entry_price),
                quantity: Number(form.quantity),
                target: form.target ? Number(form.target) : null,
                stop_loss: form.stop_loss ? Number(form.stop_loss) : null,
                trade_date: form.trade_date || null,
                strategy: form.strategy || null,
                conviction_level: Number(form.conviction_level) || 5,
                entry_nifty_mood: form.entry_nifty_mood || null,
                entry_notes: form.entry_notes.trim(),
                leverage: isLeveraged ? Number(form.leverage || 1) : 1,
                client_ids: form.client_ids,
            });
            const isLongTerm = form.trade_type === 'LONG TERM';
            const toPortfolio = searchParams.get('from') === 'portfolio' || isLongTerm;
            navigate(toPortfolio ? '/portfolio' : '/trades');
        } catch (err) {
            setSubmitError(err.response?.data?.message || 'Failed to open trade.');
        } finally {
            setSubmitting(false);
        }
    }

    const isLongTerm = form.trade_type === 'LONG TERM';
    const hasSelectedMode = Boolean(form.trade_type);
    const fromParam = searchParams.get('from');
    const fromPortfolio = fromParam === 'portfolio' || isLongTerm;
    const backDestination = fromParam === 'watchlist'
        ? '/watchlist'
        : (fromPortfolio ? '/portfolio' : '/trades');

    return (
        <div className="page open-trade-container">
            {/* Top Header */}
            <div className="open-trade-header">
                <div className="open-trade-header__left">
                    <button
                        type="button"
                        onClick={() => navigate(backDestination)}
                        className="ts-back-icon-btn"
                        title="Go Back"
                        aria-label="Go Back"
                    >
                        <ArrowLeft size={20} />
                    </button>
                    <div className="open-trade-header__titles">
                        <h2 className="open-trade-header__title">
                            {isLongTerm 
                                ? 'Open New Portfolio Position' 
                                : isShortSell 
                                ? 'Execute Institutional Short Sell Order' 
                                : 'Execute Live Market Position'}
                        </h2>
                        <p className="open-trade-header__subtitle">
                            {isLongTerm 
                                ? 'Build and track your conviction equity investment holding with fundamental thesis' 
                                : 'Multi-account trade execution with institutional margin accounting and risk management'}
                        </p>
                    </div>
                </div>

                {hasSelectedMode && (
                    <div className={`open-trade-header__badge ${form.mode === 'BUY' ? 'open-trade-header__badge--buy' : 'open-trade-header__badge--sell'}`}>
                        {form.mode === 'BUY' ? '▲ BUY' : '▼ SHORT SELL'} • {form.trade_type} {isLeveraged ? `(${leverage}x)` : ''}
                    </div>
                )}
            </div>

            {submitError && (
                <div className="alert alert--error" style={{ marginBottom: 'var(--space-md)' }}>
                    <AlertCircle size={18} style={{ flexShrink: 0, marginRight: '8px' }} />
                    <span>{submitError}</span>
                </div>
            )}

            <form onSubmit={handleSubmit} noValidate>
                <div
                    className="open-trade-grid"
                    style={!hasSelectedMode ? { gridTemplateColumns: '1fr', maxWidth: '940px', margin: '0 auto' } : undefined}
                >
                    
                    {/* ── Left Column: Form Setup ────────────────────────────── */}
                    <div className="open-trade-sections" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-md)' }}>

                        {/* SECTION 1: Product Horizon & Mode Toggle */}
                        <Card>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                                <label className="form-label" style={{ marginBottom: 0, fontWeight: 700 }}>
                                    Select Product & Trade Horizon <span className="required-mark">*</span>
                                </label>
                                {!hasSelectedMode && (
                                    <span style={{ fontSize: '0.78rem', color: 'var(--color-text-dim)' }}>
                                        Step 1 of 2 — Pick a mode to open the order form
                                    </span>
                                )}
                            </div>

                            <div className="trade-type-grid">
                                {TRADE_TYPES.map(t => (
                                    <div
                                        key={t.key}
                                        className={`trade-type-card-btn ${form.trade_type === t.key ? 'active' : ''}`}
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

                            {errors.trade_type && (
                                <p className="form-error" style={{ marginTop: '0.6rem' }}>{errors.trade_type}</p>
                            )}

                            {!hasSelectedMode && (
                                <p style={{
                                    margin: '0.9rem 0 0 0',
                                    fontSize: '0.82rem',
                                    color: 'var(--color-text-muted)',
                                    textAlign: 'center',
                                    paddingTop: '0.75rem',
                                    borderTop: '1px solid var(--color-border)'
                                }}>
                                    Choose <strong>INTRADAY</strong>, <strong>SWING</strong>, <strong>MTF (Pay Later)</strong>, or <strong>LONG TERM</strong> above to configure your stock order &amp; live ticket.
                                </p>
                            )}

                            {/* Trade Direction (Action) Selector */}
                            {hasSelectedMode && (
                                <div style={{ marginTop: '0.95rem', paddingTop: '0.85rem', borderTop: '1px solid var(--color-border)' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                                        <label className="form-label" style={{ marginBottom: 0, fontWeight: 700 }}>
                                            Trade Direction (Action) <span className="required-mark">*</span>
                                        </label>
                                        <span style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)' }}>
                                            {form.trade_type === 'INTRADAY' 
                                                ? 'Intraday allows both BUY & SHORT SELL without owning' 
                                                : `${form.trade_type} is BUY only (Cash / Delivery / Pay Later)`}
                                        </span>
                                    </div>

                                    {form.trade_type === 'INTRADAY' ? (
                                        <div className="mode-toggle-group">
                                            <button
                                                type="button"
                                                className={`mode-btn mode-btn--buy ${form.mode === 'BUY' ? 'active' : ''}`}
                                                onClick={() => setForm(prev => ({ ...prev, mode: 'BUY' }))}
                                            >
                                                <TrendingUp size={15} /> ▲ BUY (LONG)
                                            </button>
                                            <button
                                                type="button"
                                                className={`mode-btn mode-btn--sell ${form.mode === 'SELL' ? 'active' : ''}`}
                                                onClick={() => setForm(prev => ({ ...prev, mode: 'SELL' }))}
                                            >
                                                <TrendingDown size={15} /> ▼ SELL (SHORT SELL)
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="mode-locked-pill">
                                            <TrendingUp size={14} /> ▲ BUY ONLY ({form.trade_type === 'MTF' ? 'Pay Later Margin' : 'Cash Delivery CNC'})
                                        </div>
                                    )}
                                </div>
                            )}
                        </Card>

                        {hasSelectedMode && (
                        <>
                        {/* Live Chart Overview for Selected Stock — placed ABOVE Order Specification */}
                        {previewSymbol && (
                            <Card>
                                <div className="trade-card-header" style={{ marginBottom: showChartPreview ? '0.85rem' : 0, borderBottom: showChartPreview ? undefined : 'none', paddingBottom: showChartPreview ? undefined : 0 }}>
                                    <h3 className="trade-card-header__title">
                                        <LineChart size={18} color="var(--color-gold)" /> {previewSymbol} Chart Overview
                                    </h3>
                                    <button
                                        type="button"
                                        className="clients-quick-btn"
                                        onClick={() => setShowChartPreview(p => !p)}
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                    >
                                        {showChartPreview ? <><ChevronUp size={14} /> Hide Chart</> : <><ChevronDown size={14} /> Show Chart</>}
                                    </button>
                                </div>
                                {showChartPreview && (
                                    <StockChart symbol={previewSymbol} height={300} />
                                )}
                            </Card>
                        )}

                        {/* SECTION 2: Order Specification & Margin Architecture */}
                        <Card>
                            <h3 style={{ fontSize: '0.92rem', fontWeight: 700, marginBottom: '0.85rem', paddingBottom: '0.5rem', borderBottom: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                <Target size={16} color="var(--color-gold)" /> Order Specification
                            </h3>

                            <div className="form-grid">
                                {/* Stock Symbol Autocomplete */}
                                <div className="form-group stock-autocomplete-wrapper" style={{ position: 'relative' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--space-xs)' }}>
                                        <label htmlFor="stock_name" className="form-label" style={{ marginBottom: 0 }}>
                                            Stock Symbol <span className="required-mark">*</span>
                                        </label>
                                        {liveQuotePrice && (
                                            <span 
                                                className="live-quote-pill" 
                                                onClick={() => setForm(prev => ({ ...prev, entry_price: liveQuotePrice }))}
                                                title="Click to use live price as entry"
                                                style={{ cursor: 'pointer' }}
                                            >
                                                <span className="live-quote-pill__dot" />
                                                Live: ₹{liveQuotePrice}
                                            </span>
                                        )}
                                    </div>
                                    <div style={{ position: 'relative' }}>
                                        <input
                                            ref={stockInputRef}
                                            id="stock_name"
                                            type="text"
                                            value={form.stock_name}
                                            onChange={handleStockInput}
                                            onBlur={handleStockBlur}
                                            onFocus={() => stockSuggestions.length > 0 && setShowSuggestions(true)}
                                            placeholder="Search e.g. RELIANCE, TATAMOTORS..."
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
                                    {form.trade_type === 'INTRADAY' ? (
                                        <div className="leverage-pills-container">
                                            {INTRADAY_LEVERAGE_OPTS.map(l => (
                                                <button
                                                    key={l}
                                                    type="button"
                                                    className={`leverage-pill-btn ${form.leverage === String(l) ? 'active' : ''}`}
                                                    onClick={() => setForm(prev => ({ ...prev, leverage: String(l) }))}
                                                >
                                                    {l}x
                                                </button>
                                            ))}
                                            <input
                                                type="number"
                                                min="1"
                                                max="5"
                                                step="1"
                                                value={form.leverage}
                                                onChange={(e) => setForm(prev => ({ ...prev, leverage: e.target.value }))}
                                                placeholder="Custom"
                                                style={{ width: '75px', padding: '0.35rem 0.5rem', borderRadius: '8px', border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontSize: '0.82rem' }}
                                            />
                                        </div>
                                    ) : form.trade_type === 'MTF' ? (
                                        <div className="leverage-pills-container">
                                            {MTF_LEVERAGE_OPTS.map(l => (
                                                <button
                                                    key={l}
                                                    type="button"
                                                    className={`leverage-pill-btn ${form.leverage === String(l) ? 'active' : ''}`}
                                                    onClick={() => setForm(prev => ({ ...prev, leverage: String(l) }))}
                                                >
                                                    {l}x
                                                </button>
                                            ))}
                                            <input
                                                type="number"
                                                min="1"
                                                max="4"
                                                step="0.5"
                                                value={form.leverage}
                                                onChange={(e) => setForm(prev => ({ ...prev, leverage: e.target.value }))}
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
                                    value={form.entry_price}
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
                                    value={form.quantity}
                                    onChange={handleChange}
                                    placeholder="100"
                                    error={errors.quantity}
                                    required
                                />
                                <Input
                                    id="target"
                                    label={isLongTerm ? "Profit Target ₹ (Optional)" : (isShortSell ? "Profit Target ₹ (Lower Price)" : "Profit Target ₹ (Higher Price)")}
                                    type="number"
                                    step="0.05"
                                    value={form.target}
                                    onChange={handleChange}
                                    placeholder={isShortSell ? "Lower target e.g. 380.00" : "Higher target e.g. 420.00"}
                                    error={errors.target}
                                    required={!isLongTerm}
                                />
                                <Input
                                    id="stop_loss"
                                    label={isLongTerm ? "Stop Loss ₹ (Optional)" : "Stop Loss ₹ (Protective Stop)"}
                                    type="number"
                                    step="0.05"
                                    value={form.stop_loss}
                                    onChange={handleChange}
                                    placeholder={isShortSell ? "Higher stop e.g. 410.00" : "Lower stop e.g. 390.00"}
                                    error={errors.stop_loss}
                                    required={!isLongTerm}
                                />
                            </div>

                            {/* ── Finance Background Designer: Margin & Capital Architecture (Only for INTRADAY & MTF) ── */}
                            {isLeveraged && (
                                <div className="finance-breakdown-card" style={{ marginTop: '1rem' }}>
                                    <div className="finance-breakdown-card__header">
                                        <h4 className="finance-breakdown-card__title">
                                            <Scale size={16} /> Capital & Margin Architecture
                                        </h4>
                                        <span className="finance-breakdown-card__tag">
                                            {form.trade_type} • {leverage}x Buying Power
                                        </span>
                                    </div>

                                    {/* Adjusted Share Price Hero Banner */}
                                    <div className="adjusted-price-banner">
                                        <div className="adjusted-price-banner__left">
                                            <span className="adjusted-price-banner__label">
                                                Effective Margin Price / Share
                                            </span>
                                            <span className="adjusted-price-banner__sub">
                                                Stock CMP is ₹{entryPrice > 0 ? entryPrice.toFixed(2) : '0.00'}. With {leverage}x leverage, effective capital is ₹${adjustedSharePrice.toFixed(2)} per share!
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
                                            <div className="finance-metric-cell__sub">Margin requirement</div>
                                        </div>

                                        <div className="finance-metric-cell" style={{ borderLeft: '3px solid #38bdf8' }}>
                                            <div className="finance-metric-cell__label">Broker Funding</div>
                                            <div className="finance-metric-cell__val" style={{ color: '#38bdf8' }}>
                                                ₹{brokerFunding.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                            </div>
                                            <div className="finance-metric-cell__sub">Funded via {form.trade_type}</div>
                                        </div>

                                        <div className="finance-metric-cell" style={{ borderLeft: '3px solid #10b981' }}>
                                            <div className="finance-metric-cell__label">Account Allocation</div>
                                            <div className="finance-metric-cell__val" style={{ color: '#34d399', fontSize: '0.88rem' }}>
                                                {form.client_ids.length} Account(s) Selected
                                            </div>
                                            <div className="finance-metric-cell__sub">
                                                {form.client_ids.length > 0
                                                    ? `₹${(marginRequired / form.client_ids.length).toLocaleString('en-IN', { maximumFractionDigits: 0 })} / account`
                                                    : 'Select accounts below'}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </Card>

                        {/* SECTION 3: Account Allocation */}
                        <Card>
                            <div className="trade-card-header">
                                <h3 className="trade-card-header__title">
                                    <Shield size={18} color="var(--color-gold)" /> Select Demat Account <span className="required-mark">*</span>
                                </h3>
                                <div className="clients-quick-actions">
                                    <button
                                        type="button"
                                        className="clients-quick-btn"
                                        onClick={() => {
                                            setForm(prev => ({ ...prev, client_ids: availableClients.map(c => c.client_id) }));
                                            if (errors.client_ids) setErrors(prev => ({ ...prev, client_ids: '' }));
                                        }}
                                    >
                                        Select All ({availableClients.length})
                                    </button>
                                    {form.client_ids.length > 0 && (
                                        <button
                                            type="button"
                                            className="clients-quick-btn"
                                            onClick={() => setForm(prev => ({ ...prev, client_ids: [] }))}
                                        >
                                            Clear
                                        </button>
                                    )}
                                </div>
                            </div>

                            <p style={{ margin: '0 0 0.75rem 0', fontSize: '0.8rem', color: 'var(--color-text-dim)', lineHeight: 1.5 }}>
                                Choose which Demat account took this trade or investment (for example: your own Zerodha account or your Mom&apos;s Groww account). This helps track exact capital per account.
                            </p>

                            <div className="clients-selection-bar">
                                <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                                    Selected: <strong style={{ color: form.client_ids.length > 0 ? 'var(--color-gold)' : 'var(--color-text-muted)' }}>{form.client_ids.length}</strong> of {availableClients.length} accounts
                                </span>
                            </div>

                            {availableClients.length === 0 ? (
                                <div style={{
                                    padding: '1rem 1.15rem',
                                    background: 'rgba(212, 175, 55, 0.08)',
                                    border: '1px solid rgba(212, 175, 55, 0.45)',
                                    borderRadius: '10px',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.75rem'
                                }}>
                                    <div style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--color-gold)' }}>
                                        Add an Account First in &ldquo;Your Accounts&rdquo;
                                    </div>
                                    <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--color-text-muted)', lineHeight: 1.55 }}>
                                        Before opening a real trade or adding a Portfolio stock, please add at least one Demat account &amp; capital (e.g., your own Zerodha account or your Mom&apos;s account). Want to practice without adding an account? Use <strong>Paper Trading</strong>!
                                    </p>
                                    <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                                        <button
                                            type="button"
                                            className="clients-quick-btn"
                                            style={{ background: 'var(--color-gold)', color: '#0b0e14', fontWeight: 700, borderColor: 'var(--color-gold)' }}
                                            onClick={() => navigate('/clients')}
                                        >
                                            + Add Demat Account →
                                        </button>
                                        <button
                                            type="button"
                                            className="clients-quick-btn"
                                            onClick={() => navigate('/paper-trade')}
                                        >
                                            Try Paper Trading →
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <div className="clients-chip-grid">
                                    {availableClients.map(c => {
                                        const isSelected = form.client_ids.includes(c.client_id);
                                        return (
                                            <button
                                                key={c.client_id}
                                                type="button"
                                                onClick={() => {
                                                    setForm(prev => {
                                                        const newIds = isSelected 
                                                            ? prev.client_ids.filter(id => id !== c.client_id)
                                                            : [...prev.client_ids, c.client_id];
                                                        return { ...prev, client_ids: newIds };
                                                    });
                                                    if (errors.client_ids) setErrors(prev => ({ ...prev, client_ids: '' }));
                                                }}
                                                className={`client-chip ${isSelected ? 'client-chip--selected' : ''}`}
                                            >
                                                {isSelected && <Check size={14} style={{ flexShrink: 0 }} />}
                                                <span>{c.name}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                            {errors.client_ids && (
                                <p className="form-error" style={{ marginTop: 'var(--space-sm)' }}>
                                    {errors.client_ids}
                                </p>
                            )}
                        </Card>

                        {/* SECTION 4: Strategy & Psychology */}
                        <Card>
                            <div className="trade-card-header">
                                <h3 className="trade-card-header__title">
                                    <Sparkles size={18} color="var(--color-primary)" /> Strategy & Psychology
                                </h3>
                                <span className="trade-card-header__subtitle">
                                    Only Entry Notes required *
                                </span>
                            </div>

                            {/* Strategy Pills (OPTIONAL & DYNAMIC) */}
                            <div className="form-group">
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--space-xs)' }}>
                                    <label className="form-label" style={{ marginBottom: 0 }}>
                                        Strategy / Setup <span className="optional-badge">Optional</span> <span style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)' }}>(Click to select, add or remove)</span>
                                    </label>
                                    {form.strategy && (
                                        <button
                                            type="button"
                                            onClick={() => setForm(prev => ({ ...prev, strategy: '' }))}
                                            style={{
                                                background: 'none',
                                                border: 'none',
                                                color: 'var(--color-text-muted)',
                                                fontSize: '0.75rem',
                                                cursor: 'pointer'
                                            }}
                                        >
                                            Clear selection
                                        </button>
                                    )}
                                </div>
                                <div className="strategy-pills-grid" style={{ alignItems: 'center' }}>
                                    {strategies.map(s => {
                                        const isSelected = form.strategy === s;
                                        return (
                                            <div
                                                key={s}
                                                className={`strategy-pill ${isSelected ? 'strategy-pill--selected' : ''}`}
                                                onClick={() => setForm(prev => ({ ...prev, strategy: isSelected ? '' : s }))}
                                                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer' }}
                                            >
                                                <span>{s.replace(/_/g, ' ')}</span>
                                                <button
                                                    type="button"
                                                    onClick={(e) => handleRemoveStrategy(e, s)}
                                                    title="Remove setup"
                                                    style={{
                                                        background: 'none',
                                                        border: 'none',
                                                        padding: 0,
                                                        cursor: 'pointer',
                                                        color: 'inherit',
                                                        opacity: 0.65,
                                                        fontSize: '0.9rem',
                                                        lineHeight: 1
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
                                                placeholder="New strategy..."
                                                style={{
                                                    padding: '0.3rem 0.6rem',
                                                    borderRadius: '6px',
                                                    border: '1px solid var(--color-primary)',
                                                    background: 'var(--color-surface)',
                                                    color: 'var(--color-text)',
                                                    fontSize: '0.8rem',
                                                    width: '130px'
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

                            {/* Conviction Slider (hidden for LONG TERM Portfolio positions) */}
                            {!isLongTerm && (
                            <div className="conviction-slider-container" style={{ marginTop: 'var(--space-md)' }}>
                                <div className="conviction-header">
                                    <label htmlFor="conviction_level" className="form-label" style={{ marginBottom: 0 }}>
                                        Conviction Level <span className="optional-badge">Optional</span>
                                    </label>
                                    <span className="conviction-badge">
                                        {form.conviction_level}/10 — {+form.conviction_level >= 8 ? 'High Conviction' : +form.conviction_level >= 5 ? 'Moderate' : 'Speculative'}
                                    </span>
                                </div>
                                <input
                                    id="conviction_level"
                                    type="range"
                                    min="1"
                                    max="10"
                                    step="1"
                                    value={form.conviction_level}
                                    onChange={handleChange}
                                    style={{ width: '100%', accentColor: 'var(--color-primary)', cursor: 'pointer', marginTop: '6px' }}
                                />
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: 'var(--color-text-muted)', marginTop: '4px' }}>
                                    <span>1 — Low Conviction</span>
                                    <span>5 — Standard</span>
                                    <span>10 — Maximum Conviction</span>
                                </div>
                            </div>
                            )}

                            {/* Market Mood (hidden for LONG TERM Portfolio positions) */}
                            {!isLongTerm && (
                            <div className="form-group" style={{ marginTop: 'var(--space-md)' }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--space-xs)' }}>
                                    <label className="form-label" style={{ marginBottom: 0 }}>
                                        Entry Nifty Mood <span className="optional-badge">Optional</span>
                                    </label>
                                    {form.entry_nifty_mood && (
                                        <button
                                            type="button"
                                            onClick={() => setForm(prev => ({ ...prev, entry_nifty_mood: '' }))}
                                            style={{
                                                background: 'none',
                                                border: 'none',
                                                color: 'var(--color-text-muted)',
                                                fontSize: '0.75rem',
                                                cursor: 'pointer'
                                            }}
                                        >
                                            Clear
                                        </button>
                                    )}
                                </div>
                                <div className="strategy-pills-grid">
                                    {NIFTY_MOODS.map(m => {
                                        const isSelected = form.entry_nifty_mood === m;
                                        return (
                                            <button
                                                key={m}
                                                type="button"
                                                className={`mood-pill ${isSelected ? 'mood-pill--selected' : ''}`}
                                                onClick={() => setForm(prev => ({ ...prev, entry_nifty_mood: isSelected ? '' : m }))}
                                            >
                                                {m}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                            )}

                            {/* Execution Date */}
                            <div className="form-grid" style={{ marginTop: 'var(--space-md)' }}>
                                <Input
                                    id="trade_date"
                                    label="Execution Date"
                                    type="date"
                                    min="2000-01-01"
                                    max="2099-12-31"
                                    value={form.trade_date}
                                    onChange={handleChange}
                                    required
                                    error={errors.trade_date}
                                />
                            </div>

                            {/* Entry Notes (MANDATORY *) */}
                            <div className="form-group" style={{ marginTop: 'var(--space-md)' }}>
                                <label htmlFor="entry_notes" className="form-label">
                                    Entry Notes & Thesis <span className="required-mark">*</span>
                                </label>
                                <textarea
                                    id="entry_notes"
                                    className={`form-input ${errors.entry_notes ? 'form-input--error' : ''}`}
                                    value={form.entry_notes}
                                    onChange={(e) => {
                                        handleChange(e);
                                        if (errors.entry_notes) setErrors(prev => ({ ...prev, entry_notes: '' }));
                                    }}
                                    placeholder="Enter your trade thesis, rationale, technical setup, or fundamental catalyst..."
                                    rows={3}
                                />
                                {errors.entry_notes && (
                                    <p className="form-error">{errors.entry_notes}</p>
                                )}
                            </div>
                        </Card>
                        </>
                        )}
                    </div>

                    {/* ── Right Column: Order Preview Ticket ───────────────── */}
                    {hasSelectedMode && (
                    <div className="trade-ticket">
                        <div className="ticket-card">
                            <div className={`ticket-header-banner ${form.mode === 'BUY' ? 'ticket-header-banner--buy' : 'ticket-header-banner--sell'}`}>
                                <span>{form.mode === 'BUY' ? 'BUY TICKET' : 'SHORT SELL TICKET'}</span>
                                <span>{form.trade_type} {isLeveraged ? `(${leverage}x)` : ''}</span>
                            </div>

                            <div className="ticket-body">
                                <div className="ticket-symbol-display">
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.6rem', marginBottom: '0.25rem' }}>
                                        {form.stock_name && <StockLogo symbol={form.stock_name} size={32} />}
                                        <h4 className="ticket-symbol-text" style={{ margin: 0 }}>
                                            {form.stock_name ? form.stock_name.toUpperCase() : 'NO SYMBOL'}
                                        </h4>
                                    </div>
                                    <div className="ticket-symbol-sub">
                                        {form.trade_date || 'Date not set'} • {form.client_ids.length} Account(s)
                                    </div>
                                </div>

                                <div className="ticket-stats-grid">
                                    <div className="ticket-stat-box">
                                        <div className="ticket-stat-label">Entry Price</div>
                                        <div className="ticket-stat-value">
                                            {entryPrice ? `₹${entryPrice.toLocaleString('en-IN')}` : '—'}
                                        </div>
                                    </div>

                                    <div className="ticket-stat-box">
                                        <div className="ticket-stat-label">Quantity</div>
                                        <div className="ticket-stat-value">
                                            {qty ? qty.toLocaleString('en-IN') : '—'}
                                        </div>
                                    </div>

                                    <div className="ticket-stat-box">
                                        <div className="ticket-stat-label">Target</div>
                                        <div className="ticket-stat-value" style={{ color: 'var(--color-success)' }}>
                                            {target ? `₹${target.toLocaleString('en-IN')}` : '—'}
                                        </div>
                                    </div>

                                    <div className="ticket-stat-box">
                                        <div className="ticket-stat-label">Stop Loss</div>
                                        <div className="ticket-stat-value" style={{ color: 'var(--color-danger)' }}>
                                            {stopLoss ? `₹${stopLoss.toLocaleString('en-IN')}` : '—'}
                                        </div>
                                    </div>
                                </div>

                                <div style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.45rem',
                                    padding: '10px 12px',
                                    borderRadius: 'var(--radius-sm)',
                                    background: 'var(--color-surface-alt)',
                                    border: '1px solid var(--color-border)',
                                    fontSize: '0.82rem'
                                }}>
                                    {isLeveraged && (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <span style={{ color: 'var(--color-text-muted)' }}>Effective Price / Share:</span>
                                            <strong style={{ color: '#ffd700' }}>
                                                ₹{adjustedSharePrice.toFixed(2)}
                                            </strong>
                                        </div>
                                    )}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: isLeveraged ? '1px solid rgba(255,255,255,0.06)' : undefined, paddingTop: isLeveraged ? '0.35rem' : undefined }}>
                                        <span style={{ color: 'var(--color-text-muted)' }}>
                                            {isLeveraged ? 'Total Position Value:' : 'Total Capital Required:'}
                                        </span>
                                        <strong style={{ color: isLeveraged ? 'var(--color-text)' : '#ffd700', fontSize: isLeveraged ? undefined : '0.92rem' }}>
                                            ₹{totalExposure.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                        </strong>
                                    </div>
                                    {isLeveraged ? (
                                        <>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                <span style={{ color: '#ffd700', fontWeight: 600 }}>Your Required Margin:</span>
                                                <strong style={{ color: '#ffd700', fontSize: '0.92rem' }}>
                                                    ₹{marginRequired.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                </strong>
                                            </div>
                                            {brokerFunding > 0 && (
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                    <span style={{ color: '#38bdf8' }}>Broker Funded:</span>
                                                    <span style={{ color: '#38bdf8', fontWeight: 600 }}>
                                                        ₹{brokerFunding.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                                                    </span>
                                                </div>
                                            )}
                                        </>
                                    ) : (
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <span style={{ color: 'var(--color-text-dim)' }}>Execution Mode:</span>
                                            <span style={{ color: 'var(--color-text)' }}>100% Cash Delivery</span>
                                        </div>
                                    )}
                                </div>

                                {(maxProfitVal > 0 || maxLossVal > 0) && (
                                    <div className="ticket-pnl-summary">
                                        <div className="ticket-pnl-item">
                                            <div style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)' }}>Max Profit</div>
                                            <div style={{ fontWeight: 700, color: 'var(--color-success)', fontSize: '0.92rem' }}>
                                                +₹{maxProfitVal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                            </div>
                                            {leveragedProfitRoiPct && (
                                                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--color-success)' }}>
                                                    +{leveragedProfitRoiPct}% on margin
                                                </div>
                                            )}
                                        </div>
                                        <div className="ticket-pnl-item">
                                            <div style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)' }}>Max Risk</div>
                                            <div style={{ fontWeight: 700, color: 'var(--color-danger)', fontSize: '0.92rem' }}>
                                                -₹{maxLossVal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                            </div>
                                            {leveragedLossRoiPct && (
                                                <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--color-danger)' }}>
                                                    -{leveragedLossRoiPct}% on margin
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {rr && (
                                    <div className="ticket-rr-meter">
                                        <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>Risk : Reward</div>
                                        <div style={{ fontWeight: 800, fontSize: '1.05rem', color: +rr >= 2 ? 'var(--color-success)' : 'var(--color-primary)' }}>
                                            1 : {rr}
                                        </div>
                                    </div>
                                )}

                                {!isLongTerm && (
                                <div>
                                    <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                                        <span>Conviction Rating:</span>
                                        <strong style={{ color: 'var(--color-primary)' }}>{form.conviction_level}/10</strong>
                                    </div>
                                    <div style={{ height: 6, borderRadius: 3, background: 'var(--color-border)', overflow: 'hidden' }}>
                                        <div style={{ height: '100%', width: `${(Number(form.conviction_level) / 10) * 100}%`, background: 'var(--color-primary)', borderRadius: 3, transition: 'width 0.3s ease' }} />
                                    </div>
                                </div>
                                )}

                                <div className="ticket-actions">
                                    <Button
                                        type="submit"
                                        variant="primary"
                                        disabled={submitting}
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
                                        {submitting ? (
                                            <>Opening Trade…</>
                                        ) : isShortSell ? (
                                            <><Rocket size={16} style={{ marginRight: '6px' }} /> Execute INTRADAY Short Sell</>
                                        ) : (
                                            <><Rocket size={16} style={{ marginRight: '6px' }} /> Execute {form.trade_type} Trade</>
                                        )}
                                    </Button>

                                    <Button
                                        type="button"
                                        variant="secondary"
                                        onClick={() => navigate(backDestination)}
                                        disabled={submitting}
                                        style={{ width: '100%' }}
                                    >
                                        Cancel
                                    </Button>
                                </div>
                            </div>
                        </div>
                    </div>
                    )}
                </div>
            </form>
        </div>
    );
}
