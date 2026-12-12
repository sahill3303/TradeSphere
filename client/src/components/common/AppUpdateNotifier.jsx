/* global __APP_BUILD_VERSION__ */
import { useEffect, useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, Sparkles, X } from 'lucide-react';

const POLL_INTERVAL_MS = 60 * 1000;
const FOCUS_THROTTLE_MS = 20 * 1000;
const AUTO_RELOAD_COOLDOWN_MS = 120 * 1000;
const AUTO_UPDATE_KEY = 'ts_auto_update_enabled';
const AUTO_RELOAD_GUARD_KEY = 'ts_auto_reloaded_release';
const DISMISSED_VERSION_KEY = 'ts_dismissed_update_version';

function readAutoUpdatePref() {
    try {
        return localStorage.getItem(AUTO_UPDATE_KEY) === 'true';
    } catch {
        return false;
    }
}

function wasRecentlyAutoReloaded(targetVersion) {
    try {
        const raw = sessionStorage.getItem(AUTO_RELOAD_GUARD_KEY);
        if (!raw) return false;
        const [ver, tsStr] = raw.split('|');
        const ts = Number(tsStr);
        return ver === targetVersion && Number.isFinite(ts) && Date.now() - ts < AUTO_RELOAD_COOLDOWN_MS;
    } catch {
        return false;
    }
}

