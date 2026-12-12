import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import db from '../config/db.js';
import { ensureSecurityTables, recordLoginSession } from './session.helper.js';

const DEFAULT_PREFERENCES = {
    theme: 'dark',
    accentColor: 'gold',
    sidebarFeatures: {
        watchlist: true,
        clients: true,
        trades: true,
        analysis: true,
        notes: true
    }
};

/**
 * REGISTER ADMIN
 */
export const registerAdmin = async (req, res) => {
    try {
        const { name, email, password, avatar } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({ message: 'All fields are required' });
        }

        // Email format validation
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            return res.status(400).json({ message: 'Invalid email address format' });
        }

        // Password complexity validation: min 8 chars, 1 uppercase, 1 lowercase, 1 number, 1 special char
        const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;
        if (!passwordRegex.test(password)) {
            return res.status(400).json({ 
                message: 'Password must be at least 8 characters long and contain at least one uppercase letter, one lowercase letter, one number, and one special character (@, $, !, %, *, ?, &).' 
            });
        }

        const [existing] = await db.query(
            'SELECT id FROM admins WHERE email = ?',
            [email]
        );

        if (existing.length > 0) {
            return res.status(409).json({ message: 'Email already registered' });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const safeAvatar = typeof avatar === 'string' && avatar.trim().length > 0 && avatar.trim().length <= 180
            ? avatar.trim()
            : null;
        const initialPreferences = safeAvatar
            ? { ...DEFAULT_PREFERENCES, avatar: safeAvatar }
            : DEFAULT_PREFERENCES;

        const [result] = await db.query(
            'INSERT INTO admins (name, email, password_hash, preferences, subscription_expires_at, password_plain) VALUES (?, ?, ?, ?, NULL, NULL)',
            [name, email, passwordHash, JSON.stringify(initialPreferences)]
        );

        const newAdminId = result.insertId;

        // Provision default capital summary (start empty Watchlists so new users learn to create their own)
        await db.query(
            'INSERT INTO capital_summary (admin_id, total_capital, total_pnl, deployed_capital) VALUES (?, 0.00, 0.00, 0.00)',
            [newAdminId]
        );

        res.status(201).json({ message: 'Account registered successfully', isNew: true });
    } catch (err) {
        console.error('REGISTRATION ERROR:', err);
        res.status(500).json({ 
            message: 'Register error', 
            error: err.message,
            code: err.code
        });
    }
};

/**
 * LOGIN ADMIN
 */
export const loginAdmin = async (req, res) => {
    try {
        const { email, password } = req.body;

        const [admins] = await db.query(
            'SELECT * FROM admins WHERE email = ?',
            [email]
        );

        if (admins.length === 0) {
            return res.status(401).json({ message: 'Email not registered. Please register with us.', code: 'EMAIL_NOT_FOUND' });
        }

        const admin = admins[0];

        const isMatch = await bcrypt.compare(password, admin.password_hash);
        if (!isMatch) {
            return res.status(401).json({ message: 'Incorrect password. Please try again.', code: 'INVALID_PASSWORD' });
        }

        // Record last login, increment count, and create device session
        const previousLoginAt = admin.last_login_at || null;
        await db.query('UPDATE admins SET last_login_at = NOW(), login_count = COALESCE(login_count, 0) + 1 WHERE id = ?', [admin.id]);

        if (!process.env.JWT_SECRET) {
            return res.status(500).json({ message: 'Server misconfiguration: JWT_SECRET not set.' });
        }

        let sid = null;
        try {
            sid = await recordLoginSession(admin.id, req, previousLoginAt);
        } catch (sessErr) {
            console.error('SESSION RECORD ERROR:', sessErr.message);
        }

        const token = jwt.sign(
            { id: admin.id, role: admin.role, ...(sid ? { sid } : {}) },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
        );

        let preferences = DEFAULT_PREFERENCES;
        try {
            if (admin.preferences) {
                preferences = typeof admin.preferences === 'string'
                    ? JSON.parse(admin.preferences)
                    : admin.preferences;
            }
        } catch (_) { /* keep defaults */ }

        res.json({
            message: 'Login successful',
            token,
            admin: {
                id: admin.id,
                name: admin.name,
                email: admin.email,
                role: admin.role,
                is_frozen: admin.is_frozen,
                subscription_expires_at: admin.subscription_expires_at,
                login_count: Number(admin.login_count || 0) + 1,
                last_login_at: previousLoginAt || new Date().toISOString(),
                must_reset_password: !!admin.must_reset_password,
                preferences
            }
        });
    } catch (err) {
        console.error('LOGIN ERROR:', err);
        res.status(500).json({ message: 'Login error', error: err.message });
    }
};


