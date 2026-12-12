import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import {
    Palette, Lock, CheckCircle, Circle, Moon, Sun,
    Monitor, Smartphone, Tablet, Clock, LogOut, ShieldAlert, RefreshCw
} from 'lucide-react';
import Input from '../../components/ui/Input';
import Button from '../../components/ui/Button';
import api from '../../api/axios';
import { ACCENT_COLORS } from '../../utils/accentPalettes';
import './Settings.css';

function formatLoginDateTime(value) {
    if (!value) return 'First session';
    try {
        const d = new Date(value);
        if (Number.isNaN(d.getTime())) return '—';
        return d.toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
        });
    } catch {
        return '—';
    }
}

function getDeviceIcon(deviceType) {
    if (deviceType === 'Mobile') return Smartphone;
    if (deviceType === 'Tablet') return Tablet;
    return Monitor;
}

const getStrengthDetails = (score) => {
    switch (score) {
        case 1: return { label: 'Weak', color: '#EF4444', width: '25%' };
        case 2: return { label: 'Fair', color: '#F59E0B', width: '50%' };
        case 3: return { label: 'Good', color: '#3B82F6', width: '75%' };
        case 4: return { label: 'Strong', color: '#22C55E', width: '100%' };
        default: return { label: '', color: 'transparent', width: '0%' };
    }
};

