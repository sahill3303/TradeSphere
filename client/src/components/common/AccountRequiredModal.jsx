import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Shield, Users, Briefcase, ArrowRight, X } from 'lucide-react';

export default function AccountRequiredModal({ isOpen, onClose, actionLabel = 'open a trade or add a portfolio holding' }) {
    const navigate = useNavigate();
    if (!isOpen || typeof document === 'undefined') return null;

    return createPortal(
        <div
            className="modal-overlay"
            style={{ zIndex: 4800 }}
            onClick={onClose}
            role="dialog"
            aria-modal="true"
            aria-labelledby="account-required-title"
        >
            <div
                className="modal"
                style={{ maxWidth: '490px', width: '100%' }}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="modal__header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{
                            width: '34px',
                            height: '34px',
                            borderRadius: '9px',
                            background: 'var(--color-gold-soft)',
                            border: '1px solid rgba(212, 175, 55, 0.35)',
                            color: 'var(--color-gold)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                        }}>
                            <Users size={18} />
                        </div>
                        <h3 id="account-required-title" className="modal__title" style={{ margin: 0 }}>
                            Demat Account Required
                        </h3>
                    </div>
                    <button type="button" onClick={onClose} className="modal__close" aria-label="Close">
                        <X size={16} />
                    </button>
                </div>

                <div className="modal__body" style={{ gap: '1rem' }}>
                    <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55, color: 'var(--color-text)' }}>
                        Before you {actionLabel}, add at least one Demat account in <strong>Your Accounts</strong>.
                    </p>

                    <div style={{
                        background: 'var(--color-surface-alt)',
                        border: '1px solid var(--color-border)',
                        borderRadius: '10px',
                        padding: '0.85rem 1rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.55rem',
                        fontSize: '0.81rem',
                        lineHeight: 1.5,
                        color: 'var(--color-text-muted)'
                    }}>
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                            <Shield size={15} color="var(--color-gold)" style={{ flexShrink: 0, marginTop: '2px' }} />
                            <span>
                                <strong>Track exact capital &amp; account ownership:</strong> Keep separate accounts for different strategies or family members (e.g., <em>Your Zerodha</em> for Swing trades, or <em>Mom&apos;s Groww</em> for long-term shares).
                            </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                            <Briefcase size={15} color="#10b981" style={{ flexShrink: 0, marginTop: '2px' }} />
                            <span>
                                <strong>Just practicing?</strong> Switch to <strong>Paper Trading</strong> to trade with virtual cash — no Demat account required.
                            </span>
                        </div>
                    </div>
                </div>

                <div className="modal__footer" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.6rem' }}>
                    <button
                        type="button"
                        className="btn btn--secondary"
                        onClick={() => {
                            onClose();
                            navigate('/paper-trade');
                        }}
                    >
                        Try Paper Trading
                    </button>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <button type="button" className="btn btn--ghost" onClick={onClose}>
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="btn btn--primary"
                            onClick={() => {
                                onClose();
                                navigate('/clients?new=1');
                            }}
                        >
                            <span>+ Add Account</span>
                            <ArrowRight size={14} />
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}
