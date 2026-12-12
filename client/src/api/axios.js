import axios from 'axios';
import { clearDashboardCache, markDashboardDirty } from '../utils/dashboardCache';

const rawBaseURL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

const api = axios.create({
    // Consistently handle the /api suffix here so it's not needed in component calls
    baseURL: `${rawBaseURL.replace(/\/$/, '')}/api`,
    headers: {
        'Content-Type': 'application/json',
    },
});

// Request interceptor — attach JWT token from localStorage
api.interceptors.request.use(
    (config) => {
        const token = localStorage.getItem('token');
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
    },
    (error) => Promise.reject(error)
);

// Response interceptor — track stat-mutating requests & handle 401 globally
api.interceptors.response.use(
    (response) => {
        const method = response?.config?.method?.toLowerCase();
        if (method && ['post', 'put', 'patch', 'delete'].includes(method)) {
            const url = String(response?.config?.url || '');
            const affectsDashboard = url.startsWith('/trades') || url.startsWith('/clients');
            const affectsNews =
                affectsDashboard ||
                url.startsWith('/paper-trades') ||
                url.startsWith('/watchlist') ||
                url.startsWith('/intelligence/pipeline');
            if (affectsDashboard || affectsNews) {
                markDashboardDirty({ dashboard: affectsDashboard, news: affectsNews });
            }
        }
        return response;
    },
    (error) => {
        if (error.response?.status === 401) {
            if (error.config?.url !== '/auth/login') {
                const code = error.response?.data?.code;
                const serverMsg = error.response?.data?.message;
                localStorage.removeItem('token');
                localStorage.removeItem('user');
                localStorage.removeItem('ts_user_avatar');
                clearDashboardCache();

                if (code === 'SESSION_REVOKED') {
                    const notice = serverMsg || "You've been logged out because another device signed out of all other sessions.";
                    try {
                        sessionStorage.setItem('ts_logged_out_warning', notice);
                        sessionStorage.setItem('ts_logged_out_modal_pending', '1');
                        localStorage.setItem('ts_session_revoked_flag', JSON.stringify({ msg: notice, ts: Date.now() }));
                    } catch {
                        // Ignore storage errors
                    }
                    window.dispatchEvent(new CustomEvent('ts-session-revoked', { detail: notice }));
                    return Promise.reject(error);
                }

                window.location.href = '/login';
            }
        } else if (error.response?.status === 403) {
            const data = error.response.data;
            if (data?.message?.includes('frozen') || data?.message?.includes('paused')) {
                window.location.reload();
            }
        }
        return Promise.reject(error);
    }
);

export default api;



// new comment
// new comment
// new comment