export default function Settings() {
    const navigate = useNavigate();
    const { toggleTheme, isDarkMode, accentColor, setAccentColor } = useTheme();
    const { logout, updateSessionToken } = useAuth();

    // Device & Login Security Overview state
    const [securityLoading, setSecurityLoading] = useState(true);
    const [securityInfo, setSecurityInfo] = useState({
        lastLoginAt: null,
        previousLoginAt: null,
        loginCount: 0,
        activeDevicesCount: 1,
        otherDevicesCount: 0,
        sessions: [],
    });

    // Auto-update preference (synced with AppUpdateNotifier)
    const [autoUpdateEnabled, setAutoUpdateEnabled] = useState(() => {
        try {
            return localStorage.getItem('ts_auto_update_enabled') === 'true';
        } catch {
            return false;
        }
    });

    useEffect(() => {
        const onSync = (e) => {
            if (typeof e?.detail === 'boolean') {
                setAutoUpdateEnabled(e.detail);
                return;
            }
            try {
                setAutoUpdateEnabled(localStorage.getItem('ts_auto_update_enabled') === 'true');
            } catch {
                // Ignore storage errors
            }
        };
        window.addEventListener('ts-auto-update-changed', onSync);
        window.addEventListener('storage', onSync);
        return () => {
            window.removeEventListener('ts-auto-update-changed', onSync);
            window.removeEventListener('storage', onSync);
        };
    }, []);

    const handleToggleAutoUpdate = () => {
        const next = !autoUpdateEnabled;
        setAutoUpdateEnabled(next);
        try {
            localStorage.setItem('ts_auto_update_enabled', String(next));
        } catch {
            // Ignore storage errors
        }
        window.dispatchEvent(new CustomEvent('ts-auto-update-changed', { detail: next }));
    };

    // Logout Other Devices confirmation state
    const [showLogoutOthersPrompt, setShowLogoutOthersPrompt] = useState(false);
    const [logoutOthersPassword, setLogoutOthersPassword] = useState('');
    const [logoutOthersLoading, setLogoutOthersLoading] = useState(false);
    const [logoutOthersError, setLogoutOthersError] = useState('');
    const [logoutOthersSuccess, setLogoutOthersSuccess] = useState('');

    // Deactivate Account confirmation state
    const [showDeactivatePrompt, setShowDeactivatePrompt] = useState(false);
    const [deactivatePassword, setDeactivatePassword] = useState('');
    const [deactivateLoading, setDeactivateLoading] = useState(false);
    const [deactivateError, setDeactivateError] = useState('');

    const loadSecurityOverview = useCallback(async () => {
        setSecurityLoading(true);
        try {
            const { data } = await api.get('/auth/security-overview');
            if (data?.token) {
                updateSessionToken(data.token);
            }
            setSecurityInfo({
                lastLoginAt: data.lastLoginAt || null,
                previousLoginAt: data.previousLoginAt || null,
                loginCount: Number(data.loginCount || 0),
                activeDevicesCount: Number(data.activeDevicesCount || 1),
                otherDevicesCount: Number(data.otherDevicesCount || 0),
                sessions: Array.isArray(data.sessions) ? data.sessions : [],
            });
        } catch {
            // Leave graceful fallback
        } finally {
            setSecurityLoading(false);
        }
    }, [updateSessionToken]);

    useEffect(() => {
        loadSecurityOverview();
    }, [loadSecurityOverview]);

    const handleLogoutOtherDevices = async (e) => {
        e.preventDefault();
        setLogoutOthersError('');
        setLogoutOthersSuccess('');

        if (!logoutOthersPassword) {
            setLogoutOthersError('Please enter your password to confirm.');
            return;
        }

        setLogoutOthersLoading(true);
        try {
            const { data } = await api.post('/auth/logout-other-devices', {
                password: logoutOthersPassword,
            });
            if (data?.token) {
                updateSessionToken(data.token);
            }
            setLogoutOthersSuccess(data?.message || 'All other devices have been logged out.');
            setLogoutOthersPassword('');
            setShowLogoutOthersPrompt(false);
            await loadSecurityOverview();
        } catch (err) {
            setLogoutOthersError(err.response?.data?.message || 'Incorrect password or failed to log out other devices.');
        } finally {
            setLogoutOthersLoading(false);
        }
    };

    const handleDeactivateAccount = async (e) => {
        e.preventDefault();
        setDeactivateError('');

        if (!deactivatePassword) {
            setDeactivateError('Please enter your password to confirm account deactivation.');
            return;
        }

        setDeactivateLoading(true);
        try {
            await api.post('/auth/deactivate', {
                password: deactivatePassword,
            });
            logout();
            navigate('/login', { replace: true });
        } catch (err) {
            setDeactivateError(err.response?.data?.message || 'Incorrect password. Account was not deactivated.');
            setDeactivateLoading(false);
        }
    };

    const [pwdForm, setPwdForm] = useState({
        currentPassword: '',
        newPassword: '',
        confirmPassword: ''
    });
    const [pwdError, setPwdError] = useState('');
    const [pwdSuccess, setPwdSuccess] = useState('');
    const [pwdLoading, setPwdLoading] = useState(false);

    const [passwordChecks, setPasswordChecks] = useState({
        length: false,
        uppercase: false,
        lowercase: false,
        number: false,
        specialChar: false,
    });
    const [strengthScore, setStrengthScore] = useState(0);

    useEffect(() => {
        const p = pwdForm.newPassword;
        if (!p) {
            setPasswordChecks({ length: false, uppercase: false, lowercase: false, number: false, specialChar: false });
            setStrengthScore(0);
            return;
        }
        const checks = {
            length: p.length >= 8,
            uppercase: /[A-Z]/.test(p),
            lowercase: /[a-z]/.test(p),
            number: /\d/.test(p),
            specialChar: /[@$!%*?&]/.test(p),
        };
        setPasswordChecks(checks);

        let finalScore = 0;
        if (p.length > 0) {
            const count = Object.values(checks).filter(Boolean).length;
            if (count <= 2) finalScore = 1;      // Weak
            else if (count === 3) finalScore = 2; // Fair
            else if (count === 4) finalScore = 3; // Good
            else if (count === 5) finalScore = 4; // Strong
        }
        setStrengthScore(finalScore);
    }, [pwdForm.newPassword]);

    const handlePwdSubmit = async (e) => {
        e.preventDefault();
        setPwdError('');
        setPwdSuccess('');

        if (!pwdForm.currentPassword || !pwdForm.newPassword || !pwdForm.confirmPassword) {
            setPwdError('All password fields are required.');
            return;
        }

        if (pwdForm.newPassword !== pwdForm.confirmPassword) {
            setPwdError('New passwords do not match.');
            return;
        }

        // Validate complexity criteria
        const { length, uppercase, lowercase, number, specialChar } = passwordChecks;
        if (!length || !uppercase || !lowercase || !number || !specialChar) {
            setPwdError('New password does not satisfy all complexity requirements.');
            return;
        }

        setPwdLoading(true);
        try {
            await api.put('/auth/change-password', {
                currentPassword: pwdForm.currentPassword,
                newPassword: pwdForm.newPassword
            });
            setPwdSuccess('Password updated successfully!');
            setPwdForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
        } catch (err) {
            setPwdError(err.response?.data?.message || 'Failed to update password. Please check your credentials.');
        } finally {
            setPwdLoading(false);
        }
    };

    const colors = ACCENT_COLORS;

    return (
        <div className="page settings-page">
            <header className="settings-header">
                <h2>Preferences &amp; Security</h2>
                <p>Customize your appearance, review active devices and login activity, and manage account security.</p>
            </header>

            <div className="settings-grid">
                {/* Column 1: Appearance */}
                <div className="settings-column">
                    {/* Appearance Section */}
                    <section className="settings-card">
                        <div className="settings-card-header">
                            <h3><Palette size={20} style={{ marginRight: '8px', verticalAlign: 'middle' }} /> Theme &amp; Accent Preference</h3>
                            <p>Personalize the look and feel of your TradeSphere workspace.</p>
                        </div>

                        <div className="settings-item">
                            <div className="settings-item-info">
                                <h4>Theme Mode</h4>
                                <p>Switch between Light and Dark interface.</p>
                            </div>
                            <button className="settings-toggle-btn" onClick={toggleTheme} type="button">
                                {isDarkMode ? <><Moon size={16} style={{ verticalAlign: 'middle', marginRight: '6px' }} /> Dark Mode</> : <><Sun size={16} style={{ verticalAlign: 'middle', marginRight: '6px' }} /> Light Mode</>}
                            </button>
                        </div>

                        <div className="settings-item" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '1rem' }}>
                            <div className="settings-item-info">
                                <h4>Accent Color</h4>
                                <p>Choose your primary highlight color.</p>
                            </div>
                            <div className="settings-colors-grid">
                                {colors.map(c => (
                                    <button
                                        key={c.id}
                                        type="button"
                                        className={`settings-color-btn ${accentColor === c.id ? 'active' : ''}`}
                                        onClick={() => setAccentColor(c.id)}
                                    >
                                        <span className="color-swatch" style={{ background: c.hex }} />
                                        {c.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="settings-item settings-item--nowrap">
                            <div className="settings-item-info">
                                <h4>
                                    Auto-Update Automatically
                                    <span className={`settings-status-pill ${autoUpdateEnabled ? 'is-on' : 'is-off'}`}>
                                        {autoUpdateEnabled ? 'ON' : 'OFF'}
                                    </span>
                                </h4>
                                <p>Install new updates automatically without showing the update popup.</p>
                            </div>
                            <button
                                type="button"
                                role="switch"
                                aria-checked={autoUpdateEnabled}
                                aria-label="Toggle automatic updates"
                                className={`settings-switch ${autoUpdateEnabled ? 'is-on' : ''}`}
                                onClick={handleToggleAutoUpdate}
                            >
                                <span className="settings-switch__thumb" />
                            </button>
                        </div>
                    </section>

                    {/* Login Activity & Logged-in Devices Section */}
                    <section className="settings-card">
                        <div className="settings-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
                            <div>
                                <h3><Monitor size={20} style={{ marginRight: '8px', verticalAlign: 'middle' }} /> Login Activity &amp; Devices</h3>
                                <p>Track recent logins, active devices, and sign out other sessions securely.</p>
                            </div>
                            <button
                                type="button"
                                className="settings-refresh-btn"
                                onClick={loadSecurityOverview}
                                disabled={securityLoading}
                                title="Refresh active devices"
                            >
                                <RefreshCw size={13} />
                            </button>
                        </div>

                        {/* Last Login & Active Devices Summary */}
                        <div className="settings-security-stats">
                            <div className="settings-stat-box">
                                <span className="settings-stat-label"><Clock size={13} /> Last Login</span>
                                <span className="settings-stat-value">
                                    {securityLoading ? 'Loading...' : formatLoginDateTime(securityInfo.previousLoginAt || securityInfo.lastLoginAt)}
                                </span>
                                {securityInfo.previousLoginAt && securityInfo.lastLoginAt && (
                                    <span className="settings-stat-sub">
                                        Current sign-in: {formatLoginDateTime(securityInfo.lastLoginAt)}
                                    </span>
                                )}
                            </div>
                            <div className="settings-stat-box">
                                <span className="settings-stat-label"><Monitor size={13} /> Logged-in Devices</span>
                                <span className="settings-stat-value">
                                    {securityLoading ? '—' : `${securityInfo.activeDevicesCount} Device${securityInfo.activeDevicesCount === 1 ? '' : 's'}`}
                                </span>
                                <span className="settings-stat-sub">
                                    Total sign-ins: {securityInfo.loginCount || 1}
                                </span>
                            </div>
                        </div>

                        {/* Active Devices List */}
                        {!securityLoading && securityInfo.sessions.length > 0 && (
                            <div className="settings-devices-list">
                                {securityInfo.sessions.map((sess) => {
                                    const DevIcon = getDeviceIcon(sess.deviceType);
                                    return (
                                        <div key={sess.sessionId} className={`settings-device-row ${sess.isCurrent ? 'is-current' : ''}`}>
                                            <div className="settings-device-left">
                                                <span className="settings-device-icon">
                                                    <DevIcon size={16} />
                                                </span>
                                                <div style={{ minWidth: 0 }}>
                                                    <div className="settings-device-name">
                                                        {sess.deviceLabel}
                                                        {sess.isCurrent && <span className="settings-device-badge">This Device</span>}
                                                    </div>
                                                    <div className="settings-device-meta">
                                                        {sess.ipAddress ? `IP: ${sess.ipAddress} · ` : ''}Last active: {formatLoginDateTime(sess.lastActiveAt || sess.signedInAt)}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {logoutOthersSuccess && (
                            <div className="alert alert--success" style={{ padding: '0.65rem', borderRadius: 'var(--radius-sm)', fontSize: '0.8rem', backgroundColor: 'var(--color-success-soft)', color: 'var(--color-success)', border: '1px solid var(--color-success)' }}>
                                {logoutOthersSuccess}
                            </div>
                        )}

                        {/* Log Out from Other Devices (password protected) */}
                        <div className="settings-session-action-box">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <div>
                                    <h4 style={{ margin: 0, fontSize: '0.9rem', fontWeight: 600, color: 'var(--color-text)' }}>
                                        Log Out From Other Devices
                                    </h4>
                                    <p style={{ margin: '2px 0 0', fontSize: '0.77rem', color: 'var(--color-text-dim)' }}>
                                        End all active sessions on other browsers or phones. Password required.
                                    </p>
                                </div>
                                {!showLogoutOthersPrompt && (
                                    <button
                                        type="button"
                                        className="settings-toggle-btn"
                                        onClick={() => {
                                            setLogoutOthersError('');
                                            setLogoutOthersSuccess('');
                                            setShowLogoutOthersPrompt(true);
                                        }}
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem' }}
                                    >
                                        <LogOut size={14} /> Log Out Other Devices
                                    </button>
                                )}
                            </div>

                            {showLogoutOthersPrompt && (
                                <form onSubmit={handleLogoutOtherDevices} style={{ marginTop: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                                    {logoutOthersError && (
                                        <div className="alert alert--error" style={{ padding: '0.55rem 0.7rem', borderRadius: 'var(--radius-sm)', fontSize: '0.78rem' }}>
                                            {logoutOthersError}
                                        </div>
                                    )}
                                    <Input
                                        id="logoutOthersPassword"
                                        label="Enter Password to Confirm"
                                        type="password"
                                        value={logoutOthersPassword}
                                        onChange={(e) => setLogoutOthersPassword(e.target.value)}
                                        placeholder="Enter your account password"
                                        required
                                    />
                                    <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                                        <button
                                            type="button"
                                            className="btn btn--ghost btn--small"
                                            onClick={() => {
                                                setShowLogoutOthersPrompt(false);
                                                setLogoutOthersPassword('');
                                                setLogoutOthersError('');
                                            }}
                                            disabled={logoutOthersLoading}
                                        >
                                            Cancel
                                        </button>
                                        <Button
                                            type="submit"
                                            variant="primary"
                                            disabled={logoutOthersLoading}
                                            style={{ fontSize: '0.8rem', padding: '0.45rem 0.9rem' }}
                                        >
                                            {logoutOthersLoading ? 'Signing Out...' : 'Confirm & Log Out Others'}
                                        </Button>
                                    </div>
                                </form>
                            )}
                        </div>
                    </section>
                </div>

                {/* Column 2: Security Credentials */}
                <div className="settings-column">
                    {/* Change Password / Security Section */}
                    <section className="settings-card">
                        <div className="settings-card-header">
                            <h3><Lock size={20} style={{ marginRight: '8px', verticalAlign: 'middle' }} /> Security Settings</h3>
                            <p>Change your password credentials securely.</p>
                        </div>

                        {pwdError && <div className="alert alert--error" style={{ padding: '0.65rem', borderRadius: 'var(--radius-sm)', fontSize: '0.8rem' }}>{pwdError}</div>}
                        {pwdSuccess && <div className="alert alert--success" style={{ padding: '0.65rem', borderRadius: 'var(--radius-sm)', fontSize: '0.8rem', backgroundColor: 'var(--color-success-soft)', color: 'var(--color-success)', border: '1px solid var(--color-success)' }}>{pwdSuccess}</div>}

                        <form onSubmit={handlePwdSubmit} noValidate autoComplete="off" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                            <Input
                                id="currentPassword"
                                label="Current Password"
                                type="password"
                                value={pwdForm.currentPassword}
                                onChange={(e) => setPwdForm(prev => ({ ...prev, currentPassword: e.target.value }))}
                                placeholder="Enter current password"
                                required
                            />
                            <Input
                                id="newPassword"
                                label="New Password"
                                type="password"
                                value={pwdForm.newPassword}
                                onChange={(e) => setPwdForm(prev => ({ ...prev, newPassword: e.target.value }))}
                                placeholder="Enter new password"
                                required
                            />

                            {pwdForm.newPassword && (
                                <div className="password-strength-container" style={{ marginTop: '-0.25rem', marginBottom: '0.5rem', fontSize: '0.78rem' }}>
                                    {/* Strength Bar */}
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                                        <span style={{ color: 'var(--color-text-muted)' }}>Strength:</span>
                                        <span style={{ fontWeight: 600, color: getStrengthDetails(strengthScore).color }}>
                                            {getStrengthDetails(strengthScore).label}
                                        </span>
                                    </div>
                                    <div style={{ width: '100%', height: '4px', backgroundColor: 'var(--color-border)', borderRadius: '2px', overflow: 'hidden', marginBottom: '0.6rem' }}>
                                        <div style={{
                                            width: getStrengthDetails(strengthScore).width,
                                            height: '100%',
                                            backgroundColor: getStrengthDetails(strengthScore).color,
                                            transition: 'width 0.3s ease, background-color 0.3s ease'
                                        }} />
                                    </div>

                                    {/* Checklist */}
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', color: 'var(--color-text-muted)', paddingLeft: '0.2rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: passwordChecks.length ? 'var(--color-success)' : 'var(--color-text-dim)', transition: 'color 0.2s' }}>
                                            <span style={{ fontSize: '0.85rem' }}>{passwordChecks.length ? <CheckCircle size={14} color="var(--color-success)" /> : <Circle size={14} color="var(--color-text-dim)" />}</span>
                                            <span>At least 8 characters</span>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: (passwordChecks.uppercase && passwordChecks.lowercase) ? 'var(--color-success)' : 'var(--color-text-dim)', transition: 'color 0.2s' }}>
                                            <span style={{ fontSize: '0.85rem' }}>{(passwordChecks.uppercase && passwordChecks.lowercase) ? <CheckCircle size={14} color="var(--color-success)" /> : <Circle size={14} color="var(--color-text-dim)" />}</span>
                                            <span>Uppercase & lowercase letters</span>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: passwordChecks.number ? 'var(--color-success)' : 'var(--color-text-dim)', transition: 'color 0.2s' }}>
                                            <span style={{ fontSize: '0.85rem' }}>{passwordChecks.number ? <CheckCircle size={14} color="var(--color-success)" /> : <Circle size={14} color="var(--color-text-dim)" />}</span>
                                            <span>At least one number</span>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: passwordChecks.specialChar ? 'var(--color-success)' : 'var(--color-text-dim)', transition: 'color 0.2s' }}>
                                            <span style={{ fontSize: '0.85rem' }}>{passwordChecks.specialChar ? <CheckCircle size={14} color="var(--color-success)" /> : <Circle size={14} color="var(--color-text-dim)" />}</span>
                                            <span>At least one special character (@, $, !, %, *, ?, &)</span>
                                        </div>
                                    </div>
                                </div>
                            )}

                            <Input
                                id="confirmPassword"
                                label="Confirm New Password"
                                type="password"
                                value={pwdForm.confirmPassword}
                                onChange={(e) => setPwdForm(prev => ({ ...prev, confirmPassword: e.target.value }))}
                                placeholder="Re-enter new password"
                                required
                            />
                            <Button
                                type="submit"
                                variant="primary"
                                disabled={pwdLoading}
                                style={{ width: '100%', padding: '0.65rem', fontSize: '0.88rem', marginTop: '0.5rem' }}
                            >
                                {pwdLoading ? 'Updating Password...' : 'Update Password →'}
                            </Button>
                        </form>
                    </section>

                    {/* Deactivate Account Danger Zone */}
                    <section className="settings-card settings-danger-card">
                        <div className="settings-card-header">
                            <h3 style={{ color: 'var(--color-danger)' }}>
                                <ShieldAlert size={20} style={{ marginRight: '8px', verticalAlign: 'middle' }} /> Deactivate Account
                            </h3>
                            <p>
                                Temporarily pause your TradeSphere account and immediately sign out all logged-in devices.
                            </p>
                        </div>

                        {!showDeactivatePrompt ? (
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                                    You can request reactivation later by contacting TradeSphere support.
                                </span>
                                <button
                                    type="button"
                                    className="btn btn--danger btn--small"
                                    onClick={() => {
                                        setDeactivateError('');
                                        setShowDeactivatePrompt(true);
                                    }}
                                    style={{ fontWeight: 600 }}
                                >
                                    Deactivate Account
                                </button>
                            </div>
                        ) : (
                            <form onSubmit={handleDeactivateAccount} style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
                                {deactivateError && (
                                    <div className="alert alert--error" style={{ padding: '0.55rem 0.7rem', borderRadius: 'var(--radius-sm)', fontSize: '0.78rem' }}>
                                        {deactivateError}
                                    </div>
                                )}
                                <Input
                                    id="deactivatePassword"
                                    label="Enter Password to Deactivate Account"
                                    type="password"
                                    value={deactivatePassword}
                                    onChange={(e) => setDeactivatePassword(e.target.value)}
                                    placeholder="Enter your current password"
                                    required
                                />
                                <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                                    <button
                                        type="button"
                                        className="btn btn--ghost btn--small"
                                        onClick={() => {
                                            setShowDeactivatePrompt(false);
                                            setDeactivatePassword('');
                                            setDeactivateError('');
                                        }}
                                        disabled={deactivateLoading}
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="submit"
                                        className="btn btn--danger btn--small"
                                        disabled={deactivateLoading}
                                        style={{ fontWeight: 700 }}
                                    >
                                        {deactivateLoading ? 'Deactivating...' : 'Confirm Deactivate'}
                                    </button>
                                </div>
                            </form>
                        )}
                    </section>
                </div>
            </div>
        </div>
    );
}
