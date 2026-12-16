import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { PreferencesProvider } from './context/PreferencesContext';
import { ConfirmProvider } from './context/ConfirmContext';
import ErrorBoundary from './components/common/ErrorBoundary';
import AppUpdateNotifier from './components/common/AppUpdateNotifier';
import SessionRevokedModal from './components/common/SessionRevokedModal';
import SubmitLoaderOverlay from './components/common/SubmitLoaderOverlay';
import ProtectedRoute from './routes/ProtectedRoute';
import Layout from './components/layout/Layout';

// Auth pages
import Login from './pages/auth/Login';
import Register from './pages/auth/Register';
import ForgotPassword from './pages/auth/ForgotPassword';
import Landing from './pages/public/Landing';
import Welcome from './pages/welcome/Welcome';
import AboutApp from './pages/about/AboutApp';
import ExplorePlatform from './pages/public/ExplorePlatform';

// Info pages
import Privacy from './pages/info/Privacy';
import Terms from './pages/info/Terms';
import Support from './pages/info/Support';

// Protected pages
import Dashboard from './pages/dashboard/Dashboard';
import ClientsList from './pages/clients/ClientsList';
import ClientDetails from './pages/clients/ClientDetails';
import TradesList from './pages/trades/TradesList';
import PortfolioList from './pages/portfolio/PortfolioList';
import TradeDetails from './pages/trades/TradeDetails';
import OpenTrade from './pages/trades/OpenTrade';
import OpenPaperTrade from './pages/trades/OpenPaperTrade';
import PaperTrade from './pages/trades/PaperTrade';
import Notes from './pages/notes/Notes';
import Analysis from './pages/analysis/Analysis';
import Watchlist from './pages/watchlist/Watchlist';
import ChartsTerminal from './pages/charts/ChartsTerminal';
import Settings from './pages/settings/Settings';
import Profile from './pages/profile/Profile';
import SuperAdminDashboard from './pages/superadmin/SuperAdminDashboard';
import Intelligence from './pages/intelligence/Intelligence';
import MarketOverview from './pages/market/MarketOverview';
import StockScreener from './pages/screener/StockScreener';

function RootRoute() {
  const { token, loading } = useAuth();
  if (token && loading) {
    return (
      <div style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--color-bg, #0B0B0D)',
        color: 'var(--color-gold, #D4AF37)',
        fontWeight: 600,
        fontSize: '0.9rem',
      }}>
        Preparing workspace...
      </div>
    );
  }
  if (token) {
    return <Navigate to="/dashboard" replace />;
  }
  return <Landing />;
}

export default function App() {
  useEffect(() => {
    const handleDateInputClick = (e) => {
      const target = e.target;
      if (target instanceof HTMLInputElement && target.type === 'date' && !target.disabled && !target.readOnly) {
        try {
          target.showPicker?.();
        } catch {
          // Ignore browsers/states where showPicker throws
        }
      }
    };
    document.addEventListener('click', handleDateInputClick);
    return () => document.removeEventListener('click', handleDateInputClick);
  }, []);

  return (
    <AuthProvider>
      <ThemeProvider>
        <PreferencesProvider>
          <ConfirmProvider>
            <ErrorBoundary>
              <BrowserRouter>
                <Routes>
                  {/* Public routes */}
                  <Route path="/login" element={<Login />} />
                  <Route path="/register" element={<Register />} />
                  <Route path="/forgot-password" element={<ForgotPassword />} />
                  <Route path="/welcome" element={<Welcome />} />
                  <Route path="/about" element={<AboutApp />} />
                  <Route path="/explore" element={<ExplorePlatform />} />
                  
                  {/* Info routes */}
                  <Route path="/privacy" element={<Privacy />} />
                  <Route path="/terms" element={<Terms />} />
                  <Route path="/support" element={<Support />} />

                  {/* Protected routes */}
                  <Route element={<ProtectedRoute />}>
                    <Route path="/dashboard" element={<Layout><Dashboard /></Layout>} />
                    <Route path="/clients" element={<Layout><ClientsList /></Layout>} />
                    <Route path="/clients/:id" element={<Layout><ClientDetails /></Layout>} />
                    <Route path="/trades" element={<Layout><TradesList /></Layout>} />
                    <Route path="/portfolio" element={<Layout><PortfolioList /></Layout>} />
                    <Route path="/trades/open" element={<Layout><OpenTrade /></Layout>} />
                    <Route path="/trades/:id" element={<Layout><TradeDetails /></Layout>} />
                    <Route path="/paper-trade/open" element={<Layout><OpenPaperTrade /></Layout>} />
                    <Route path="/paper-trade" element={<Layout><PaperTrade /></Layout>} />
                    <Route path="/notes" element={<Layout><Notes /></Layout>} />
                    <Route path="/analysis" element={<Layout><Analysis /></Layout>} />
                    <Route path="/watchlist" element={<Layout><Watchlist /></Layout>} />
                    <Route path="/charts" element={<Layout><ChartsTerminal /></Layout>} />
                    <Route path="/market-overview" element={<Layout><MarketOverview /></Layout>} />
                    <Route path="/screener" element={<Layout><StockScreener /></Layout>} />
                    <Route path="/intelligence" element={<Layout><Intelligence /></Layout>} />
                    <Route path="/settings" element={<Layout><Settings /></Layout>} />
                    <Route path="/profile" element={<Layout><Profile /></Layout>} />
                    <Route path="/super-admin" element={<Layout><SuperAdminDashboard /></Layout>} />
                  </Route>

                  {/* Fallback */}
                  <Route path="/" element={<RootRoute />} />
                  <Route path="*" element={<Navigate to="/dashboard" replace />} />
                </Routes>
                <AppUpdateNotifier />
                <SessionRevokedModal />
                <SubmitLoaderOverlay />
              </BrowserRouter>
            </ErrorBoundary>
          </ConfirmProvider>
        </PreferencesProvider>
      </ThemeProvider>
    </AuthProvider>
  );
}
