import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { subscribeSubmitLoader } from '../../utils/submitLoader';

export default function SubmitLoaderOverlay() {
    const [state, setState] = useState({ activeCount: 0, label: '' });

    useEffect(() => subscribeSubmitLoader(setState), []);

    if (state.activeCount <= 0 || typeof document === 'undefined') return null;

    return createPortal(
        <div
            role="status"
            aria-live="polite"
            aria-label={state.label || 'Submitting task'}
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 10600,
                background: 'rgba(6, 10, 18, 0.56)',
                backdropFilter: 'blur(4px)',
                WebkitBackdropFilter: 'blur(4px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px',
            }}
        >
            <div
                style={{
                    minWidth: '250px',
                    maxWidth: '360px',
                    padding: '1.25rem 1.5rem',
                    borderRadius: '14px',
                    background: 'var(--color-surface)',
                    border: '1.5px solid rgba(var(--color-accent-rgb, 212, 175, 55), 0.55)',
                    boxShadow: '0 22px 54px rgba(0, 0, 0, 0.62)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    textAlign: 'center',
                    gap: '0.75rem',
                }}
            >
                <div className="ts-spinner-dual" style={{ marginBottom: '2px' }}>
                    <div className="ts-spinner-dual__outer" />
                    <div className="ts-spinner-dual__inner" />
                </div>
                <div style={{ fontSize: '0.94rem', fontWeight: 700, color: 'var(--color-text)' }}>
                    {state.label || 'Submitting task...'}
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)' }}>
                    Please wait until submission completes...
                </div>
            </div>
        </div>,
        document.body
    );
}
