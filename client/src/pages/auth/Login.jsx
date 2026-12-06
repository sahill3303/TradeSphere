import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { AlertTriangle, XCircle, Mail } from 'lucide-react';
import Input from '../../components/ui/Input';
import Button from '../../components/ui/Button';
import AuthInfo from '../../components/auth/AuthInfo';
import TS2Logo from '../../assets/TS2.png';

const TRADING_QUOTES = [
    { text: 'The goal of a successful trader is to make the best trades. Money is secondary.', author: 'Alexander Elder' },
    { text: 'Risk comes from not knowing what you are doing.', author: 'Warren Buffett' },
    { text: 'Plan your trade and trade your plan — discipline beats prediction every time.', author: 'TradeSphere Edge' },
    { text: 'Cut your losers quickly, let your winners compound with patience.', author: 'William O\'Neil' },
    { text: 'The stock market is a device for transferring money from the impatient to the patient.', author: 'Warren Buffett' },
    { text: 'Consistency is built one disciplined journaled trade at a time.', author: 'TradeSphere Edge' },
];

export default function Login() {
    const { login } = useAuth();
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
        setLoading(true);
        setSignInPhase({
            quote: chosenQuote,
            status: 'Authenticating credentials & securing workspace...',
            userName: ''
        });
        try {
            const minDelay = new Promise(resolve => setTimeout(resolve, 2500));
            const [{ data }] = await Promise.all([
                api.post('/auth/login', {
                    email: form.email.trim(),
                    password: form.password,
                }),
                minDelay,
            ]);
            const firstName = data.admin?.name ? data.admin.name.split(' ')[0] : '';
            setSignInPhase({
                quote: chosenQuote,
                status: firstName ? `Welcome back, ${firstName}! Launching terminal...` : 'Launching your trading terminal...',
                userName: firstName
            });
            await new Promise(resolve => setTimeout(resolve, 450));
            login(data.token, data.admin);
            if (data.admin?.preferences) {
                hydrateFromPreferences(data.admin.preferences);
            }
            sessionStorage.setItem('justLoggedIn', 'true');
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
                        <div style={{
                            position: 'absolute',
                            top: '-45px',
                            left: '50%',
                            transform: 'translateX(-50%)',
                            width: '140px',
                            height: '140px',
                            background: 'var(--color-gold)',
                            filter: 'blur(55px)',
                            opacity: 0.25,
                            pointerEvents: 'none'
                        }} />

                        {/* TradeSphere Emblem with Pulsing Golden Rings */}
                        <div style={{ position: 'relative', marginBottom: '1.65rem', display: 'flex', alignItems: 'center', justifyContent: 'center', height: '104px', width: '104px' }}>
                            <div style={{
                                position: 'absolute',
                                width: '84px',
                                height: '84px',
                                borderRadius: '50%',
                                border: '2px solid var(--color-gold)',
                                animation: 'signinRingPulse 2s infinite ease-out'
                            }} />
                            <div style={{
                                position: 'absolute',
                                width: '112px',
                                height: '112px',
                                borderRadius: '50%',
                                border: '1px solid var(--color-gold)',
                                animation: 'signinRingPulse 2s infinite ease-out',
                                animationDelay: '0.6s'
                            }} />
                            <div style={{
                                width: '74px',
                                height: '74px',
                                borderRadius: '50%',
                                background: 'linear-gradient(135deg, rgba(212, 175, 55, 0.18), rgba(212, 175, 55, 0.06))',
                                border: '2px solid var(--color-gold)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                boxShadow: '0 0 24px rgba(212, 175, 55, 0.35)',
                                animation: 'signinFloat 3s ease-in-out infinite',
                                zIndex: 2
                            }}>
                                <img src={TS2Logo} alt="TradeSphere Logo" style={{ width: '44px', height: '44px', objectFit: 'contain' }} />
                            </div>
                        </div>

                        <h2 style={{
                            fontFamily: 'var(--font-heading)',
                            fontSize: '1.38rem',
                            fontWeight: 800,
                            color: 'var(--color-gold)',
                            margin: '0 0 0.45rem 0',
                            letterSpacing: '-0.02em',
                        }}>
                            {signInPhase.userName ? `Welcome, ${signInPhase.userName}` : 'Signing Into TradeSphere'}
                        </h2>

                        <p style={{
                            fontSize: '0.82rem',
                            color: 'var(--color-text-muted)',
                            margin: '0 0 1.25rem 0',
                            fontWeight: 500,
                        }}>
                            {signInPhase.status}
                        </p>

                        {/* Smooth Shimmer Progress Track */}
                        <div className="signin-progress-track">
                            <div className="signin-progress-bar" />
                        </div>

                        {/* Curated Quote */}
                        <blockquote className="signin-quote-box">
                            <p className="signin-quote-text">&ldquo;{signInPhase.quote.text}&rdquo;</p>
                            <footer className="signin-quote-author">— {signInPhase.quote.author}</footer>
                        </blockquote>
                    </div>

                    <style>{`
                        .signin-overlay {
                            position: fixed;
                            inset: 0;
                            background: rgba(8, 10, 14, 0.88);
                            backdrop-filter: blur(12px);
                            z-index: 99999;
                            display: flex;
                            align-items: center;
                            justify-content: center;
                            padding: 1.5rem;
                            animation: signinFadeIn 0.25s ease-out;
                        }
                        .signin-modal-card {
                            width: 100%;
                            max-width: 420px;
                            background: var(--color-surface, #141417);
                            border: 1px solid var(--color-gold, #D4AF37);
                            border-radius: 18px;
                            padding: 2.5rem 2rem 2rem;
                            box-shadow: 0 0 48px rgba(212, 175, 55, 0.28), 0 20px 50px rgba(0,0,0,0.65);
                            display: flex;
                            flex-direction: column;
                            align-items: center;
                            text-align: center;
                            position: relative;
                            animation: signinZoomIn 0.35s cubic-bezier(0.22, 1, 0.36, 1);
                        }
                        .signin-progress-track {
                            width: 100%;
                            height: 4px;
                            border-radius: 999px;
                            background: rgba(212, 175, 55, 0.14);
                            overflow: hidden;
                            margin-bottom: 1.4rem;
                        }
                        .signin-progress-bar {
                            height: 100%;
                            width: 55%;
                            border-radius: 999px;
                            background: linear-gradient(90deg, var(--color-gold-dark, #b8972e), var(--color-gold, #d4af37), #fde68a);
                            animation: signinSweep 1.35s ease-in-out infinite;
                        }
                        .signin-quote-box {
                            margin: 0;
                            padding: 0.9rem 1rem;
                            width: 100%;
                            background: rgba(255, 255, 255, 0.03);
                            border: 1px solid var(--color-border, #28282E);
                            border-radius: 10px;
                        }
                        .signin-quote-text {
                            margin: 0 0 0.35rem 0;
                            font-size: 0.82rem;
                            line-height: 1.5;
                            font-style: italic;
                            color: var(--color-text, #f1f5f9);
                        }
                        .signin-quote-author {
                            font-size: 0.72rem;
                            font-weight: 700;
                            color: var(--color-gold, #d4af37);
                            letter-spacing: 0.03em;
                        }
                        @keyframes signinFadeIn { from { opacity: 0; } to { opacity: 1; } }
                        @keyframes signinZoomIn { from { transform: scale(0.92) translateY(10px); opacity: 0; } to { transform: scale(1) translateY(0); opacity: 1; } }
                        @keyframes signinFloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
                        @keyframes signinRingPulse { 0% { transform: scale(0.85); opacity: 0.6; } 100% { transform: scale(1.22); opacity: 0; } }
                        @keyframes signinSweep { 0% { transform: translateX(-110%); } 100% { transform: translateX(220%); } }
                    `}</style>
                </div>
            )}
        </div>
    );
}
