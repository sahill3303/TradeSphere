import { useState, useEffect, useCallback } from 'react';
import { NavLink } from 'react-router-dom';
import {
    TrendingUp, Briefcase, FileText, Shield, Settings, Zap, X,
    PieChart, ScrollText, Microscope, LayoutDashboard, Users, Sparkles
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import TS2Logo from '../../assets/TS2.png';

const TOUR_ACTIVE_KEY = 'ts_first_time_guide';
const TOUR_DONE_KEY = 'ts_first_time_guide_done';
const VISITED_KEYS_STORAGE = 'ts_visited_nav_keys';

const navGroups = [
    {
        title: 'MARKET',
        items: [
            {
                to: '/dashboard',
                label: 'Dashboard',
                icon: <LayoutDashboard size={18} />,
                key: 'dashboard',
                summary: 'Your home scorecard — see total capital, overall profit or loss, and monthly returns at a glance.',
                howToUse: 'Visit anytime to check your win rate and recent trades.'
            },
            {
                to: '/watchlist',
                label: 'Watchlist',
                icon: <TrendingUp size={18} />,
                key: 'watchlist',
                summary: 'Your personal list of stocks to watch — track live share prices daily without spending any money.',
                howToUse: 'Create a list, search any company (like Reliance or TCS), and save it here.'
            },
            {
                to: '/intelligence',
                label: 'Intelligence',
                icon: <Zap size={18} />,
                key: 'intelligence',
                summary: 'Daily market news & simple sentiment summaries so you know what is moving stock prices today.',
                howToUse: 'Read quick news headlines before investing or placing trades.'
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
                summary: 'Your real trading logbook — record Intraday, Swing, or MTF stock trades with target & safety stop-loss.',
                howToUse: 'Click "+ Open Trade" when you buy/sell a short-term stock in your real Demat account.'
            },
            {
                to: '/portfolio',
                label: 'Portfolio',
                icon: <PieChart size={18} />,
                key: 'portfolio',
                summary: 'Long-term wealth tracker — monitor shares you hold for months or years and compare vs NIFTY 50.',
                howToUse: 'Log long-term investments to track total value, profit %, and weightage.'
            },
            {
                to: '/paper-trade',
                label: 'Paper Trading',
                icon: <Briefcase size={18} />,
                key: 'paperTrade',
                summary: 'Practice trading with fake (virtual) cash at live stock prices — learn safely with zero real money risk.',
                howToUse: 'Add virtual cash first, then place practice buy/sell orders to build confidence.'
            },
        ]
    },
    {
        title: 'RESEARCH',
        items: [
            {
                to: '/analysis',
                label: 'Research',
                icon: <Microscope size={18} />,
                key: 'analysis',
                summary: 'Complete company checkup — view price charts, quarterly profits, valuation ratios, pros & cons.',
                howToUse: 'Search any stock or click a watchlist company before deciding to invest.'
            },
            {
                to: '/notes',
                label: 'Notes',
                icon: <FileText size={18} />,
                key: 'notes',
                summary: 'Your private finance notebook — write why you bought a share, key learnings, and price alerts.',
                howToUse: 'Note your reasoning before buying so you stay disciplined when markets move.'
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
                summary: 'Your Demat & capital hub — add your own Demat account or manage portfolios for your brother or family.',
                howToUse: 'Add account holder name, broker (Zerodha, Groww, etc.), and capital allocated.'
            },
        ]
    }
];

const SETTINGS_ITEM = {
    to: '/settings',
    label: 'Settings',
    key: 'settings',
    summary: 'Personalize your workspace — switch between Dark & Light mode, pick accent colors, or update your password.',
    howToUse: 'Change theme preferences or account security anytime.'
};

export default function Sidebar({ isOpen, onClose }) {
    const { user } = useAuth();

    const [isFirstTimeTour, setIsFirstTimeTour] = useState(() => {
        if (typeof window === 'undefined') return false;
        if (localStorage.getItem(TOUR_DONE_KEY) === 'true') return false;
        return localStorage.getItem(TOUR_ACTIVE_KEY) === 'active';
    });

    const [visitedKeys, setVisitedKeys] = useState(() => {
        try {
            const raw = localStorage.getItem(VISITED_KEYS_STORAGE);
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    });

    const [hoveredTooltip, setHoveredTooltip] = useState(null);

    // Activate guided highlight automatically on a brand-new user's first login session
    useEffect(() => {
        if (!user || user.role === 'superadmin') return;
        const alreadyDone = localStorage.getItem(TOUR_DONE_KEY) === 'true';
        const isFirstSession = localStorage.getItem(TOUR_ACTIVE_KEY) === 'active' || (user.login_count != null && Number(user.login_count) <= 1);
        if (!alreadyDone && isFirstSession) {
            localStorage.setItem(TOUR_ACTIVE_KEY, 'active');
            setIsFirstTimeTour(true);
        }
    }, [user]);

    const markItemVisited = useCallback((key) => {
        setVisitedKeys(prev => {
            if (prev.includes(key)) return prev;
            const next = [...prev, key];
            localStorage.setItem(VISITED_KEYS_STORAGE, JSON.stringify(next));
            // Once user explores most features (6+), auto-graduate from blinking guide
            if (next.length >= 7) {
                localStorage.setItem(TOUR_DONE_KEY, 'true');
                localStorage.removeItem(TOUR_ACTIVE_KEY);
                setIsFirstTimeTour(false);
            }
            return next;
        });
    }, []);

    const dismissGuide = () => {
        localStorage.setItem(TOUR_DONE_KEY, 'true');
        localStorage.removeItem(TOUR_ACTIVE_KEY);
        setIsFirstTimeTour(false);
    };

    const handleMouseEnter = (item, e) => {
        if (typeof window !== 'undefined' && window.innerWidth <= 768) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const maxTop = window.innerHeight - 145;
        const clampedTop = Math.max(64, Math.min(rect.top - 6, maxTop));
        setHoveredTooltip({
            ...item,
            top: clampedTop,
            left: rect.right + 12,
        });
    };

    const handleMouseLeave = () => {
        setHoveredTooltip(null);
    };

    return (
        <>
            {isOpen && (
                <div className="sidebar-overlay" onClick={onClose} aria-hidden="true" />
            )}

            <aside className={`sidebar ${isOpen ? 'sidebar--open' : ''}`}>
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

                {/* First-Time Tour Banner inside Sidebar */}
                {user?.role !== 'superadmin' && isFirstTimeTour && (
                    <div className="sidebar__tour-banner">
                        <div className="sidebar__tour-banner-top">
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: 700, color: 'var(--color-gold)' }}>
                                <Sparkles size={13} /> First-Time Guide
                            </span>
                            <button
                                type="button"
                                className="sidebar__tour-dismiss"
                                onClick={dismissGuide}
                                title="Hide guide highlights"
                            >
                                Done
                            </button>
                        </div>
                        <p className="sidebar__tour-banner-text">
                            Hover over any blinking feature to see what it does &amp; how to use it.
                        </p>
                    </div>
                )}

                {/* Navigation */}
                <nav className="sidebar__nav" aria-label="Main navigation">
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
                                            const shouldBlink = isFirstTimeTour && !visitedKeys.includes(item.key);
                                            return (
                                                <li key={item.to} className="sidebar__item">
                                                    <NavLink
                                                        to={item.to}
                                                        onClick={() => {
                                                            markItemVisited(item.key);
                                                            onClose();
                                                        }}
                                                        onMouseEnter={(e) => handleMouseEnter(item, e)}
                                                        onMouseLeave={handleMouseLeave}
                                                        className={({ isActive }) =>
                                                            `sidebar__link ${isActive ? 'sidebar__link--active' : ''} ${shouldBlink ? 'sidebar__link--tour-highlight' : ''}`
                                                        }
                                                    >
                                                        <span className="sidebar__icon">{item.icon}</span>
                                                        <span className="sidebar__label">{item.label}</span>
                                                        {shouldBlink && <span className="sidebar__tour-dot" aria-hidden="true" />}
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
                                    onClick={() => {
                                        markItemVisited(SETTINGS_ITEM.key);
                                        onClose();
                                    }}
                                    onMouseEnter={(e) => handleMouseEnter(SETTINGS_ITEM, e)}
                                    onMouseLeave={handleMouseLeave}
                                    className={({ isActive }) =>
                                        `sidebar__link ${isActive ? 'sidebar__link--active' : ''} ${isFirstTimeTour && !visitedKeys.includes('settings') ? 'sidebar__link--tour-highlight' : ''}`
                                    }
                                >
                                    <span className="sidebar__icon"><Settings size={18} /></span>
                                    <span className="sidebar__label">Settings</span>
                                    {isFirstTimeTour && !visitedKeys.includes('settings') && (
                                        <span className="sidebar__tour-dot" aria-hidden="true" />
                                    )}
                                </NavLink>
                            </li>
                        )}
                    </ul>
                </nav>
            </aside>

            {/* Floating Hover Guide Tooltip (Rendered fixed outside scroll container) */}
            {hoveredTooltip && (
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
                </div>
            )}
        </>
    );
}
