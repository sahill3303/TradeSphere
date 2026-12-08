/* global __APP_BUILD_VERSION__ */
import { useEffect, useState, useRef, useCallback } from 'react';
import { RefreshCw, Sparkles, X } from 'lucide-react';

const POLL_INTERVAL_MS = 60 * 1000;
const FOCUS_THROTTLE_MS = 20 * 1000;
const DISMISS_COOLDOWN_MS = 10 * 60 * 1000;

export default function AppUpdateNotifier() {
    const currentVersion = typeof __APP_BUILD_VERSION__ !== 'undefined' ? __APP_BUILD_VERSION__ : 'dev';
    const [updateInfo, setUpdateInfo] = useState(null); // { version, builtAt }
    const [dismissed, setDismissed] = useState(false);
    const [updating, setUpdating] = useState(false);
    const lastCheckRef = useRef(0);
    const dismissTimerRef = useRef(null);

    const dismissTemporarily = useCallback(() => {
        setDismissed(true);
        if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = setTimeout(() => {
            setDismissed(false);
        }, DISMISS_COOLDOWN_MS);
    }, []);

    const checkForUpdate = useCallback(async (force = false) => {
        const now = Date.now();
        if (!force && now - lastCheckRef.current < FOCUS_THROTTLE_MS) return;
        lastCheckRef.current = now;

        try {
            const res = await fetch(`/version.json?t=${now}`, {
                cache: 'no-store',
                headers: { 'Cache-Control': 'no-cache' },
            });
            if (!res.ok) return;
            const data = await res.json();
            if (data?.version && data.version !== currentVersion) {
                setUpdateInfo(prev => {
                    if (prev?.version === data.version) return prev;
                    // New build arrived — show notification immediately
                    setDismissed(false);
                    if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
                    return { version: data.version, builtAt: data.builtAt || '' };
                });
            }
        } catch {
            // Silent ignore on transient offline / dev proxy issues
        }
    }, [currentVersion]);

    useEffect(() => {
        const initialTimer = setTimeout(() => {
            checkForUpdate(true);
        }, 4000);

        const interval = setInterval(() => {
            if (document.visibilityState === 'visible') {
                checkForUpdate(true);
            }
        }, POLL_INTERVAL_MS);

        const onVisibleOrFocus = () => {
            if (document.visibilityState === 'visible') {
                checkForUpdate(false);
            }
        };

        // Also catch chunk-load failures caused by a brand new deployment while user has old index open
        const onPreloadError = () => {
            setUpdateInfo({ version: 'latest', builtAt: new Date().toISOString() });
            setDismissed(false);
        };

        document.addEventListener('visibilitychange', onVisibleOrFocus);
        window.addEventListener('focus', onVisibleOrFocus);
        window.addEventListener('vite:preloadError', onPreloadError);

        return () => {
            clearTimeout(initialTimer);
            clearInterval(interval);
            if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
            document.removeEventListener('visibilitychange', onVisibleOrFocus);
            window.removeEventListener('focus', onVisibleOrFocus);
            window.removeEventListener('vite:preloadError', onPreloadError);
        };
    }, [checkForUpdate]);

    const handleApplyUpdate = async () => {
        setUpdating(true);
        try {
            if ('caches' in window) {
                const keys = await caches.keys();
                await Promise.all(keys.map(k => caches.delete(k)));
            }
            if ('serviceWorker' in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.map(r => r.update().catch(() => {})));
            }
        } catch {
            // Ignore cache cleanup errors
        }
        // Cache-busting URL navigation keeps localStorage auth token intact while pulling fresh index.html
        const url = new URL(window.location.href);
        url.searchParams.set('_upd', String(Date.now()));
        window.location.replace(url.toString());
    };

    if (!updateInfo || dismissed) return null;

    return (
        <div
            role="status"
            aria-live="polite"
            style={{
                position: 'fixed',
                right: '1rem',
                bottom: 'calc(1rem + var(--mobile-bottom-nav-offset, 0px))',
                zIndex: 9999,
                maxWidth: '370px',
                width: 'calc(100vw - 2rem)',
                background: 'var(--color-surface)',
                border: '1px solid var(--color-gold)',
                borderRadius: '14px',
                padding: '0.9rem 1rem',
                boxShadow: '0 14px 36px rgba(0, 0, 0, 0.35)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.65rem',
                animation: 'fadeIn 0.2s ease-out',
            }}
        >
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.65rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                    <span
                        style={{
                            width: '30px',
                            height: '30px',
                            borderRadius: '9px',
                            background: 'var(--color-gold-soft)',
                            color: 'var(--color-gold)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                        }}
                    >
                        <Sparkles size={15} />
                    </span>
                    <div>
                        <div style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--color-text)' }}>
                            New TradeSphere Update Ready
                        </div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--color-text-dim)', lineHeight: 1.4 }}>
                            Latest fixes &amp; improvements are live. Update now to apply without signing out.
                        </div>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={dismissTemporarily}
                    aria-label="Dismiss update notification"
                    style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--color-text-dim)',
                        cursor: 'pointer',
                        padding: '2px',
                    }}
                >
                    <X size={15} />
                </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                    type="button"
                    className="btn btn--ghost btn--small"
                    onClick={dismissTemporarily}
                    disabled={updating}
                    style={{ fontSize: '0.75rem', padding: '0.35rem 0.7rem' }}
                >
                    Later
                </button>
                <button
                    type="button"
                    className="btn btn--primary btn--small"
                    onClick={handleApplyUpdate}
                    disabled={updating}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', padding: '0.38rem 0.85rem' }}
                >
                    <RefreshCw size={13} />
                    {updating ? 'Updating...' : 'Update Now'}
                </button>
            </div>
        </div>
    );
}
