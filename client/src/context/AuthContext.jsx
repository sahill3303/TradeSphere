import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import api from '../api/axios';
import { clearLegacyRecentResearch } from '../utils/recentResearch';
import { clearDashboardCache } from '../utils/dashboardCache';
import { clearMarketOverviewCache } from '../utils/marketOverviewCache';

const AuthContext = createContext(null);

const AVATAR_CACHE_KEY = 'ts_user_avatar';
const EMAIL_AVATAR_MAP_KEY = 'ts_known_email_avatars';
const LOGGED_OUT_WARNING_KEY = 'ts_logged_out_warning';
const LOGGED_OUT_MODAL_KEY = 'ts_logged_out_modal_pending';
const REVOKED_FLAG_KEY = 'ts_session_revoked_flag';
const SESSION_HEARTBEAT_MS = 20 * 1000;
const SESSION_FOCUS_THROTTLE_MS = 5 * 1000;

export function lookupAvatarByEmail(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) return null;
    try {
        const raw = localStorage.getItem(EMAIL_AVATAR_MAP_KEY);
        const map = raw ? JSON.parse(raw) : {};
        return typeof map[cleanEmail] === 'string' && map[cleanEmail] ? map[cleanEmail] : null;
    } catch {
        return null;
    }
}

function syncCachedAvatar(preferences, email = null) {
    try {
        const av = preferences?.avatar;
        if (av && typeof av === 'string') {
            localStorage.setItem(AVATAR_CACHE_KEY, av);
        } else {
            localStorage.removeItem(AVATAR_CACHE_KEY);
        }
        const cleanEmail = String(email || '').trim().toLowerCase();
        if (cleanEmail) {
            const raw = localStorage.getItem(EMAIL_AVATAR_MAP_KEY);
            const map = raw ? JSON.parse(raw) : {};
            if (av && typeof av === 'string') {
                map[cleanEmail] = av;
            } else {
                delete map[cleanEmail];
            }
            localStorage.setItem(EMAIL_AVATAR_MAP_KEY, JSON.stringify(map));
        }
    } catch {
        // Ignore storage errors
    }
}

export function AuthProvider({ children }) {
    const [token, setToken] = useState(() => localStorage.getItem('token') || null);
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [sessionRevokedWarning, setSessionRevokedWarning] = useState(() => {
        try {
            return sessionStorage.getItem(LOGGED_OUT_WARNING_KEY) || '';
        } catch {
            return '';
        }
    });
    const [sessionRevokedModalOpen, setSessionRevokedModalOpen] = useState(() => {
        try {
            return sessionStorage.getItem(LOGGED_OUT_MODAL_KEY) === '1';
        } catch {
            return false;
        }
    });
    const lastHeartbeatRef = useRef(0);

    const closeSessionRevokedModal = useCallback(() => {
        setSessionRevokedModalOpen(false);
        try {
            sessionStorage.removeItem(LOGGED_OUT_MODAL_KEY);
            localStorage.removeItem(REVOKED_FLAG_KEY);
        } catch {
            // Ignore storage errors
        }
    }, []);

    const dismissSessionRevokedWarning = useCallback(() => {
        setSessionRevokedWarning('');
        setSessionRevokedModalOpen(false);
        try {
            sessionStorage.removeItem(LOGGED_OUT_WARNING_KEY);
            sessionStorage.removeItem(LOGGED_OUT_MODAL_KEY);
            localStorage.removeItem(REVOKED_FLAG_KEY);
        } catch {
            // Ignore storage errors
        }
    }, []);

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
                    syncCachedAvatar(data?.preferences, data?.email);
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
            if (e.key === REVOKED_FLAG_KEY && e.newValue) {
                try {
                    const parsed = JSON.parse(e.newValue);
                    const msg = parsed?.msg || "You've been logged out from another device.";
                    sessionStorage.setItem(LOGGED_OUT_WARNING_KEY, msg);
                    sessionStorage.setItem(LOGGED_OUT_MODAL_KEY, '1');
                    setSessionRevokedWarning(msg);
                    setSessionRevokedModalOpen(true);
                    setToken(null);
                    setUser(null);
                } catch {
                    // Ignore malformed storage payload
                }
                return;
            }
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
                    syncCachedAvatar(data?.preferences, data?.email);
                })
                .catch(() => {});
        };

        const handleSessionRevoked = (e) => {
            const msg = e?.detail || "You've been logged out because all other devices were signed out.";
            setSessionRevokedWarning(msg);
            setSessionRevokedModalOpen(true);
            setToken(null);
            setUser(null);
        };

        window.addEventListener('storage', handleStorageSync);
        window.addEventListener('ts-session-revoked', handleSessionRevoked);
        return () => {
            window.removeEventListener('storage', handleStorageSync);
            window.removeEventListener('ts-session-revoked', handleSessionRevoked);
        };
    }, []);

    // Lightweight heartbeat while signed in so another device clicking "Log Out Other Devices" triggers warning promptly
    useEffect(() => {
        if (!token) return undefined;

        const verifyActiveSession = (force = false) => {
            if (document.visibilityState !== 'visible') return;
            const now = Date.now();
            if (!force && now - lastHeartbeatRef.current < SESSION_FOCUS_THROTTLE_MS) return;
            lastHeartbeatRef.current = now;
            api.get('/auth/me').catch(() => {});
        };

        const intervalId = setInterval(() => verifyActiveSession(true), SESSION_HEARTBEAT_MS);
        const onWake = () => verifyActiveSession(false);

        window.addEventListener('focus', onWake);
        document.addEventListener('visibilitychange', onWake);
        return () => {
            clearInterval(intervalId);
            window.removeEventListener('focus', onWake);
            document.removeEventListener('visibilitychange', onWake);
        };
    }, [token]);

    // Login
    const login = useCallback((newToken, adminData) => {
        localStorage.setItem('token', newToken);
        try {
            sessionStorage.removeItem(LOGGED_OUT_WARNING_KEY);
            sessionStorage.removeItem(LOGGED_OUT_MODAL_KEY);
            localStorage.removeItem(REVOKED_FLAG_KEY);
        } catch {
            // Ignore storage errors
        }
        setSessionRevokedWarning('');
        setSessionRevokedModalOpen(false);
        clearLegacyRecentResearch();
        syncCachedAvatar(adminData?.preferences, adminData?.email);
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
        clearDashboardCache();
        clearMarketOverviewCache();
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
        setUser(prev => {
            syncCachedAvatar(preferences, prev?.email);
            return prev ? { ...prev, preferences } : prev;
        });
    }, []);

    // Update full profile including name
    const updateUserProfile = useCallback((name, preferences) => {
        setUser(prev => {
            syncCachedAvatar(preferences, prev?.email);
            return prev ? { ...prev, name, preferences } : prev;
        });
    }, []);

    // Mark temporary password as updated (clears must_reset_password prompt)
    const markPasswordUpdated = useCallback(() => {
        setUser(prev => prev ? { ...prev, must_reset_password: false } : prev);
    }, []);

    return (
        <AuthContext.Provider value={{
            user,
            token,
            loading,
            sessionRevokedWarning,
            sessionRevokedModalOpen,
            closeSessionRevokedModal,
            dismissSessionRevokedWarning,
            login,
            logout,
            updateSessionToken,
            updateUserPreferences,
            updateUserProfile,
            markPasswordUpdated,
        }}>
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
