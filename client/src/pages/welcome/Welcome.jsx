import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { Sun, Moon, Palette, Sparkles } from 'lucide-react';
import api from '../../api/axios';
import TS2Logo from '../../assets/TS2.png';
import { AvatarPicker, UserAvatar } from '../../components/common/AvatarPicker';
import { PROFILE_AVATARS, resolveAvatarUrl } from '../../utils/profileAvatars';
import './Welcome.css';

const COLORS = [
    { id: 'gold', hex: '#D4AF37', label: 'Classic Gold' },
    { id: 'green', hex: '#22C55E', label: 'Bullish Green' },
    { id: 'blue', hex: '#3B82F6', label: 'Pro Blue' },
    { id: 'red', hex: '#EF4444', label: 'Bearish Red' },
];

export default function Welcome() {
    const { user, updateUserPreferences } = useAuth();
    const { theme, setAccentColor, setTheme } = useTheme();
    const navigate = useNavigate();

    const [selectedTheme, setSelectedTheme] = useState(theme || 'dark');
    const [selectedColor, setSelectedColor] = useState('gold');
    const [selectedAvatar, setSelectedAvatar] = useState(() => user?.preferences?.avatar || '');
    const [saving, setSaving] = useState(false);

    useEffect(() => {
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
    }, []);

    const handleThemeSelect = (mode) => {
        setSelectedTheme(mode);
        setTheme(mode);
    };

    const handleColorSelect = (colorId) => {
        setSelectedColor(colorId);
        setAccentColor(colorId);
    };

    const handleFinish = async () => {
        setSaving(true);
        const preferences = {
            ...(user?.preferences || {}),
            theme: selectedTheme,
            accentColor: selectedColor,
            avatar: selectedAvatar || null,
            sidebarFeatures: {
                watchlist: true,
                clients: true,
                trades: true,
                portfolio: true,
                paperTrade: true,
                analysis: true,
                notes: true
            }
        };

        try {
            await api.put('/auth/preferences', { preferences });
            if (updateUserPreferences) updateUserPreferences(preferences);
        } catch (err) {
            console.error('Failed to save preferences:', err);
        } finally {
            // Enable first-time guided highlights & tooltips on sidebar
            localStorage.setItem('ts_first_time_guide', 'active');
            localStorage.removeItem('ts_visited_nav_keys');
            setSaving(false);
            navigate('/dashboard', { replace: true });
        }
    };

    return (
        <div className="welcome-page">
            <div className="welcome-card">
                <div className="welcome-header">
                    {resolveAvatarUrl(selectedAvatar) ? (
                        <div style={{
                            width: '96px',
                            height: '96px',
                            margin: '0 auto 1rem auto',
                            borderRadius: '50%',
                            border: '3px solid var(--color-gold)',
                            overflow: 'hidden',
                            boxShadow: '0 8px 28px rgba(212, 175, 55, 0.34)',
                            background: '#0b0e14',
                        }}>
                            <UserAvatar user={user} avatarId={selectedAvatar} name={user?.name} />
                        </div>
                    ) : (
                        <div className="welcome-emoji" style={{
                            width: '72px',
                            height: '72px',
                            margin: '0 auto 1rem auto',
                            borderRadius: '18px',
                            background: 'rgba(212, 175, 55, 0.12)',
                            border: '1px solid rgba(212, 175, 55, 0.35)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: '0 0 24px rgba(212, 175, 55, 0.2)',
                        }}>
                            <img src={TS2Logo} alt="TradeSphere Logo" style={{ width: '46px', height: '46px', objectFit: 'contain' }} />
                        </div>
                    )}
                    <h1>Welcome to TradeSphere{user?.name ? `, ${user.name.split(' ')[0]}` : ''}!</h1>
                    <p>Personalize your avatar &amp; workspace look and jump straight into your dashboard.</p>
                </div>

                {PROFILE_AVATARS.length > 0 && (
                    <section className="welcome-section">
                        <h3><Sparkles size={18} style={{ verticalAlign: 'middle', marginRight: '8px', color: 'var(--color-gold)' }} /> Choose your profile avatar</h3>
                        <p>Pick a trading mascot that fits your style — you can switch it anytime in My Profile.</p>
                        <AvatarPicker
                            value={selectedAvatar}
                            onChange={setSelectedAvatar}
                            userName={user?.name}
                            grid4x4
                        />
                    </section>
                )}

                {/* Step 1: Theme Mode */}
                <section className="welcome-section">
                    <h3><Sun size={18} style={{ verticalAlign: 'middle', marginRight: '8px' }} /> Choose your theme</h3>
                    <p>Pick a comfortable display style for studying markets.</p>
                    <div className="welcome-colors">
                        <button
                            type="button"
                            className={`welcome-color-btn ${selectedTheme === 'dark' ? 'active' : ''}`}
                            onClick={() => handleThemeSelect('dark')}
                        >
                            <Moon size={18} color="var(--color-gold)" />
                            <span>Dark Mode</span>
                        </button>
                        <button
                            type="button"
                            className={`welcome-color-btn ${selectedTheme === 'light' ? 'active' : ''}`}
                            onClick={() => handleThemeSelect('light')}
                        >
                            <Sun size={18} color="#f59e0b" />
                            <span>Light Mode</span>
                        </button>
                    </div>
                </section>

                {/* Step 2: Accent Color */}
                <section className="welcome-section">
                    <h3><Palette size={18} style={{ verticalAlign: 'middle', marginRight: '8px' }} /> Choose your accent color</h3>
                    <p>Sets the primary highlight color across your charts, buttons, and cards.</p>
                    <div className="welcome-colors">
                        {COLORS.map(c => (
                            <button
                                key={c.id}
                                type="button"
                                className={`welcome-color-btn ${selectedColor === c.id ? 'active' : ''}`}
                                onClick={() => handleColorSelect(c.id)}
                            >
                                <span className="color-dot" style={{ background: c.hex }} />
                                {c.label}
                            </button>
                        ))}
                    </div>
                </section>

                <button
                    type="button"
                    className="welcome-finish-btn"
                    onClick={handleFinish}
                    disabled={saving}
                >
                    {saving ? 'Launching Dashboard…' : 'Launch My Dashboard →'}
                </button>
            </div>
        </div>
    );
}
