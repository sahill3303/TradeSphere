import { useState, useEffect } from 'react';
import {
    Users, Coins, Sparkles, BarChart2, TrendingUp, ClipboardList,
    PenTool, ChevronRight, Triangle, Info, Plus, Calendar,
    Sun, Moon, Sunrise, Briefcase, Microscope, Zap, PieChart
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/axios';
import DailyNews from '../../components/dashboard/DailyNews';
import Profitability from '../../components/dashboard/Profitability';
import { usePreferences } from '../../context/PreferencesContext';
import { useAuth } from '../../context/AuthContext';
import {
    getDashboardCache,
    setDashboardCache,
    hasDashboardBootSynced,
    markDashboardBootSynced,
    resolveDashboardUserKey,
    isSamePayload,
} from '../../utils/dashboardCache';
import { KpiSkeleton, ChartSkeleton, TableSkeleton } from '../../components/common/Skeleton';
import StockLogo from '../../components/common/StockLogo';
import AccountRequiredModal from '../../components/common/AccountRequiredModal';
import { UserAvatar } from '../../components/common/AvatarPicker';
import { resolveAvatarUrl } from '../../utils/profileAvatars';
import '../trades/PaperTrade.css';

// Safe date formatter (DD/MM/YYYY, no timezone issues)
function fmtDate(val) {
    if (!val) return '—';
    const s = val instanceof Date ? val.toISOString() : String(val);
    const m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
}

function fmtLakhs(val) {
    if (val === null || val === undefined) return '—';
    const num = Number(val);
    const abs = Math.abs(num);
    const sign = num >= 0 ? '+' : '-';
    if (abs < 1000) {
        return sign + '₹' + abs;
    }
    if (abs < 100000) {
        return sign + '₹' + (abs / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    }
    return sign + '₹' + (abs / 100000).toFixed(2) + 'L';
}

function fmtLakhsPlain(val) {
    if (val === null || val === undefined) return '—';
    const num = Number(val);
    const abs = Math.abs(num);
    if (abs < 1000) {
        return '₹' + abs;
    }
    if (abs < 100000) {
        return '₹' + (abs / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    }
    return '₹' + (abs / 100000).toFixed(2) + 'L';
}

// Icon components (inline SVG-like characters for stat cards)
const STAT_ICONS = {
    'Total Clients': <Users size={16} />,
    'Total Trades': <TrendingUp size={16} />,
    'Total Capital': <Coins size={16} />,
    'Realised P&L': <BarChart2 size={16} />,
};

const STAT_COLORS = {
    'Total Clients': 'var(--color-gold)',
    'Total Trades': '#60A5FA',
    'Total Capital': 'var(--color-success)',
    'Realised P&L': 'var(--color-warning)',
};

export default function Dashboard() {
    const { optionalFeatures } = usePreferences();
    const { user } = useAuth();
    const navigate = useNavigate();
    const userKey = resolveDashboardUserKey(user);
    const initialCache = getDashboardCache(userKey);

    const [summary, setSummary] = useState(() => initialCache?.summary ?? null);
    const [loading, setLoading] = useState(() => !initialCache?.summary);
    const [error, setError] = useState(null);

    const [recentTrades, setRecentTrades] = useState(() =>
        Array.isArray(initialCache?.recentTrades) ? initialCache.recentTrades : []
    );
    const [tradesLoading, setTradesLoading] = useState(() => !Array.isArray(initialCache?.recentTrades));
    const [tradesError, setTradesError] = useState(null);

    const [monthlyPerformance, setMonthlyPerformance] = useState(() =>
        Array.isArray(initialCache?.monthlyPerformance) ? initialCache.monthlyPerformance : []
    );
    const [monthlyLoading, setMonthlyLoading] = useState(() => !Array.isArray(initialCache?.monthlyPerformance));
    const [monthlyError, setMonthlyError] = useState(null);
    const [hoveredMonth, setHoveredMonth] = useState(null);
    const [perfChartMode, setPerfChartMode] = useState('bars'); // 'bars' | 'equity'
    const [perfYear, setPerfYear] = useState('LATEST'); // 'LATEST' | 'ALL' | 'YYYY'
    const [showAccountRequiredModal, setShowAccountRequiredModal] = useState(false);

    const handleOpenTradeClick = () => {
        if (summary && Number(summary.totalClients || 0) === 0) {
            setShowAccountRequiredModal(true);
            return;
        }
        navigate('/trades/open');
    };

    useEffect(() => {
        sessionStorage.removeItem('justLoggedIn');
        sessionStorage.removeItem('ts_welcome_open');

        if (!userKey) return;

        const cached = getDashboardCache(userKey);
        const hasCachedSummary = Boolean(cached?.summary);
        const hasCachedTrades = Array.isArray(cached?.recentTrades);
        const hasCachedMonthly = Array.isArray(cached?.monthlyPerformance);
        const isComplete = hasCachedSummary && hasCachedTrades && hasCachedMonthly;

        const shouldFetch =
            !isComplete ||
            Boolean(cached?.dirtyDashboard) ||
            !hasDashboardBootSynced(userKey, 'dashboard');

        if (!shouldFetch) {
            return;
        }

        let cancelled = false;

        Promise.allSettled([
            api.get('/dashboard/summary'),
            api.get('/dashboard/recent-trades'),
            api.get('/dashboard/monthly-performance'),
        ]).then(([sumRes, tradesRes, monthlyRes]) => {
            if (cancelled) return;
            const cachePatch = {};
            let allOk = true;

            if (sumRes.status === 'fulfilled') {
                const nextSummary = sumRes.value.data;
                setSummary((prev) => (isSamePayload(prev, nextSummary) ? prev : nextSummary));
                setError(null);
                cachePatch.summary = nextSummary;
            } else {
                allOk = false;
                if (!hasCachedSummary) setError('Failed to load summary.');
            }
            setLoading(false);

            if (tradesRes.status === 'fulfilled') {
                const nextTrades = tradesRes.value.data;
                setRecentTrades((prev) => (isSamePayload(prev, nextTrades) ? prev : nextTrades));
                setTradesError(null);
                cachePatch.recentTrades = nextTrades;
            } else {
                allOk = false;
                if (!hasCachedTrades) setTradesError('Failed to load recent trades.');
            }
            setTradesLoading(false);

            if (monthlyRes.status === 'fulfilled') {
                const nextMonthly = monthlyRes.value.data;
                setMonthlyPerformance((prev) => (isSamePayload(prev, nextMonthly) ? prev : nextMonthly));
                setMonthlyError(null);
                cachePatch.monthlyPerformance = nextMonthly;
            } else {
                allOk = false;
                if (!hasCachedMonthly) setMonthlyError('Failed to load monthly performance.');
            }
            setMonthlyLoading(false);

            if (allOk) {
                cachePatch.dirtyDashboard = false;
                markDashboardBootSynced(userKey, 'dashboard');
            }
            if (Object.keys(cachePatch).length > 0) {
                setDashboardCache(userKey, cachePatch);
            }
        });

        return () => {
            cancelled = true;
        };
    }, [userKey]);

    const SUMMARY_CARDS = summary ? [
        { label: 'Accounts', value: summary.totalClients },
        { label: 'Total Trades', value: summary.totalTrades },
        { label: 'Portfolio', value: fmtLakhsPlain(summary.portfolioInvested || 0) },
        {
            label: 'Realised P&L',
            value: fmtLakhs(summary.totalPnl),
            pnl: summary.totalPnl,
        },
    ] : [];

    const isBlankState = summary &&
        summary.totalClients === 0 &&
        summary.totalTrades === 0 &&
        (summary.portfolioHoldings || 0) === 0;

    const handleCardKeyDown = (e, path) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            navigate(path);
        }
    };

    const currentHour = new Date().getHours();
    const getGreeting = () => {
        if (currentHour < 12) return 'Good Morning';
        if (currentHour < 18) return 'Good Afternoon';
        return 'Good Evening';
    };

    const firstName = user?.name ? user.name.split(' ')[0] : 'Trader';
    const greeting = `${getGreeting()}, ${firstName}`;

    return (
        <div className="page">
            {/* Header */}
            <div className="dashboard-header">
                <div className="dashboard-header__left">
                    <div className="dashboard-header__title-row">
                        <span className="dashboard-greeting-icon">
                            {currentHour < 18 ? (
                                currentHour < 12 ? (
                                    <Sunrise size={19} className="text-gold" />
                                ) : (
                                    <Sun size={19} className="text-gold" />
                                )
                            ) : (
                                <Moon size={19} className="text-gold" />
                            )}
                        </span>
                        <h2 className="dashboard-header__title">{greeting}</h2>
                    </div>
                    <p className="dashboard-header__subtitle">Discipline today. A better tomorrow.</p>
                </div>

                <div className="dashboard-header__actions">
                    <div className="dashboard-date-badge hide-mobile">
                        <Calendar size={13} />
                        <span>{new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                    </div>
                    <button
                        className="dashboard-action-btn dashboard-action-btn--secondary"
                        onClick={() => navigate('/paper-trade')}
                        title="Open paper trading terminal"
                    >
                        <Briefcase size={14} />
                        <span>Open Paper Trade</span>
                    </button>
                    <button
                        className="dashboard-action-btn dashboard-action-btn--primary"
                        onClick={handleOpenTradeClick}
                        title="Log a new trade"
                    >
                        <Plus size={15} strokeWidth={2.5} />
                        <span>Open Trade</span>
                    </button>
                </div>
            </div>

            {/* Errors */}
            {error && <div className="alert alert--error">{error}</div>}

            {/* ── Onboarding / Intro Guide for New Users ── */}
            {!loading && !error && isBlankState && (
                <div className="onboarding-guide">
                    {/* Header Banner */}
                    <div className="onboarding-hero">
                        {resolveAvatarUrl(user?.preferences?.avatar) ? (
                            <div className="onboarding-hero__avatar">
                                <UserAvatar user={user} />
                            </div>
                        ) : (
                            <div className="onboarding-hero__sparkle"><Sparkles size={32} color="var(--color-gold)" /></div>
                        )}
                        <h2>Welcome to TradeSphere, {firstName} — Start Here!</h2>
                        <p>Ready to build smarter market habits? Explore companies in Research, practice risk-free in Paper Trading, or add your Demat account below whenever you&apos;re set to track real trades.</p>
                    </div>

                    {/* Dashboard Metrics Explained */}
                    <div className="onboarding-section">
                        <h3><BarChart2 size={24} style={{ marginRight: '8px', verticalAlign: 'middle' }} /> What Your Numbers Mean</h3>
                        <p className="onboarding-section__subtitle">Once you add an account or log your first trade, these 4 cards update on their own:</p>

                        <div className="onboarding-grid">
                            <div className="onboarding-card">
                                <div className="onboarding-card__icon" style={{ color: 'var(--color-gold)', background: 'var(--color-gold-soft)' }}><Users size={24} /></div>
                                <h4>Your Accounts</h4>
                                <p>Shows how many Demat accounts you track — your own (e.g. Zerodha, Groww), or accounts you manage for your family and friends.</p>
                            </div>
                            <div className="onboarding-card">
                                <div className="onboarding-card__icon" style={{ color: '#60A5FA', background: 'rgba(96, 165, 250, 0.1)' }}><TrendingUp size={24} /></div>
                                <h4>Total Trades</h4>
                                <p>Counts how many real stock buys &amp; sells you have logged so far (both active and closed trades).</p>
                            </div>
                            <div className="onboarding-card">
                                <div className="onboarding-card__icon" style={{ color: 'var(--color-success)', background: 'var(--color-success-soft)' }}><PieChart size={24} /></div>
                                <h4>Portfolio</h4>
                                <p>Tracks your long-term investment holdings and total invested capital inside your Portfolio ledger.</p>
                            </div>
                            <div className="onboarding-card">
                                <div className="onboarding-card__icon" style={{ color: 'var(--color-warning)', background: 'var(--color-warning-soft)' }}><BarChart2 size={24} /></div>
                                <h4>Realised P&amp;L</h4>
                                <p>Net profit or loss you have actually booked after closing trades (positive = profit, negative = loss).</p>
                            </div>
                        </div>
                    </div>

                    {/* Features & Actions */}
                    <div className="onboarding-section">
                        <h3>How to Start in 4 Easy Steps</h3>
                        <p className="onboarding-section__subtitle">Follow these simple steps in order — clear even if you have never bought a share before:</p>

                        <div className="onboarding-steps-grid">
                            <div className="onboarding-action-row onboarding-step-card" style={{ '--step-delay': '0.05s' }}>
                                <div className="onboarding-step-num">1</div>
                                <div className="onboarding-action-row__content">
                                    <div className="onboarding-action-row__title">
                                        <span className="onboarding-action-row__emoji"><Users size={18} color="var(--color-gold)" /></span>
                                        <h4>Add Your Demat Account</h4>
                                    </div>
                                    <p>Before taking a real trade or adding a Portfolio stock (not needed for Paper Trading), save your Demat account &amp; capital — e.g. your own Zerodha or Mom&apos;s Groww for family and friends.</p>
                                </div>
                                <button className="onboarding-action-btn" onClick={() => navigate('/clients')}>
                                    Go to Your Accounts →
                                </button>
                            </div>

                            <div className="onboarding-action-row onboarding-step-card" style={{ '--step-delay': '0.12s' }}>
                                <div className="onboarding-step-num">2</div>
                                <div className="onboarding-action-row__content">
                                    <div className="onboarding-action-row__title">
                                        <span className="onboarding-action-row__emoji"><ClipboardList size={18} color="#38bdf8" /></span>
                                        <h4>Create a Watchlist &amp; Track Live Prices</h4>
                                    </div>
                                    <p>Make custom lists of companies you want to watch (like Tata, Reliance, HDFC) and track live market prices risk-free.</p>
                                </div>
                                <button className="onboarding-action-btn" onClick={() => navigate('/watchlist')}>
                                    Set Watchlist →
                                </button>
                            </div>

                            <div className="onboarding-action-row onboarding-step-card" style={{ '--step-delay': '0.19s' }}>
                                <div className="onboarding-step-num">3</div>
                                <div className="onboarding-action-row__content">
                                    <div className="onboarding-action-row__title">
                                        <span className="onboarding-action-row__emoji"><Microscope size={18} color="#a78bfa" /></span>
                                        <h4>Research Stocks Deeply</h4>
                                    </div>
                                    <p>Check multi-timeframe price charts with drawing tools, quarterly &amp; yearly profits, PE valuation, pros &amp; cons before investing real money.</p>
                                </div>
                                <button className="onboarding-action-btn" onClick={() => navigate('/analysis')}>
                                    Open Research →
                                </button>
                            </div>

                            <div className="onboarding-action-row onboarding-step-card" style={{ '--step-delay': '0.26s' }}>
                                <div className="onboarding-step-num">4</div>
                                <div className="onboarding-action-row__content">
                                    <div className="onboarding-action-row__title">
                                        <span className="onboarding-action-row__emoji"><TrendingUp size={18} color="#34d399" /></span>
                                        <h4>Create Portfolio or Open First Trade</h4>
                                    </div>
                                    <p>Track long-term shares in <strong>Portfolio</strong> or log short-term setups (Intraday, Swing, MTF) in <strong>Trades</strong> under your linked Demat account.</p>
                                </div>
                                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                                    <button className="onboarding-action-btn" onClick={() => navigate('/portfolio')}>
                                        <PieChart size={13} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px' }} /> Portfolio →
                                    </button>
                                    <button className="onboarding-action-btn onboarding-action-btn--primary" onClick={handleOpenTradeClick}>
                                        Open First Trade →
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Our Interesting Features */}
                    <div className="onboarding-section">
                        <h3>Explore Our Interesting Features</h3>
                        <p className="onboarding-section__subtitle">Extra tools built to help you learn safely, stay informed, and build discipline:</p>

                        <div className="onboarding-features-showcase">
                            <div className="onboarding-feature-tile" style={{ '--step-delay': '0.1s' }}>
                                <div className="onboarding-feature-tile__icon" style={{ background: 'rgba(250, 204, 21, 0.12)', color: '#facc15' }}>
                                    <Zap size={22} />
                                </div>
                                <h4>Market Intelligence</h4>
                                <p>Curated daily market headlines &amp; clear bullish/bearish sentiment tags so you understand what is moving stocks today.</p>
                                <button className="onboarding-action-btn" onClick={() => navigate('/intelligence')}>
                                    Open Intelligence →
                                </button>
                            </div>

                            <div className="onboarding-feature-tile" style={{ '--step-delay': '0.18s' }}>
                                <div className="onboarding-feature-tile__icon" style={{ background: 'rgba(96, 165, 250, 0.12)', color: '#60a5fa' }}>
                                    <PenTool size={22} />
                                </div>
                                <h4>Trading Notes</h4>
                                <p>Maintain your private finance journal with edit history — write why you picked a company, lessons learned &amp; setups.</p>
                                <button className="onboarding-action-btn" onClick={() => navigate('/notes')}>
                                    Open Notes →
                                </button>
                            </div>

                            <div className="onboarding-feature-tile" style={{ '--step-delay': '0.26s' }}>
                                <div className="onboarding-feature-tile__icon" style={{ background: 'rgba(52, 211, 153, 0.12)', color: '#34d399' }}>
                                    <Briefcase size={22} />
                                </div>
                                <h4>Paper Trading</h4>
                                <p>Add virtual money starting from ₹0 and practice buying/selling real shares risk-free — zero real cash or Demat needed.</p>
                                <button className="onboarding-action-btn" onClick={() => navigate('/paper-trade')}>
                                    Try Paper Trading →
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Stat Cards (For Existing Users) ── */}
            {!loading && !error && summary && !isBlankState && (
                <div className="dashboard-kpi-grid">
                    {/* Demat Accounts -> Your Accounts */}
                    <div
                        className="dashboard-kpi-card dashboard-kpi-card--clients dashboard-kpi-card--clickable"
                        style={{ '--card-delay': '0s' }}
                        role="button"
                        tabIndex={0}
                        onClick={() => navigate('/clients')}
                        onKeyDown={(e) => handleCardKeyDown(e, '/clients')}
                        title="Open Your Accounts"
                    >
                        <div className="dashboard-kpi-card__top">
                            <div className="dashboard-kpi-card__icon-box" style={{ background: 'var(--color-gold-soft)', color: 'var(--color-gold)' }}>
                                <Users size={18} />
                            </div>
                            <span className="dashboard-kpi-card__badge" style={{ background: 'var(--color-gold-soft)', color: 'var(--color-gold)' }}>
                                YOUR ACCOUNTS
                            </span>
                        </div>
                        <div className="dashboard-kpi-card__body">
                            <span className="dashboard-kpi-card__label">Demat Accounts</span>
                            <div className="dashboard-kpi-card__value text-gold">
                                {summary.totalClients}
                            </div>
                        </div>
                        <div className="dashboard-kpi-card__footer">
                            <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--color-gold)', flexShrink: 0 }} />
                            <span>Your linked &amp; family accounts</span>
                            <span className="dashboard-kpi-card__arrow-chip" aria-hidden="true">
                                <ChevronRight size={13} />
                            </span>
                        </div>
                    </div>

                    {/* Total Trades -> Trades */}
                    <div
                        className="dashboard-kpi-card dashboard-kpi-card--trades dashboard-kpi-card--clickable"
                        style={{ '--card-delay': '0.05s' }}
                        role="button"
                        tabIndex={0}
                        onClick={() => navigate('/trades')}
                        onKeyDown={(e) => handleCardKeyDown(e, '/trades')}
                        title="Open Trades"
                    >
                        <div className="dashboard-kpi-card__top">
                            <div className="dashboard-kpi-card__icon-box" style={{ background: 'rgba(56, 189, 248, 0.12)', color: '#38BDF8' }}>
                                <TrendingUp size={18} />
                            </div>
                            <span className="dashboard-kpi-card__badge" style={{ background: 'rgba(56, 189, 248, 0.12)', color: '#38BDF8' }}>
                                TRADES
                            </span>
                        </div>
                        <div className="dashboard-kpi-card__body">
                            <span className="dashboard-kpi-card__label">Total Trades</span>
                            <div className="dashboard-kpi-card__value" style={{ color: '#60A5FA' }}>
                                {summary.totalTrades}
                            </div>
                        </div>
                        <div className="dashboard-kpi-card__footer">
                            <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#60A5FA', flexShrink: 0 }} />
                            <span>{(summary.wins || 0)} wins · {(summary.losses || 0)} losses closed</span>
                            <span className="dashboard-kpi-card__arrow-chip" aria-hidden="true">
                                <ChevronRight size={13} />
                            </span>
                        </div>
                    </div>

                    {/* Portfolio -> Portfolio */}
                    <div
                        className="dashboard-kpi-card dashboard-kpi-card--capital dashboard-kpi-card--clickable"
                        style={{ '--card-delay': '0.1s' }}
                        role="button"
                        tabIndex={0}
                        onClick={() => navigate('/portfolio')}
                        onKeyDown={(e) => handleCardKeyDown(e, '/portfolio')}
                        title="Open Portfolio"
                    >
                        <div className="dashboard-kpi-card__top">
                            <div className="dashboard-kpi-card__icon-box" style={{ background: 'var(--color-success-soft)', color: 'var(--color-success)' }}>
                                <PieChart size={18} />
                            </div>
                            <span className="dashboard-kpi-card__badge" style={{ background: 'var(--color-success-soft)', color: 'var(--color-success)' }}>
                                PORTFOLIO
                            </span>
                        </div>
                        <div className="dashboard-kpi-card__body">
                            <span className="dashboard-kpi-card__label">Portfolio</span>
                            <div className="dashboard-kpi-card__value text-success">
                                {fmtLakhsPlain(summary.portfolioInvested || 0)}
                            </div>
                        </div>
                        <div className="dashboard-kpi-card__footer">
                            <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--color-success)', flexShrink: 0 }} />
                            <span>{(summary.portfolioHoldings || 0)} active {(summary.portfolioHoldings || 0) === 1 ? 'holding' : 'holdings'}</span>
                            <span className="dashboard-kpi-card__arrow-chip" aria-hidden="true">
                                <ChevronRight size={13} />
                            </span>
                        </div>
                    </div>

                    {/* Realised P&L -> Historical Journal Log */}
                    <div
                        className={`dashboard-kpi-card dashboard-kpi-card--clickable ${summary.totalPnl >= 0 ? 'dashboard-kpi-card--pnl-pos' : 'dashboard-kpi-card--pnl-neg'}`}
                        style={{ '--card-delay': '0.15s' }}
                        role="button"
                        tabIndex={0}
                        onClick={() => navigate('/trades?tab=CLOSED')}
                        onKeyDown={(e) => handleCardKeyDown(e, '/trades?tab=CLOSED')}
                        title="Open Historical Journal Log"
                    >
                        <div className="dashboard-kpi-card__top">
                            <div className="dashboard-kpi-card__icon-box" style={{
                                background: summary.totalPnl >= 0 ? 'var(--color-success-soft)' : 'var(--color-danger-soft)',
                                color: summary.totalPnl >= 0 ? 'var(--color-success)' : 'var(--color-danger)'
                            }}>
                                <BarChart2 size={18} />
                            </div>
                            <span className="dashboard-kpi-card__badge" style={{
                                background: summary.totalPnl >= 0 ? 'var(--color-success-soft)' : 'var(--color-danger-soft)',
                                color: summary.totalPnl >= 0 ? 'var(--color-success)' : 'var(--color-danger)',
                            }}>
                                {summary.totalPnl >= 0 ? 'NET PROFIT' : 'DRAWDOWN'}
                            </span>
                        </div>
                        <div className="dashboard-kpi-card__body">
                            <span className="dashboard-kpi-card__label">
                                Realised P&L
                                <span
                                    className="custom-tooltip custom-tooltip--right"
                                    data-tooltip="* Realised P&L is gross (before brokerage & taxes) across closed trades."
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    <Info size={12} color="var(--color-text-muted)" />
                                </span>
                            </span>
                            <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem', flexWrap: 'wrap' }}>
                                <div className="dashboard-kpi-card__value" style={{ color: summary.totalPnl >= 0 ? '#34d399' : '#f87171' }}>
                                    {fmtLakhs(summary.totalPnl)}
                                </div>
                                {Number(summary.totalCapital) > 0 && (
                                    <span style={{
                                        fontSize: '0.75rem',
                                        fontWeight: 700,
                                        padding: '2px 7px',
                                        borderRadius: '6px',
                                        background: summary.totalPnl >= 0 ? 'rgba(52, 211, 153, 0.14)' : 'rgba(248, 113, 113, 0.14)',
                                        color: summary.totalPnl >= 0 ? '#34d399' : '#f87171',
                                    }}>
                                        {summary.totalPnl >= 0 ? '+' : ''}{((Number(summary.totalPnl) / Number(summary.totalCapital)) * 100).toFixed(1)}% ROI
                                    </span>
                                )}
                            </div>
                        </div>
                        <div className="dashboard-kpi-card__footer" style={{ color: summary.totalPnl >= 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
                            {summary.totalPnl >= 0 ? (
                                <Triangle size={8} fill="currentColor" style={{ flexShrink: 0 }} />
                            ) : (
                                <Triangle size={8} fill="currentColor" style={{ transform: 'rotate(180deg)', flexShrink: 0 }} />
                            )}
                            <span>Historical Journal Log</span>
                            <span className="dashboard-kpi-card__arrow-chip" aria-hidden="true">
                                <ChevronRight size={13} />
                            </span>
                        </div>
                    </div>
                </div>
            )}

            {/* Skeleton for loading */}
            {loading && (
                <div style={{ marginBottom: '1.5rem' }}>
                    <KpiSkeleton count={4} />
                </div>
            )}

            {/* ── Profitability Gauge & Ratios (only shown once at least 1 trade exists) ── */}
            {!loading && !error && summary && !isBlankState && summary.totalTrades > 0 && (
                <Profitability summary={summary} />
            )}

            {/* ── Monthly Performance Bar & Equity Curve Chart (only shown once at least 1 trade exists) ── */}
            {!loading && !error && summary && !isBlankState && summary.totalTrades > 0 && (() => {
                const CALENDAR_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
                const normalizedMonths = monthlyPerformance.map((m, idx) => {
                    const mKey = m.monthKey || `${new Date().getFullYear()}-${String(idx + 1).padStart(2, '0')}`;
                    const yr = mKey.slice(0, 4);
                    const moNum = mKey.slice(5, 7);
                    const fullLabel = /^\d{4}-\d{2}$/.test(mKey) ? `${m.month} ${yr}` : m.month;
                    return {
                        ...m,
                        uniqueKey: mKey,
                        yearStr: /^\d{4}$/.test(yr) ? yr : '',
                        monthNumStr: moNum,
                        fullLabel,
                    };
                });

                const availablePerfYears = Array.from(
                    new Set(normalizedMonths.map(m => m.yearStr).filter(Boolean))
                ).sort((a, b) => Number(b) - Number(a));

                const resolvedYear = perfYear === 'ALL'
                    ? 'ALL'
                    : (availablePerfYears.includes(perfYear) ? perfYear : (availablePerfYears[0] || 'ALL'));
                const isAllYears = resolvedYear === 'ALL';

                const scopedMonths = isAllYears
                    ? normalizedMonths
                    : normalizedMonths.filter(m => m.yearStr === resolvedYear);

                // In year-wise bar mode, show clean 12-month Jan-Dec calendar grid so months stay aligned across the year
                const yearCalendarBars = !isAllYears
                    ? CALENDAR_MONTHS.map((moName, idx) => {
                        const moKey = `${resolvedYear}-${String(idx + 1).padStart(2, '0')}`;
                        const found = scopedMonths.find(m => m.uniqueKey === moKey || m.month === moName);
                        if (found) return found;
                        return {
                            uniqueKey: moKey,
                            monthKey: moKey,
                            month: moName,
                            yearStr: resolvedYear,
                            fullLabel: `${moName} ${resolvedYear}`,
                            returnPercentage: 0,
                            averageCapital: 0,
                            stocks: [],
                            isEmptyMonth: true,
                        };
                    })
                    : scopedMonths;

                const barChartItems = isAllYears ? scopedMonths : yearCalendarBars;

                let runningCompound = 1;
                const equitySeries = scopedMonths.map(m => {
                    const monthlyPct = Number(m.returnPercentage || 0);
                    runningCompound *= (1 + monthlyPct / 100);
                    const cumulativePct = (runningCompound - 1) * 100;
                    return { ...m, monthlyPct, cumulativePct };
                });
                const finalCumPct = equitySeries.length > 0 ? equitySeries[equitySeries.length - 1].cumulativePct : 0;
                const compoundedLabel = isAllYears
                    ? 'All-Time Compounded'
                    : (resolvedYear === String(new Date().getFullYear()) ? `YTD ${resolvedYear} Compounded` : `${resolvedYear} Compounded`);

                return (
                <div className="card dashboard-panel-card">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--space-md)', flexWrap: 'wrap', gap: '0.75rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                            {perfChartMode === 'equity' ? <TrendingUp size={18} className="text-gold" /> : <BarChart2 size={18} className="text-gold" />}
                            <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: '1rem', fontWeight: 700, margin: 0, color: 'var(--color-text)' }}>
                                {perfChartMode === 'equity' ? 'Portfolio Equity Curve' : 'Monthly Return Performance'}
                            </h3>
                            {equitySeries.length > 0 && (
                                <span style={{
                                    fontSize: '0.74rem',
                                    fontWeight: 700,
                                    padding: '2px 8px',
                                    borderRadius: '999px',
                                    background: finalCumPct >= 0 ? 'rgba(52, 211, 153, 0.14)' : 'rgba(248, 113, 113, 0.14)',
                                    color: finalCumPct >= 0 ? '#34d399' : '#f87171',
                                    border: `1px solid ${finalCumPct >= 0 ? 'rgba(52, 211, 153, 0.25)' : 'rgba(248, 113, 113, 0.25)'}`
                                }}>
                                    {compoundedLabel}: {finalCumPct >= 0 ? '+' : ''}{finalCumPct.toFixed(1)}%
                                </span>
                            )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                            <div className="view-mode-toggle" style={{ margin: 0 }}>
                                <button
                                    type="button"
                                    className={`view-mode-btn ${perfChartMode === 'bars' ? 'active' : ''}`}
                                    onClick={() => setPerfChartMode('bars')}
                                    title="Monthly Bars"
                                >
                                    <BarChart2 size={14} /> Monthly Bars
                                </button>
                                <button
                                    type="button"
                                    className={`view-mode-btn ${perfChartMode === 'equity' ? 'active' : ''}`}
                                    onClick={() => setPerfChartMode('equity')}
                                    title="Equity Curve Line Chart"
                                >
                                    <TrendingUp size={14} /> Equity Curve
                                </button>
                            </div>

                            {perfChartMode === 'bars' && (
                                <div className="hide-mobile" style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.72rem', fontWeight: 600 }}>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#34d399' }}>▲ Net Gain</span>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#f87171' }}>▼ Net Drawdown</span>
                                </div>
                            )}

                            <select
                                className="dashboard-year-select"
                                value={resolvedYear}
                                onChange={(e) => {
                                    setPerfYear(e.target.value);
                                    setHoveredMonth(null);
                                }}
                                aria-label="Filter monthly performance by year"
                            >
                                {availablePerfYears.map(yr => (
                                    <option key={yr} value={yr}>{yr}</option>
                                ))}
                                <option value="ALL">All Years</option>
                            </select>
                        </div>
                    </div>

                    {monthlyLoading && (
                        <div style={{ padding: '0.75rem 0' }}>
                            <ChartSkeleton
                                height={175}
                                caption="Aggregating monthly performance & returns curve..."
                                subcaption="Calculating monthly alpha and capital contributions"
                            />
                        </div>
                    )}
                    {monthlyError && <p className="form-error">{monthlyError}</p>}
                    {!monthlyLoading && !monthlyError && scopedMonths.length === 0 && (
                        <p className="placeholder-text">No closed trades recorded for {isAllYears ? 'this period' : resolvedYear}.</p>
                    )}

                    {!monthlyLoading && !monthlyError && equitySeries.length > 0 && perfChartMode === 'equity' && (() => {
                        const vals = equitySeries.map(d => d.cumulativePct);
                        const minV = Math.min(0, ...vals);
                        const maxV = Math.max(0, ...vals);
                        const span = Math.max(maxV - minV, 5);
                        const padMin = minV - span * 0.12;
                        const padMax = maxV + span * 0.14;
                        const totalSpan = Math.max(padMax - padMin, 1);

                        const toY = (val) => 180 - ((val - padMin) / totalSpan) * 180;
                        const zeroY = toY(0);
                        const len = equitySeries.length;
                        const points = equitySeries.map((d, i) => {
                            const x = len === 1 ? 500 : ((i + 0.5) / len) * 1000;
                            const y = toY(d.cumulativePct);
                            return { ...d, x, y, leftPct: len === 1 ? 50 : ((i + 0.5) / len) * 100, topPct: (y / 180) * 100 };
                        });

                        const linePoints = points.map(p => `${p.x},${p.y}`).join(' ');
                        const areaPath = points.length > 0
                            ? `M ${points[0].x} ${zeroY} L ${points.map(p => `${p.x} ${p.y}`).join(' L ')} L ${points[points.length - 1].x} ${zeroY} Z`
                            : '';
                        const isOverallPos = finalCumPct >= 0;
                        const strokeColor = isOverallPos ? '#10b981' : '#ef4444';
                        const eqMinWidth = len > 12 ? `${len * 52}px` : '100%';

                        return (
                            <div style={{ overflowX: 'auto', paddingBottom: '2px' }}>
                              <div style={{ minWidth: eqMinWidth }}>
                                <div style={{ position: 'relative', height: '195px', padding: '8px 0 8px 46px' }}>
                                    <div style={{
                                        position: 'absolute', left: 0, top: 8, bottom: 8, width: '42px',
                                        display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
                                        fontSize: '0.68rem', color: 'var(--color-text-dim)', fontWeight: 600, textAlign: 'right', paddingRight: '6px'
                                    }}>
                                        <span>{padMax >= 0 ? '+' : ''}{padMax.toFixed(0)}%</span>
                                        <span>0%</span>
                                        <span>{padMin >= 0 ? '+' : ''}{padMin.toFixed(0)}%</span>
                                    </div>

                                    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
                                        <svg viewBox="0 0 1000 180" preserveAspectRatio="none" style={{ width: '100%', height: '100%', display: 'block', overflow: 'visible' }}>
                                            <defs>
                                                <linearGradient id="equityCurveFill" x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="0%" stopColor={strokeColor} stopOpacity="0.32" />
                                                    <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
                                                </linearGradient>
                                            </defs>

                                            <line x1="0" y1="0" x2="1000" y2="0" stroke="var(--color-border)" strokeOpacity="0.45" strokeDasharray="3 4" />
                                            <line x1="0" y1={zeroY} x2="1000" y2={zeroY} stroke="var(--color-border)" strokeWidth="1.2" strokeDasharray="4 4" />
                                            <line x1="0" y1="180" x2="1000" y2="180" stroke="var(--color-border)" strokeOpacity="0.45" />

                                            {areaPath && <path d={areaPath} fill="url(#equityCurveFill)" />}
                                            {points.length > 1 && (
                                                <polyline
                                                    fill="none"
                                                    stroke={strokeColor}
                                                    strokeWidth="3"
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                    vectorEffect="non-scaling-stroke"
                                                    points={linePoints}
                                                />
                                            )}
                                        </svg>

                                        {points.map((p, idx) => {
                                            const isHovered = hoveredMonth === p.uniqueKey;
                                            const ptColor = p.cumulativePct >= 0 ? '#10b981' : '#ef4444';
                                            const tooltipPos = idx === 0
                                                ? { left: 0, transform: 'none' }
                                                : (idx === points.length - 1 ? { right: 0, left: 'auto', transform: 'none' } : { left: '50%', transform: 'translateX(-50%)' });
                                            return (
                                                <div
                                                    key={p.uniqueKey}
                                                    onMouseEnter={() => setHoveredMonth(p.uniqueKey)}
                                                    onMouseLeave={() => setHoveredMonth(null)}
                                                    style={{
                                                        position: 'absolute',
                                                        left: `${p.leftPct}%`,
                                                        top: 0,
                                                        bottom: 0,
                                                        width: `${100 / len}%`,
                                                        transform: 'translateX(-50%)',
                                                        cursor: 'pointer',
                                                        zIndex: isHovered ? 20 : 2,
                                                    }}
                                                >
                                                    {isHovered && (
                                                        <div style={{
                                                            position: 'absolute',
                                                            left: '50%',
                                                            top: 0,
                                                            bottom: 0,
                                                            width: '1px',
                                                            background: 'rgba(212, 175, 55, 0.5)',
                                                            pointerEvents: 'none',
                                                        }} />
                                                    )}

                                                    <div style={{
                                                        position: 'absolute',
                                                        left: '50%',
                                                        top: `${p.topPct}%`,
                                                        transform: 'translate(-50%, -50%)',
                                                        width: isHovered ? '12px' : '8px',
                                                        height: isHovered ? '12px' : '8px',
                                                        borderRadius: '50%',
                                                        background: ptColor,
                                                        border: '2px solid var(--color-surface)',
                                                        boxShadow: isHovered ? `0 0 0 4px rgba(212, 175, 55, 0.25)` : 'none',
                                                        transition: 'all 0.15s ease',
                                                    }} />

                                                    <span style={{
                                                        position: 'absolute',
                                                        left: '50%',
                                                        top: `calc(${p.topPct}% - 18px)`,
                                                        transform: 'translateX(-50%)',
                                                        fontSize: '0.68rem',
                                                        fontWeight: 700,
                                                        color: isHovered ? 'var(--color-gold)' : ptColor,
                                                        whiteSpace: 'nowrap',
                                                        pointerEvents: 'none',
                                                    }}>
                                                        {p.cumulativePct >= 0 ? '+' : ''}{p.cumulativePct.toFixed(1)}%
                                                    </span>

                                                    {isHovered && (
                                                        <div style={{
                                                            position: 'absolute',
                                                            bottom: '100%',
                                                            ...tooltipPos,
                                                            marginBottom: '10px',
                                                            background: 'var(--color-surface-alt)',
                                                            border: '1px solid var(--color-border)',
                                                            borderRadius: 'var(--radius-md)',
                                                            padding: '10px 12px',
                                                            boxShadow: '0 8px 30px rgba(0,0,0,0.5)',
                                                            width: 'max-content',
                                                            minWidth: '175px',
                                                            maxWidth: '230px',
                                                            pointerEvents: 'none',
                                                            zIndex: 30,
                                                        }}>
                                                            <h4 style={{ margin: '0 0 6px 0', fontSize: '0.76rem', fontWeight: 700, color: 'var(--color-text)', borderBottom: '1px solid var(--color-border)', paddingBottom: '5px' }}>
                                                                {p.fullLabel} Equity Snapshot
                                                            </h4>
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', marginBottom: '3px' }}>
                                                                <span style={{ color: 'var(--color-text-dim)' }}>Month Return:</span>
                                                                <strong style={{ color: p.monthlyPct >= 0 ? '#34d399' : '#f87171' }}>
                                                                    {p.monthlyPct >= 0 ? '+' : ''}{p.monthlyPct.toFixed(1)}%
                                                                </strong>
                                                            </div>
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.74rem', marginBottom: p.stocks?.length ? '6px' : 0 }}>
                                                                <span style={{ color: 'var(--color-text-dim)' }}>Cumulative:</span>
                                                                <strong style={{ color: ptColor }}>
                                                                    {p.cumulativePct >= 0 ? '+' : ''}{p.cumulativePct.toFixed(1)}%
                                                                </strong>
                                                            </div>
                                                            {p.stocks && p.stocks.length > 0 && (
                                                                <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: '5px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                                                    {p.stocks.slice(0, 4).map((stk, sIdx) => (
                                                                        <div key={sIdx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem' }}>
                                                                            <span style={{ color: 'var(--color-text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '115px' }}>{stk.stock_name}</span>
                                                                            <span style={{ color: stk.returnPercentage >= 0 ? 'var(--color-success)' : 'var(--color-danger)', fontWeight: 600 }}>
                                                                                {stk.returnPercentage > 0 ? '+' : ''}{stk.returnPercentage.toFixed(1)}%
                                                                            </span>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div style={{
                                    display: 'flex',
                                    borderTop: '1px solid var(--color-border)',
                                    paddingTop: '8px',
                                    marginTop: '4px',
                                    paddingLeft: '46px'
                                }}>
                                    {equitySeries.map(m => (
                                        <div
                                            key={m.uniqueKey}
                                            style={{
                                                flex: 1,
                                                textAlign: 'center',
                                                fontSize: '0.72rem',
                                                color: hoveredMonth === m.uniqueKey ? 'var(--color-gold)' : 'var(--color-text-dim)',
                                                fontWeight: hoveredMonth === m.uniqueKey ? 700 : 600,
                                                transition: 'color 0.15s',
                                                lineHeight: 1.2,
                                            }}
                                        >
                                            <div>{m.month}</div>
                                            {isAllYears && m.yearStr && (
                                                <div style={{ fontSize: '0.6rem', opacity: 0.7 }}>'{m.yearStr.slice(2)}</div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                              </div>
                            </div>
                        );
                    })()}

                    {!monthlyLoading && !monthlyError && scopedMonths.length > 0 && perfChartMode === 'bars' && (() => {
                        const maxAbs = Math.max(...barChartItems.map(m => Math.abs(m.returnPercentage || 0)), 1);
                        const barMinWidth = barChartItems.length > 12 ? `${barChartItems.length * 46}px` : '100%';
                        return (
                            <div style={{ overflowX: 'auto', paddingBottom: '2px' }}>
                              <div style={{ minWidth: barMinWidth }}>
                                <div style={{ display: 'flex', height: '185px', position: 'relative', gap: '8px', padding: '24px 0 22px 0' }}>
                                    {/* Zero Line */}
                                    <div style={{ position: 'absolute', top: '50%', left: 0, right: 0, height: '1px', background: 'var(--color-border)', zIndex: 0 }} />

                                    {barChartItems.map((m, mIdx) => {
                                        const val = m.returnPercentage || 0;
                                        const isPositive = val >= 0;
                                        const heightPct = (Math.abs(val) / maxAbs) * 38; // 38% keeps bars and percentage tags well within bounds
                                        const isHovered = hoveredMonth === m.uniqueKey;
                                        const tooltipAlign = mIdx <= 1
                                            ? { left: 0, transform: 'none' }
                                            : (mIdx >= barChartItems.length - 2 ? { right: 0, left: 'auto', transform: 'none' } : { left: '50%', transform: 'translateX(-50%)' });

                                        return (
                                            <div
                                                key={m.uniqueKey}
                                                style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative', zIndex: isHovered ? 10 : 1 }}
                                                onMouseEnter={() => setHoveredMonth(m.uniqueKey)}
                                                onMouseLeave={() => setHoveredMonth(null)}
                                            >
                                                {/* Tooltip */}
                                                {isHovered && !m.isEmptyMonth && m.stocks && m.stocks.length > 0 && (
                                                    <div style={{
                                                        position: 'absolute',
                                                        bottom: '100%',
                                                        ...tooltipAlign,
                                                        marginBottom: '12px',
                                                        background: 'var(--color-surface-alt)',
                                                        border: '1px solid var(--color-border)',
                                                        borderRadius: 'var(--radius-md)',
                                                        padding: '12px',
                                                        boxShadow: '0 8px 30px rgba(0,0,0,0.5)',
                                                        width: 'max-content',
                                                        minWidth: '165px',
                                                        maxWidth: '230px',
                                                        pointerEvents: 'none',
                                                        animation: 'fadeInUp 0.2s ease-out',
                                                        zIndex: 20
                                                    }}>
                                                        <h4 style={{ margin: '0 0 8px 0', fontSize: '0.75rem', fontWeight: 600, color: 'var(--color-text)', borderBottom: '1px solid var(--color-border)', paddingBottom: '6px' }}>
                                                            {m.fullLabel} Contributions
                                                        </h4>
                                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                                            {m.stocks.map((stk, idx) => (
                                                                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem' }}>
                                                                    <span style={{ color: 'var(--color-text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '120px', paddingRight: '12px' }}>
                                                                        {stk.stock_name}
                                                                    </span>
                                                                    <span style={{
                                                                        color: stk.returnPercentage >= 0 ? 'var(--color-success)' : 'var(--color-danger)',
                                                                        fontWeight: 600
                                                                    }}>
                                                                        {stk.returnPercentage > 0 ? '+' : ''}{stk.returnPercentage.toFixed(1)}%
                                                                    </span>
                                                                </div>
                                                            ))}
                                                            {m.averageCapital > 0 && (
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', marginTop: '4px', paddingTop: '6px', borderTop: '1px solid var(--color-border)' }}>
                                                                    <span style={{ color: 'var(--color-text-dim)' }}>Avg Capital:</span>
                                                                    <span style={{ fontWeight: 600 }}>₹{m.averageCapital.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Top Half (Positive) */}
                                                <div style={{ height: '50%', width: '100%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
                                                    {m.isEmptyMonth ? (
                                                        <div style={{ width: '40%', height: '2px', borderRadius: '2px', background: 'var(--color-border)', opacity: 0.45 }} />
                                                    ) : (
                                                        isPositive && val > 0 && (
                                                            <div
                                                                className={`dashboard-perf-bar ${isHovered ? 'is-hovered' : ''}`}
                                                                style={{
                                                                    height: `${Math.max(heightPct * 2, 4)}%`,
                                                                    background: 'linear-gradient(180deg, #34d399 0%, #10b981 100%)',
                                                                    borderRadius: '5px 5px 0 0',
                                                                    animationDelay: `${Math.min(mIdx * 0.035, 0.35)}s`,
                                                                }}
                                                            >
                                                                <span style={{ position: 'absolute', top: '-20px', left: '50%', transform: 'translateX(-50%)', fontSize: '0.68rem', fontWeight: 700, color: 'var(--color-success)', whiteSpace: 'nowrap' }}>
                                                                    +{val.toFixed(1)}%
                                                                </span>
                                                            </div>
                                                        )
                                                    )}
                                                </div>

                                                {/* Bottom Half (Negative) */}
                                                <div style={{ height: '50%', width: '100%', display: 'flex', alignItems: 'flex-start', justifyContent: 'center' }}>
                                                    {!m.isEmptyMonth && !isPositive && val < 0 && (
                                                        <div
                                                            className={`dashboard-perf-bar dashboard-perf-bar--neg ${isHovered ? 'is-hovered' : ''}`}
                                                            style={{
                                                                height: `${Math.max(heightPct * 2, 4)}%`,
                                                                background: 'linear-gradient(180deg, #ef4444 0%, #dc2626 100%)',
                                                                borderRadius: '0 0 5px 5px',
                                                                animationDelay: `${Math.min(mIdx * 0.035, 0.35)}s`,
                                                            }}
                                                        >
                                                            <span style={{ position: 'absolute', bottom: '-20px', left: '50%', transform: 'translateX(-50%)', fontSize: '0.68rem', fontWeight: 700, color: 'var(--color-danger)', whiteSpace: 'nowrap' }}>
                                                                {val.toFixed(1)}%
                                                            </span>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        )
                                    })}
                                </div>

                                {/* Dedicated Month Labels Axis Row */}
                                <div style={{
                                    display: 'flex',
                                    gap: '8px',
                                    borderTop: '1px solid var(--color-border)',
                                    paddingTop: '8px',
                                    marginTop: '4px'
                                }}>
                                    {barChartItems.map(m => (
                                        <div
                                            key={m.uniqueKey}
                                            style={{
                                                flex: 1,
                                                textAlign: 'center',
                                                fontSize: '0.72rem',
                                                color: hoveredMonth === m.uniqueKey ? 'var(--color-gold)' : (m.isEmptyMonth ? 'var(--color-text-muted)' : 'var(--color-text-dim)'),
                                                opacity: m.isEmptyMonth ? 0.55 : 1,
                                                fontWeight: hoveredMonth === m.uniqueKey ? 700 : 600,
                                                transition: 'color 0.15s',
                                                lineHeight: 1.2,
                                            }}
                                        >
                                            <div>{m.month}</div>
                                            {isAllYears && m.yearStr && (
                                                <div style={{ fontSize: '0.6rem', opacity: 0.7 }}>'{m.yearStr.slice(2)}</div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                              </div>
                            </div>
                        );
                    })()}
                </div>
                );
            })()}

            {/* Daily Market News / Sentiment (Market Intelligence in between) */}
            {!loading && !error && summary && !isBlankState && (optionalFeatures?.marketIntelligence ?? true) && <DailyNews />}

            {/* ── Recent Trades Section (Full Width) ── */}
            {!loading && !error && summary && !isBlankState && (
                <div className="dashboard-sections" style={{ gridTemplateColumns: '1fr' }}>
                    {/* Recent Trades */}
                    <div className="card dashboard-panel-card" style={{ padding: 0, overflow: 'hidden', animationDelay: '0.28s' }}>
                        <div style={{
                            padding: 'var(--space-md) var(--space-lg)',
                            borderBottom: '1px solid var(--color-border)',
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <h3 style={{ fontFamily: 'var(--font-heading)', fontSize: '0.95rem', fontWeight: 600, margin: 0, color: 'var(--color-text)' }}>
                                    Recent Trades
                                </h3>
                                <span style={{ fontSize: '0.7rem', color: 'var(--color-text-dim)', background: 'var(--color-surface-alt)', padding: '0.15rem 0.5rem', borderRadius: 'var(--radius-full)', border: '1px solid var(--color-border)' }}>
                                    Latest 5
                                </span>
                            </div>
                            <button className="section-header-link" onClick={() => navigate('/trades')}>
                                View All Trades →
                            </button>
                        </div>

                        {tradesLoading && (
                            <TableSkeleton rows={4} cols={5} caption="Loading recent trade setups..." subcaption="Fetching latest 5 trade entries" />
                        )}
                        {tradesError && <p className="form-error" style={{ padding: 'var(--space-lg)' }}>{tradesError}</p>}
                        {!tradesLoading && !tradesError && recentTrades.length === 0 && (
                            <div style={{ padding: '1.75rem 1.25rem', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.65rem' }}>
                                <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--color-text-muted)', maxWidth: '340px', lineHeight: 1.5 }}>
                                    Your account is ready! Log your first live trade or add a long-term stock to your Portfolio.
                                </p>
                                <button
                                    type="button"
                                    className="dashboard-action-btn dashboard-action-btn--primary"
                                    onClick={handleOpenTradeClick}
                                    style={{ marginTop: '0.2rem' }}
                                >
                                    <Plus size={14} strokeWidth={2.5} /> Open Your First Trade
                                </button>
                            </div>
                        )}

                        {!tradesLoading && !tradesError && recentTrades.length > 0 && (
                            <>
                                <div className="table-container hide-mobile">
                                    <table className="data-table">
                                        <thead>
                                            <tr>
                                                <th>Symbol</th>
                                                <th>Dir</th>
                                                <th>P&L</th>
                                                <th>Status</th>
                                                <th>Date</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {recentTrades.map(t => {
                                                const pnlPos = t.total_pnl > 0;
                                                const pnlNeg = t.total_pnl < 0;
                                                return (
                                                    <tr
                                                        key={t.trade_id}
                                                        className="dashboard-trade-row"
                                                        onClick={() => navigate(`/trades/${t.trade_id}`)}
                                                        title={`View ${t.stock_name} trade details`}
                                                    >
                                                        <td style={{ fontWeight: 700, fontSize: '0.8rem', letterSpacing: '0.02em' }}>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                                <StockLogo symbol={t.stock_name} size={24} />
                                                                <span>{t.stock_name}</span>
                                                            </div>
                                                        </td>
                                                        <td>
                                                            <span style={{
                                                                color: t.trade_type === 'LONG' ? 'var(--color-success)' : 'var(--color-danger)',
                                                                fontWeight: 700, fontSize: '0.7rem',
                                                                background: t.trade_type === 'LONG' ? 'rgba(34, 197, 94, 0.08)' : 'rgba(239, 68, 68, 0.08)',
                                                                padding: '0.15rem 0.4rem',
                                                                borderRadius: '4px'
                                                            }}>
                                                                {t.trade_type === 'LONG' ? '▲ LONG' : '▼ SHORT'}
                                                            </span>
                                                        </td>
                                                        <td style={{
                                                            fontWeight: 700,
                                                            fontSize: '0.8rem',
                                                            color: pnlPos ? 'var(--color-success)' : pnlNeg ? 'var(--color-danger)' : 'inherit',
                                                        }}>
                                                            {t.status === 'OPEN' ? '—' : fmtLakhs(t.total_pnl)}
                                                        </td>
                                                        <td>
                                                            <span className={`badge ${t.status === 'OPEN' ? 'badge--yellow' : 'badge--green'}`}>
                                                                {t.status}
                                                            </span>
                                                        </td>
                                                        <td style={{ color: 'var(--color-text-muted)' }}>{fmtDate(t.trade_date || t.created_at)}</td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                <div className="dashboard-recent-mobile-list show-mobile">
                                    {recentTrades.map(t => {
                                        const pnlPos = t.total_pnl > 0;
                                        const pnlNeg = t.total_pnl < 0;
                                        return (
                                            <div
                                                key={t.trade_id}
                                                className="dashboard-recent-mobile-row"
                                                role="button"
                                                tabIndex={0}
                                                onClick={() => navigate(`/trades/${t.trade_id}`)}
                                                onKeyDown={(e) => handleCardKeyDown(e, `/trades/${t.trade_id}`)}
                                            >
                                                <div className="dashboard-recent-mobile-row__left">
                                                    <StockLogo symbol={t.stock_name} size={32} />
                                                    <div style={{ minWidth: 0 }}>
                                                        <div className="dashboard-recent-mobile-row__title">
                                                            <span>{t.stock_name}</span>
                                                            <span style={{
                                                                color: t.trade_type === 'LONG' ? 'var(--color-success)' : 'var(--color-danger)',
                                                                fontWeight: 700,
                                                                fontSize: '0.62rem',
                                                                background: t.trade_type === 'LONG' ? 'rgba(34, 197, 94, 0.1)' : 'rgba(239, 68, 68, 0.1)',
                                                                padding: '0.1rem 0.35rem',
                                                                borderRadius: '4px',
                                                            }}>
                                                                {t.trade_type === 'LONG' ? '▲ LONG' : '▼ SHORT'}
                                                            </span>
                                                        </div>
                                                        <div className="dashboard-recent-mobile-row__sub">
                                                            <span className={`badge ${t.status === 'OPEN' ? 'badge--yellow' : 'badge--green'}`} style={{ fontSize: '0.6rem', padding: '0.08rem 0.38rem' }}>
                                                                {t.status}
                                                            </span>
                                                            <span>{fmtDate(t.trade_date || t.created_at)}</span>
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="dashboard-recent-mobile-row__right">
                                                    <span style={{
                                                        fontWeight: 800,
                                                        fontSize: '0.88rem',
                                                        fontVariantNumeric: 'tabular-nums',
                                                        color: pnlPos ? 'var(--color-success)' : pnlNeg ? 'var(--color-danger)' : 'var(--color-text-dim)',
                                                    }}>
                                                        {t.status === 'OPEN' ? 'OPEN' : fmtLakhs(t.total_pnl)}
                                                    </span>
                                                    <ChevronRight size={14} color="var(--color-text-dim)" />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}

            <style>{`
                @keyframes fadeInUp {
                    from { opacity: 0; transform: translateY(15px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                .onboarding-guide {
                    display: flex;
                    flex-direction: column;
                    gap: var(--space-xl);
                    animation: fadeInUp 0.45s ease-out;
                }

                @keyframes sparkleFloat {
                    0%, 100% { transform: translateY(0); }
                    50% { transform: translateY(-5px); }
                }

                .onboarding-hero {
                    background: linear-gradient(135deg, rgba(212, 175, 55, 0.1) 0%, rgba(212, 175, 55, 0.02) 100%);
                    border: 1px solid rgba(212, 175, 55, 0.28);
                    border-radius: var(--radius-lg);
                    padding: 2.25rem 2rem;
                    text-align: center;
                    position: relative;
                    overflow: hidden;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                }

                [data-theme='light'] .onboarding-hero {
                    background: linear-gradient(135deg, #fffbeb 0%, #ffffff 100%);
                    border-color: rgba(180, 120, 14, 0.35);
                    box-shadow: var(--shadow-sm);
                }

                .onboarding-hero__sparkle {
                    width: 56px;
                    height: 56px;
                    border-radius: 16px;
                    background: var(--color-gold-soft);
                    border: 1px solid rgba(212, 175, 55, 0.35);
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    margin: 0 auto 0.9rem auto;
                    animation: sparkleFloat 3.2s ease-in-out infinite;
                }

                .onboarding-hero h2 {
                    font-family: var(--font-heading);
                    font-size: 1.55rem;
                    font-weight: 700;
                    color: var(--color-gold);
                    margin-bottom: 0.5rem;
                    letter-spacing: -0.01em;
                }

                .onboarding-hero p {
                    font-size: 0.88rem;
                    color: var(--color-text-muted);
                    max-width: 600px;
                    margin: 0 auto;
                    line-height: 1.6;
                }

                .onboarding-section {
                    background: var(--color-surface);
                    border: 1px solid var(--color-border);
                    border-radius: var(--radius-lg);
                    padding: 2.25rem 2rem;
                    box-shadow: var(--shadow-sm);
                }

                .onboarding-section h3 {
                    font-family: var(--font-heading);
                    font-size: 1.15rem;
                    font-weight: 600;
                    color: var(--color-text);
                    margin-bottom: 0.35rem;
                }

                .onboarding-section__subtitle {
                    font-size: 0.82rem;
                    color: var(--color-text-dim);
                    margin-bottom: 1.5rem;
                }

                .onboarding-grid {
                    display: grid;
                    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
                    gap: var(--space-lg);
                }

                .onboarding-card {
                    background: var(--color-surface-alt);
                    border: 1px solid var(--color-border);
                    border-radius: var(--radius-md);
                    padding: 1.5rem;
                    display: flex;
                    flex-direction: column;
                    gap: 0.6rem;
                    transition: transform var(--transition), border-color var(--transition);
                }

                .onboarding-card:hover {
                    border-color: var(--color-gold);
                    transform: translateY(-2px);
                }

                .onboarding-card__icon {
                    width: 40px;
                    height: 40px;
                    border-radius: 8px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-size: 1.25rem;
                    margin-bottom: 0.25rem;
                }

                .onboarding-card h4 {
                    font-size: 0.95rem;
                    font-weight: 600;
                    color: var(--color-text);
                    margin: 0;
                }

                .onboarding-card p {
                    font-size: 0.8rem;
                    color: var(--color-text-muted);
                    line-height: 1.55;
                    margin: 0;
                }

                .onboarding-actions-list {
                    display: flex;
                    flex-direction: column;
                    gap: var(--space-md);
                }

                .onboarding-action-row {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    background: var(--color-surface-alt);
                    border: 1px solid var(--color-border);
                    border-radius: var(--radius-md);
                    padding: 1.25rem 1.5rem;
                    gap: var(--space-lg);
                    flex-wrap: wrap;
                    transition: border-color var(--transition);
                }

                .onboarding-action-row:hover {
                    border-color: var(--color-gold);
                }

                .onboarding-action-row__content {
                    flex: 1;
                    min-width: 250px;
                    display: flex;
                    flex-direction: column;
                    gap: 0.25rem;
                }

                .onboarding-action-row__title {
                    display: flex;
                    align-items: center;
                    gap: 0.6rem;
                }

                .onboarding-action-row__title h4 {
                    font-size: 0.95rem;
                    font-weight: 600;
                    color: var(--color-text);
                    margin: 0;
                }

                .onboarding-action-row__emoji {
                    font-size: 1.1rem;
                }

                .onboarding-action-row p {
                    font-size: 0.8rem;
                    color: var(--color-text-muted);
                    margin: 0;
                    line-height: 1.45;
                }

                @keyframes stepSlideIn {
                    from {
                        opacity: 0;
                        transform: translateY(14px);
                    }
                    to {
                        opacity: 1;
                        transform: translateY(0);
                    }
                }

                .onboarding-steps-grid {
                    display: flex;
                    flex-direction: column;
                    gap: 0.9rem;
                }

                .onboarding-step-card {
                    animation: stepSlideIn 0.48s cubic-bezier(0.16, 1, 0.3, 1) both;
                    animation-delay: var(--step-delay, 0s);
                    position: relative;
                    transition: transform 0.22s ease, border-color 0.22s ease, box-shadow 0.22s ease;
                }

                .onboarding-step-card:hover {
                    transform: translateX(4px);
                    border-color: var(--color-gold);
                    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(212, 175, 55, 0.16);
                }

                .onboarding-step-num {
                    width: 32px;
                    height: 32px;
                    border-radius: 50%;
                    background: linear-gradient(135deg, var(--color-gold), var(--color-gold-dark));
                    color: #0b0e14;
                    font-weight: 800;
                    font-size: 0.85rem;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    flex-shrink: 0;
                    box-shadow: 0 4px 12px rgba(212, 175, 55, 0.3);
                }

                .onboarding-features-showcase {
                    display: grid;
                    grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
                    gap: var(--space-lg);
                }

                .onboarding-feature-tile {
                    background: var(--color-surface-alt);
                    border: 1px solid var(--color-border);
                    border-radius: var(--radius-md);
                    padding: 1.45rem;
                    display: flex;
                    flex-direction: column;
                    gap: 0.65rem;
                    animation: stepSlideIn 0.5s cubic-bezier(0.16, 1, 0.3, 1) both;
                    animation-delay: var(--step-delay, 0s);
                    transition: transform 0.22s ease, border-color 0.22s ease, box-shadow 0.22s ease;
                }

                .onboarding-feature-tile:hover {
                    transform: translateY(-4px);
                    border-color: var(--color-gold);
                    box-shadow: 0 12px 28px rgba(0, 0, 0, 0.3);
                }

                .onboarding-feature-tile__icon {
                    width: 44px;
                    height: 44px;
                    border-radius: 10px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                }

                .onboarding-feature-tile h4 {
                    font-size: 0.98rem;
                    font-weight: 700;
                    color: var(--color-text);
                    margin: 0.15rem 0 0 0;
                }

                .onboarding-feature-tile p {
                    font-size: 0.81rem;
                    color: var(--color-text-muted);
                    line-height: 1.55;
                    margin: 0 0 0.5rem 0;
                    flex: 1;
                }

                .onboarding-action-btn {
                    background: none;
                    border: 1px solid var(--color-border);
                    color: var(--color-gold);
                    font-size: 0.82rem;
                    font-weight: 600;
                    padding: 0.55rem 1.1rem;
                    border-radius: var(--radius-sm);
                    cursor: pointer;
                    transition: all var(--transition);
                    white-space: nowrap;
                    width: fit-content;
                }

                .onboarding-action-btn:hover {
                    background: var(--color-gold-soft);
                    border-color: var(--color-gold);
                }

                .onboarding-action-btn--primary {
                    background: linear-gradient(135deg, #d4af37 0%, #b8972e 100%);
                    color: #0b0e14;
                    border-color: rgba(212, 175, 55, 0.5);
                    font-weight: 700;
                }

                .onboarding-action-btn--primary:hover {
                    background: linear-gradient(135deg, #d4af37 0%, #b8972e 100%);
                    filter: brightness(1.08);
                }
            `}</style>
            <AccountRequiredModal
                isOpen={showAccountRequiredModal}
                onClose={() => setShowAccountRequiredModal(false)}
                actionLabel="open a live trade"
            />
        </div>
    );
}
// deployment planning