import { createContext, useContext, useState, useCallback, useMemo } from 'react';
import { useAuth } from './AuthContext';
import api from '../api/axios';

const PreferencesContext = createContext();

export function usePreferences() {
    return useContext(PreferencesContext);
}

const DEFAULT_FEATURES = {
    watchlist: true,
    clients: true,
    trades: true,
    portfolio: true,
    paperTrade: true,
    analysis: true,
    notes: true
};

const DEFAULT_CHARTS = [
    { symbol: 'NSE:NIFTY', label: 'NIFTY 50', accentColor: '#D4AF37' },
    { symbol: 'NSE:BANKNIFTY', label: 'BANK NIFTY', accentColor: '#60A5FA' },
    { symbol: 'DJI', label: 'DOW JONES', accentColor: '#EF4444' },
    { symbol: 'IXIC', label: 'NASDAQ', accentColor: '#34D399' }
];

const DEFAULT_OPTIONAL_FEATURES = {
    marketIntelligence: true
};

export function PreferencesProvider({ children }) {
    const { user, token, updateUserPreferences } = useAuth();
    const userId = user?.id ?? null;

    // Optimistic overrides scoped to the current logged-in user ID
    const [localOverrides, setLocalOverrides] = useState({ userId: null });
    const scopedOverrides = localOverrides.userId === userId ? localOverrides : {};

    const sidebarFeatures = useMemo(() => (
        scopedOverrides.sidebarFeatures ||
        (user?.preferences?.sidebarFeatures
            ? { ...DEFAULT_FEATURES, ...user.preferences.sidebarFeatures }
            : DEFAULT_FEATURES)
    ), [scopedOverrides.sidebarFeatures, user]);

    const dashboardCharts = useMemo(() => (
        scopedOverrides.dashboardCharts ||
        user?.preferences?.dashboardCharts ||
        DEFAULT_CHARTS
    ), [scopedOverrides.dashboardCharts, user]);

    const optionalFeatures = useMemo(() => (
        scopedOverrides.optionalFeatures ||
        user?.preferences?.optionalFeatures ||
        DEFAULT_OPTIONAL_FEATURES
    ), [scopedOverrides.optionalFeatures, user]);

    const savePreferences = useCallback(async (newFeatures, newCharts, newOptionalFeatures) => {
        if (!token) return;
        const updatedPreferences = {
            ...(user?.preferences || {}),
            sidebarFeatures: newFeatures || sidebarFeatures,
            dashboardCharts: newCharts || dashboardCharts,
            optionalFeatures: newOptionalFeatures || optionalFeatures
        };
        try {
            await api.put('/auth/preferences', { preferences: updatedPreferences });
            if (updateUserPreferences) updateUserPreferences(updatedPreferences);
        } catch (err) {
            console.error('Failed to save preferences:', err.message);
        }
    }, [token, user, updateUserPreferences, sidebarFeatures, dashboardCharts, optionalFeatures]);

    const toggleFeature = useCallback((feature) => {
        const updated = { ...sidebarFeatures, [feature]: !sidebarFeatures[feature] };
        setLocalOverrides(prev => ({
            ...(prev.userId === userId ? prev : {}),
            userId,
            sidebarFeatures: updated,
        }));
        savePreferences(updated, null, null);
    }, [sidebarFeatures, userId, savePreferences]);

    const toggleOptionalFeature = useCallback((feature) => {
        const updated = { ...optionalFeatures, [feature]: !optionalFeatures[feature] };
        setLocalOverrides(prev => ({
            ...(prev.userId === userId ? prev : {}),
            userId,
            optionalFeatures: updated,
        }));
        savePreferences(null, null, updated);
    }, [optionalFeatures, userId, savePreferences]);

    const updateDashboardCharts = useCallback((newCharts) => {
        setLocalOverrides(prev => ({
            ...(prev.userId === userId ? prev : {}),
            userId,
            dashboardCharts: newCharts,
        }));
        savePreferences(null, newCharts, null);
    }, [userId, savePreferences]);

    return (
        <PreferencesContext.Provider value={{ 
            sidebarFeatures, toggleFeature, 
            dashboardCharts, updateDashboardCharts,
            optionalFeatures, toggleOptionalFeature 
        }}>
            {children}
        </PreferencesContext.Provider>
    );
}