export const getMe = async (req, res) => {
    try {
        const [rows] = await db.query(
            'SELECT id, name, email, role, preferences, is_frozen, subscription_expires_at, login_count, last_login_at, must_reset_password FROM admins WHERE id = ?',
            [req.user.id]
        );

        if (rows.length === 0) {
            return res.status(404).json({ message: 'Admin not found' });
        }

        if (req.user.sid) {
            db.query('UPDATE user_sessions SET last_active_at = NOW() WHERE session_id = ? AND is_revoked = FALSE', [req.user.sid]).catch(() => {});
        }

        const admin = rows[0];
        let preferences = DEFAULT_PREFERENCES;
        try {
            if (admin.preferences) {
                preferences = typeof admin.preferences === 'string'
                    ? JSON.parse(admin.preferences)
                    : admin.preferences;
            }
        } catch (_) { /* keep defaults */ }

        res.json({ ...admin, preferences });
    } catch (error) {
        res.status(500).json({
            message: 'Failed to fetch admin',
            error: error.message
        });
    }
};

/**
 * UPDATE PREFERENCES
 */
export const updatePreferences = async (req, res) => {
    try {
        const { preferences } = req.body;
        if (!preferences) return res.status(400).json({ message: 'Preferences required' });

        await db.query(
            'UPDATE admins SET preferences = ? WHERE id = ?',
            [JSON.stringify(preferences), req.user.id]
        );

        res.json({ message: 'Preferences saved' });
    } catch (error) {
        res.status(500).json({ message: 'Save preferences error', error: error.message });
    }
};

/**
 * UPDATE PROFILE (NAME + PREFERENCES)
 */
export const updateProfile = async (req, res) => {
    try {
        const { name, preferences } = req.body;
        if (!name || !preferences) {
            return res.status(400).json({ message: 'Name and preferences are required' });
        }

        await db.query(
            'UPDATE admins SET name = ?, preferences = ? WHERE id = ?',
            [name, JSON.stringify(preferences), req.user.id]
        );

        res.json({ message: 'Profile updated successfully' });
    } catch (error) {
        res.status(500).json({ message: 'Update profile error', error: error.message });
    }
};

/**
 * CHANGE PASSWORD
 */
export const changePassword = async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;
        const adminId = req.user.id;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({ message: 'Current and new passwords are required' });
        }

        // Fetch current password hash
        const [rows] = await db.query(
            'SELECT password_hash FROM admins WHERE id = ?',
            [adminId]
        );

        if (rows.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        const admin = rows[0];

        // Verify current password
        const isMatch = await bcrypt.compare(currentPassword, admin.password_hash);
        if (!isMatch) {
            return res.status(400).json({ message: 'Incorrect current password' });
        }

        // Validate new password complexity: min 8 chars, 1 uppercase, 1 lowercase, 1 number, 1 special char
        const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;
        if (!passwordRegex.test(newPassword)) {
            return res.status(400).json({ 
                message: 'New password must be at least 8 characters long and contain at least one uppercase letter, one lowercase letter, one number, and one special character (@, $, !, %, *, ?, &).' 
            });
        }

        // Hash new password
        const passwordHash = await bcrypt.hash(newPassword, 10);

        // Update password in DB and clear any forced reset flag
        await db.query(
            'UPDATE admins SET password_hash = ?, must_reset_password = FALSE, password_plain = NULL WHERE id = ?',
            [passwordHash, adminId]
        );

        res.json({ message: 'Password updated successfully' });
    } catch (err) {
        console.error('CHANGE PASSWORD ERROR:', err);
        res.status(500).json({ message: 'Failed to update password', error: err.message });
    }
};

