import { useState, useEffect, useCallback } from 'react';
import { useLocation, NavLink } from 'react-router-dom';
import { LayoutDashboard, Bookmark, ScrollText, PieChart, Grid } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import api from '../../api/axios';
import Sidebar from './Sidebar';
import Navbar from './Navbar';
import TickerBar from './TickerBar';
import ForcePasswordResetModal from '../auth/ForcePasswordResetModal';

const TOUR_DONE_KEY = (uid) => `ts_tour_completed_${uid || 'anon'}`;

export default function Layout({ children }) {
    const { user, updateUserPreferences } = useAuth();
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [isCollapsed, setIsCollapsed] = useState(() => {
        const stored = localStorage.getItem('ts_sidebar_collapsed');
        return stored ? JSON.parse(stored) : false;
    });
    const [isMobile, setIsMobile] = useState(() =>
        typeof window !== 'undefined' ? window.innerWidth <= 768 : false
    );
    const [tourDoneLocal, setTourDoneLocal] = useState(false);
    const [mobilePromptVisible, setMobilePromptVisible] = useState(false);

    const location = useLocation();
    const isSuperAdmin = location.pathname.startsWith('/super-admin');

    const alreadyCompletedTour = Boolean(
        !user ||
        user.role === 'superadmin' ||
        isSuperAdmin ||
        tourDoneLocal ||
        user?.preferences?.hasCompletedTour === true ||
        localStorage.getItem(TOUR_DONE_KEY(user.id)) === 'true'
    );
    const tourEligible = Boolean(user && !alreadyCompletedTour);

    useEffect(() => {
        if (typeof window === 'undefined' || !window.matchMedia) return undefined;
        const mq = window.matchMedia('(max-width: 768px)');
        const sync = () => setIsMobile(mq.matches || window.innerWidth <= 768);
        mq.addEventListener('change', sync);
        window.addEventListener('resize', sync);
        return () => {
            mq.removeEventListener('change', sync);
            window.removeEventListener('resize', sync);
        };
    }, []);

    // On mobile, wait 2 seconds after workspace load/account creation before blinking the sidebar button
    useEffect(() => {
        if (!tourEligible || !isMobile || sidebarOpen) {
            return undefined;
        }
        const timer = setTimeout(() => {
            setMobilePromptVisible(true);
        }, 2000);
        return () => clearTimeout(timer);
    }, [tourEligible, isMobile, sidebarOpen]);

    const completeTourPermanently = useCallback(async () => {
        setTourDoneLocal(true);
        setMobilePromptVisible(false);
        if (user?.id) {
            localStorage.setItem(TOUR_DONE_KEY(user.id), 'true');
        }
        const updatedPrefs = {
            ...(user?.preferences || {}),
            hasCompletedTour: true
        };
        if (updateUserPreferences) updateUserPreferences(updatedPrefs);
        try {
            await api.put('/auth/preferences', { preferences: updatedPrefs });
        } catch (err) {
            console.error('Failed to persist tour completion:', err);
        }
    }, [user, updateUserPreferences]);

    useEffect(() => {
        localStorage.setItem('ts_sidebar_collapsed', JSON.stringify(isCollapsed));
    }, [isCollapsed]);

    // Ensure every route change starts cleanly at the top of the page
    useEffect(() => {
        window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
        const mainContent = document.getElementById('main-content');
        if (mainContent) {
            mainContent.scrollTo({ top: 0, left: 0, behavior: 'auto' });
        }
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
    }, [location.pathname, location.search]);

    useEffect(() => {
        if (sidebarOpen) {
            document.body.style.overflow = 'hidden';
            document.body.style.touchAction = 'none';
        } else {
            document.body.style.overflow = '';
            document.body.style.touchAction = '';
        }
        return () => {
            document.body.style.overflow = '';
            document.body.style.touchAction = '';
        };
    }, [sidebarOpen]);

    const toggleMobileMenu = () => {
        setMobilePromptVisible(false);
        setSidebarOpen(prev => !prev);
    };
    const closeMobileMenu = () => {
        setMobilePromptVisible(false);
        setSidebarOpen(false);
    };
    
    const toggleDesktopCollapse = () => setIsCollapsed(prev => !prev);
    const showMobileTourBlink = Boolean(tourEligible && isMobile && !sidebarOpen && mobilePromptVisible);

    return (
        <div className={`layout ${isCollapsed ? 'layout--collapsed' : ''}`}>
            <div className="layout__topbar">
                {!isSuperAdmin && <TickerBar />}
                <Navbar 
                    onMenuToggle={toggleMobileMenu} 
                    isCollapsed={isCollapsed} 
                    onCollapseToggle={toggleDesktopCollapse} 
                    isSidebarOpen={sidebarOpen}
                    mobileTourBlink={showMobileTourBlink}
                    onDismissMobileTour={completeTourPermanently}
                />
            </div>

            {!isSuperAdmin && (
                <Sidebar 
                    isOpen={sidebarOpen} 
                    isCollapsed={isCollapsed}
                    isMobile={isMobile}
                    tourEligible={tourEligible}
                    onCompleteTour={completeTourPermanently}
                    onClose={closeMobileMenu} 
                />
            )}

            <div className="layout__main" style={isSuperAdmin ? { marginLeft: 0, maxWidth: '100%' } : {}}>
                <main className="layout__content" id="main-content">
                    {children}
                </main>
            </div>

            {/* Zerodha Kite-style Sticky Bottom Navigation Dock for Mobile */}
            {!isSuperAdmin && (
                <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
                    <NavLink
                        to="/dashboard"
                        onClick={closeMobileMenu}
                        className={({ isActive }) => `mobile-bottom-nav__item ${isActive ? 'is-active' : ''}`}
                    >
                        <LayoutDashboard size={19} />
                        <span>Home</span>
                    </NavLink>
                    <NavLink
                        to="/watchlist"
                        onClick={closeMobileMenu}
                        className={({ isActive }) => `mobile-bottom-nav__item ${isActive ? 'is-active' : ''}`}
                    >
                        <Bookmark size={19} />
                        <span>Watchlist</span>
                    </NavLink>
                    <NavLink
                        to="/trades"
                        onClick={closeMobileMenu}
                        className={({ isActive }) => `mobile-bottom-nav__item ${isActive ? 'is-active' : ''}`}
                    >
                        <ScrollText size={19} />
                        <span>Trades</span>
                    </NavLink>
                    <NavLink
                        to="/portfolio"
                        onClick={closeMobileMenu}
                        className={({ isActive }) => `mobile-bottom-nav__item ${isActive ? 'is-active' : ''}`}
                    >
                        <PieChart size={19} />
                        <span>Portfolio</span>
                    </NavLink>
                    <button
                        type="button"
                        onClick={toggleMobileMenu}
                        className={`mobile-bottom-nav__item ${sidebarOpen ? 'is-active' : ''}`}
                        aria-label="Open all tools menu"
                    >
                        <Grid size={19} />
                        <span>More</span>
                    </button>
                </nav>
            )}

            <ForcePasswordResetModal />
        </div>
    );
}
