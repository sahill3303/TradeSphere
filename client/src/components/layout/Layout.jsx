import { useState, useEffect } from 'react';
import { useLocation, NavLink } from 'react-router-dom';
import { LayoutDashboard, Bookmark, ScrollText, PieChart, Grid } from 'lucide-react';
import Sidebar from './Sidebar';
import Navbar from './Navbar';
import TickerBar from './TickerBar';
import ForcePasswordResetModal from '../auth/ForcePasswordResetModal';

export default function Layout({ children }) {
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [isCollapsed, setIsCollapsed] = useState(() => {
        const stored = localStorage.getItem('ts_sidebar_collapsed');
        return stored ? JSON.parse(stored) : false;
    });
    
    const location = useLocation();
    const isSuperAdmin = location.pathname.startsWith('/super-admin');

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

    const toggleMobileMenu = () => setSidebarOpen(prev => !prev);
    const closeMobileMenu = () => setSidebarOpen(false);
    
    const toggleDesktopCollapse = () => setIsCollapsed(prev => !prev);

    return (
        <div className={`layout ${isCollapsed ? 'layout--collapsed' : ''}`}>
            <div className="layout__topbar">
                {!isSuperAdmin && <TickerBar />}
                <Navbar 
                    onMenuToggle={toggleMobileMenu} 
                    isCollapsed={isCollapsed} 
                    onCollapseToggle={toggleDesktopCollapse} 
                    isSidebarOpen={sidebarOpen}
                />
            </div>

            {!isSuperAdmin && (
                <Sidebar 
                    isOpen={sidebarOpen} 
                    isCollapsed={isCollapsed} 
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
