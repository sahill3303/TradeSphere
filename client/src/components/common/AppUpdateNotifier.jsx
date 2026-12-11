/* global __APP_BUILD_VERSION__, __APP_RELEASE_NOTES__ */
import { useEffect, useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, Sparkles, X, CheckCircle2 } from 'lucide-react';

const POLL_INTERVAL_MS = 60 * 1000;
const FOCUS_THROTTLE_MS = 20 * 1000;
const JUST_UPDATED_KEY = 'ts_just_updated_release';

export default function AppUpdateNotifier() {
    const currentVersion = typeof __APP_BUILD_VERSION__ !== 'undefined' ? __APP_BUILD_VERSION__ : 'dev';
    const currentNotes = typeof __APP_RELEASE_NOTES__ !== 'undefined'
        ? __APP_RELEASE_NOTES__
        : { title: "What's New in TradeSphere", highlights: [] };

    const [updateInfo, setUpdateInfo] = useState(null); // { version, builtAt, title, highlights }
    const [popupOpen, setPopupOpen] = useState(false);
    const [updating, setUpdating] = useState(false);

    // Show a clean "What's New" recap banner once right after the user clicks Update Now
    const [justUpdatedNotes, setJustUpdatedNotes] = useState(() => {
        try {
            const raw = sessionStorage.getItem(JUST_UPDATED_KEY);
            if (!raw) return null;
            sessionStorage.removeItem(JUST_UPDATED_KEY);
            const parsed = JSON.parse(raw);
            return parsed || { title: currentNotes.title, highlights: currentNotes.highlights };
        } catch {
            return null;
        }
    });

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
                setUpdateInfo({
                    version: data.version,
                    builtAt: data.builtAt || '',
                    title: data.title || "What's New in TradeSphere",
                    highlights: Array.isArray(data.highlights) ? data.highlights : [],
                });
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
            setUpdateInfo(prev => prev || {
                version: 'latest',
                builtAt: new Date().toISOString(),
                title: "What's New in TradeSphere",
                highlights: ['Latest features and improvements are ready to load.'],
            });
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
            sessionStorage.setItem(JUST_UPDATED_KEY, JSON.stringify({
                title: updateInfo?.title || "What's New in TradeSphere",
                highlights: updateInfo?.highlights || [],
            }));
        } catch {
            // Ignore storage errors
        }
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

    // Render post-update "What's New" toast right after user applied an update
    if (!updateInfo && justUpdatedNotes && justUpdatedNotes.highlights?.length > 0) {
        return createPortal(
            <div
                role="status"
                style={{
                    position: 'fixed',
                    right: '1rem',
                    bottom: 'calc(1rem + var(--mobile-bottom-nav-offset, 0px))',
                    zIndex: 9998,
                    maxWidth: '390px',
                    width: 'calc(100vw - 2rem)',
                    background: 'var(--color-surface)',
                    border: '1px solid #10b981',
                    borderRadius: '14px',
                    padding: '0.9rem 1rem',
                    boxShadow: '0 14px 36px rgba(0, 0, 0, 0.35)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.55rem',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.84rem', fontWeight: 700, color: '#10b981' }}>
                        <CheckCircle2 size={16} /> Updated · {justUpdatedNotes.title || "What's New"}
                    </span>
                    <button
                        type="button"
                        onClick={() => setJustUpdatedNotes(null)}
                        aria-label="Close release notes"
                        style={{ background: 'transparent', border: 'none', color: 'var(--color-text-dim)', cursor: 'pointer', padding: '2px' }}
                    >
                        <X size={15} />
                    </button>
                </div>
                <ul style={{ margin: 0, paddingLeft: '1.15rem', display: 'flex', flexDirection: 'column', gap: '0.3rem', fontSize: '0.76rem', color: 'var(--color-text-muted)', lineHeight: 1.45 }}>
                    {justUpdatedNotes.highlights.map((item, i) => (
                        <li key={i}>{item}</li>
                    ))}
                </ul>
            </div>,
            document.body
        );
    }

    if (!updateInfo) return null;

    if (!popupOpen) {
        return createPortal(
            <button
                type="button"
                onClick={() => setPopupOpen(true)}
                title="View pending TradeSphere update & release notes"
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
                    maxWidth: '470px',
                    width: 'calc(100vw - 2rem)',
                    border: '1px solid var(--color-gold)',
                    borderRadius: '16px',
                    padding: '1.35rem 1.45rem',
                    boxShadow: '0 22px 54px rgba(0, 0, 0, 0.45)',
                    background: 'var(--color-surface)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.95rem',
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
                            <h3 id="app-update-modal-title" style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--color-text)' }}>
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

                {updateInfo.highlights?.length > 0 && (
                    <div
                        style={{
                            background: 'var(--color-surface-alt)',
                            border: '1px solid var(--color-border)',
                            borderRadius: '11px',
                            padding: '0.8rem 0.95rem',
                        }}
                    >
                        <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-gold)', marginBottom: '0.45rem' }}>
                            {updateInfo.title || "What's New"}
                        </div>
                        <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.81rem', color: 'var(--color-text)', lineHeight: 1.45 }}>
                            {updateInfo.highlights.map((note, idx) => (
                                <li key={idx}>{note}</li>
                            ))}
                        </ul>
                    </div>
                )}

                <p style={{ margin: 0, fontSize: '0.8rem', lineHeight: 1.5, color: 'var(--color-text-dim)' }}>
                    You stay on your current version until you click <strong>Update Now</strong>. Your active session stays signed in.
                </p>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.6rem', paddingTop: '0.15rem' }}>
                    <button
                        type="button"
                        className="btn btn--ghost"
                        onClick={() => setPopupOpen(false)}
                        disabled={updating}
                        style={{ fontSize: '0.8rem', padding: '0.48rem 0.9rem' }}
                    >
                        Stay on Current Version
                    </button>
                    <button
                        type="button"
                        className="btn btn--primary"
                        onClick={handleApplyUpdate}
                        disabled={updating}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', padding: '0.5rem 1rem' }}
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
