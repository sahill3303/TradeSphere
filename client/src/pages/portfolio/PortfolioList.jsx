import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import api from '../../api/axios';
import { fetchBatchPricesCached, startMarketAwarePolling, normalizeClientSymbol } from '../../utils/priceClient';
import {
    PieChart, Shield, TrendingUp, TrendingDown, Plus, LayoutGrid, Table as TableIcon,
    Search, Calendar, ArrowUpRight, ArrowDownRight, MoreVertical, Eye,
    Trash2, Tag, Check, RefreshCw, Layers, Award, Sparkles, AlertCircle, X, Pencil, ScrollText, Split, Loader2, Download
} from 'lucide-react';
import { useConfirm } from '../../context/ConfirmContext';
import { downloadPortfolioWorkbook } from '../../utils/tradeReports';
import { KpiSkeleton, CardSkeleton, TableSkeleton, ChartSkeleton } from '../../components/common/Skeleton';
import CorporateActionModal from '../../components/common/CorporateActionModal';
import { detectPotentialSplit } from '../../utils/corporateAction';
import AccountRequiredModal from '../../components/common/AccountRequiredModal';
import StockLogo from '../../components/common/StockLogo';
import './PortfolioList.css';
import '../trades/TradesList.css';
import '../trades/PaperTrade.css';

function normalizeType(mode) {
    if (!mode) return '';
    const m = String(mode).trim().toUpperCase().replace(/[\s_-]+/g, '');
    if (m === 'LONGTERM') return 'LONG TERM';
    return m;
}

function isInvestment(trade) {
    if (!trade) return false;
    if (trade.holding_type === 'INVESTMENT') return true;
    const normMode = normalizeType(trade.mode);
    const normType = normalizeType(trade.trade_type);
    return normMode === 'LONG TERM' || normMode === 'INVESTMENT' || normType === 'LONG TERM' || normType === 'INVESTMENT';
}

