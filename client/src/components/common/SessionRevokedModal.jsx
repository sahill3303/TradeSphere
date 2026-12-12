import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert, LogIn } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export default function SessionRevokedModal() {
    const {
        sessionRevokedWarning,
        sessionRevokedModalOpen,
        closeSessionRevokedModal,
        token,
    } = useAuth();
    const navigate = useNavigate();

    if (!sessionRevokedModalOpen || !sessionRevokedWarning || token) return null;

    const handleAcknowledge = () => {
        closeSessionRevokedModal();
        if (window.location.pathname !== '/login') {
            navigate('/login', { replace: true });
        }
    };

    return createPortal(
        <div
            className="modal-overlay"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="session-revoked-title"
            style={{ zIndex: 10070 }}
        >
            <div
                className="modal-content"
                style={{
                    maxWidth: '420px',
                    width: 'calc(100vw - 2rem)',
                    background: 'var(--color-surface)',
                    border: '1px solid rgba(239, 68, 68, 0.55)',
                    borderRadius: '16px',
                    padding: '1.5rem',
                    boxShadow: '0 24px 60px rgba(0, 0, 0, 0.55)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '1rem',
                    textAlign: 'center',
                }}
            >
                <div style={{
                    width: '52px',
                    height: '52px',
                    borderRadius: '14px',
                    margin: '0 auto',
                    background: 'rgba(239, 68, 68, 0.14)',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    color: '#f87171',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                }}>
                    <ShieldAlert size={26} />
                </div>

                <div>
                    <h3 id="session-revoked-title" style={{ margin: '0 0 0.45rem 0', fontSize: '1.12rem', fontWeight: 800, color: 'var(--color-text)' }}>
                        You&apos;ve Been Logged Out
                    </h3>
                    <p style={{ margin: 0, fontSize: '0.84rem', lineHeight: 1.55, color: 'var(--color-text-muted)' }}>
                        {sessionRevokedWarning}
                    </p>
                </div>

                <button
                    type="button"
                    className="btn btn--primary"
                    onClick={handleAcknowledge}
                    style={{ width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '0.68rem 1rem' }}
                >
                    <LogIn size={16} /> Sign In Again
                </button>
            </div>
        </div>,
        document.body
    );
}
