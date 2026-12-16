import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, useNavigate } from 'react-router-dom';
import {
    TrendingUp, Briefcase, FileText, Shield, Settings, Zap, X, CandlestickChart, Globe, SlidersHorizontal,
    PieChart, ScrollText, Microscope, LayoutDashboard, Users, Sparkles, ArrowRight, ExternalLink, Check
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import TS2Logo from '../../assets/TS2.png';

const navGroups = [
    {
        title: 'MARKET',
        items: [
            {
                to: '/dashboard',
                label: 'Dashboard',
                icon: <LayoutDashboard size={18} />,
                key: 'dashboard',
                summary: 'Your home scorecard — see total Demat accounts, capital, overall profit or loss, win ratio, monthly returns chart, and recent trades.',
                howToUse: 'Check here anytime to track how all your investments & trades are performing overall.'
            },
            {
                to: '/watchlist',
                label: 'Watchlist',
                icon: <TrendingUp size={18} />,
                key: 'watchlist',
                summary: 'Your custom lists of stocks to watch — track live NSE/BSE prices daily without investing any real money yet.',
                howToUse: 'Create a watchlist (like "Top Picks"), search any company (e.g. TCS or Reliance), and save it here.'
            },
            {
                to: '/charts',
                label: 'Charts',
                icon: <CandlestickChart size={18} />,
                key: 'charts',
                summary: 'Full TradingView-style charting terminal with drawing tools, indicators & a quick right panel to browse stocks from your Watchlist, Research, Trades, Portfolio & Paper Portfolio.',
                howToUse: 'Pick any stock category from the right sidebar (Watchlist, Research, Trades, Portfolio, Paper) and tap a stock to inspect its chart.'
            },
            {
                to: '/market-overview',
                label: 'Market Overview',
                icon: <Globe size={18} />,
                key: 'marketOverview',
                summary: 'Live snapshot of Indian & Global indices (NIFTY, SENSEX, XAU/USD, Brent, NASDAQ), Large/Mid/Small Cap movers, 52W highs & lows, volume shockers & stock screener.',
                howToUse: 'Loads only when opened and keeps your snapshot until you click Reload.'
            },
            {
                to: '/intelligence',
                label: 'Intelligence',
                icon: <Zap size={18} />,
                key: 'intelligence',
                summary: 'Live stock market news & simple sentiment summaries so you always know what is moving stock prices today.',
                howToUse: 'Scan headlines before buying or selling to stay updated on company & sector news.'
            },
        ]
    },
    {
        title: 'TRADES & PORTFOLIO',
        items: [
            {
                to: '/trades',
                label: 'Trades',
                icon: <ScrollText size={18} />,
                key: 'trades',
                summary: 'Your real short-term trading logbook — record Intraday, Swing, or MTF trades with target goals, stop-loss, and Demat account.',
                howToUse: 'First add your Demat account in Your Accounts, then click "+ Open Trade" whenever you take a trade.'
            },
            {
                to: '/portfolio',
                label: 'Portfolio',
                icon: <PieChart size={18} />,
                key: 'portfolio',
                summary: 'Long-term wealth tracker — monitor shares you hold for months or years, portfolio allocation %, and NIFTY 50 comparison.',
                howToUse: 'Add your long-term shares linked to the right Demat account (yours or family & friends) to track real growth.'
            },
            {
                to: '/paper-trade',
                label: 'Paper Trading',
                icon: <Briefcase size={18} />,
                key: 'paperTrade',
                summary: 'Practice trading risk-free with fake (virtual) cash at real market prices — no real money or Demat account needed!',
                howToUse: 'Start from ₹0, add virtual money anytime, and practice buying/selling real shares safely.'
            },
        ]
    },
    {
        title: 'RESEARCH',
        items: [
            {
                to: '/screener',
                label: 'Screener',
                icon: <SlidersHorizontal size={18} />,
                key: 'screener',
                summary: 'Full multi-criteria NSE stock screener — filter 750+ stocks by Sector, Market Cap, P/E, P/B, Dividend Yield, 50/200 DMA trends, 52W highs/lows & Volume spikes.',
                howToUse: 'Pick a ready-made scan (like Golden Cross or Breakout) or build & save your own custom filter rules.'
            },
            {
                to: '/analysis',
                label: 'Research',
                icon: <Microscope size={18} />,
                key: 'analysis',
                summary: 'Deep company checkup before investing — inspect interactive 6-timeframe charts with drawing tools, quarterly profits, valuation PE, pros & cons.',
                howToUse: 'Search any company name above or click any stock from your Watchlist for complete research.'
            },
            {
                to: '/notes',
                label: 'Notes',
                icon: <FileText size={18} />,
                key: 'notes',
                summary: 'Your private finance notebook — write why you picked a share, chart observations, rules, and review full edit history.',
                howToUse: 'Record your reasons before buying a stock so you build disciplined investing habits.'
            },
        ]
    },
    {
        title: 'MANAGEMENT',
        items: [
            {
                to: '/clients',
                label: 'Your Accounts',
                icon: <Users size={18} />,
                key: 'clients',
                summary: 'Your Demat accounts & capital hub — save your own Demat account(s) (like Zerodha or Groww) or accounts you manage for family & friends.',
                howToUse: 'Add your Demat account & capital here BEFORE logging a real trade or Portfolio stock so you know exactly which account holds what.'
            },
        ]
    }
];

const ALL_TOUR_ITEMS = navGroups.flatMap(g => g.items);

const SETTINGS_ITEM = {
    to: '/settings',
    label: 'Settings',
    key: 'settings',
    summary: 'Personalize your workspace — switch between Dark & Light mode, pick accent colors, or update your password.',
    howToUse: 'Adjust theme preferences or account security anytime.'
};

export default function Sidebar({ isOpen, onClose, isMobile = false, tourEligible = false, onCompleteTour }) {
    const { user } = useAuth();
    const navigate = useNavigate();
    const sidebarRef = useRef(null);
    const sidebarNavRef = useRef(null);
    const linkRefs = useRef({});
    const tourCardRef = useRef(null);

    const [tourStep, setTourStep] = useState(0);
    const [tourAnchor, setTourAnchor] = useState(null);
    const [hoveredTooltip, setHoveredTooltip] = useState(null);
    const lastHoveredKeyRef = useRef(null);

    const getHoverCountsKey = (uid) => `ts_sidebar_hover_counts_${uid || 'anon'}`;
    const MAX_HOVER_SHOWS = 2;

    // On mobile, never show feature info cards unless the user has opened the sidebar
    const tourActive = Boolean(tourEligible && (!isMobile || isOpen));
    const safeTourStep = Math.min(tourStep, Math.max(0, ALL_TOUR_ITEMS.length - 1));
    const currentTourItem = tourActive ? ALL_TOUR_ITEMS[safeTourStep] : null;

    // Auto-scroll the sidebar nav so the active feature (especially the last items) is cleanly visible & readable
    useEffect(() => {
        if (!tourActive || !currentTourItem) return undefined;

        const scrollTargetIntoView = () => {
            const el = linkRefs.current[currentTourItem.key];
            const navEl = sidebarNavRef.current;
            if (tourCardRef.current) {
                tourCardRef.current.scrollTop = 0;
            }
            if (!el || !navEl) return;

            const elRect = el.getBoundingClientRect();
            const navRect = navEl.getBoundingClientRect();
            const elTopInNav = elRect.top - navRect.top + navEl.scrollTop;

            // On mobile, scroll active item near top of nav so bottom info card never covers the last items
            const targetTop = isMobile
                ? Math.max(0, elTopInNav - 44)
                : Math.max(0, elTopInNav - navEl.clientHeight * 0.42);

            navEl.scrollTo({ top: targetTop, behavior: 'smooth' });
        };

        const rafId = requestAnimationFrame(scrollTargetIntoView);
        const timerId = setTimeout(scrollTargetIntoView, 180);
        return () => {
            cancelAnimationFrame(rafId);
            clearTimeout(timerId);
        };
    }, [tourActive, isOpen, isMobile, currentTourItem]);

    // Position the spotlight card next to the active sidebar item (or bottom-center on mobile)
    const updateTourAnchor = useCallback(() => {
        if (!tourActive || !currentTourItem) {
            setTourAnchor(null);
            return;
        }
        if (isMobile || window.innerWidth <= 768) {
            setTourAnchor({ mobile: true });
            return;
        }
        const el = linkRefs.current[currentTourItem.key];
        const sbRect = sidebarRef.current?.getBoundingClientRect();
        if (el && sbRect) {
            const rect = el.getBoundingClientRect();
            const cardWidth = tourCardRef.current?.offsetWidth || 335;
            const cardHeight = tourCardRef.current?.offsetHeight || 340;
            const maxLeft = Math.max(12, window.innerWidth - cardWidth - 12);
            const clampedLeft = Math.min(sbRect.right + 16, maxLeft);
            const maxTop = Math.max(66, window.innerHeight - cardHeight - 18);
            const clampedTop = Math.max(66, Math.min(rect.top - 12, maxTop));
            setTourAnchor({
                mobile: false,
                top: clampedTop,
                left: clampedLeft,
                arrowTop: Math.max(20, Math.min(rect.top + rect.height / 2 - clampedTop - 6, cardHeight - 32)),
            });
        }
    }, [tourActive, isMobile, currentTourItem]);

    useEffect(() => {
        const raf1 = requestAnimationFrame(updateTourAnchor);
        const t1 = setTimeout(updateTourAnchor, 160);
        const t2 = setTimeout(updateTourAnchor, 340);
        window.addEventListener('resize', updateTourAnchor);
        window.addEventListener('scroll', updateTourAnchor, true);
        return () => {
            cancelAnimationFrame(raf1);
            clearTimeout(t1);
            clearTimeout(t2);
            window.removeEventListener('resize', updateTourAnchor);
            window.removeEventListener('scroll', updateTourAnchor, true);
        };
    }, [updateTourAnchor]);

    const completeTourPermanently = useCallback(() => {
        setTourAnchor(null);
        setTourStep(0);
        if (onCompleteTour) {
            onCompleteTour();
        }
    }, [onCompleteTour]);

    const handleNextStep = () => {
        if (safeTourStep >= ALL_TOUR_ITEMS.length - 1) {
            completeTourPermanently();
        } else {
            setTourStep(prev => Math.min(prev + 1, ALL_TOUR_ITEMS.length - 1));
        }
    };

    const handleOpenCurrentFeature = () => {
        if (!currentTourItem) return;
        navigate(currentTourItem.to);
        onClose();
    };

    const handleMouseEnter = (item, e) => {
        if (typeof window !== 'undefined' && window.innerWidth <= 768) return;
        if (tourActive) return; // Don't stack hover tooltip over active tour spotlight card

        // Show each feature's hover explanation at most MAX_HOVER_SHOWS (2) times per user
        const storageKey = getHoverCountsKey(user?.id);
        let counts = {};
        try {
            counts = JSON.parse(localStorage.getItem(storageKey) || '{}') || {};
        } catch {
            counts = {};
        }
        const currentCount = Number(counts[item.key] || 0);
        if (currentCount >= MAX_HOVER_SHOWS) {
            return;
        }
        if (lastHoveredKeyRef.current !== item.key) {
            lastHoveredKeyRef.current = item.key;
            counts[item.key] = currentCount + 1;
            try {
                localStorage.setItem(storageKey, JSON.stringify(counts));
            } catch {
                // Ignore storage write errors
            }
        }

        const rect = e.currentTarget.getBoundingClientRect();
        const sbRect = sidebarRef.current?.getBoundingClientRect();
        const leftPos = (sbRect ? sbRect.right : rect.right) + 14;
        const maxTop = window.innerHeight - 155;
        const clampedTop = Math.max(68, Math.min(rect.top - 6, maxTop));
        setHoveredTooltip({
            ...item,
            top: clampedTop,
            left: leftPos,
        });
    };

    const handleMouseLeave = () => {
        lastHoveredKeyRef.current = null;
        setHoveredTooltip(null);
    };

    return (
        <>
            {isOpen && (
                <div className="sidebar-overlay" onClick={onClose} aria-hidden="true" />
            )}

            <aside ref={sidebarRef} className={`sidebar ${isOpen ? 'sidebar--open' : ''}`}>
                {/* Mobile Header with Brand & Close Button */}
                <div className="sidebar__mobile-header">
                    <div className="sidebar__mobile-brand">
                        <img src={TS2Logo} alt="TradeSphere Logo" className="sidebar__mobile-logo" />
                        <span className="sidebar__mobile-title">
                            Trade<span className="text-gold">Sphere</span>
                        </span>
                    </div>
                    <button
                        type="button"
                        className="sidebar__mobile-close-btn"
                        onClick={onClose}
                        aria-label="Close menu"
                        title="Close sidebar"
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Navigation */}
                <nav
                    ref={sidebarNavRef}
                    className={`sidebar__nav ${tourActive ? (isMobile ? 'sidebar__nav--mobile-tour' : 'sidebar__nav--desktop-tour') : ''}`}
                    aria-label="Main navigation"
                >
                    <ul className="sidebar__list">
                        {user?.role === 'superadmin' ? (
                            <li className="sidebar__item">
                                <NavLink
                                    to="/super-admin"
                                    onClick={onClose}
                                    className={({ isActive }) =>
                                        `sidebar__link ${isActive ? 'sidebar__link--active' : ''}`
                                    }
                                >
                                    <span className="sidebar__icon"><Shield size={18} /></span>
                                    <span className="sidebar__label">Super Admin</span>
                                </NavLink>
                            </li>
                        ) : (
                            navGroups.map((group) => (
                                <li key={group.title} className="sidebar__group">
                                    <div className="sidebar__group-title">{group.title}</div>
                                    <ul className="sidebar__list">
                                        {group.items.map((item) => {
                                            const isSpotlight = tourActive && currentTourItem?.key === item.key;
                                            const isGlow = tourActive && currentTourItem?.key !== item.key;
                                            return (
                                                <li key={item.to} className="sidebar__item">
                                                    <NavLink
                                                        ref={(el) => { linkRefs.current[item.key] = el; }}
                                                        to={item.to}
                                                        onClick={onClose}
                                                        onMouseEnter={(e) => handleMouseEnter(item, e)}
                                                        onMouseLeave={handleMouseLeave}
                                                        className={({ isActive }) =>
                                                            `sidebar__link ${isActive ? 'sidebar__link--active' : ''} ${isGlow ? 'sidebar__link--tour-highlight' : ''} ${isSpotlight ? 'sidebar__link--tour-spotlight' : ''}`
                                                        }
                                                    >
                                                        <span className="sidebar__icon">{item.icon}</span>
                                                        <span className="sidebar__label">{item.label}</span>
                                                        {(isGlow || isSpotlight) && (
                                                            <span className={`sidebar__tour-dot ${isSpotlight ? 'sidebar__tour-dot--spotlight' : ''}`} aria-hidden="true" />
                                                        )}
                                                    </NavLink>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </li>
                            ))
                        )}
                        {user?.role !== 'superadmin' && (
                            <li className="sidebar__item" style={{ marginTop: 'auto', paddingTop: '1rem' }}>
                                <NavLink
                                    to={SETTINGS_ITEM.to}
                                    onClick={onClose}
                                    onMouseEnter={(e) => handleMouseEnter(SETTINGS_ITEM, e)}
                                    onMouseLeave={handleMouseLeave}
                                    className={({ isActive }) =>
                                        `sidebar__link ${isActive ? 'sidebar__link--active' : ''}`
                                    }
                                >
                                    <span className="sidebar__icon"><Settings size={18} /></span>
                                    <span className="sidebar__label">Settings</span>
                                </NavLink>
                            </li>
                        )}
                    </ul>
                </nav>
            </aside>

            {/* One-Time Step-by-Step Guided Feature Tour Card (Portal to body so never clipped) */}
            {tourActive && currentTourItem && tourAnchor && typeof document !== 'undefined' && createPortal(
                <div
                    ref={tourCardRef}
                    className={`sidebar-tour-card ${tourAnchor.mobile ? 'sidebar-tour-card--mobile' : ''}`}
                    style={tourAnchor.mobile ? undefined : { top: `${tourAnchor.top}px`, left: `${tourAnchor.left}px` }}
                    role="dialog"
                    aria-label="How TradeSphere works tour"
                >
                    {!tourAnchor.mobile && (
                        <div className="sidebar-tour-card__pointer" style={{ top: `${tourAnchor.arrowTop}px` }} />
                    )}
                    <div className="sidebar-tour-card__header">
                        <span className="sidebar-tour-card__step-badge">
                            <Sparkles size={12} /> How It Works • {safeTourStep + 1} / {ALL_TOUR_ITEMS.length}
                        </span>
                        <button
                            type="button"
                            onClick={completeTourPermanently}
                            className="sidebar-tour-card__close"
                            title="Skip tour"
                            aria-label="Skip tour"
                        >
                            <X size={14} />
                        </button>
                    </div>

                    <div className="sidebar-tour-card__title">
                        <span>{currentTourItem.icon}</span>
                        <span>{currentTourItem.label}</span>
                    </div>

                    <p className="sidebar-tour-card__summary">{currentTourItem.summary}</p>
                    <div className="sidebar-tour-card__usage">
                        <strong>Tip:</strong> {currentTourItem.howToUse}
                    </div>

                    {/* Progress Dots */}
                    <div className="sidebar-tour-card__dots">
                        {ALL_TOUR_ITEMS.map((stepItem, i) => (
                            <span
                                key={stepItem.key}
                                className={`sidebar-tour-card__dot ${i === safeTourStep ? 'active' : i < safeTourStep ? 'done' : ''}`}
                            />
                        ))}
                    </div>

                    <div className="sidebar-tour-card__actions">
                        <button
                            type="button"
                            className="sidebar-tour-btn sidebar-tour-btn--skip"
                            onClick={completeTourPermanently}
                        >
                            Skip
                        </button>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <button
                                type="button"
                                className="sidebar-tour-btn sidebar-tour-btn--open"
                                onClick={handleOpenCurrentFeature}
                            >
                                <span>Open</span> <ExternalLink size={12} />
                            </button>
                            <button
                                type="button"
                                className="sidebar-tour-btn sidebar-tour-btn--next"
                                onClick={handleNextStep}
                            >
                                {safeTourStep === ALL_TOUR_ITEMS.length - 1 ? (
                                    <><span>Finish</span> <Check size={13} /></>
                                ) : (
                                    <><span>Next</span> <ArrowRight size={13} /></>
                                )}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Hover Feature Tooltip (Portal to body so never clipped or tucked behind sidebar) */}
            {hoveredTooltip && !tourActive && typeof document !== 'undefined' && createPortal(
                <div
                    className="sidebar-feature-tooltip"
                    style={{ top: `${hoveredTooltip.top}px`, left: `${hoveredTooltip.left}px` }}
                    role="tooltip"
                >
                    <div className="sidebar-feature-tooltip__title">{hoveredTooltip.label}</div>
                    <p className="sidebar-feature-tooltip__summary">{hoveredTooltip.summary}</p>
                    <div className="sidebar-feature-tooltip__usage">
                        <strong>How to use:</strong> {hoveredTooltip.howToUse}
                    </div>
                </div>,
                document.body
            )}
        </>
    );
}
