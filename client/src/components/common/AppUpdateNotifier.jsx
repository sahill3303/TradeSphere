/* global __APP_BUILD_VERSION__ */
import { useEffect, useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, Sparkles, X } from 'lucide-react';

const POLL_INTERVAL_MS = 60 * 1000;
const FOCUS_THROTTLE_MS = 20 * 1000;

export default function AppUpdateNotifier() {
    const currentVersion = typeof __APP_BUILD_VERSION__ !== 'undefined' ? __APP_BUILD_VERSION__ : 'dev';
    const [updateInfo, setUpdateInfo] = useState(null); // { version, builtAt }
    const [popupOpen, setPopupOpen] = useState(false);
    const [updating, setUpdating] = useState(false);
    const lastCheckRef = useRef(0);
    const promptedVersionRef = useRef(null);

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
                setUpdateInfo({ version: data.version, builtAt: data.builtAt || '' });
                // Automatically open the popup once per newly detected version; never auto-reload silently
                if (promptedVersionRef.current !== data.version) {
                    promptedVersionRef.current = data.version;
                    setPopupOpen(true);
                }
            }
        } catch {
            // Silent ignore on offline / transient errors; never reload without popup
        }
    }, [currentVersion]);

    useEffect(() => {
        const initialTimer = setTimeout(() => {
            checkForUpdate(true);
        }, 3000);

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

        // Prevent Vite from failing silently or auto-reloading; always surface the update popup first
        const onPreloadError = (event) => {
            if (event && typeof event.preventDefault === 'function') {
                event.preventDefault();
            }
            setUpdateInfo(prev => prev || { version: 'latest', builtAt: new Date().toISOString() });
            setPopupOpen(true);
        };

        document.addEventListener('visibilitychange', onVisibleOrFocus);
        window.addEventListener('focus', onVisibleOrFocus);
        window.addEventListener('vite:preloadError', onPreloadError);

        return () => {
            clearTimeout(initialTimer);
            clearInterval(interval);
            document.removeEventListener('visibilitychange', onVisibleOrFocus);
            window.removeEventListener('focus', onVisibleOrFocus);
            window.removeEventListener('vite:preloadError', onPreloadError);
        };
    }, [checkForUpdate]);

    // Only apply the update when the user explicitly confirms in the update popup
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
        const url = new URL(window.location.href);
        url.searchParams.set('_upd', String(Date.now()));
        window.location.replace(url.toString());
    };

    if (!updateInfo) return null;

    if (!popupOpen) {
        return createPortal(
            <button
                type="button"
                onClick={() => setPopupOpen(true)}
                title="View pending TradeSphere update"
                style={{
                    position: 'fixed',
                    right: '1rem',
                    bottom: 'calc(1rem + var(--mobile-bottom-nav-offset, 0px))',
                    zIndex: 9998,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '0.5rem 0.9rem',
                    borderRadius: '999px',
                    border: '1px solid var(--color-gold)',
                    background: 'var(--color-surface)',
                    color: 'var(--color-gold)',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.28)',
                    cursor: 'pointer',
                }}
            >
                <Sparkles size={14} /> Update Available
            </button>,
            document.body
        );
    }

    let formattedTime = '';
    if (updateInfo.builtAt) {
        try {
            const d = new Date(updateInfo.builtAt);
            if (!Number.isNaN(d.getTime())) {
                formattedTime = d.toLocaleString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: true,
                });
            }
        } catch {
            formattedTime = '';
        }
    }

    return createPortal(
        <div
            className="modal-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="app-update-modal-title"
            style={{ zIndex: 10060 }}
            onClick={() => !updating && setPopupOpen(false)}
        >
            <div
                className="modal-content"
                onClick={(e) => e.stopPropagation()}
                style={{
                    maxWidth: '430px',
                    width: 'calc(100vw - 2rem)',
                    border: '1px solid var(--color-gold)',
                    borderRadius: '16px',
                    padding: '1.35rem 1.4rem',
                    boxShadow: '0 22px 54px rgba(0, 0, 0, 0.45)',
                    background: 'var(--color-surface)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '1rem',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
                        <span
                            style={{
                                width: '38px',
                                height: '38px',
                                borderRadius: '11px',
                                background: 'var(--color-gold-soft)',
                                border: '1px solid rgba(217, 119, 6, 0.35)',
                                color: 'var(--color-gold)',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                            }}
                        >
                            <Sparkles size={18} />
                        </span>
                        <div>
                            <h3 id="app-update-modal-title" style={{ margin: 0, fontSize: '1.04rem', fontWeight: 700, color: 'var(--color-text)' }}>
                                New Update Available
                            </h3>
                            {formattedTime && (
                                <span style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)' }}>
                                    Released {formattedTime}
                                </span>
                            )}
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => setPopupOpen(false)}
                        disabled={updating}
                        aria-label="Close update popup"
                        style={{
                            background: 'transparent',
                            border: 'none',
                            color: 'var(--color-text-dim)',
                            cursor: 'pointer',
                            padding: '2px',
                        }}
                    >
                        <X size={18} />
                    </button>
                </div>

                <p style={{ margin: 0, fontSize: '0.86rem', lineHeight: 1.55, color: 'var(--color-text-muted)' }}>
                    A newer version of <strong>TradeSphere</strong> is ready with the latest improvements and fixes. You will stay on your current version until you choose to update. Your active session stays signed in.
                </p>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.6rem', paddingTop: '0.25rem' }}>
                    <button
                        type="button"
                        className="btn btn--ghost"
                        onClick={() => setPopupOpen(false)}
                        disabled={updating}
                        style={{ fontSize: '0.82rem', padding: '0.5rem 0.95rem' }}
                    >
                        Stay on Current Version
                    </button>
                    <button
                        type="button"
                        className="btn btn--primary"
                        onClick={handleApplyUpdate}
                        disabled={updating}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', padding: '0.52rem 1.05rem' }}
                    >
                        <RefreshCw size={14} />
                        {updating ? 'Updating...' : 'Update Now'}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}
