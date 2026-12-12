import jwt from 'jsonwebtoken';
import db from '../config/db.js';
import { ensureSecurityTables } from '../controllers/session.helper.js';

export const verifyToken = async (req, res, next) => {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ message: 'No token provided' });
    }

    const token = authHeader.split(' ')[1];

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        await ensureSecurityTables();

        // Fetch fresh state from the database
        const [rows] = await db.query(
            'SELECT role, is_frozen, subscription_expires_at FROM admins WHERE id = ?',
            [decoded.id]
        );

        if (rows.length === 0) {
            return res.status(401).json({ message: 'User not found' });
        }

        const admin = rows[0];

        // Check per-device session revocation or bulk logout-other-devices timestamp
        if (decoded.sid) {
            const [sessRows] = await db.query(
                'SELECT is_revoked FROM user_sessions WHERE session_id = ? AND admin_id = ? LIMIT 1',
                [decoded.sid, decoded.id]
            );
            if (sessRows.length > 0 && sessRows[0].is_revoked) {
                return res.status(401).json({ message: 'You have been logged out from another device.', code: 'SESSION_REVOKED' });
            }
            if (sessRows.length === 0) {
                const [metaRows] = await db.query(
                    'SELECT tokens_revoked_before FROM user_security_meta WHERE admin_id = ? LIMIT 1',
                    [decoded.id]
                );
                const revokedBefore = Number(metaRows?.[0]?.tokens_revoked_before || 0);
                const issuedAtMs = Number(decoded.iat || 0) * 1000;
                if (revokedBefore > 0 && issuedAtMs < revokedBefore) {
                    return res.status(401).json({ message: 'You have been logged out from another device.', code: 'SESSION_REVOKED' });
                }
            }
        } else {
            const [metaRows] = await db.query(
                'SELECT tokens_revoked_before FROM user_security_meta WHERE admin_id = ? LIMIT 1',
                [decoded.id]
            );
            const revokedBefore = Number(metaRows?.[0]?.tokens_revoked_before || 0);
            const issuedAtMs = Number(decoded.iat || 0) * 1000;
            if (revokedBefore > 0 && issuedAtMs < revokedBefore) {
                return res.status(401).json({ message: 'You have been logged out from another device.', code: 'SESSION_REVOKED' });
            }
        }

        // Skip frozen/expiry check ONLY for the '/api/auth/me' route
        const isMeRoute = req.path === '/me' || req.originalUrl === '/api/auth/me';

        if (!isMeRoute) {
            if (admin.is_frozen) {
                return res.status(403).json({ message: 'Your account has been paused. Please contact Team TradeSphere.' });
            }
        }

        req.user = {
            id: decoded.id,
            role: admin.role,
            sid: decoded.sid || null,
        };
        next();
    } catch (err) {
        return res.status(401).json({ message: 'Invalid or expired token' });
    }
};

export const optionalVerifyToken = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        try {
            const decoded = jwt.verify(token, process.env.JWT_SECRET);
            req.user = { id: decoded.id, role: decoded.role };
        } catch (_) { }
    }
    next();
};