/**
 * UPDATE TEMPORARY PASSWORD (Immediately after login when must_reset_password is TRUE)
 */
export const updateTemporaryPassword = async (req, res) => {
    try {
        const { newPassword } = req.body;
        const adminId = req.user.id;

        if (!newPassword) {
            return res.status(400).json({ message: 'New password is required' });
        }

        const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;
        if (!passwordRegex.test(newPassword)) {
            return res.status(400).json({ 
                message: 'Password must be at least 8 characters long and contain at least one uppercase letter, one lowercase letter, one number, and one special character (@, $, !, %, *, ?, &).' 
            });
        }

        const passwordHash = await bcrypt.hash(newPassword, 10);

        await db.query(
            'UPDATE admins SET password_hash = ?, must_reset_password = FALSE, password_plain = NULL WHERE id = ?',
            [passwordHash, adminId]
        );

        res.json({ message: 'Your permanent password has been set successfully! Your workspace is now secure.' });
    } catch (err) {
        console.error('UPDATE TEMPORARY PASSWORD ERROR:', err);
        res.status(500).json({ message: 'Failed to update temporary password', error: err.message });
    }
};

/**
 * GET SECURITY OVERVIEW (last login, previous login, active logged-in devices)
 */
export const getSecurityOverview = async (req, res) => {
    try {
        await ensureSecurityTables();
        const adminId = req.user.id;
        let currentSid = req.user.sid || null;
        let refreshedToken = null;

        // If user logged in before session tracking existed, attach a live session to this device seamlessly
        if (!currentSid && process.env.JWT_SECRET) {
            currentSid = await recordLoginSession(adminId, req, null);
            refreshedToken = jwt.sign(
                { id: adminId, role: req.user.role, sid: currentSid },
                process.env.JWT_SECRET,
                { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
            );
        } else if (currentSid) {
            await db.query(
                'UPDATE user_sessions SET last_active_at = NOW() WHERE session_id = ? AND admin_id = ? AND is_revoked = FALSE',
                [currentSid, adminId]
            );
        }

        const [[adminRow]] = await db.query(
            'SELECT last_login_at, login_count FROM admins WHERE id = ? LIMIT 1',
            [adminId]
        );
        const [[metaRow]] = await db.query(
            'SELECT previous_login_at FROM user_security_meta WHERE admin_id = ? LIMIT 1',
            [adminId]
        );
        const [sessionRows] = await db.query(
            `SELECT session_id, device_label, browser, os, device_type, ip_address, created_at, last_active_at
             FROM user_sessions
             WHERE admin_id = ? AND is_revoked = FALSE
             ORDER BY last_active_at DESC
             LIMIT 20`,
            [adminId]
        );

        const sessions = sessionRows.map((s) => ({
            sessionId: s.session_id,
            deviceLabel: s.device_label || 'Browser Session',
            browser: s.browser || '',
            os: s.os || '',
            deviceType: s.device_type || 'Desktop',
            ipAddress: s.ip_address || '',
            signedInAt: s.created_at,
            lastActiveAt: s.last_active_at,
            isCurrent: Boolean(currentSid && s.session_id === currentSid),
        }));

        res.json({
            success: true,
            ...(refreshedToken ? { token: refreshedToken } : {}),
            lastLoginAt: adminRow?.last_login_at || null,
            previousLoginAt: metaRow?.previous_login_at || null,
            loginCount: Number(adminRow?.login_count || 0),
            activeDevicesCount: sessions.length || 1,
            otherDevicesCount: sessions.filter(s => !s.isCurrent).length,
            sessions,
        });
    } catch (err) {
        console.error('SECURITY OVERVIEW ERROR:', err);
        res.status(500).json({ message: 'Failed to load security overview', error: err.message });
    }
};

/**
 * LOGOUT CURRENT SESSION
 */
export const logoutCurrentSession = async (req, res) => {
    try {
        if (req.user?.sid) {
            await ensureSecurityTables();
            await db.query(
                'UPDATE user_sessions SET is_revoked = TRUE WHERE session_id = ? AND admin_id = ?',
                [req.user.sid, req.user.id]
            );
        }
        res.json({ success: true, message: 'Signed out cleanly' });
    } catch (err) {
        res.status(500).json({ message: 'Failed to sign out session', error: err.message });
    }
};

/**
 * LOGOUT ALL OTHER DEVICES (requires password confirmation)
 */
export const logoutOtherDevices = async (req, res) => {
    try {
        const { password } = req.body;
        const adminId = req.user.id;

        if (!password) {
            return res.status(400).json({ message: 'Please enter your password to log out other devices.' });
        }

        const [rows] = await db.query('SELECT password_hash, role FROM admins WHERE id = ? LIMIT 1', [adminId]);
        if (rows.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        const isMatch = await bcrypt.compare(password, rows[0].password_hash);
        if (!isMatch) {
            return res.status(400).json({ message: 'Incorrect password. Please try again.' });
        }

        await ensureSecurityTables();

        let currentSid = req.user.sid || null;
        let freshToken = null;
        const nowMs = Date.now();

        await db.query(
            `INSERT INTO user_security_meta (admin_id, tokens_revoked_before)
             VALUES (?, ?)
             ON DUPLICATE KEY UPDATE tokens_revoked_before = VALUES(tokens_revoked_before)`,
            [adminId, nowMs - 500]
        );

        if (currentSid) {
            await db.query(
                'UPDATE user_sessions SET is_revoked = TRUE WHERE admin_id = ? AND session_id != ?',
                [adminId, currentSid]
            );
        } else {
            await db.query('UPDATE user_sessions SET is_revoked = TRUE WHERE admin_id = ?', [adminId]);
            currentSid = await recordLoginSession(adminId, req, null);
            if (process.env.JWT_SECRET) {
                freshToken = jwt.sign(
                    { id: adminId, role: rows[0].role, sid: currentSid },
                    process.env.JWT_SECRET,
                    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
                );
            }
        }

        res.json({
            success: true,
            message: 'All other devices have been logged out.',
            activeDevicesCount: 1,
            ...(freshToken ? { token: freshToken } : {}),
        });
    } catch (err) {
        console.error('LOGOUT OTHER DEVICES ERROR:', err);
        res.status(500).json({ message: 'Failed to log out other devices', error: err.message });
    }
};

/**
 * DEACTIVATE ACCOUNT (requires password confirmation; freezes account & revokes sessions)
 */
export const deactivateAccount = async (req, res) => {
    try {
        const { password } = req.body;
        const adminId = req.user.id;

        if (!password) {
            return res.status(400).json({ message: 'Please enter your password to deactivate your account.' });
        }

        const [rows] = await db.query('SELECT password_hash, role FROM admins WHERE id = ? LIMIT 1', [adminId]);
        if (rows.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }

        if (rows[0].role === 'superadmin') {
            return res.status(403).json({ message: 'Super Admin accounts cannot be deactivated here.' });
        }

        const isMatch = await bcrypt.compare(password, rows[0].password_hash);
        if (!isMatch) {
            return res.status(400).json({ message: 'Incorrect password. Account was not deactivated.' });
        }

        await ensureSecurityTables();
        await db.query('UPDATE admins SET is_frozen = TRUE WHERE id = ?', [adminId]);
        await db.query('UPDATE user_sessions SET is_revoked = TRUE WHERE admin_id = ?', [adminId]);
        await db.query(
            `INSERT INTO user_security_meta (admin_id, tokens_revoked_before)
             VALUES (?, ?)
             ON DUPLICATE KEY UPDATE tokens_revoked_before = VALUES(tokens_revoked_before)`,
            [adminId, Date.now()]
        );

        res.json({
            success: true,
            message: 'Your account has been deactivated and all active sessions have been signed out.',
        });
    } catch (err) {
        console.error('DEACTIVATE ACCOUNT ERROR:', err);
        res.status(500).json({ message: 'Failed to deactivate account', error: err.message });
    }
};
