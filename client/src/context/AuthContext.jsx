import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import api from '../api/axios';
import { clearLegacyRecentResearch } from '../utils/recentResearch';

const AuthContext = createContext(null);

const AVATAR_CACHE_KEY = 'ts_user_avatar';

function syncCachedAvatar(preferences) {
    try {
        const av = preferences?.avatar;
        if (av && typeof av === 'string') {
            localStorage.setItem(AVATAR_CACHE_KEY, av);
        } else {
            localStorage.removeItem(AVATAR_CACHE_KEY);
        }
    } catch {
        // Ignore storage errors
    }
}

export function AuthProvider({ children }) {
    const [token, setToken] = useState(() => localStorage.getItem('token') || null);
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);

    // Session restore on app load + cross-tab session synchronization
    useEffect(() => {
        const storedToken = localStorage.getItem('token');
        if (!storedToken) {
            setLoading(false);
        } else {
            api.get('/auth/me')
                .then(({ data }) => {
                    setUser(data);
                    setToken(storedToken);
                    syncCachedAvatar(data?.preferences);
                })
                .catch((err) => {
                    // Only clear session if server explicitly rejects token; keep on transient offline/timeouts
                    if (err?.response?.status === 401) {
                        localStorage.removeItem('token');
                        setToken(null);
                        setUser(null);
                    }
                })
                .finally(() => setLoading(false));
        }

        const handleStorageSync = (e) => {
            if (e.key !== 'token') return;
            const nextToken = e.newValue;
            if (!nextToken) {
                setToken(null);
                setUser(null);
                return;
            }
            setToken(nextToken);
            api.get('/auth/me')
                .then(({ data }) => {
                    setUser(data);
                    syncCachedAvatar(data?.preferences);
                })
                .catch(() => {});
        };

        window.addEventListener('storage', handleStorageSync);
        return () => window.removeEventListener('storage', handleStorageSync);
    }, []);

    // Login
    const login = useCallback((newToken, adminData) => {
        localStorage.setItem('token', newToken);
        clearLegacyRecentResearch();
        syncCachedAvatar(adminData?.preferences);
        setToken(newToken);
        setUser(adminData);
    }, []);

    // Logout — revoke server session and clear local caches
    const logout = useCallback(() => {
        const currentToken = localStorage.getItem('token');
        if (currentToken) {
            api.post('/auth/logout').catch(() => {});
        }
        localStorage.removeItem('token');
        localStorage.removeItem(AVATAR_CACHE_KEY);
        clearLegacyRecentResearch();
        localStorage.removeItem('sidebarFeatures');
        localStorage.removeItem('accentColor');
        localStorage.removeItem('theme');
        localStorage.removeItem('tradesphere_analysis_notes');
        localStorage.removeItem('tradesphere_analysis_notes_v2');
        try {
            Object.keys(localStorage).forEach((key) => {
                if (key.startsWith('ts_chart_')) {
                    localStorage.removeItem(key);
                }
            });
        } catch {}
        setToken(null);
        setUser(null);
    }, []);

    const updateSessionToken = useCallback((newToken) => {
        if (!newToken) return;
        localStorage.setItem('token', newToken);
        setToken(newToken);
    }, []);

    // Update local user state after preferences save (used by PreferencesContext)
    const updateUserPreferences = useCallback((preferences) => {
        syncCachedAvatar(preferences);
        setUser(prev => prev ? { ...prev, preferences } : prev);
    }, []);

    // Update full profile including name
    const updateUserProfile = useCallback((name, preferences) => {
        syncCachedAvatar(preferences);
        setUser(prev => prev ? { ...prev, name, preferences } : prev);
    }, []);

    // Mark temporary password as updated (clears must_reset_password prompt)
    const markPasswordUpdated = useCallback(() => {
        setUser(prev => prev ? { ...prev, must_reset_password: false } : prev);
    }, []);

    return (
        <AuthContext.Provider value={{ user, token, loading, login, logout, updateSessionToken, updateUserPreferences, updateUserProfile, markPasswordUpdated }}>
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth() {
    const ctx = useContext(AuthContext);
    if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
    return ctx;
}

export default AuthContext;
