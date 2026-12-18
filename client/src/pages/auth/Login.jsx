import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import { lookupAvatarByEmail } from '../../utils/avatarCache';
import { useTheme } from '../../context/ThemeContext';
import { AlertTriangle, XCircle, ShieldAlert, X } from 'lucide-react';
import Input from '../../components/ui/Input';
import Button from '../../components/ui/Button';
import AuthInfo from '../../components/auth/AuthInfo';
import TS2Logo from '../../assets/TS2.png';
import { resolveAvatarUrl } from '../../utils/profileAvatars';

const TRADING_QUOTES = [
    { text: 'The goal of a successful trader is to make the best trades. Money is secondary.', author: 'Alexander Elder' },
    { text: 'Risk comes from not knowing what you are doing.', author: 'Warren Buffett' },
    { text: 'Plan your trade and trade your plan — discipline beats prediction every time.', author: 'TradeSphere Edge' },
    { text: 'Cut your losers quickly, let your winners compound with patience.', author: 'William O\'Neil' },
    { text: 'The stock market is a device for transferring money from the impatient to the patient.', author: 'Warren Buffett' },
    { text: 'Consistency is built one disciplined journaled trade at a time.', author: 'TradeSphere Edge' },
];

export default function Login() {
    const { login, sessionRevokedWarning, dismissSessionRevokedWarning } = useAuth();
    const { setTheme, hydrateFromPreferences } = useTheme();

    useEffect(() => {
        setTheme('dark');

        let meta = document.querySelector('meta[name="robots"]');
        if (!meta) {
            meta = document.createElement('meta');
            meta.name = 'robots';
            document.head.appendChild(meta);
        }
        meta.content = 'noindex, nofollow';

        return () => {
            if (meta) meta.content = 'index, follow';
        };
    }, [setTheme]);
    const navigate = useNavigate();

    const [form, setForm] = useState({ email: '', password: '' });
    const [error, setError] = useState(() => {
        const searchParams = new URLSearchParams(window.location.search);
        return searchParams.get('error') || '';
    });
    const [loading, setLoading] = useState(false);
    const [signInPhase, setSignInPhase] = useState(null); // { quote, status, userName }

    // Auto-clear error after 3.5 seconds
    useEffect(() => {
        if (error) {
            const timer = setTimeout(() => {
                setError('');
            }, 3500);
            return () => clearTimeout(timer);
        }
    }, [error]);

    const handleChange = (e) => {
        let val = e.target.value;
        if (e.target.id === 'email' || e.target.id === 'password') {
            val = val.replace(/\s/g, '');
        }
        setForm(prev => ({ ...prev, [e.target.id]: val }));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');

        const { email, password } = form;

        if (!email && !password) {
            setError('Email and password are required. Please try again.');
            return;
        }
        if (!email) {
            setError('Email is required. Please try again.');
            return;
        }

        // Basic email validation
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            setError('Please enter a valid email address.');
            return;
        }

        if (!password) {
            setError('Password is required. Please try again.');
            return;
        }

        const chosenQuote = TRADING_QUOTES[Math.floor(Math.random() * TRADING_QUOTES.length)];
        const knownAvatar = lookupAvatarByEmail(email);
        setLoading(true);
        setSignInPhase({ quote: chosenQuote, avatarId: knownAvatar });
        try {
            const minDelay = new Promise(resolve => setTimeout(resolve, 1400));
            const [{ data }] = await Promise.all([
                api.post('/auth/login', {
                    email: form.email.trim(),
                    password: form.password,
                }),
                minDelay,
            ]);
            if (data.admin?.preferences?.avatar && data.admin.preferences.avatar !== knownAvatar) {
                setSignInPhase(prev => prev ? { ...prev, avatarId: data.admin.preferences.avatar } : prev);
                await new Promise(resolve => setTimeout(resolve, 350));
            }
            login(data.token, data.admin);
            if (data.admin?.preferences) {
                hydrateFromPreferences(data.admin.preferences);
            }
            if (data.admin?.role === 'superadmin') {
                navigate('/super-admin', { replace: true });
            } else {
                navigate('/dashboard', { replace: true });
            }
        } catch (err) {
            setSignInPhase(null);
            const errorCode = err.response?.data?.code;
            const errorMsg = err.response?.data?.message || 'Login failed. Please check your credentials.';
            setError(errorMsg);

            if (errorCode === 'EMAIL_NOT_FOUND') {
                // Keep password, clear email
                setForm(prev => ({ ...prev, email: '' }));
            } else if (errorCode === 'INVALID_PASSWORD') {
                // Keep email, clear password
                setForm(prev => ({ ...prev, password: '' }));
            } else {
                // Fallback: just clear password
                setForm(prev => ({ ...prev, password: '' }));
            }
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="auth-page">
            <div className="auth-container">
                <AuthInfo />

                <div className="auth-card">
                    {/* Logo */}
                    <Link to="/" style={{ textDecoration: 'none', color: 'inherit', display: 'block', width: 'fit-content' }}>
                        <div className="auth-card__logo" style={{ cursor: 'pointer' }}>
                            <div className="auth-card__logo-mark">
                                <img src={TS2Logo} alt="TradeSphere Logo" />
                            </div>
                            <span className="auth-card__logo-text">Trade<span className="text-gold">Sphere</span></span>
                        </div>
                    </Link>

                    <h2 className="auth-card__title">Welcome back</h2>
                    <p className="auth-card__subtitle">Sign in to your trading dashboard</p>

                    {sessionRevokedWarning && (
                        <div
                            role="alert"
                            style={{
                                marginBottom: 'var(--space-md)',
                                border: '1px solid rgba(245, 158, 11, 0.5)',
                                background: 'rgba(245, 158, 11, 0.12)',
                                color: '#fbbf24',
                                padding: '0.85rem 0.95rem',
                                borderRadius: 'var(--radius-md)',
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: '0.6rem',
                            }}
                        >
                            <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontWeight: 700, fontSize: '0.86rem', marginBottom: '2px' }}>
                                    You&apos;ve been logged out
                                </div>
                                <p style={{ margin: 0, fontSize: '0.78rem', lineHeight: 1.45, color: 'var(--color-text)' }}>
                                    {sessionRevokedWarning}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={dismissSessionRevokedWarning}
                                aria-label="Dismiss logout notice"
                                style={{ background: 'transparent', border: 'none', color: 'var(--color-text-dim)', cursor: 'pointer', padding: '2px' }}
                            >
                                <X size={15} />
                            </button>
                        </div>
                    )}

                    {error && (
                        <>
                            <style>{`
                                @keyframes errorBlink {
                                    0%, 100% { opacity: 1; box-shadow: 0 0 12px rgba(239, 68, 68, 0.25); }
                                    50% { opacity: 0.75; box-shadow: none; }
                                }
                            `}</style>
                            <div className="alert alert--error" style={{
                                marginBottom: 'var(--space-md)',
                                border: '1px solid var(--color-danger)',
                                background: 'var(--color-danger-soft)',
                                color: 'var(--color-danger)',
                                padding: '1rem',
                                borderRadius: 'var(--radius-md)',
                                animation: 'errorBlink 1.2s ease-in-out infinite'
                            }}>
                                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', fontWeight: 700, marginBottom: '4px', fontSize: '0.9rem' }}>
                                    <XCircle size={16} /> <span>Error</span>
                                </div>
                                <p style={{ margin: 0, fontSize: '0.8rem', lineHeight: 1.4 }}>{error}</p>
                            </div>
                        </>
                    )}

                    <form className="auth-form" onSubmit={handleSubmit} noValidate autoComplete="off">
                        <Input
                            id="email"
                            label="Email"
                            type="email"
                            value={form.email}
                            onChange={handleChange}
                            placeholder="Enter your email address"
                            required
                            autoComplete="off"
                        />
                        <Input
                            id="password"
                            label="Password"
                            type="password"
                            value={form.password}
                            onChange={handleChange}
                            placeholder="Enter your password"
                            required
                            autoComplete="new-password"
                        />
                        <div style={{ display: 'flex', flexWrap: 'nowrap', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem', marginTop: '0.25rem', marginBottom: '0.5rem', width: '100%' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: 'var(--color-text-muted)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                                <input type="checkbox" id="rememberMe" style={{ accentColor: 'var(--color-gold)', width: '15px', height: '15px', cursor: 'pointer', margin: 0 }} />
                                Remember me
                            </label>
                            <Link to="/forgot-password" style={{ color: 'var(--color-gold)', textDecoration: 'none', fontWeight: 500, whiteSpace: 'nowrap', marginLeft: '0.5rem' }}>Forgot password?</Link>
                        </div>
                        <Button
                            type="submit"
                            variant="primary"
                            disabled={loading}
                            style={{ width: '100%', padding: '0.7rem', fontSize: '0.9rem', marginTop: '0.5rem' }}
                        >
                            {loading ? 'Signing in…' : 'Sign In →'}
                        </Button>
                    </form>

                    <p className="auth-link">
                        Don&apos;t have an account?{' '}
                        <Link to="/register">Register</Link>
                    </p>

                    {/* Footer — visible on mobile only */}
                    <div className="auth-card__mobile-footer show-mobile">
                        <p>© 2026 TradeSphere</p>
                    </div>
                </div>
            </div>

            {signInPhase && (
                <div className="signin-overlay">
                    <div className="signin-modal-card">
                        {resolveAvatarUrl(signInPhase.avatarId) ? (
                            <div style={{
                                width: '78px',
                                height: '78px',
                                borderRadius: '50%',
                                overflow: 'hidden',
                                border: '2.5px solid var(--color-gold)',
                                boxShadow: '0 6px 24px rgba(var(--color-accent-rgb, 212, 175, 55), 0.35)',
                                marginBottom: '0.95rem',
                                background: '#0b0e14',
                            }}>
                                <img
                                    src={resolveAvatarUrl(signInPhase.avatarId)}
                                    alt="Profile Avatar"
                                    className="ts-avatar-img"
                                />
                            </div>
                        ) : (
                            <img
                                src={TS2Logo}
                                alt="TradeSphere"
                                style={{ width: '44px', height: '44px', objectFit: 'contain', marginBottom: '0.9rem' }}
                            />
                        )}

                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', marginBottom: '0.85rem' }}>
                            <span className="signin-spinner" />
                            <span style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--color-text, #f1f5f9)' }}>
                                Signing in...
                            </span>
                        </div>

                        <p className="signin-quote-text">&ldquo;{signInPhase.quote.text}&rdquo;</p>
                        <span className="signin-quote-author">— {signInPhase.quote.author}</span>
                    </div>

                    <style>{`
                        .signin-overlay {
                            position: fixed;
                            inset: 0;
                            background: rgba(9, 11, 15, 0.82);
                            backdrop-filter: blur(6px);
                            z-index: 99999;
                            display: flex;
                            align-items: center;
                            justify-content: center;
                            padding: 1.25rem;
                            animation: signinFadeIn 0.2s ease-out;
                        }
                        .signin-modal-card {
                            width: 100%;
                            max-width: 360px;
                            background: var(--color-surface, #141417);
                            border: 1px solid var(--color-border, #28282E);
                            border-radius: 14px;
                            padding: 2rem 1.75rem;
                            box-shadow: 0 18px 44px rgba(0, 0, 0, 0.55);
                            display: flex;
                            flex-direction: column;
                            align-items: center;
                            text-align: center;
                        }
                        .signin-spinner {
                            width: 15px;
                            height: 15px;
                            border-radius: 50%;
                            border: 2px solid rgba(212, 175, 55, 0.25);
                            border-top-color: var(--color-gold, #d4af37);
                            animation: signinSpin 0.75s linear infinite;
                        }
                        .signin-quote-text {
                            margin: 0 0 0.3rem 0;
                            font-size: 0.8rem;
                            line-height: 1.5;
                            color: var(--color-text-muted, #94a3b8);
                        }
                        .signin-quote-author {
                            font-size: 0.72rem;
                            font-weight: 600;
                            color: var(--color-gold, #d4af37);
                        }
                        @keyframes signinFadeIn { from { opacity: 0; } to { opacity: 1; } }
                        @keyframes signinSpin { to { transform: rotate(360deg); } }
                    `}</style>
                </div>
            )}
        </div>
    );
}