export default function AppUpdateNotifier() {
    const currentVersion = typeof __APP_BUILD_VERSION__ !== 'undefined' ? __APP_BUILD_VERSION__ : 'dev';

    const [updateInfo, setUpdateInfo] = useState(null); // { version, builtAt, title, highlights }
    const [popupOpen, setPopupOpen] = useState(false);
    const [updating, setUpdating] = useState(false);
    const [autoUpdateEnabled, setAutoUpdateEnabled] = useState(readAutoUpdatePref);

    const [autoUpdateDraft, setAutoUpdateDraft] = useState(readAutoUpdatePref);

    const handleToggleAutoUpdateInPopup = () => {
        const next = !autoUpdateDraft;
        setAutoUpdateDraft(next);
        try {
            localStorage.setItem(AUTO_UPDATE_KEY, String(next));
        } catch {
            // Ignore storage errors
        }
    };

    const lastCheckRef = useRef(0);
    const promptedVersionRef = useRef(null);
    const autoApplyingRef = useRef(false);

    useEffect(() => {
        const syncPref = (e) => {
            if (typeof e?.detail === 'boolean') {
                setAutoUpdateEnabled(e.detail);
            } else {
                setAutoUpdateEnabled(readAutoUpdatePref());
            }
        };
        window.addEventListener('ts-auto-update-changed', syncPref);
        window.addEventListener('storage', syncPref);
        return () => {
            window.removeEventListener('ts-auto-update-changed', syncPref);
            window.removeEventListener('storage', syncPref);
        };
    }, []);

    const applyUpdate = useCallback(async ({ enableAutoUpdate = false, targetVersion = null, infoOverride = null } = {}) => {
        if (autoApplyingRef.current) return;
        autoApplyingRef.current = true;
        setUpdating(true);

        const activeInfo = infoOverride || updateInfo;
        const nextVersion = targetVersion || activeInfo?.version || 'latest';

        if (enableAutoUpdate) {
            try {
                localStorage.setItem(AUTO_UPDATE_KEY, 'true');
            } catch {
                // Ignore storage errors
            }
            setAutoUpdateEnabled(true);
            window.dispatchEvent(new CustomEvent('ts-auto-update-changed', { detail: true }));
        }

        try {
            sessionStorage.setItem(AUTO_RELOAD_GUARD_KEY, `${nextVersion}|${Date.now()}`);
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
    }, [updateInfo]);

    const handleDismissPopup = useCallback(() => {
        if (updating) return;
        setPopupOpen(false);
        if (updateInfo?.version) {
            try {
                sessionStorage.setItem(DISMISSED_VERSION_KEY, updateInfo.version);
            } catch {
                // Ignore storage errors
            }
        }
    }, [updating, updateInfo]);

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
                const nextInfo = {
                    version: data.version,
                    builtAt: data.builtAt || '',
                    title: data.title || 'Changes in This Update',
                    highlights: Array.isArray(data.highlights) ? data.highlights : [],
                };

                // When Auto-Update is enabled, reload silently without showing any popup
                if (readAutoUpdatePref()) {
                    if (!wasRecentlyAutoReloaded(data.version)) {
                        applyUpdate({ silent: true, targetVersion: data.version, infoOverride: nextInfo });
                    }
                    return;
                }

                setUpdateInfo(nextInfo);

                let dismissedVersion = null;
                try {
                    dismissedVersion = sessionStorage.getItem(DISMISSED_VERSION_KEY);
                } catch {
                    dismissedVersion = null;
                }

                // Open the popup once per newly detected version unless already dismissed this session
                if (promptedVersionRef.current !== data.version && dismissedVersion !== data.version) {
                    promptedVersionRef.current = data.version;
                    setPopupOpen(true);
                }
            }
        } catch {
            // Silent ignore on offline / transient errors; never reload unexpectedly
        }
    }, [currentVersion, applyUpdate]);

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

        // Prevent Vite chunk preload failures from breaking navigation; auto-update silently if opted in
        const onPreloadError = (event) => {
            if (event && typeof event.preventDefault === 'function') {
                event.preventDefault();
            }
            if (readAutoUpdatePref()) {
                if (!wasRecentlyAutoReloaded('preload')) {
                    applyUpdate({ silent: true, targetVersion: 'preload' });
                }
                return;
            }
            setUpdateInfo(prev => prev || {
                version: 'latest',
                builtAt: new Date().toISOString(),
                title: 'Changes in This Update',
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
    }, [checkForUpdate, applyUpdate]);

    if (autoUpdateEnabled || !updateInfo) return null;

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
            onClick={handleDismissPopup}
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
                                TradeSphere Update Ready
                            </h3>
                            <span style={{ fontSize: '0.73rem', color: 'var(--color-text-dim)' }}>
                                {formattedTime ? `Updated ${formattedTime} · Takes 2 seconds` : 'Takes 2 seconds · Your trades & session stay safe'}
                            </span>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={handleDismissPopup}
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
                            {updateInfo.title || 'Changes in This Update'}
                        </div>
                        <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.81rem', color: 'var(--color-text)', lineHeight: 1.45 }}>
                            {updateInfo.highlights.map((note, idx) => (
                                <li key={idx}>{note}</li>
                            ))}
                        </ul>
                    </div>
                )}

                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.75rem',
                        padding: '0.7rem 0.9rem',
                        borderRadius: '11px',
                        background: 'var(--color-surface-alt)',
                        border: '1px solid var(--color-border)',
                    }}
                >
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--color-text)' }}>
                            Auto-Update Automatically
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)', lineHeight: 1.35 }}>
                            Turn on to install future updates silently with no popup.
                        </div>
                    </div>
                    <button
                        type="button"
                        role="switch"
                        aria-checked={autoUpdateDraft}
                        aria-label="Toggle automatic silent updates"
                        disabled={updating}
                        onClick={handleToggleAutoUpdateInPopup}
                        style={{
                            position: 'relative',
                            width: '46px',
                            height: '26px',
                            borderRadius: '999px',
                            border: `1px solid ${autoUpdateDraft ? 'rgba(16, 185, 129, 0.7)' : 'var(--color-border)'}`,
                            background: autoUpdateDraft ? 'rgba(16, 185, 129, 0.25)' : 'var(--color-surface)',
                            padding: '2px',
                            cursor: updating ? 'not-allowed' : 'pointer',
                            flexShrink: 0,
                            display: 'inline-flex',
                            alignItems: 'center',
                            transition: 'background 0.2s ease, border-color 0.2s ease',
                        }}
                    >
                        <span
                            style={{
                                width: '20px',
                                height: '20px',
                                borderRadius: '50%',
                                background: autoUpdateDraft ? '#10b981' : 'var(--color-text-muted)',
                                transform: autoUpdateDraft ? 'translateX(20px)' : 'translateX(0)',
                                transition: 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), background 0.2s ease',
                            }}
                        />
                    </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.6rem', paddingTop: '0.15rem' }}>
                    <button
                        type="button"
                        className="btn btn--ghost"
                        onClick={handleDismissPopup}
                        disabled={updating}
                        style={{ fontSize: '0.8rem', padding: '0.48rem 0.9rem' }}
                    >
                        Later
                    </button>
                    <button
                        type="button"
                        className="btn btn--primary"
                        onClick={() => applyUpdate({ enableAutoUpdate: autoUpdateDraft })}
                        disabled={updating}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.82rem', padding: '0.52rem 1.15rem' }}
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