function formatCurrency(val) {
    if (val === undefined || val === null || isNaN(val)) return '₹0';
    return `₹${Number(val).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function fmtDate(val) {
    if (!val) return '—';
    const s = val instanceof Date ? val.toISOString() : String(val);
    const m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
}

function daysBetween(d1, d2 = new Date()) {
    if (!d1) return 0;
    const start = new Date(d1);
    const end = new Date(d2);
    const diffTime = Math.abs(end - start);
    return Math.floor(diffTime / (1000 * 60 * 60 * 24));
}

const ALLOCATION_COLORS = [
    '#d4af37', '#38bdf8', '#34d399', '#a78bfa', '#f59e0b',
    '#ec4899', '#10b981', '#6366f1', '#14b8a6', '#f43f5e'
];

// ── Timeframe Definitions for Real Historical Benchmark ────────────────────────
const TIMEFRAMES = [
    { key: '1W', label: '1W', months: 0, days: 7 },
    { key: '1M', label: '1M', months: 1, days: 30 },
    { key: '3M', label: '3M', months: 3, days: 90 },
    { key: '6M', label: '6M', months: 6, days: 180 },
    { key: '1Y', label: '1Y', months: 12, days: 365 },
    { key: 'ALL', label: 'ALL', months: null, days: null },
];

function getCutoffDateStr(tf, earliestHoldingDate) {
    if (tf.key === 'ALL' && earliestHoldingDate) {
        return earliestHoldingDate;
    }
    const d = new Date();
    if (tf.months) {
        d.setMonth(d.getMonth() - tf.months);
    } else if (tf.days) {
        d.setDate(d.getDate() - tf.days);
    } else {
        d.setFullYear(d.getFullYear() - 1);
    }
    return d.toISOString().slice(0, 10);
}

function getCloseOnOrBefore(candles, targetDate) {
    if (!candles || candles.length === 0) return null;
    let found = null;
    for (let i = 0; i < candles.length; i++) {
        if (candles[i].time <= targetDate) {
            found = candles[i].close;
        } else {
            break;
        }
    }
    return found !== null ? found : candles[0].close;
}

export default function PortfolioList() {
    const navigate = useNavigate();
    const confirmAction = useConfirm();

    // Data State
    const [trades, setTrades] = useState([]);
    const [tradeLists, setTradeLists] = useState([]);
    const [loading, setLoading] = useState(true);
    const [prices, setPrices] = useState({});
    const [priceDetails, setPriceDetails] = useState({});
    const [pricesLoading, setPricesLoading] = useState(false);
    const [niftyQuote, setNiftyQuote] = useState({ price: 0, change: 0, percentChange: 0 });
    const [benchmarkCandles1D, setBenchmarkCandles1D] = useState({});
    const [benchmarkCandles1W, setBenchmarkCandles1W] = useState({});
    const [benchmarkLoading, setBenchmarkLoading] = useState(false);

    // UI View State
    const [activeTab, setActiveTab] = useState('ACTIVE'); // 'ACTIVE' | 'EXITED'
    const [viewMode, setViewMode] = useState('cards'); // 'cards' | 'table'
    const [selectedListId, setSelectedListId] = useState(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedTimeframe, setSelectedTimeframe] = useState('3M');
    const [sortConfig, setSortConfig] = useState({ key: 'valuation', direction: 'desc' });

    // Modals
    const [openMenuTradeId, setOpenMenuTradeId] = useState(null);
    const [viewTradeModal, setViewTradeModal] = useState(null);
    const [corporateActionModal, setCorporateActionModal] = useState(null);
    const [exitModalTrade, setExitModalTrade] = useState(null);
    const [exitForm, setExitForm] = useState({ exit_price: '', exit_date: new Date().toISOString().split('T')[0], exit_reason: 'Target Reached', exit_notes: '', quantity: '' });
    const [exitingTrade, setExitingTrade] = useState(false);
    const [exitError, setExitError] = useState('');
    const [selectedTradeIds, setSelectedTradeIds] = useState(new Set());
    const [showAddToListModal, setShowAddToListModal] = useState(false);
    const [showCreateListModal, setShowCreateListModal] = useState(false);
    const [newListName, setNewListName] = useState('');
    const [newListDesc, setNewListDesc] = useState('');
    const [newListColor, setNewListColor] = useState('#d4af37');

    // Modal Holding / Trade Notes state
    const [modalTradeNotes, setModalTradeNotes] = useState([]);
    const [loadingModalNotes, setLoadingModalNotes] = useState(false);
    const [newModalNoteText, setNewModalNoteText] = useState('');
    const [addingModalNote, setAddingModalNote] = useState(false);
    const [modalNoteError, setModalNoteError] = useState('');
    const [hasActiveAccount, setHasActiveAccount] = useState(null);
    const [checkingAccount, setCheckingAccount] = useState(false);
    const [showAccountRequiredModal, setShowAccountRequiredModal] = useState(false);

    // Fetch notes whenever viewTradeModal opens
    const viewModalTradeId = viewTradeModal?.trade_id;
    useEffect(() => {
        if (!viewModalTradeId) {
            setModalTradeNotes([]);
            setNewModalNoteText('');
            setModalNoteError('');
            return;
        }
        setLoadingModalNotes(true);
        setModalNoteError('');
        api.get(`/trades/${viewModalTradeId}`)
            .then(({ data }) => {
                if (data?.notes) {
                    setModalTradeNotes(data.notes);
                }
                if (data?.clients) {
                    setViewTradeModal(prev => {
                        if (!prev) return null;
                        return (!prev.clients || prev.clients.length === 0)
                            ? { ...prev, clients: data.clients }
                            : prev;
                    });
                }
            })
            .catch(err => {
                console.error('Failed to load portfolio trade notes:', err);
            })
            .finally(() => {
                setLoadingModalNotes(false);
            });
    }, [viewModalTradeId]);

    const handleAddModalNote = async (e) => {
        e.preventDefault();
        if (!newModalNoteText.trim() || !viewTradeModal) return;
        setAddingModalNote(true);
        setModalNoteError('');
        try {
            await api.post(`/trades/${viewTradeModal.trade_id}/notes`, {
                note_text: newModalNoteText.trim()
            });
            const newNote = {
                note_id: Date.now(),
                trade_id: viewTradeModal.trade_id,
                note_text: newModalNoteText.trim(),
                created_at: new Date().toISOString()
            };
            setModalTradeNotes(prev => [...prev, newNote]);
            setNewModalNoteText('');
        } catch (err) {
            setModalNoteError(err.response?.data?.message || 'Failed to add note.');
        } finally {
            setAddingModalNote(false);
        }
    };

    const modalMetrics = useMemo(() => {
        if (!viewTradeModal) return { invested: 0, curPrice: 0, curVal: 0, pnl: 0, pnlPct: 0 };
        const entry = Number(viewTradeModal.entry_price || 0);
        const qty = Number(viewTradeModal.quantity || 0);
        const invested = entry * qty;
        const rawCmp = prices[viewTradeModal.stock_name];
        const cmpVal = rawCmp ? parseFloat(String(rawCmp).replace(/,/g, '')) : null;
        const curPrice = viewTradeModal.status === 'CLOSED'
            ? Number(viewTradeModal.exit_price || 0)
            : ((cmpVal !== null && !isNaN(cmpVal)) ? cmpVal : entry);
        const curVal = curPrice * qty;
        const pnl = curVal - invested;
        const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
        return { invested, curPrice, curVal, pnl, pnlPct };
    }, [viewTradeModal, prices]);

    // Chart Interactive Crosshair State
    const [hoveredPoint, setHoveredPoint] = useState(null);
    const chartContainerRef = useRef(null);

    // Fetch Trades
    const fetchTrades = useCallback(async () => {
        try {
            setLoading(true);
            const { data } = await api.get('/trades?limit=500');
            setTrades(data.trades || []);
        } catch (err) {
            console.error('Failed to load portfolio holdings:', err);
        } finally {
            setLoading(false);
        }
    }, []);

    // Fetch Trade Lists (Tags) — scoped to PORTFOLIO
    const fetchTradeLists = useCallback(async () => {
        try {
            const { data } = await api.get('/trades/lists?type=PORTFOLIO');
            if (data.success) {
                setTradeLists(data.lists || []);
            }
        } catch (err) {
            console.error('Failed to load portfolio trade lists:', err);
        }
    }, []);

    useEffect(() => {
        fetchTrades();
        fetchTradeLists();
        api.get('/clients')
            .then(res => {
                const active = (res.data?.data || []).filter(c => c.status === 'ACTIVE');
                setHasActiveAccount(active.length > 0);
            })
            .catch(() => setHasActiveAccount(true));
    }, [fetchTrades, fetchTradeLists]);

    const handleOpenPositionAction = async () => {
        if (hasActiveAccount === false) {
            setShowAccountRequiredModal(true);
            return;
        }
        if (hasActiveAccount === null) {
            setCheckingAccount(true);
            try {
                const res = await api.get('/clients');
                const active = (res.data?.data || []).filter(c => c.status === 'ACTIVE');
                setHasActiveAccount(active.length > 0);
                if (active.length === 0) {
                    setShowAccountRequiredModal(true);
                    return;
                }
            } catch {
                /* fallback: continue even if client check fails */
            } finally {
                setCheckingAccount(false);
            }
        }
        navigate('/trades/open?type=LONG+TERM&from=portfolio');
    };

    // Close 3-dots menus when clicking anywhere
    useEffect(() => {
        const handleClickOutside = () => setOpenMenuTradeId(null);
        document.addEventListener('click', handleClickOutside);
        return () => document.removeEventListener('click', handleClickOutside);
    }, []);

    // Filter down to Long Term / Investment Trades
    const investmentTrades = useMemo(() => {
        return trades.filter(t => isInvestment(t));
    }, [trades]);

    const portfolioSymbolKey = useMemo(() => {
        const activeHoldings = investmentTrades.filter(t => t.status === 'OPEN');
        const syms = [...new Set(activeHoldings.map(t => t.stock_name).filter(Boolean))];
        return ['NIFTY 50', ...syms].sort().join(',');
    }, [investmentTrades]);

    // Fetch Live Quotes for All Active Long-Term Stocks + NIFTY 50 (market-hours & visibility aware)
    useEffect(() => {
        const symbolsList = portfolioSymbolKey.split(',').filter(Boolean);

        const fetchQuotes = async () => {
            setPricesLoading(true);
            try {
                const rawMap = await fetchBatchPricesCached(symbolsList);
                if (rawMap) {
                    const priceMap = {};
                    const detailsMap = {};
                    for (const [k, v] of Object.entries(rawMap)) {
                        if (typeof v === 'object' && v !== null) {
                            priceMap[k] = Number(v.price);
                            detailsMap[k] = v;
                        } else {
                            priceMap[k] = Number(v);
                            detailsMap[k] = { price: Number(v) };
                        }
                    }
                    setPrices(priceMap);
                    setPriceDetails(detailsMap);

                    if (detailsMap['NIFTY 50']) {
                        setNiftyQuote({
                            price: Number(detailsMap['NIFTY 50'].price || 24350),
                            change: Number(detailsMap['NIFTY 50'].change || 85),
                            percentChange: Number(detailsMap['NIFTY 50'].percentChange || 0.35)
                        });
                    }
                }
            } catch (err) {
                console.error('Failed to fetch portfolio quotes:', err);
            } finally {
                setPricesLoading(false);
            }
        };

        return startMarketAwarePolling(fetchQuotes, 60000);
    }, [portfolioSymbolKey]);

    // Fetch REAL historical candles for NIFTY 50 & active portfolio holdings
    useEffect(() => {
        const useWeekly = selectedTimeframe === 'ALL';
        const rangeKey = useWeekly ? '1W' : '1D';
        const currentStore = useWeekly ? benchmarkCandles1W : benchmarkCandles1D;
        const setStore = useWeekly ? setBenchmarkCandles1W : setBenchmarkCandles1D;

        const symsToFetch = portfolioSymbolKey
            .split(',')
            .map(s => (s === 'NIFTY 50' ? 'NIFTY_50' : normalizeClientSymbol(s)))
            .filter(s => s && !currentStore[s]);

        if (symsToFetch.length === 0) return;

        let cancelled = false;
        setBenchmarkLoading(true);

        Promise.allSettled(
            symsToFetch.map(async (sym) => {
                const { data } = await api.get(`/screener/chart/${encodeURIComponent(sym)}?range=${rangeKey}`);
                return { sym, candles: data?.success && data?.data?.candles ? data.data.candles : [] };
            })
        ).then((results) => {
            if (cancelled) return;
            const nextEntries = {};
            results.forEach(r => {
                if (r.status === 'fulfilled' && r.value.candles.length > 0) {
                    nextEntries[r.value.sym] = r.value.candles;
                }
            });
            if (Object.keys(nextEntries).length > 0) {
                setStore(prev => ({ ...prev, ...nextEntries }));
            }
        }).finally(() => {
            if (!cancelled) setBenchmarkLoading(false);
        });

        return () => { cancelled = true; };
    }, [portfolioSymbolKey, selectedTimeframe, benchmarkCandles1D, benchmarkCandles1W]);

    // Scoped Holdings by Tab, List, and Search
    const scopedHoldings = useMemo(() => {
        let base = investmentTrades;
        if (activeTab === 'ACTIVE') {
            base = base.filter(t => t.status === 'OPEN');
        } else {
            base = base.filter(t => t.status === 'CLOSED');
        }

        if (selectedListId) {
            const listObj = tradeLists.find(l => l.list_id === selectedListId);
            const taggedIds = new Set(listObj?.trade_ids || []);
            base = base.filter(t => t.lists?.some(l => l.list_id === selectedListId) || taggedIds.has(t.trade_id));
        }

        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase().trim();
            base = base.filter(t => (t.stock_name || '').toLowerCase().includes(q) || (t.strategy || '').toLowerCase().includes(q));
        }

        return base;
    }, [investmentTrades, activeTab, selectedListId, searchQuery, tradeLists]);

    // Investment Metrics Calculation
    const portfolioMetrics = useMemo(() => {
        const activeHoldings = investmentTrades.filter(t => t.status === 'OPEN');
        const closedHoldings = investmentTrades.filter(t => t.status === 'CLOSED');

        let totalInvested = 0;
        let totalValuation = 0;
        let daysPnl = 0;

        activeHoldings.forEach(t => {
            const qty = Number(t.quantity || 0);
            const entry = Number(t.entry_price || 0);
            const rawCmp = prices[t.stock_name];
            const cmpVal = rawCmp ? parseFloat(String(rawCmp).replace(/,/g, '')) : null;
            const cmp = (cmpVal !== null && !isNaN(cmpVal)) ? cmpVal : entry;

            const cost = entry * qty;
            const curVal = cmp * qty;

            totalInvested += cost;
            totalValuation += curVal;

            const detail = priceDetails[t.stock_name];
            const pctChg = detail ? Number(detail.percentChange || 0) : 0;
            daysPnl += (curVal * pctChg) / 100;
        });

        const unrealizedPnl = totalValuation - totalInvested;
        const unrealizedPnlPct = totalInvested > 0 ? (unrealizedPnl / totalInvested) * 100 : 0;
        const daysPnlPct = totalValuation > 0 ? (daysPnl / totalValuation) * 100 : 0;

        let totalRealizedPnl = 0;
        closedHoldings.forEach(t => {
            totalRealizedPnl += Number(t.total_pnl || 0);
        });

        const hasActiveHoldings = activeHoldings.length > 0 && totalInvested > 0;
        const totalNetWealth = unrealizedPnl + totalRealizedPnl;

        return {
            totalInvested,
            totalValuation,
            unrealizedPnl,
            unrealizedPnlPct,
            totalRealizedPnl,
            totalNetWealth,
            daysPnl,
            daysPnlPct,
            activeCount: activeHoldings.length,
            closedCount: closedHoldings.length,
            hasActiveHoldings,
        };
    }, [investmentTrades, prices, priceDetails]);

    // Asset Allocation Breakdown (Top Holdings by Value)
    const allocationData = useMemo(() => {
        const activeHoldings = investmentTrades.filter(t => t.status === 'OPEN');
        if (activeHoldings.length === 0 || portfolioMetrics.totalValuation === 0) return [];

        const holdingValues = activeHoldings.map(t => {
            const qty = Number(t.quantity || 0);
            const entry = Number(t.entry_price || 0);
            const rawCmp = prices[t.stock_name];
            const cmpVal = rawCmp ? parseFloat(String(rawCmp).replace(/,/g, '')) : null;
            const cmp = (cmpVal !== null && !isNaN(cmpVal)) ? cmpVal : entry;
            const value = cmp * qty;
            return {
                symbol: t.stock_name,
                value,
                weight: (value / portfolioMetrics.totalValuation) * 100
            };
        });

        holdingValues.sort((a, b) => b.value - a.value);

        // Group into top 5 and 'Others'
        const top5 = holdingValues.slice(0, 5);
        const others = holdingValues.slice(5);
        const result = [...top5];

        if (others.length > 0) {
            const othersVal = others.reduce((acc, curr) => acc + curr.value, 0);
            result.push({
                symbol: 'Others',
                value: othersVal,
                weight: (othersVal / portfolioMetrics.totalValuation) * 100
            });
        }

        return result.map((item, idx) => ({
            ...item,
            color: ALLOCATION_COLORS[idx % ALLOCATION_COLORS.length]
        }));
    }, [investmentTrades, prices, portfolioMetrics.totalValuation]);

    // ── Generate Real NIFTY 50 vs My Portfolio Curve Data from Historical Market Candles ──
    const { chartData, benchmarkStats } = useMemo(() => {
        const tf = TIMEFRAMES.find(item => item.key === selectedTimeframe) || TIMEFRAMES[1];
        const activeHoldings = investmentTrades.filter(t => t.status === 'OPEN');
        const store = selectedTimeframe === 'ALL' ? benchmarkCandles1W : benchmarkCandles1D;
        const niftyCandles = store['NIFTY_50'] || [];

        const holdingDates = activeHoldings
            .map(h => String(h.trade_date || h.created_at || '').slice(0, 10))
            .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d))
            .sort();
        const earliestHoldingDate = holdingDates[0] || null;
        const cutoffStr = getCutoffDateStr(tf, earliestHoldingDate);

        if (niftyCandles.length === 0) {
            return {
                chartData: [],
                benchmarkStats: { niftyReturn: null, portfolioReturn: null, alpha: null }
            };
        }

        const niftyBase = getCloseOnOrBefore(niftyCandles, cutoffStr);
        let timeline = niftyCandles.filter(c => c.time >= cutoffStr);
        if (timeline.length === 0) {
            timeline = niftyCandles.slice(-Math.min(10, niftyCandles.length));
        }

        // Downsample smoothly to max ~45 points while keeping exact first and last points
        if (timeline.length > 45) {
            const step = (timeline.length - 1) / 44;
            const sampled = [];
            for (let k = 0; k < 44; k++) {
                sampled.push(timeline[Math.round(k * step)]);
            }
            sampled.push(timeline[timeline.length - 1]);
            timeline = sampled;
        }

        const rawPoints = timeline.map((niftyPt, idx) => {
            const isLast = idx === timeline.length - 1;
            const dateKey = niftyPt.time;
            const effectiveNiftyClose = (isLast && niftyQuote.price > 0) ? niftyQuote.price : niftyPt.close;
            const niftyPct = niftyBase > 0 ? ((effectiveNiftyClose - niftyBase) / niftyBase) * 100 : 0;

            let portfolioPct = 0;
            if (activeHoldings.length > 0 && portfolioMetrics.hasActiveHoldings) {
                if (selectedTimeframe === 'ALL') {
                    // Cumulative unrealized ROI since each holding's actual entry date
                    let costSum = 0;
                    let valSum = 0;
                    activeHoldings.forEach(h => {
                        const qty = Number(h.quantity || 0);
                        const entry = Number(h.entry_price || 0);
                        const buyDate = String(h.trade_date || h.created_at || '').slice(0, 10);
                        if (!isLast && buyDate && dateKey < buyDate) return;

                        const sym = normalizeClientSymbol(h.stock_name);
                        const stockCandles = store[sym] || [];
                        const liveRaw = prices[h.stock_name];
                        const liveNum = liveRaw ? parseFloat(String(liveRaw).replace(/,/g, '')) : NaN;
                        const cmp = (!isNaN(liveNum) && liveNum > 0) ? liveNum : entry;

                        const px = isLast
                            ? cmp
                            : (getCloseOnOrBefore(stockCandles, dateKey) ?? entry);

                        costSum += entry * qty;
                        valSum += px * qty;
                    });
                    portfolioPct = costSum > 0 ? ((valSum - costSum) / costSum) * 100 : 0;
                } else {
                    // Period return comparison over the selected window [cutoffStr .. today]
                    let startValSum = 0;
                    let valOnDateSum = 0;
                    activeHoldings.forEach(h => {
                        const qty = Number(h.quantity || 0);
                        const entry = Number(h.entry_price || 0);
                        const buyDate = String(h.trade_date || h.created_at || '').slice(0, 10);
                        const sym = normalizeClientSymbol(h.stock_name);
                        const stockCandles = store[sym] || [];
                        const liveRaw = prices[h.stock_name];
                        const liveNum = liveRaw ? parseFloat(String(liveRaw).replace(/,/g, '')) : NaN;
                        const cmp = (!isNaN(liveNum) && liveNum > 0) ? liveNum : entry;

                        const boughtAfterCutoff = Boolean(buyDate && buyDate > cutoffStr);
                        const startRefPrice = boughtAfterCutoff
                            ? entry
                            : (getCloseOnOrBefore(stockCandles, cutoffStr) ?? entry);

                        let pxOnDate = startRefPrice;
                        if (isLast) {
                            pxOnDate = cmp;
                        } else if (!boughtAfterCutoff || dateKey >= buyDate) {
                            pxOnDate = getCloseOnOrBefore(stockCandles, dateKey) ?? startRefPrice;
                        }

                        startValSum += startRefPrice * qty;
                        valOnDateSum += pxOnDate * qty;
                    });
                    portfolioPct = startValSum > 0 ? ((valOnDateSum - startValSum) / startValSum) * 100 : 0;
                }
            }

            const dObj = new Date(dateKey + 'T00:00:00');
            const dateLabel = isNaN(dObj.getTime())
                ? dateKey
                : dObj.toLocaleDateString('en-IN', { month: 'short', day: 'numeric', ...(selectedTimeframe === 'ALL' || selectedTimeframe === '1Y' ? { year: '2-digit' } : {}) });

            return {
                index: idx,
                date: dateLabel,
                niftyPct: Number(niftyPct.toFixed(2)),
                portfolioPct: Number(portfolioPct.toFixed(2)),
                alpha: Number((portfolioPct - niftyPct).toFixed(2)),
            };
        });

        const lastPt = rawPoints[rawPoints.length - 1];
        return {
            chartData: rawPoints,
            benchmarkStats: {
                niftyReturn: lastPt ? lastPt.niftyPct : null,
                portfolioReturn: portfolioMetrics.hasActiveHoldings && lastPt ? lastPt.portfolioPct : null,
                alpha: portfolioMetrics.hasActiveHoldings && lastPt ? lastPt.alpha : null,
            }
        };
    }, [selectedTimeframe, investmentTrades, benchmarkCandles1D, benchmarkCandles1W, niftyQuote.price, prices, portfolioMetrics.hasActiveHoldings]);

    // SVG Chart Geometry Calculations
    const chartGeometry = useMemo(() => {
        const width = 800;
        const height = 240;
        const padding = { top: 25, right: 35, bottom: 35, left: 55 };
        const innerWidth = width - padding.left - padding.right;
        const innerHeight = height - padding.top - padding.bottom;

        if (chartData.length === 0) return { width, height, points: [], lines: {}, gridLevels: [] };

        const allValues = chartData.flatMap(d => [d.niftyPct, d.portfolioPct]);
        let minVal = Math.min(...allValues, -2);
        let maxVal = Math.max(...allValues, 5);

        // Add padding to scale
        const range = maxVal - minVal || 10;
        minVal -= range * 0.15;
        maxVal += range * 0.15;

        const getY = (val) => {
            const pct = (val - minVal) / (maxVal - minVal);
            return height - padding.bottom - (pct * innerHeight);
        };

        const getX = (idx) => {
            return padding.left + (idx / (chartData.length - 1)) * innerWidth;
        };

        // Grid lines (4 levels)
        const gridLevels = [];
        const steps = 4;
        for (let i = 0; i <= steps; i++) {
            const val = minVal + (i / steps) * (maxVal - minVal);
            gridLevels.push({
                y: getY(val),
                label: `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`
            });
        }

        const zeroY = getY(0);

        // Build SVG Bezier Paths
        const buildPath = (key) => {
            if (chartData.length === 0) return '';
            let d = `M ${getX(0)} ${getY(chartData[0][key])}`;
            for (let i = 1; i < chartData.length; i++) {
                const prevX = getX(i - 1);
                const prevY = getY(chartData[i - 1][key]);
                const currX = getX(i);
                const currY = getY(chartData[i][key]);
                const cp1x = prevX + (currX - prevX) / 2;
                const cp2x = cp1x;
                d += ` C ${cp1x} ${prevY}, ${cp2x} ${currY}, ${currX} ${currY}`;
            }
            return d;
        };

        const portfolioPath = buildPath('portfolioPct');
        const niftyPath = buildPath('niftyPct');

        // Area under portfolio curve
        const firstX = getX(0);
        const lastX = getX(chartData.length - 1);
        const bottomY = height - padding.bottom;
        const portfolioArea = `${portfolioPath} L ${lastX} ${bottomY} L ${firstX} ${bottomY} Z`;
        const niftyArea = `${niftyPath} L ${lastX} ${bottomY} L ${firstX} ${bottomY} Z`;

        const coordinates = chartData.map((d, i) => ({
            ...d,
            x: getX(i),
            portfolioY: getY(d.portfolioPct),
            niftyY: getY(d.niftyPct)
        }));

        return {
            width,
            height,
            padding,
            innerWidth,
            innerHeight,
            gridLevels,
            zeroY,
            portfolioPath,
            niftyPath,
            portfolioArea,
            niftyArea,
            coordinates
        };
    }, [chartData]);

    // Handle Chart Mouse Move for Interactive Tooltip
    const handleChartMouseMove = (e) => {
        if (!chartContainerRef.current || chartGeometry.coordinates.length === 0) return;
        const rect = chartContainerRef.current.getBoundingClientRect();
        const clientX = e.clientX - rect.left;
        const relativeX = (clientX / rect.width) * chartGeometry.width;

        // Find nearest point
        let nearest = chartGeometry.coordinates[0];
        let minDist = Infinity;
        chartGeometry.coordinates.forEach(pt => {
            const dist = Math.abs(pt.x - relativeX);
            if (dist < minDist) {
                minDist = dist;
                nearest = pt;
            }
        });

        setHoveredPoint(nearest);
    };

    const handleChartMouseLeave = () => {
        setHoveredPoint(null);
    };

    // Sorted Scoped Holdings
    const sortedHoldings = useMemo(() => {
        return [...scopedHoldings].sort((a, b) => {
            const qtyA = Number(a.quantity || 0);
            const qtyB = Number(b.quantity || 0);
            const entryA = Number(a.entry_price || 0);
            const entryB = Number(b.entry_price || 0);
            const rawCmpA = prices[a.stock_name];
            const rawCmpB = prices[b.stock_name];
            const cmpA = rawCmpA ? parseFloat(String(rawCmpA).replace(/,/g, '')) || entryA : entryA;
            const cmpB = rawCmpB ? parseFloat(String(rawCmpB).replace(/,/g, '')) || entryB : entryB;

            let valA = 0;
            let valB = 0;

            if (sortConfig.key === 'symbol') {
                valA = a.stock_name || '';
                valB = b.stock_name || '';
                return sortConfig.direction === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
            } else if (sortConfig.key === 'valuation') {
                valA = cmpA * qtyA;
                valB = cmpB * qtyB;
            } else if (sortConfig.key === 'invested') {
                valA = entryA * qtyA;
                valB = entryB * qtyB;
            } else if (sortConfig.key === 'pnl') {
                valA = (cmpA - entryA) * qtyA;
                valB = (cmpB - entryB) * qtyB;
            } else if (sortConfig.key === 'pnl_pct') {
                valA = entryA > 0 ? ((cmpA - entryA) / entryA) * 100 : 0;
                valB = entryB > 0 ? ((cmpB - entryB) / entryB) * 100 : 0;
            } else if (sortConfig.key === 'date') {
                valA = new Date(a.trade_date || a.created_at || 0).getTime();
                valB = new Date(b.trade_date || b.created_at || 0).getTime();
            }

            return sortConfig.direction === 'asc' ? valA - valB : valB - valA;
        });
    }, [scopedHoldings, prices, sortConfig]);

    const handleSort = (field) => {
        setSortConfig(prev => ({
            key: field,
            direction: prev.key === field && prev.direction === 'asc' ? 'desc' : 'asc'
        }));
    };

    // Move trade to active trades (Swing)
    const handleMoveToTrades = async (trade) => {
        const ok = await confirmAction({
            title: 'Move to Active Trades',
            message: `Move "${trade.stock_name}" from Long-Term Portfolio to Active Trades (Swing)?`,
            confirmLabel: 'Move to Trades',
            variant: 'primary',
        });
        if (!ok) return;

        try {
            await api.patch(`/trades/${trade.trade_id}`, {
                mode: 'SWING',
                holding_type: 'TRADING'
            });
            await Promise.all([fetchTrades(), fetchTradeLists()]);
            await confirmAction({
                title: 'Moved to Active Trades',
                message: `"${trade.stock_name}" has been moved to Active Trades. You can now view and manage it under the Trades section.`,
                variant: 'primary',
                alertOnly: true,
                confirmLabel: 'Got it'
            });
        } catch (err) {
            confirmAction({
                title: 'Error',
                message: err.response?.data?.message || 'Failed to move trade to active trades.',
                variant: 'danger',
                alertOnly: true
            });
        }
    };

    // Exit Position Modal Submit
    const handleExitSubmit = async (e) => {
        e.preventDefault();
        if (!exitModalTrade) return;

        const p = parseFloat(exitForm.exit_price);
        if (isNaN(p) || p <= 0) {
            setExitError('Please enter a valid positive exit price.');
            return;
        }

        const qty = exitForm.quantity ? Number(exitForm.quantity) : exitModalTrade.quantity;
        if (isNaN(qty) || qty <= 0 || qty > exitModalTrade.quantity) {
            setExitError(`Exit quantity must be between 1 and ${exitModalTrade.quantity}.`);
            return;
        }

        const isPartial = qty < exitModalTrade.quantity;
        if (isPartial && (!exitForm.exit_notes || !exitForm.exit_notes.trim())) {
            setExitError('Please provide a note/reason explaining this partial booking.');
            return;
        }

        setExitingTrade(true);
        setExitError('');

        try {
            await api.patch(`/trades/${exitModalTrade.trade_id}/exit`, {
                exit_price: p,
                exit_date: exitForm.exit_date,
                exit_reason: isPartial ? (exitForm.exit_reason || 'PARTIAL_PROFIT') : exitForm.exit_reason,
                exit_notes: exitForm.exit_notes ? exitForm.exit_notes.trim() : '',
                quantity: qty
            });

            setExitModalTrade(null);
            await fetchTrades();
        } catch (err) {
            setExitError(err.response?.data?.message || 'Failed to exit position.');
        } finally {
            setExitingTrade(false);
        }
    };

    // Helper to open Exit / Book Profits Modal
    const handleOpenExitModal = useCallback((t) => {
        setExitModalTrade(t);
        setExitError('');
        const rawCmp = prices[t.stock_name];
        const cmpVal = rawCmp ? parseFloat(String(rawCmp).replace(/,/g, '')) : null;
        const cmp = (cmpVal !== null && !isNaN(cmpVal)) ? cmpVal : Number(t.entry_price || 0);
        setExitForm({
            exit_price: cmp.toFixed(2),
            exit_date: new Date().toISOString().split('T')[0],
            exit_reason: 'Target Reached',
            exit_notes: '',
            quantity: t.quantity
        });
    }, [prices]);

    // Delete Trade
    const handleDeleteHolding = async (id, name) => {
        const ok = await confirmAction({
            title: 'Delete Portfolio Holding',
            message: `Are you sure you want to delete ${name}? It can be restored later from the trash bin in Trades.`,
            confirmLabel: 'Delete Holding',
            variant: 'danger',
        });
        if (!ok) return;

        try {
            await api.delete(`/trades/${id}`);
            fetchTrades();
        } catch (err) {
            console.error('Delete holding error:', err);
        }
    };

    // Add To List
    const handleAssignToList = async (listId) => {
        try {
            const ids = Array.from(selectedTradeIds);
            await api.post(`/trades/lists/${listId}/trades`, { trade_ids: ids });
            setShowAddToListModal(false);
            setSelectedTradeIds(new Set());
            await Promise.all([fetchTrades(), fetchTradeLists()]);
        } catch (err) {
            console.error('Failed to add to list:', err);
        }
    };

    // Remove Single Holding From List
    const handleRemoveSingleHoldingFromList = async (tradeId) => {
        try {
            await api.delete(`/trades/${tradeId}/list`);
            await Promise.all([fetchTrades(), fetchTradeLists()]);
        } catch (err) {
            console.error('Failed to remove from list:', err);
        }
    };

    // Delete List
    const handleDeleteList = async (listId, listName) => {
        const ok = await confirmAction({
            title: `Delete List "${listName}"?`,
            message: 'This will remove the list tag. The holdings will remain in your portfolio.',
            variant: 'danger',
            confirmText: 'Delete List'
        });
        if (!ok) return;

        try {
            await api.delete(`/trades/lists/${listId}`);
            if (selectedListId === listId) setSelectedListId(null);
            await Promise.all([fetchTrades(), fetchTradeLists()]);
        } catch (err) {
            console.error('Failed to delete list:', err);
        }
    };

    // Create New List (PORTFOLIO type)
    const handleCreateList = async (e) => {
        e.preventDefault();
        if (!newListName.trim()) return;

        try {
            const { data } = await api.post('/trades/lists', {
                name: newListName.trim(),
                description: newListDesc.trim(),
                color: newListColor,
                type: 'PORTFOLIO'
            });
            if (data.success && data.list) {
                const newListId = data.list.list_id;
                if (selectedTradeIds.size > 0) {
                    await api.post(`/trades/lists/${newListId}/trades`, {
                        trade_ids: Array.from(selectedTradeIds)
                    });
                    setSelectedTradeIds(new Set());
                }
                setNewListName('');
                setNewListDesc('');
                setShowCreateListModal(false);
                await Promise.all([fetchTrades(), fetchTradeLists()]);
                setSelectedListId(newListId);
            }
        } catch (err) {
            console.error('Failed to create list:', err);
        }
    };

    // Active List metadata & metrics
    const activeListData = useMemo(() => {
        if (!selectedListId) return null;
        const baseList = tradeLists.find(l => l.list_id === selectedListId) || null;
        if (!baseList) return null;

        const listHoldings = scopedHoldings;
        let activeCount = 0;
        let closedCount = 0;
        let totalInvested = 0;
        let currentValuation = 0;
        let totalUnrealizedPnl = 0;
        let totalRealizedPnl = 0;

        listHoldings.forEach(t => {
            const qty = Number(t.quantity || 0);
            const entry = Number(t.entry_price || 0);
            const invested = entry * qty;
            totalInvested += invested;

            if (t.status === 'OPEN') {
                activeCount++;
                const rawCmp = prices[t.stock_name];
                const cmp = rawCmp ? parseFloat(String(rawCmp).replace(/,/g, '')) || entry : entry;
                currentValuation += cmp * qty;
                totalUnrealizedPnl += (cmp - entry) * qty;
            } else if (t.status === 'CLOSED') {
                closedCount++;
                totalRealizedPnl += Number(t.total_pnl || 0);
            }
        });

        const unrealizedPct = totalInvested > 0 ? (totalUnrealizedPnl / totalInvested) * 100 : 0;

        return {
            ...baseList,
            holding_count: listHoldings.length,
            active_count: activeCount,
            closed_count: closedCount,
            total_invested: totalInvested,
            current_valuation: currentValuation,
            unrealized_pnl: totalUnrealizedPnl,
            unrealized_pct: unrealizedPct,
            total_realized_pnl: totalRealizedPnl,
        };
    }, [tradeLists, selectedListId, scopedHoldings, prices]);

    return (
        <div className="portfolio-page">
            {/* ── Top Header ──────────────────────────────────────────────── */}
            <div className="portfolio-header">
                <div className="portfolio-header__left">
                    <h1 className="portfolio-header__title">
                        <PieChart size={28} color="var(--color-gold, #d4af37)" />
                        Investment Portfolio
                    </h1>
                    <p className="portfolio-header__subtitle hide-mobile">
                        Conviction equity portfolio, real-time valuation, benchmark comparison & asset allocation
                    </p>
                </div>

                <div className="portfolio-header__actions">
                    {investmentTrades.length > 0 && (
                        <button
                            type="button"
                            className="btn-portfolio-report"
                            onClick={() => downloadPortfolioWorkbook({
                                holdings: investmentTrades,
                                prices,
                                priceDetails,
                            })}
                            title="Download complete multi-sheet Excel report (Current Holdings, Exited Stocks & Summary)"
                        >
                            <Download size={15} />
                            <span>Download Report</span>
                        </button>
                    )}
                    <button
                        type="button"
                        className="btn-open-position"
                        onClick={handleOpenPositionAction}
                        disabled={checkingAccount}
                        id="btn-open-position"
                    >
                        {checkingAccount ? <Loader2 size={15} className="spin" /> : <Plus size={16} strokeWidth={2.5} />}
                        <span>{checkingAccount ? 'Checking...' : 'Open Position'}</span>
                    </button>
                </div>
            </div>

            {/* ── Investment KPI Banner (hidden when first-time empty) ───── */}
            {loading ? (
                <div style={{ marginBottom: '1.5rem' }}>
                    <KpiSkeleton count={5} />
                </div>
            ) : investmentTrades.length > 0 && (
                <div className="portfolio-kpi-grid">
                    {/* 1. Current Portfolio Valuation */}
                    <div className="portfolio-kpi-card portfolio-kpi-card--primary">
                        <div className="kpi-header">
                            <span className="kpi-title">Current Portfolio Value</span>
                            <div className="kpi-icon-wrap"><PieChart size={16} /></div>
                        </div>
                        <div className="kpi-value">
                            {formatCurrency(portfolioMetrics.totalValuation)}
                        </div>
                        <div className={`kpi-sub ${portfolioMetrics.daysPnl >= 0 ? 'kpi-sub--pos' : 'kpi-sub--neg'}`}>
                            {portfolioMetrics.daysPnl >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                            {portfolioMetrics.daysPnl >= 0 ? '+' : ''}{formatCurrency(portfolioMetrics.daysPnl)} ({portfolioMetrics.daysPnlPct >= 0 ? '+' : ''}{portfolioMetrics.daysPnlPct.toFixed(2)}%) Today
                        </div>
                    </div>

                    {/* 2. Total Capital Invested (hidden on compact mobile — kept clean like Zerodha) */}
                    <div className="portfolio-kpi-card portfolio-kpi-card--mobile-hide">
                        <div className="kpi-header">
                            <span className="kpi-title">Invested Capital</span>
                            <div className="kpi-icon-wrap"><Shield size={16} /></div>
                        </div>
                        <div className="kpi-value">
                            {formatCurrency(portfolioMetrics.totalInvested)}
                        </div>
                        <div className="kpi-sub kpi-sub--neutral">
                            Acquisition cost across {portfolioMetrics.activeCount} holding(s)
                        </div>
                    </div>

                    {/* 3. Unrealized Returns */}
                    <div className="portfolio-kpi-card">
                        <div className="kpi-header">
                            <span className="kpi-title">Unrealized Gain / Return</span>
                            <div className="kpi-icon-wrap">
                                {portfolioMetrics.unrealizedPnl >= 0 ? <TrendingUp size={16} color="#34d399" /> : <TrendingDown size={16} color="#f87171" />}
                            </div>
                        </div>
                        <div className="kpi-value" style={{ color: portfolioMetrics.unrealizedPnl >= 0 ? '#34d399' : '#f87171' }}>
                            {portfolioMetrics.unrealizedPnl >= 0 ? '+' : ''}{formatCurrency(portfolioMetrics.unrealizedPnl)}
                        </div>
                        <div className={`kpi-sub ${portfolioMetrics.unrealizedPnl >= 0 ? 'kpi-sub--pos' : 'kpi-sub--neg'}`}>
                            {portfolioMetrics.unrealizedPnl >= 0 ? '+' : ''}{portfolioMetrics.unrealizedPnlPct.toFixed(2)}% Overall Unrealized ROI
                        </div>
                    </div>

                    {/* 4. Realized Returns (hidden on compact mobile) */}
                    <div className="portfolio-kpi-card portfolio-kpi-card--mobile-hide">
                        <div className="kpi-header">
                            <span className="kpi-title">Realized Returns</span>
                            <div className="kpi-icon-wrap"><Award size={16} /></div>
                        </div>
                        <div className="kpi-value" style={{ color: portfolioMetrics.totalRealizedPnl >= 0 ? '#34d399' : '#f87171' }}>
                            {portfolioMetrics.totalRealizedPnl >= 0 ? '+' : ''}{formatCurrency(portfolioMetrics.totalRealizedPnl)}
                        </div>
                        <div className="kpi-sub kpi-sub--neutral">
                            Booked from {portfolioMetrics.closedCount} exited investment(s)
                        </div>
                    </div>

                    {/* 5. Portfolio Alpha vs NIFTY 50 (shown in chart below; hidden from mobile top stats) */}
                    <div className="portfolio-kpi-card portfolio-kpi-card--mobile-hide">
                        <div className="kpi-header">
                            <span className="kpi-title">Alpha vs NIFTY 50 ({selectedTimeframe})</span>
                            <div className="kpi-icon-wrap"><Sparkles size={16} color="var(--color-gold, #d4af37)" /></div>
                        </div>
                        <div className="kpi-value" style={{ 
                            color: !portfolioMetrics.hasActiveHoldings || benchmarkStats.alpha === null
                                ? 'var(--color-text-dim, #94a3b8)' 
                                : benchmarkStats.alpha >= 0 
                                ? '#34d399' 
                                : '#f87171' 
                        }}>
                            {!portfolioMetrics.hasActiveHoldings || benchmarkStats.alpha === null
                                ? '—' 
                                : `${benchmarkStats.alpha >= 0 ? '+' : ''}${benchmarkStats.alpha.toFixed(2)}%`}
                        </div>
                        <div className={`kpi-sub ${
                            !portfolioMetrics.hasActiveHoldings || benchmarkStats.alpha === null
                                ? 'kpi-sub--neutral' 
                                : benchmarkStats.alpha >= 0 
                                ? 'kpi-sub--pos' 
                                : 'kpi-sub--neg'
                        }`}>
                            {!portfolioMetrics.hasActiveHoldings 
                                ? '○ Awaiting active equity holdings' 
                                : benchmarkStats.alpha === null
                                ? 'Syncing real market history...'
                                : benchmarkStats.alpha >= 0 
                                ? `▲ Outperforming NIFTY by +${benchmarkStats.alpha.toFixed(2)}%` 
                                : `▼ Lagging NIFTY by ${Math.abs(benchmarkStats.alpha).toFixed(2)}%`}
                        </div>
                    </div>
                </div>
            )}

            {/* ── FLAGSHIP: NIFTY 50 vs My Portfolio Performance Chart ─────── */}
            {loading ? (
                <div style={{ marginBottom: '1.5rem' }}>
                    <ChartSkeleton
                        height={260}
                        caption="Calculating portfolio alpha & NIFTY 50 benchmark curve..."
                        subcaption="Synchronizing holding price performance against market indices"
                    />
                </div>
            ) : investmentTrades.length > 0 && (
                <div className="benchmark-card">
                    <div className="benchmark-card__header">
                        <div className="benchmark-card__title-wrap">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <h3 className="benchmark-card__title">
                                    <TrendingUp size={18} color="var(--color-gold, #d4af37)" />
                                    NIFTY 50 vs My Portfolio Performance
                                </h3>
                                {portfolioMetrics.hasActiveHoldings && benchmarkStats.alpha !== null ? (
                                    <span className={`benchmark-alpha-pill ${benchmarkStats.alpha >= 0 ? '' : 'benchmark-alpha-pill--underperform'}`}>
                                        <Sparkles size={12} />
                                        {benchmarkStats.alpha >= 0 ? '+' : ''}{benchmarkStats.alpha.toFixed(2)}% Alpha Spread ({selectedTimeframe})
                                    </span>
                                ) : (
                                    <span className="benchmark-alpha-pill" style={{ background: 'rgba(255,255,255,0.06)', color: '#94a3b8', borderColor: 'rgba(255,255,255,0.1)' }}>
                                        <Sparkles size={12} />
                                        {benchmarkLoading ? 'Syncing Real NSE History...' : 'Alpha Engine Ready'}
                                    </span>
                                )}
                            </div>
                            <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
                                {selectedTimeframe === 'ALL'
                                    ? `Total return since entry vs real NIFTY 50 over same holding period`
                                    : `Real ${TIMEFRAMES.find(t => t.key === selectedTimeframe)?.label} market comparison from NSE closes (Total Unrealized: ${portfolioMetrics.unrealizedPnlPct >= 0 ? '+' : ''}${portfolioMetrics.unrealizedPnlPct.toFixed(1)}%)`}
                                {niftyQuote.price > 0 && ` • NIFTY 50: ₹${niftyQuote.price.toLocaleString('en-IN')} (${niftyQuote.percentChange >= 0 ? '+' : ''}${niftyQuote.percentChange}%)`}
                            </span>
                        </div>

                        <div className="benchmark-card__controls">
                            {/* Legend */}
                            {portfolioMetrics.hasActiveHoldings && benchmarkStats.portfolioReturn !== null && (
                                <div className="benchmark-legend">
                                    <div className="legend-item">
                                        <span className="legend-dot legend-dot--portfolio" />
                                        <span>My Portfolio ({selectedTimeframe}: {benchmarkStats.portfolioReturn >= 0 ? '+' : ''}{benchmarkStats.portfolioReturn.toFixed(2)}%)</span>
                                    </div>
                                    <div className="legend-item">
                                        <span className="legend-dot legend-dot--nifty" />
                                        <span>NIFTY 50 ({selectedTimeframe}: {benchmarkStats.niftyReturn >= 0 ? '+' : ''}{benchmarkStats.niftyReturn.toFixed(2)}%)</span>
                                    </div>
                                </div>
                            )}

                            {/* Timeframe Pills */}
                            <div className="timeframe-pill-group">
                                {TIMEFRAMES.map(tf => (
                                    <button
                                        key={tf.key}
                                        type="button"
                                        className={`timeframe-pill ${selectedTimeframe === tf.key ? 'timeframe-pill--active' : ''}`}
                                        onClick={() => setSelectedTimeframe(tf.key)}
                                    >
                                        {tf.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* SVG Performance Chart Canvas or Unallocated State */}
                    {!portfolioMetrics.hasActiveHoldings ? (
                        <div className="benchmark-unallocated-state">
                            <div className="benchmark-unallocated-icon-wrap">
                                <Sparkles size={28} color="var(--color-gold, #d4af37)" />
                            </div>
                            <h4 className="benchmark-unallocated-title">
                                NIFTY 50 Benchmark Alpha Engine Ready
                            </h4>
                            <p className="benchmark-unallocated-desc">
                                Benchmark tracking activates automatically when you add conviction equity positions to your Long-Term Portfolio. TradeSphere compares your portfolio ROI against real NIFTY 50 market history across 1W, 1M, 3M, 6M, 1Y, and ALL horizons.
                            </p>
                            <div className="benchmark-unallocated-metrics">
                                <div className="benchmark-meta-badge">
                                    <span className="legend-dot legend-dot--nifty" />
                                    <span>NIFTY 50 Index: <strong>{niftyQuote.price > 0 ? `₹${niftyQuote.price.toLocaleString('en-IN')}` : 'Live'}</strong> ({niftyQuote.percentChange >= 0 ? '+' : ''}{niftyQuote.percentChange}%)</span>
                                </div>
                                <div className="benchmark-meta-badge">
                                    <span>Selected Window: <strong>{TIMEFRAMES.find(t => t.key === selectedTimeframe)?.label}</strong> {benchmarkStats.niftyReturn !== null ? `(${benchmarkStats.niftyReturn >= 0 ? '+' : ''}${benchmarkStats.niftyReturn.toFixed(2)}%)` : ''}</span>
                                </div>
                                <div className="benchmark-meta-badge">
                                    <span>Status: <strong style={{ color: 'var(--color-gold, #d4af37)' }}>Awaiting Equity Allocation</strong></span>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="btn-open-position"
                                style={{ marginTop: '1.25rem' }}
                                onClick={() => navigate('/trades/open?type=LONG+TERM&from=portfolio')}
                            >
                                <Plus size={16} /> Open First Long-Term Investment
                            </button>
                        </div>
                    ) : chartData.length === 0 ? (
                        <div style={{ padding: '1rem 0' }}>
                            <ChartSkeleton
                                height={220}
                                caption="Fetching real NIFTY 50 & holding historical prices..."
                                subcaption="Building accurate timeframe comparison from NSE daily candles"
                            />
                        </div>
                    ) : (
                        <div
                            className="benchmark-chart-container"
                            ref={chartContainerRef}
                            onMouseMove={handleChartMouseMove}
                            onMouseLeave={handleChartMouseLeave}
                        >
                        <svg
                            className="benchmark-chart-svg"
                            viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                            preserveAspectRatio="none"
                        >
                            <defs>
                                <linearGradient id="portfolioGrad" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#d4af37" stopOpacity="0.32" />
                                    <stop offset="100%" stopColor="#d4af37" stopOpacity="0.0" />
                                </linearGradient>
                                <linearGradient id="niftyGrad" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.22" />
                                    <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.0" />
                                </linearGradient>
                            </defs>

                            {/* Grid lines & Y-axis labels */}
                            {chartGeometry.gridLevels?.map((gl, i) => (
                                <g key={i}>
                                    <line
                                        x1={chartGeometry.padding.left}
                                        y1={gl.y}
                                        x2={chartGeometry.width - chartGeometry.padding.right}
                                        y2={gl.y}
                                        className="chart-grid-line"
                                    />
                                    <text
                                        x={chartGeometry.padding.left - 10}
                                        y={gl.y + 4}
                                        textAnchor="end"
                                        className="chart-axis-label"
                                    >
                                        {gl.label}
                                    </text>
                                </g>
                            ))}

                            {/* X-axis date labels (max ~6 evenly spaced labels) */}
                            {(() => {
                                const coords = chartGeometry.coordinates || [];
                                const tickStep = Math.max(1, Math.ceil(coords.length / 5));
                                return coords.filter((_, i) => i === 0 || i === coords.length - 1 || (i % tickStep === 0 && coords.length - 1 - i >= tickStep * 0.6));
                            })().map((pt, i) => (
                                <text
                                    key={i}
                                    x={pt.x}
                                    y={chartGeometry.height - 10}
                                    textAnchor="middle"
                                    className="chart-axis-label"
                                >
                                    {pt.date}
                                </text>
                            ))}

                            {/* Area Fills */}
                            <path d={chartGeometry.niftyArea} fill="url(#niftyGrad)" />
                            <path d={chartGeometry.portfolioArea} fill="url(#portfolioGrad)" />

                            {/* Benchmark Curves */}
                            <path
                                d={chartGeometry.niftyPath}
                                fill="none"
                                stroke="#38bdf8"
                                strokeWidth="2"
                                strokeDasharray="4 3"
                                strokeLinecap="round"
                            />
                            <path
                                d={chartGeometry.portfolioPath}
                                fill="none"
                                stroke="#d4af37"
                                strokeWidth="2.8"
                                strokeLinecap="round"
                                style={{ filter: 'drop-shadow(0 2px 6px rgba(212, 175, 55, 0.4))' }}
                            />

                            {/* Hover Crosshair & Indicator Dots */}
                            {hoveredPoint && (
                                <g>
                                    <line
                                        x1={hoveredPoint.x}
                                        y1={chartGeometry.padding.top}
                                        x2={hoveredPoint.x}
                                        y2={chartGeometry.height - chartGeometry.padding.bottom}
                                        className="chart-crosshair-line"
                                    />
                                    {/* Nifty Dot */}
                                    <circle
                                        cx={hoveredPoint.x}
                                        cy={hoveredPoint.niftyY}
                                        r="5"
                                        fill="#38bdf8"
                                        stroke="#0b0e14"
                                        strokeWidth="2"
                                    />
                                    {/* Portfolio Dot */}
                                    <circle
                                        cx={hoveredPoint.x}
                                        cy={hoveredPoint.portfolioY}
                                        r="6.5"
                                        fill="#d4af37"
                                        stroke="#0b0e14"
                                        strokeWidth="2.5"
                                        style={{ filter: 'drop-shadow(0 0 6px #d4af37)' }}
                                    />
                                </g>
                            )}
                        </svg>

                        {/* Floating Tooltip */}
                        {hoveredPoint && (
                            <div
                                className="chart-tooltip"
                                style={{
                                    left: `${(hoveredPoint.x / chartGeometry.width) * 100}%`,
                                    top: `${(Math.min(hoveredPoint.portfolioY, hoveredPoint.niftyY) / chartGeometry.height) * 100}%`
                                }}
                            >
                                <div className="tooltip-date">{hoveredPoint.date}</div>
                                <div className="tooltip-row">
                                    <span className="tooltip-row-label">
                                        <span className="legend-dot legend-dot--portfolio" style={{ width: 6, height: 6 }} />
                                        Portfolio:
                                    </span>
                                    <span className="tooltip-row-val" style={{ color: '#d4af37' }}>
                                        {hoveredPoint.portfolioPct >= 0 ? '+' : ''}{hoveredPoint.portfolioPct}%
                                    </span>
                                </div>
                                <div className="tooltip-row">
                                    <span className="tooltip-row-label">
                                        <span className="legend-dot legend-dot--nifty" style={{ width: 6, height: 6 }} />
                                        NIFTY 50:
                                    </span>
                                    <span className="tooltip-row-val" style={{ color: '#38bdf8' }}>
                                        {hoveredPoint.niftyPct >= 0 ? '+' : ''}{hoveredPoint.niftyPct}%
                                    </span>
                                </div>
                                <div className="tooltip-row" style={{ marginTop: '0.25rem', paddingTop: '0.25rem', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                                    <span className="tooltip-row-label">Alpha Spread:</span>
                                    <span className="tooltip-row-val" style={{ color: hoveredPoint.alpha >= 0 ? '#34d399' : '#f87171' }}>
                                        {hoveredPoint.alpha >= 0 ? '+' : ''}{hoveredPoint.alpha}%
                                    </span>
                                </div>
                            </div>
                        )}
                    </div>
                    )}
                </div>
            )}

            {/* ── Asset Allocation Bar ────────────────────────────────────── */}
            {allocationData.length > 0 && (
                <div className="allocation-card">
                    <div className="allocation-card__header">
                        <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--color-text)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                            Asset & Stock Allocation Weighting
                        </span>
                        <span style={{ fontSize: '0.78rem', color: 'var(--color-text-dim, #94a3b8)' }}>
                            {portfolioMetrics.activeCount} holding(s) active
                        </span>
                    </div>

                    <div className="allocation-bar">
                        {allocationData.map((item, idx) => (
                            <div
                                key={idx}
                                className="allocation-segment"
                                style={{ width: `${item.weight}%`, backgroundColor: item.color }}
                                title={`${item.symbol}: ${item.weight.toFixed(1)}% (${formatCurrency(item.value)})`}
                            />
                        ))}
                    </div>

                    <div className="allocation-chips">
                        {allocationData.map((item, idx) => (
                            <div key={idx} className="allocation-chip">
                                <span className="allocation-chip-dot" style={{ backgroundColor: item.color }} />
                                <span>{item.symbol}</span>
                                <span className="allocation-chip-pct">{item.weight.toFixed(1)}%</span>
                                <span style={{ color: 'var(--color-text-dim, #94a3b8)', fontSize: '0.72rem' }}>({formatCurrency(item.value)})</span>
                            </div>
                        ))}
                    </div>

                    {/* Concentration Risk Advisory Banner */}
                    {allocationData.length > 0 && allocationData[0].symbol !== 'Others' && allocationData[0].weight > 25 && (
                        <div className="portfolio-concentration-banner">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <AlertCircle size={16} color="var(--color-gold, #d4af37)" />
                                <span style={{ fontWeight: 700, color: 'var(--color-text)' }}>
                                    Portfolio Allocation Notice:
                                </span>
                                <span style={{ color: 'var(--color-text-muted)' }}>
                                    <strong>{allocationData[0].symbol}</strong> accounts for <strong>{allocationData[0].weight.toFixed(1)}%</strong> of your total deployed capital.
                                </span>
                            </div>
                            <span style={{ fontSize: '0.78rem', color: 'var(--color-text-dim, #94a3b8)' }}>
                                In institutional portfolio management, keeping single-asset exposure &lt; 20-25% mitigates company-specific idiosyncratic risk.
                            </span>
                        </div>
                    )}
                </div>
            )}

            {/* ── Lists / Tags Filter Bar ─────────────────────────────────── */}
            {(loading || investmentTrades.length > 0) && (
            <div className="trade-lists-bar">
                <div className="trade-lists-label">
                    <Layers size={14} color="var(--color-gold, #d4af37)" /> Lists:
                </div>
                <button
                    type="button"
                    className={`trade-list-tab ${selectedListId === null ? 'trade-list-tab--active' : ''}`}
                    onClick={() => setSelectedListId(null)}
                >
                    All Holdings <span className="trade-list-badge-count">{loading ? '…' : investmentTrades.length}</span>
                </button>
                {tradeLists.map(list => (
                    <button
                        key={list.list_id}
                        type="button"
                        className={`trade-list-tab ${selectedListId === list.list_id ? 'trade-list-tab--active' : ''}`}
                        onClick={() => setSelectedListId(prev => prev === list.list_id ? null : list.list_id)}
                    >
                        <span className="trade-list-color-dot" style={{ background: list.color || 'var(--color-primary)' }} />
                        <span>{list.name}</span>
                        <span className="trade-list-badge-count">{loading ? '…' : list.trade_count}</span>
                    </button>
                ))}
                <button
                    type="button"
                    className="btn-new-list"
                    onClick={() => setShowCreateListModal(true)}
                >
                    <Plus size={14} /> New List
                </button>
            </div>
            )}

            {/* Active List Stats Banner */}
            {activeListData && (
                <div className="active-list-banner">
                    <div className="active-list-info">
                        <h4 className="active-list-title">
                            <span className="trade-list-color-dot" style={{ background: activeListData.color, width: 12, height: 12 }} />
                            {activeListData.name}
                        </h4>
                        {activeListData.description && (
                            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                                {activeListData.description}
                            </p>
                        )}
                    </div>
                    <div className="active-list-stats">
                        <div className="active-list-stat-item">
                            <span className="active-list-stat-label">Holdings</span>
                            <span className="active-list-stat-value">
                                {activeListData.holding_count} <span className="active-list-subvalue">({activeListData.active_count} Active, {activeListData.closed_count} Exited)</span>
                            </span>
                        </div>
                        <div className="active-list-stat-item">
                            <span className="active-list-stat-label">Current Value</span>
                            <span className="active-list-stat-value">
                                {formatCurrency(activeListData.current_valuation)}
                            </span>
                        </div>
                        <div className="active-list-stat-item">
                            <span className="active-list-stat-label">Unrealized Gain</span>
                            <span className="active-list-stat-value" style={{ color: activeListData.unrealized_pnl >= 0 ? '#34d399' : '#f87171' }}>
                                {activeListData.unrealized_pnl >= 0 ? '+' : ''}{formatCurrency(activeListData.unrealized_pnl)}
                                <span className="active-list-subvalue" style={{ color: activeListData.unrealized_pnl >= 0 ? '#34d399' : '#f87171', marginLeft: '6px' }}>
                                    ({activeListData.unrealized_pnl >= 0 ? '+' : ''}{activeListData.unrealized_pct.toFixed(2)}%)
                                </span>
                            </span>
                        </div>
                        <div className="active-list-stat-item">
                            <span className="active-list-stat-label">Realized Return</span>
                            <span className="active-list-stat-value" style={{ color: activeListData.total_realized_pnl >= 0 ? '#34d399' : '#f87171' }}>
                                {activeListData.total_realized_pnl >= 0 ? '+' : ''}{formatCurrency(activeListData.total_realized_pnl)}
                            </span>
                        </div>
                        <button
                            type="button"
                            className="btn-paper-action"
                            onClick={() => handleDeleteList(activeListData.list_id, activeListData.name)}
                            style={{ background: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#ef4444', fontSize: '0.78rem', padding: '0.35rem 0.75rem', cursor: 'pointer', borderRadius: '6px', marginLeft: 'auto' }}
                        >
                            <Trash2 size={13} style={{ marginRight: '4px' }} /> Delete List
                        </button>
                    </div>
                </div>
            )}

            {/* ── Workspace Controls Bar & Active Tabs ────────────────────── */}
            <div className="portfolio-controls-bar">
                <div className="portfolio-tabs">
                    <button
                        type="button"
                        className={`portfolio-tab-btn ${activeTab === 'ACTIVE' ? 'portfolio-tab-btn--active' : ''}`}
                        onClick={() => setActiveTab('ACTIVE')}
                    >
                        <Shield size={15} /> Active Holdings
                        <span className="portfolio-tab-count">{loading ? '…' : portfolioMetrics.activeCount}</span>
                    </button>
                    <button
                        type="button"
                        className={`portfolio-tab-btn ${activeTab === 'EXITED' ? 'portfolio-tab-btn--active' : ''}`}
                        onClick={() => setActiveTab('EXITED')}
                    >
                        <Award size={15} /> Exited Investments
                        <span className="portfolio-tab-count">{loading ? '…' : portfolioMetrics.closedCount}</span>
                    </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
                    <div className="view-mode-toggle" style={{ margin: 0 }}>
                        <button
                            type="button"
                            className={`view-mode-btn ${viewMode === 'cards' ? 'active' : ''}`}
                            onClick={() => setViewMode('cards')}
                            title="Cards view"
                        >
                            <LayoutGrid size={15} /> Cards
                        </button>
                        <button
                            type="button"
                            className={`view-mode-btn ${viewMode === 'table' ? 'active' : ''}`}
                            onClick={() => setViewMode('table')}
                            title="Table view"
                        >
                            <TableIcon size={15} /> Table
                        </button>
                    </div>

                    {/* Symbol Search */}
                    <div className="portfolio-search-box">
                        <Search size={15} color="#94a3b8" />
                        <input
                            type="text"
                            className="portfolio-search-input"
                            placeholder="Search holding or thesis..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                        />
                        {searchQuery && (
                            <button
                                type="button"
                                onClick={() => setSearchQuery('')}
                                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 0 }}
                            >
                                <X size={14} />
                            </button>
                        )}
                    </div>

                    <div style={{ fontSize: '0.82rem', color: '#64748b', display: 'flex', alignItems: 'center' }}>
                        <span className="live-indicator-dot"></span>
                        {pricesLoading ? 'Fetching quotes…' : 'Live quotes syncing'}
                    </div>
                </div>
            </div>

            {/* ── Holdings Display (Cards or Table) ───────────────────────── */}
            {loading ? (
                viewMode === 'cards' ? (
                    <CardSkeleton
                        count={6}
                        caption={
                            activeTab === 'ACTIVE'
                                ? "Synchronizing active investment holdings & live market quotes..."
                                : "Loading historical realized investment log & holding records..."
                        }
                        subcaption="Tracking acquisition cost, live CMP, portfolio weighting and benchmark alpha"
                    />
                ) : (
                    <TableSkeleton
                        rows={6}
                        cols={activeTab === 'ACTIVE' ? 9 : 8}
                        caption={
                            activeTab === 'ACTIVE'
                                ? "Loading long-term investment ledger & live valuation matrix..."
                                : "Loading historical exited investments..."
                        }
                        subcaption="Fetching real-time quotes, allocation weights and unrealized P&L"
                    />
                )
            ) : sortedHoldings.length === 0 ? (
                <div className="portfolio-empty">
                    <div className="portfolio-empty__icon">
                        <PieChart size={32} />
                    </div>
                    <h3 className="portfolio-empty__title">
                        {activeTab === 'ACTIVE' ? 'No Active Long-Term Holdings Found' : 'No Exited Investments Recorded'}
                    </h3>
                    <p className="portfolio-empty__desc">
                        {activeTab === 'ACTIVE'
                            ? 'Build your long-term equity portfolio with real-time P&L and NIFTY 50 comparison. Make sure your Demat account & capital are added in Your Accounts before logging a holding.'
                            : 'When you book profits or exit long-term holdings, their historical realized ROI and holding period will appear here.'}
                    </p>
                    {activeTab === 'ACTIVE' && (
                        <button
                            type="button"
                            className="btn-open-position"
                            onClick={handleOpenPositionAction}
                        >
                            <Plus size={16} /> Open Your First Position
                        </button>
                    )}
                </div>
            ) : viewMode === 'cards' ? (
                /* ── CARDS VIEW ───────────────────────────────────────────── */
                <div className="holdings-cards-grid">
                    {sortedHoldings.map(t => {
                        const qty = Number(t.quantity || 0);
                        const entry = Number(t.entry_price || 0);
                        const rawCmp = prices[t.stock_name];
                        const cmpVal = rawCmp ? parseFloat(String(rawCmp).replace(/,/g, '')) : null;
                        const cmp = (cmpVal !== null && !isNaN(cmpVal)) ? cmpVal : entry;

                        const invested = entry * qty;
                        let pnl = 0;
                        let pnlPct = 0;

                        if (t.status === 'CLOSED') {
                            pnl = Number(t.total_pnl || 0);
                            pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
                        } else {
                            pnl = (cmp - entry) * qty;
                            pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
                        }

                        const isPos = pnl >= 0;
                        const weight = portfolioMetrics.totalValuation > 0 ? ((cmp * qty) / portfolioMetrics.totalValuation) * 100 : 0;
                        const daysHeld = daysBetween(t.trade_date || t.created_at, t.exit_date || new Date());
                        const detectedSplit = t.status === 'OPEN' ? detectPotentialSplit(entry, cmp) : null;

                        return (
                            <div key={t.trade_id} className={`holding-card ${openMenuTradeId === t.trade_id ? 'has-menu-open' : ''}`}>
                                <div>
                                    <div className="holding-card__header">
                                        <div className="holding-card__symbol-wrap">
                                            <StockLogo symbol={t.stock_name} size={38} />
                                            <div>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                    <div className="holding-card__symbol">{t.stock_name}</div>
                                                    {detectedSplit && (
                                                        <button
                                                            type="button"
                                                            className="watchdog-split-pill"
                                                            title={detectedSplit.desc}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setCorporateActionModal({ trade: t, action: detectedSplit.action, ratio: detectedSplit.ratio });
                                                            }}
                                                        >
                                                            <Sparkles size={11} /> {detectedSplit.label}
                                                        </button>
                                                    )}
                                                </div>
                                                <div className="holding-card__tag">
                                                    <span>{t.mode || 'LONG TERM'}</span>
                                                    <span>•</span>
                                                    <span>{daysHeld}d held</span>
                                                </div>
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                            <span className={`holding-pnl-pill ${isPos ? 'holding-pnl-pill--pos' : 'holding-pnl-pill--neg'}`}>
                                                {isPos ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
                                                {isPos ? '+' : ''}{pnlPct.toFixed(2)}%
                                            </span>

                                            {/* Three Dots Menu */}
                                            <div className="trade-dots-container" onClick={(e) => e.stopPropagation()}>
                                                <button
                                                    type="button"
                                                    className={`trade-dots-btn ${openMenuTradeId === t.trade_id ? 'active' : ''}`}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setOpenMenuTradeId(prev => prev === t.trade_id ? null : t.trade_id);
                                                    }}
                                                    title="Holding Options"
                                                >
                                                    <MoreVertical size={16} />
                                                </button>

                                                {openMenuTradeId === t.trade_id && (
                                                    <div className="trade-dropdown-menu">
                                                        <button
                                                            type="button"
                                                            className="trade-dropdown-item"
                                                            onClick={() => {
                                                                setOpenMenuTradeId(null);
                                                                setViewTradeModal(t);
                                                            }}
                                                        >
                                                            <Eye size={15} /> View Thesis & Details
                                                        </button>

                                                        <button
                                                            type="button"
                                                            className="trade-dropdown-item"
                                                            onClick={() => {
                                                                setOpenMenuTradeId(null);
                                                                setViewTradeModal(t);
                                                            }}
                                                        >
                                                            <ScrollText size={15} /> Add Notes / Journal
                                                        </button>

                                                        {t.status === 'OPEN' && (
                                                            <button
                                                                type="button"
                                                                className="trade-dropdown-item item-exit"
                                                                onClick={() => {
                                                                    setOpenMenuTradeId(null);
                                                                    handleOpenExitModal(t);
                                                                }}
                                                            >
                                                                <TrendingUp size={15} /> Book Profits / Exit
                                                            </button>
                                                        )}

                                                        <button
                                                            type="button"
                                                            className="trade-dropdown-item"
                                                            onClick={() => {
                                                                setOpenMenuTradeId(null);
                                                                setSelectedTradeIds(new Set([t.trade_id]));
                                                                setShowAddToListModal(true);
                                                            }}
                                                        >
                                                            <Tag size={15} /> {(t.lists && t.lists.length > 0) ? 'Change List' : 'Add to List'}
                                                        </button>

                                                        {((t.lists && t.lists.length > 0) || selectedListId) && (
                                                            <button
                                                                type="button"
                                                                className="trade-dropdown-item"
                                                                style={{ color: '#f59e0b' }}
                                                                onClick={() => {
                                                                    setOpenMenuTradeId(null);
                                                                    handleRemoveSingleHoldingFromList(t.trade_id);
                                                                }}
                                                            >
                                                                <Tag size={15} /> Remove from List
                                                            </button>
                                                        )}

                                                        <Link
                                                            to={`/trades/${t.trade_id}?edit=true&from=portfolio`}
                                                            className="trade-dropdown-item item-primary"
                                                            onClick={() => setOpenMenuTradeId(null)}
                                                        >
                                                            <Pencil size={15} /> Edit Holding
                                                        </Link>

                                                        {t.status === 'OPEN' && (
                                                            <button
                                                                type="button"
                                                                className="trade-dropdown-item"
                                                                onClick={() => {
                                                                    setOpenMenuTradeId(null);
                                                                    handleMoveToTrades(t);
                                                                }}
                                                            >
                                                                <TrendingUp size={15} /> Move to Active Trades (Swing)
                                                            </button>
                                                        )}
                                                        {t.status === 'OPEN' && (
                                                            <button
                                                                type="button"
                                                                className="trade-dropdown-item"
                                                                onClick={() => {
                                                                    setOpenMenuTradeId(null);
                                                                    setCorporateActionModal({ trade: t });
                                                                }}
                                                            >
                                                                <Split size={15} /> Corporate Action / Split
                                                            </button>
                                                        )}

                                                        <div className="trade-dropdown-divider" />
                                                        <button
                                                            type="button"
                                                            className="trade-dropdown-item item-danger"
                                                            onClick={() => {
                                                                setOpenMenuTradeId(null);
                                                                handleDeleteHolding(t.trade_id, t.stock_name);
                                                            }}
                                                        >
                                                            <Trash2 size={15} /> Delete Holding
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Metrics Grid */}
                                    <div className="holding-card__metrics">
                                        <div className="holding-metric-item">
                                            <span className="holding-metric-label">Current CMP</span>
                                            <span className="holding-metric-val">{formatCurrency(cmp)}</span>
                                        </div>
                                        <div className="holding-metric-item">
                                            <span className="holding-metric-label">Avg Buy Price</span>
                                            <span className="holding-metric-val">{formatCurrency(entry)}</span>
                                        </div>
                                        <div className="holding-metric-item">
                                            <span className="holding-metric-label">Total Quantity</span>
                                            <span className="holding-metric-val">{qty} shares</span>
                                        </div>
                                        <div className="holding-metric-item">
                                            <span className="holding-metric-label">Current Value</span>
                                            <span className="holding-metric-val">{formatCurrency(cmp * qty)}</span>
                                        </div>
                                    </div>
                                </div>

                                <div className="holding-card__footer">
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                                        <span className="holding-weight-badge">{weight.toFixed(1)}% Weight</span>
                                        <span style={{ fontSize: '0.85rem', fontWeight: 700, color: isPos ? '#34d399' : '#f87171' }}>
                                            {isPos ? '+' : ''}{formatCurrency(pnl)}
                                        </span>
                                    </div>

                                    {t.status === 'OPEN' && (
                                        <div className="holding-card__actions">
                                            <button
                                                type="button"
                                                className="btn-holding-exit"
                                                onClick={() => {
                                                    setExitModalTrade(t);
                                                    setExitForm({
                                                        exit_price: cmp.toFixed(2),
                                                        exit_date: new Date().toISOString().split('T')[0],
                                                        exit_reason: 'Target Reached',
                                                        exit_notes: ''
                                                    });
                                                }}
                                            >
                                                Exit Position
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                /* ── TABLE VIEW ───────────────────────────────────────────── */
                <div className="table-responsive-container">
                    <table className="paper-table">
                        <thead>
                            <tr>
                                <SortHeader field="symbol" label="Holding Symbol" sortConfig={sortConfig} onSort={handleSort} />
                                <SortHeader field="entry" label="Avg Buy Price" sortConfig={sortConfig} onSort={handleSort} />
                                <SortHeader field="cmp" label={activeTab === 'EXITED' ? 'Exit Price' : 'CMP'} sortConfig={sortConfig} onSort={handleSort} />
                                <SortHeader field="qty" label="Qty" sortConfig={sortConfig} onSort={handleSort} />
                                <SortHeader field="invested" label="Invested Capital" sortConfig={sortConfig} onSort={handleSort} />
                                <SortHeader field="valuation" label={activeTab === 'EXITED' ? 'Realized Value' : 'Current Value'} sortConfig={sortConfig} onSort={handleSort} />
                                <SortHeader field="pnl" label="Gain / Loss (₹ & %)" sortConfig={sortConfig} onSort={handleSort} />
                                {activeTab === 'ACTIVE' && <th>Weight</th>}
                                <th>Target / Upside</th>
                                <th style={{ textAlign: 'right' }}>Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {sortedHoldings.map(t => {
                                const qty = Number(t.quantity || 0);
                                const entry = Number(t.entry_price || 0);
                                const rawCmp = prices[t.stock_name];
                                const cmpVal = rawCmp ? parseFloat(String(rawCmp).replace(/,/g, '')) : null;
                                const cmp = (cmpVal !== null && !isNaN(cmpVal)) ? cmpVal : entry;

                                const invested = entry * qty;
                                let pnl = 0;
                                let pnlPct = 0;

                                if (t.status === 'CLOSED') {
                                    pnl = Number(t.total_pnl || 0);
                                    pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
                                } else {
                                    pnl = (cmp - entry) * qty;
                                    pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
                                }

                                const isPos = pnl >= 0;
                                const weight = portfolioMetrics.totalValuation > 0 ? ((cmp * qty) / portfolioMetrics.totalValuation) * 100 : 0;
                                const targetPrice = Number(t.target || 0);
                                const upsidePct = entry > 0 && targetPrice > entry ? (((targetPrice - entry) / entry) * 100).toFixed(1) : null;
                                const detectedSplit = t.status === 'OPEN' ? detectPotentialSplit(entry, cmp) : null;

                                return (
                                    <tr key={t.trade_id} style={{ position: 'relative', zIndex: openMenuTradeId === t.trade_id ? 100 : undefined }}>
                                        <td data-label="Holding" className="portfolio-table-symbol-cell">
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                <StockLogo symbol={t.stock_name} size={30} />
                                                <div>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                        <strong style={{ color: 'var(--color-text)', fontSize: '0.92rem' }}>{t.stock_name}</strong>
                                                        {detectedSplit && (
                                                            <button
                                                                type="button"
                                                                className="watchdog-split-pill"
                                                                title={detectedSplit.desc}
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    setCorporateActionModal({ trade: t, action: detectedSplit.action, ratio: detectedSplit.ratio });
                                                                }}
                                                            >
                                                                <Sparkles size={11} /> {detectedSplit.label}
                                                            </button>
                                                        )}
                                                    </div>
                                                    <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                                                        {fmtDate(t.trade_date || t.created_at)}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        <td data-label="Avg Buy">{formatCurrency(entry)}</td>
                                        <td data-label={activeTab === 'EXITED' ? 'Exit Price' : 'CMP'}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <strong style={{ color: 'var(--color-text)' }}>
                                                    {formatCurrency(activeTab === 'EXITED' ? t.exit_price : cmp)}
                                                </strong>
                                                {activeTab === 'ACTIVE' && (
                                                    <span className="live-indicator-dot" style={{ width: 6, height: 6 }} />
                                                )}
                                            </div>
                                        </td>
                                        <td data-label="Qty">{qty}</td>
                                        <td data-label="Invested">{formatCurrency(invested)}</td>
                                        <td data-label={activeTab === 'EXITED' ? 'Realized Value' : 'Current Value'}>{formatCurrency(activeTab === 'EXITED' ? (Number(t.exit_price || 0) * qty) : (cmp * qty))}</td>
                                        <td data-label="Gain / Loss">
                                            <div style={{ color: isPos ? '#34d399' : '#f87171', fontWeight: 700, textAlign: 'right' }}>
                                                {isPos ? '+' : ''}{formatCurrency(pnl)}
                                                <span style={{ fontSize: '0.78rem', opacity: 0.85, marginLeft: '6px' }}>
                                                    ({isPos ? '+' : ''}{pnlPct.toFixed(2)}%)
                                                </span>
                                            </div>
                                        </td>
                                        {activeTab === 'ACTIVE' && (
                                            <td data-label="Weight">
                                                <span className="holding-weight-badge">{weight.toFixed(1)}%</span>
                                            </td>
                                        )}
                                        <td data-label="Target">
                                            {targetPrice > 0 ? (
                                                <span style={{ color: '#38bdf8', fontSize: '0.85rem' }}>
                                                    ₹{targetPrice} {upsidePct && <span style={{ opacity: 0.8 }}>({upsidePct}%)</span>}
                                                </span>
                                            ) : (
                                                <span style={{ color: '#64748b' }}>—</span>
                                            )}
                                        </td>
                                        <td data-label="Actions" style={{ textAlign: 'right' }}>
                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                                                {t.status === 'OPEN' && (
                                                    <button
                                                        type="button"
                                                        className="btn-holding-exit"
                                                        onClick={() => {
                                                            setExitModalTrade(t);
                                                            setExitForm({
                                                                exit_price: cmp.toFixed(2),
                                                                exit_date: new Date().toISOString().split('T')[0],
                                                                exit_reason: 'Target Reached',
                                                                exit_notes: ''
                                                            });
                                                        }}
                                                    >
                                                        Exit
                                                    </button>
                                                )}

                                                {/* Three Dots Menu */}
                                                <div className="trade-dots-container" onClick={(e) => e.stopPropagation()}>
                                                    <button
                                                        type="button"
                                                        className={`trade-dots-btn ${openMenuTradeId === t.trade_id ? 'active' : ''}`}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setOpenMenuTradeId(prev => prev === t.trade_id ? null : t.trade_id);
                                                        }}
                                                        title="Holding Options"
                                                    >
                                                        <MoreVertical size={16} />
                                                    </button>

                                                    {openMenuTradeId === t.trade_id && (
                                                        <div className="trade-dropdown-menu">
                                                            <button
                                                                type="button"
                                                                className="trade-dropdown-item"
                                                                onClick={() => {
                                                                    setOpenMenuTradeId(null);
                                                                    setViewTradeModal(t);
                                                                }}
                                                            >
                                                                <Eye size={15} /> View Thesis & Details
                                                            </button>

                                                            <button
                                                                type="button"
                                                                className="trade-dropdown-item"
                                                                onClick={() => {
                                                                    setOpenMenuTradeId(null);
                                                                    setViewTradeModal(t);
                                                                }}
                                                            >
                                                                <ScrollText size={15} /> Add Notes / Journal
                                                            </button>

                                                            {t.status === 'OPEN' && (
                                                                <button
                                                                    type="button"
                                                                    className="trade-dropdown-item item-exit"
                                                                    onClick={() => {
                                                                        setOpenMenuTradeId(null);
                                                                        handleOpenExitModal(t);
                                                                    }}
                                                                >
                                                                    <TrendingUp size={15} /> Book Profits / Exit
                                                                </button>
                                                            )}

                                                            <button
                                                                type="button"
                                                                className="trade-dropdown-item"
                                                                onClick={() => {
                                                                    setOpenMenuTradeId(null);
                                                                    setSelectedTradeIds(new Set([t.trade_id]));
                                                                    setShowAddToListModal(true);
                                                                }}
                                                            >
                                                                <Tag size={15} /> {(t.lists && t.lists.length > 0) ? 'Change List' : 'Add to List'}
                                                            </button>

                                                            {((t.lists && t.lists.length > 0) || selectedListId) && (
                                                                <button
                                                                    type="button"
                                                                    className="trade-dropdown-item"
                                                                    style={{ color: '#f59e0b' }}
                                                                    onClick={() => {
                                                                        setOpenMenuTradeId(null);
                                                                        handleRemoveSingleHoldingFromList(t.trade_id);
                                                                    }}
                                                                >
                                                                    <Tag size={15} /> Remove from List
                                                                </button>
                                                            )}

                                                            <Link
                                                                to={`/trades/${t.trade_id}?edit=true&from=portfolio`}
                                                                className="trade-dropdown-item item-primary"
                                                                onClick={() => setOpenMenuTradeId(null)}
                                                            >
                                                                <Pencil size={15} /> Edit Holding
                                                            </Link>

                                                            {t.status === 'OPEN' && (
                                                                <button
                                                                    type="button"
                                                                    className="trade-dropdown-item"
                                                                    onClick={() => {
                                                                        setOpenMenuTradeId(null);
                                                                        handleMoveToTrades(t);
                                                                    }}
                                                                >
                                                                    <TrendingUp size={15} /> Move to Active Trades (Swing)
                                                                </button>
                                                            )}
                                                            {t.status === 'OPEN' && (
                                                                <button
                                                                    type="button"
                                                                    className="trade-dropdown-item"
                                                                    onClick={() => {
                                                                        setOpenMenuTradeId(null);
                                                                        setCorporateActionModal({ trade: t });
                                                                    }}
                                                                >
                                                                    <Split size={15} /> Corporate Action / Split
                                                                </button>
                                                            )}

                                                            <div className="trade-dropdown-divider" />
                                                            <button
                                                                type="button"
                                                                className="trade-dropdown-item item-danger"
                                                                onClick={() => {
                                                                    setOpenMenuTradeId(null);
                                                                    handleDeleteHolding(t.trade_id, t.stock_name);
                                                                }}
                                                            >
                                                                <Trash2 size={15} /> Delete Holding
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {/* ── MODAL 1: Exit / Book Profits Modal ──────────────────────── */}
            {exitModalTrade && (
                <div className="paper-modal-overlay" onClick={() => setExitModalTrade(null)}>
                    <div className="paper-modal-box compact-exit-modal" onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: '0.75rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <TrendingUp size={20} color="#34d399" />
                                <h3 style={{ margin: 0, fontSize: '1.1rem', color: 'var(--color-text)', fontWeight: 800 }}>
                                    Exit Holding — {exitModalTrade.stock_name}
                                </h3>
                            </div>
                            <button
                                type="button"
                                className="btn-close-pad"
                                onClick={() => setExitModalTrade(null)}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        {exitError && (
                            <div style={{ background: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#f87171', padding: '0.5rem 0.75rem', borderRadius: '6px', fontSize: '0.82rem', marginBottom: '0.85rem' }}>
                                {exitError}
                            </div>
                        )}

                        <form onSubmit={handleExitSubmit}>
                            <div className="exit-summary-strip">
                                <div>
                                    <span style={{ color: '#94a3b8', display: 'block', fontSize: '0.72rem' }}>BUY PRICE</span>
                                    <strong>₹{Number(exitModalTrade.entry_price).toFixed(2)}</strong>
                                </div>
                                <div>
                                    <span style={{ color: '#94a3b8', display: 'block', fontSize: '0.72rem' }}>QUANTITY</span>
                                    <strong>{exitModalTrade.quantity} shares</strong>
                                </div>
                                <div>
                                    <span style={{ color: '#94a3b8', display: 'block', fontSize: '0.72rem' }}>INVESTED</span>
                                    <strong>{formatCurrency(Number(exitModalTrade.entry_price) * Number(exitModalTrade.quantity))}</strong>
                                </div>
                            </div>

                            {Number(exitForm.quantity) > 0 && Number(exitForm.quantity) < exitModalTrade.quantity && (
                                <div style={{
                                    background: 'rgba(212, 175, 55, 0.12)',
                                    border: '1px solid rgba(212, 175, 55, 0.35)',
                                    borderRadius: '8px',
                                    padding: '0.65rem 0.85rem',
                                    marginBottom: '0.85rem',
                                    fontSize: '0.82rem',
                                    color: '#fef08a'
                                }}>
                                    <strong>⚡ Partial Booking Detected:</strong> Booking <strong>{exitForm.quantity}</strong> of <strong>{exitModalTrade.quantity} shares</strong>.
                                    The remaining <strong>{exitModalTrade.quantity - Number(exitForm.quantity)} shares</strong> will remain in your portfolio.
                                    <div style={{ marginTop: '2px', color: 'var(--color-text-dim)', fontSize: '0.78rem' }}>
                                        * Please provide the partial booking reason and thesis below.
                                    </div>
                                </div>
                            )}

                            <div className="exit-form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.75rem' }}>
                                <div>
                                    <label className="form-label" style={{ fontSize: '0.78rem' }}>Exit Price (₹) *</label>
                                    <input
                                        type="number"
                                        step="any"
                                        className="form-input"
                                        value={exitForm.exit_price}
                                        onChange={(e) => setExitForm(prev => ({ ...prev, exit_price: e.target.value }))}
                                        placeholder="e.g. 2850.00"
                                        required
                                        autoFocus
                                    />
                                </div>
                                <div>
                                    <label className="form-label" style={{ fontSize: '0.78rem' }}>Exit Quantity *</label>
                                    <input
                                        type="number"
                                        className="form-input"
                                        value={exitForm.quantity}
                                        onChange={(e) => setExitForm(prev => ({ ...prev, quantity: e.target.value }))}
                                        max={exitModalTrade.quantity}
                                        min="1"
                                        required
                                    />
                                </div>
                                <div>
                                    <label className="form-label" style={{ fontSize: '0.78rem' }}>Exit Date *</label>
                                    <input
                                        type="date"
                                        className="form-input"
                                        value={exitForm.exit_date}
                                        onChange={(e) => setExitForm(prev => ({ ...prev, exit_date: e.target.value }))}
                                        required
                                    />
                                </div>
                            </div>

                            <div style={{ marginBottom: '0.85rem' }}>
                                <label className="form-label" style={{ fontSize: '0.78rem' }}>Exit Reason</label>
                                <select
                                    className="form-input"
                                    value={exitForm.exit_reason}
                                    onChange={(e) => setExitForm(prev => ({ ...prev, exit_reason: e.target.value }))}
                                >
                                    <option value="Partial Profit Booking">Partial Profit Booking</option>
                                    <option value="Target Reached">Target Reached / Profit Booked</option>
                                    <option value="Fundamental Change">Fundamental Thesis Changed</option>
                                    <option value="Portfolio Rebalancing">Portfolio Rebalancing</option>
                                    <option value="Stop Loss Hit">Stop Loss Hit</option>
                                    <option value="Capital Allocation">Capital Needed for Better Opportunity</option>
                                    <option value="Other">Other</option>
                                </select>
                            </div>

                            <div style={{ marginBottom: '1.25rem' }}>
                                <label className="form-label" style={{ fontSize: '0.78rem' }}>
                                    {Number(exitForm.quantity) > 0 && Number(exitForm.quantity) < exitModalTrade.quantity
                                        ? 'Partial Booking Reason & Thesis * (Required for partial booking)'
                                        : 'Exit Notes & Thesis'}
                                </label>
                                <textarea
                                    className="exit-notes-input"
                                    placeholder={Number(exitForm.quantity) > 0 && Number(exitForm.quantity) < exitModalTrade.quantity
                                        ? 'Reason for partial booking, why taking partial profits now, thesis for remaining shares...'
                                        : 'Record reason for exit, performance notes, learnings...'}
                                    value={exitForm.exit_notes}
                                    onChange={(e) => setExitForm(prev => ({ ...prev, exit_notes: e.target.value }))}
                                    required={Number(exitForm.quantity) > 0 && Number(exitForm.quantity) < exitModalTrade.quantity}
                                />
                            </div>

                            <div className="portfolio-modal-footer">
                                <button
                                    type="button"
                                    className="btn-paper-cancel"
                                    onClick={() => setExitModalTrade(null)}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="btn-paper-confirm"
                                    disabled={exitingTrade}
                                >
                                    {exitingTrade ? 'Exiting...' : 'Confirm Exit & Record Return'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ── MODAL 2: View Thesis & Details Quick Modal ─────────────── */}
            {viewTradeModal && (
                <div className="paper-modal-overlay" onClick={() => setViewTradeModal(null)}>
                    <div className="paper-modal-box clean-trade-details-modal" onClick={e => e.stopPropagation()}>
                        <div className="clean-details-header">
                            <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '4px' }}>
                                    <StockLogo symbol={viewTradeModal.stock_name} size={34} />
                                    <h2 style={{ margin: 0, fontSize: '1.45rem', fontWeight: 800, color: 'var(--color-text)', letterSpacing: '-0.02em' }}>
                                        {viewTradeModal.stock_name}
                                    </h2>
                                    <span style={{
                                        color: '#10b981',
                                        background: 'rgba(16, 185, 129, 0.12)',
                                        padding: '2px 8px', borderRadius: '4px', fontSize: '0.78rem', fontWeight: 700
                                    }}>
                                        ▲ LONG
                                    </span>
                                    <span className="holding-weight-badge">
                                        {viewTradeModal.mode || 'LONG TERM'}
                                    </span>
                                    <span className={`badge ${viewTradeModal.status === 'CLOSED' ? 'badge--green' : 'badge--yellow'}`}>
                                        {viewTradeModal.status || 'OPEN'}
                                    </span>
                                </div>
                                <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
                                    Purchased on {fmtDate(viewTradeModal.trade_date || viewTradeModal.created_at)}
                                    {viewTradeModal.conviction_level && ` • Conviction: ${viewTradeModal.conviction_level}/5`}
                                    {viewTradeModal.exit_date && ` • Exited: ${fmtDate(viewTradeModal.exit_date)}`}
                                </div>
                            </div>
                            <button
                                type="button"
                                className="btn-close-pad"
                                onClick={() => setViewTradeModal(null)}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        {/* Metric Highlights Grid */}
                        <div className="clean-details-metrics-grid">
                            <div className="clean-metric-card">
                                <span className="clean-metric-label">Buy Price</span>
                                <span className="clean-metric-val">₹{Number(viewTradeModal.entry_price || 0).toFixed(2)}</span>
                                <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{viewTradeModal.quantity} shares</span>
                            </div>
                            <div className="clean-metric-card">
                                <span className="clean-metric-label">{viewTradeModal.status === 'CLOSED' ? 'Exit Price' : 'Live CMP'}</span>
                                <span className="clean-metric-val" style={{ color: '#38bdf8' }}>
                                    ₹{Number(modalMetrics.curPrice || 0).toFixed(2)}
                                </span>
                                <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
                                    Invested: {formatCurrency(modalMetrics.invested)}
                                </span>
                            </div>
                            <div className="clean-metric-card">
                                <span className="clean-metric-label">{viewTradeModal.status === 'CLOSED' ? 'Realized P&L' : 'Unrealized P&L'}</span>
                                <span className="clean-metric-val" style={{ color: modalMetrics.pnl >= 0 ? '#34d399' : '#f87171' }}>
                                    {modalMetrics.pnl >= 0 ? '+' : ''}{formatCurrency(modalMetrics.pnl)}
                                </span>
                                <span style={{ fontSize: '0.75rem', fontWeight: 600, color: modalMetrics.pnl >= 0 ? '#34d399' : '#f87171' }}>
                                    {modalMetrics.pnl >= 0 ? '+' : ''}{modalMetrics.pnlPct.toFixed(2)}%
                                </span>
                            </div>
                            <div className="clean-metric-card">
                                <span className="clean-metric-label">Target & SL</span>
                                <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#34d399' }}>
                                    Tgt: {viewTradeModal.target ? `₹${Number(viewTradeModal.target).toLocaleString('en-IN')}` : '—'}
                                </div>
                                <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#f87171' }}>
                                    SL: {viewTradeModal.stop_loss ? `₹${Number(viewTradeModal.stop_loss).toLocaleString('en-IN')}` : '—'}
                                </div>
                            </div>
                        </div>

                        {/* Strategy & Fundamental Thesis */}
                        <div className="clean-section-box">
                            <div className="clean-section-title">Fundamental Investment Thesis & Strategy</div>
                            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.6rem', fontSize: '0.84rem' }}>
                                <div><span style={{ color: '#94a3b8' }}>Strategy: </span><strong style={{ color: 'var(--color-primary)' }}>{viewTradeModal.strategy || 'Value Investing'}</strong></div>
                                <div><span style={{ color: '#94a3b8' }}>Conviction: </span><strong style={{ color: 'var(--color-primary)' }}>{viewTradeModal.conviction_level || 5}/5</strong></div>
                                <div><span style={{ color: '#94a3b8' }}>Market Mood: </span><strong style={{ color: '#38bdf8' }}>{viewTradeModal.market_mood || 'NEUTRAL'}</strong></div>
                            </div>
                            {viewTradeModal.entry_notes && (
                                <div style={{ background: 'rgba(255,255,255,0.03)', padding: '0.65rem 0.85rem', borderRadius: '8px', borderLeft: '3px solid var(--color-primary)', fontSize: '0.85rem', color: '#e2e8f0', fontStyle: 'italic' }}>
                                    "{viewTradeModal.entry_notes}"
                                </div>
                            )}
                            {viewTradeModal.exit_notes && (
                                <div style={{ marginTop: '0.5rem', background: 'rgba(239,68,68,0.06)', padding: '0.65rem 0.85rem', borderRadius: '8px', borderLeft: '3px solid #ef4444', fontSize: '0.85rem', color: '#f87171' }}>
                                    <strong>Exit Notes:</strong> "{viewTradeModal.exit_notes}"
                                </div>
                            )}
                        </div>

                        {/* Client Allocations if present */}
                        {Array.isArray(viewTradeModal.clients) && viewTradeModal.clients.length > 0 && (
                            <div className="clean-section-box">
                                <div className="clean-section-title">Assigned Client Accounts ({viewTradeModal.clients.length})</div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                                    {viewTradeModal.clients.map((c, i) => (
                                        <span key={i} className="clean-client-chip">
                                            {c.name || `Client #${c.client_id}`}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Trade / Holding Notes & Journal */}
                        <div className="clean-section-box" style={{ marginBottom: '1rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                                <div className="clean-section-title" style={{ marginBottom: 0, display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <ScrollText size={14} /> Holding Notes & Journal {modalTradeNotes.length > 0 && `(${modalTradeNotes.length})`}
                                </div>
                            </div>

                            {/* Notes Timeline / List */}
                            {loadingModalNotes ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '0.6rem 0', color: '#94a3b8', fontSize: '0.82rem' }}>
                                    <span className="ts-spinner-ring" style={{ width: 14, height: 14 }} />
                                    <span>Loading holding notes & journal entries…</span>
                                </div>
                            ) : modalTradeNotes.length > 0 ? (
                                <div className="clean-notes-list" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '0.85rem', maxHeight: '160px', overflowY: 'auto', paddingRight: '4px' }}>
                                    {modalTradeNotes.map((n, i) => (
                                        <div key={n.note_id || i} style={{
                                            background: 'rgba(255, 255, 255, 0.03)',
                                            borderLeft: '3px solid var(--color-primary)',
                                            borderRadius: '6px',
                                            padding: '0.5rem 0.75rem',
                                            fontSize: '0.84rem'
                                        }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                                                <div style={{ color: '#e2e8f0', flex: 1, wordBreak: 'break-word', lineHeight: 1.4 }}>
                                                    {n.note_text}
                                                </div>
                                                <span style={{ fontSize: '0.7rem', color: '#64748b', whiteSpace: 'nowrap', flexShrink: 0 }}>
                                                    {n.created_at ? new Date(n.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' }) : ''}
                                                </span>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ) : null}

                            {/* Add Note Form */}
                            {modalNoteError && (
                                <div style={{ fontSize: '0.78rem', color: '#ef4444', marginBottom: '0.4rem' }}>
                                    {modalNoteError}
                                </div>
                            )}
                            <form onSubmit={handleAddModalNote} style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-end' }}>
                                <textarea
                                    className="form-input"
                                    rows={2}
                                    value={newModalNoteText}
                                    onChange={(e) => { setNewModalNoteText(e.target.value); setModalNoteError(''); }}
                                    placeholder="Add fundamental update, quarterly review, or thesis note…"
                                    style={{ flex: 1, fontSize: '0.84rem', resize: 'vertical', minHeight: '44px', padding: '0.5rem 0.65rem' }}
                                />
                                <button
                                    type="submit"
                                    className="btn-paper-confirm--gold"
                                    disabled={addingModalNote || !newModalNoteText.trim()}
                                    style={{
                                        fontSize: '0.84rem',
                                        padding: '0.55rem 1rem',
                                        borderRadius: '8px',
                                        height: '42px',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        whiteSpace: 'nowrap',
                                        opacity: (!newModalNoteText.trim() || addingModalNote) ? 0.5 : 1,
                                        cursor: (!newModalNoteText.trim() || addingModalNote) ? 'not-allowed' : 'pointer'
                                    }}
                                >
                                    <Plus size={15} strokeWidth={2.5} /> {addingModalNote ? 'Adding…' : 'Add Note'}
                                </button>
                            </form>
                        </div>

                        {/* Modal Actions Footer: Clean TradeSphere Luxury Buttons */}
                        <div className="portfolio-modal-footer">
                            {viewTradeModal.status === 'OPEN' && (
                                <>
                                    <button
                                        type="button"
                                        className="btn-portfolio-modal-trades"
                                        style={{ borderColor: 'rgba(212, 175, 55, 0.45)', color: '#d4af37' }}
                                        onClick={() => {
                                            const t = viewTradeModal;
                                            setViewTradeModal(null);
                                            setCorporateActionModal({ trade: t });
                                        }}
                                        title="Apply Stock Split, Bonus Issue or Reverse Split"
                                    >
                                        <Split size={15} /> Corporate Action / Split
                                    </button>
                                    <button
                                        type="button"
                                        className="btn-portfolio-modal-trades"
                                        onClick={() => {
                                            const t = viewTradeModal;
                                            setViewTradeModal(null);
                                            handleMoveToTrades(t);
                                        }}
                                        title="Switch this holding back to Active Trades (Swing)"
                                    >
                                        <TrendingUp size={15} /> Move to Swing Trades
                                    </button>
                                    <button
                                        type="button"
                                        className="btn-portfolio-modal-exit"
                                        onClick={() => {
                                            const t = viewTradeModal;
                                            setViewTradeModal(null);
                                            handleOpenExitModal(t);
                                        }}
                                    >
                                        <TrendingUp size={15} /> Book Profits / Exit
                                    </button>
                                </>
                            )}
                            <button
                                type="button"
                                className="btn-portfolio-modal-close"
                                onClick={() => setViewTradeModal(null)}
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── MODAL 3: Add to List Modal ─────────────────────────────── */}
            {showAddToListModal && (
                <div className="paper-modal-overlay" onClick={() => setShowAddToListModal(false)}>
                    <div className="paper-modal-box" style={{ maxWidth: '420px' }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <Tag size={18} color="var(--color-gold, #d4af37)" />
                                <h3 style={{ margin: 0, fontSize: '1.1rem', color: 'var(--color-text)', fontWeight: 700 }}>
                                    Assign to Investment List
                                </h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowAddToListModal(false)}
                                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px' }}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <p style={{ margin: '0 0 0.75rem 0', fontSize: '0.8rem', color: '#94a3b8' }}>
                            Note: Each holding belongs to at most one list at a time. Selecting a list will assign or move the holding.
                        </p>
                        {tradeLists.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '1.5rem 0', color: '#94a3b8', fontSize: '0.88rem' }}>
                                No lists created yet. Create your first list below.
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1.25rem', maxHeight: '240px', overflowY: 'auto' }}>
                                {tradeLists.map(list => {
                                    const singleHolding = selectedTradeIds.size === 1 ? trades.find(t => selectedTradeIds.has(t.trade_id)) : null;
                                    const isCurrent = singleHolding?.lists?.some(l => l.list_id === list.list_id);
                                    return (
                                        <button
                                            key={list.list_id}
                                            type="button"
                                            className="trade-dropdown-item"
                                            style={{ padding: '0.65rem 0.85rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.06)', width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
                                            onClick={() => handleAssignToList(list.list_id)}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, textAlign: 'left' }}>
                                                <span className="trade-list-color-dot" style={{ background: list.color || 'var(--color-primary)' }} />
                                                <div>
                                                    <div style={{ fontWeight: 600, color: 'var(--color-text)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                        {list.name}
                                                        {isCurrent && (
                                                            <span style={{ fontSize: '0.7rem', color: 'var(--color-gold)', fontWeight: 600, background: 'rgba(212,175,55,0.12)', padding: '1px 5px', borderRadius: '4px' }}>
                                                                Current List
                                                            </span>
                                                        )}
                                                    </div>
                                                    {list.description && <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>{list.description}</div>}
                                                </div>
                                            </div>
                                            <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{list.trade_count} holdings</span>
                                        </button>
                                    );
                                })}
                            </div>
                        )}

                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.85rem', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                            <button
                                type="button"
                                className="btn-new-list"
                                onClick={() => {
                                    setShowAddToListModal(false);
                                    setShowCreateListModal(true);
                                }}
                            >
                                <Plus size={14} /> Create New List
                            </button>
                            <button
                                type="button"
                                className="btn-paper-cancel"
                                onClick={() => setShowAddToListModal(false)}
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── MODAL 4: Create List Modal ─────────────────────────────── */}
            {showCreateListModal && (
                <div className="paper-modal-overlay" onClick={() => setShowCreateListModal(false)}>
                    <div className="paper-modal-box" style={{ maxWidth: '420px' }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <Plus size={18} color="var(--color-gold, #d4af37)" />
                                <h3 style={{ margin: 0, fontSize: '1.1rem', color: 'var(--color-text)', fontWeight: 700 }}>
                                    Create New Portfolio List
                                </h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowCreateListModal(false)}
                                style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px' }}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <form onSubmit={handleCreateList}>
                            <div style={{ marginBottom: '1rem' }}>
                                <label className="form-label" style={{ fontSize: '0.78rem' }}>List Name *</label>
                                <input
                                    type="text"
                                    className="form-input"
                                    placeholder="e.g. Core Compounding, High Dividend, Smallcap Growth"
                                    value={newListName}
                                    onChange={(e) => setNewListName(e.target.value)}
                                    required
                                    autoFocus
                                />
                            </div>

                            <div style={{ marginBottom: '1rem' }}>
                                <label className="form-label" style={{ fontSize: '0.78rem' }}>Description (Optional)</label>
                                <input
                                    type="text"
                                    className="form-input"
                                    placeholder="Brief thesis for this basket of stocks"
                                    value={newListDesc}
                                    onChange={(e) => setNewListDesc(e.target.value)}
                                />
                            </div>

                            <div style={{ marginBottom: '1.25rem' }}>
                                <label className="form-label" style={{ fontSize: '0.78rem' }}>Color Tag</label>
                                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                    {ALLOCATION_COLORS.map(c => (
                                        <button
                                            key={c}
                                            type="button"
                                            onClick={() => setNewListColor(c)}
                                            style={{
                                                width: 26,
                                                height: 26,
                                                borderRadius: '50%',
                                                background: c,
                                                border: newListColor === c ? '2.5px solid #fff' : '1px solid transparent',
                                                cursor: 'pointer',
                                                boxShadow: newListColor === c ? '0 0 8px rgba(255,255,255,0.6)' : 'none'
                                            }}
                                        />
                                    ))}
                                </div>
                            </div>

                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
                                <button
                                    type="button"
                                    className="btn-paper-cancel"
                                    onClick={() => setShowCreateListModal(false)}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="btn-paper-confirm--gold"
                                >
                                    Create List
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
            {/* ── MODAL: Corporate Action & Position Adjustment Wizard ── */}
            {corporateActionModal && (
                <CorporateActionModal
                    trade={corporateActionModal.trade}
                    initialAction={corporateActionModal.action || 'STOCK_SPLIT'}
                    initialRatio={corporateActionModal.ratio || { from: 1, to: 10 }}
                    onClose={() => setCorporateActionModal(null)}
                    onSuccess={() => {
                        setCorporateActionModal(null);
                        fetchTrades();
                    }}
                />
            )}

            <AccountRequiredModal
                isOpen={showAccountRequiredModal}
                onClose={() => setShowAccountRequiredModal(false)}
                actionLabel="add a holding to your portfolio"
            />
        </div>
    );
}

function SortHeader({ field, label, sortConfig, onSort, align = 'left' }) {
    const isSorted = sortConfig.key === field;
    return (
        <th
            onClick={() => onSort(field)}
            style={{ cursor: 'pointer', userSelect: 'none', textAlign: align }}
            title={`Sort by ${label}`}
        >
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', justifyContent: align === 'right' ? 'flex-end' : 'flex-start' }}>
                <span>{label}</span>
                <span style={{ fontSize: '0.65rem', opacity: isSorted ? 1 : 0.35, color: isSorted ? 'var(--color-primary)' : 'inherit' }}>
                    {isSorted ? (sortConfig.direction === 'asc' ? '▲' : '▼') : '↕'}
                </span>
            </div>
        </th>
    );
}
