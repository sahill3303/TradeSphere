import crypto from 'node:crypto';
import db from '../config/db.js';

let tablesReadyPromise = null;

/**
 * Ensures user_sessions and user_security_meta tables exist safely (cold-start safe).
 */
export async function ensureSecurityTables() {
    if (!tablesReadyPromise) {
        tablesReadyPromise = Promise.all([
            db.query(`
                CREATE TABLE IF NOT EXISTS user_sessions (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    admin_id INT NOT NULL,
                    session_id VARCHAR(64) NOT NULL UNIQUE,
                    device_label VARCHAR(120) DEFAULT 'Unknown Device',
                    browser VARCHAR(64) DEFAULT '',
                    os VARCHAR(64) DEFAULT '',
                    device_type VARCHAR(32) DEFAULT 'Desktop',
                    ip_address VARCHAR(64) DEFAULT '',
                    user_agent VARCHAR(255) DEFAULT '',
                    is_revoked BOOLEAN DEFAULT FALSE,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    last_active_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    INDEX idx_user_sessions_admin (admin_id, is_revoked)
                )
            `),
            db.query(`
                CREATE TABLE IF NOT EXISTS user_security_meta (
                    admin_id INT PRIMARY KEY,
                    previous_login_at DATETIME NULL,
                    tokens_revoked_before BIGINT DEFAULT 0,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                )
            `),
        ]).catch((err) => {
            tablesReadyPromise = null;
            throw err;
        });
    }
    return tablesReadyPromise;
}

/**
 * Extracts readable device/browser/OS and IP metadata from Express request.
 */
export function parseDeviceInfo(req) {
    const ua = String(req?.headers?.['user-agent'] || '').slice(0, 255);
    const forwarded = req?.headers?.['x-forwarded-for'];
    const rawIp = Array.isArray(forwarded)
        ? forwarded[0]
        : (typeof forwarded === 'string' ? forwarded.split(',')[0] : req?.ip || '');
    const ipAddress = String(rawIp || '').replace(/^::ffff:/, '').trim().slice(0, 64);

    let browser = 'Browser';
    if (/Edg\//i.test(ua)) browser = 'Edge';
    else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
    else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';
    else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

    let os = 'Unknown OS';
    let deviceType = 'Desktop';
    if (/iPhone/i.test(ua)) { os = 'iPhone (iOS)'; deviceType = 'Mobile'; }
    else if (/iPad/i.test(ua)) { os = 'iPad (iPadOS)'; deviceType = 'Tablet'; }
    else if (/Android/i.test(ua)) {
        os = 'Android';
        deviceType = /Mobile/i.test(ua) ? 'Mobile' : 'Tablet';
    } else if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
    else if (/Linux/i.test(ua)) os = 'Linux';

    const deviceLabel = `${browser} on ${os}`;
    return { browser, os, deviceType, deviceLabel, ipAddress, userAgent: ua };
}

/**
 * Records a new login session and updates previous login timestamp if available.
 */
export async function recordLoginSession(adminId, req, previousLastLoginAt) {
    await ensureSecurityTables();
    const sessionId = crypto.randomUUID();
    const info = parseDeviceInfo(req);

    await db.query(
        `INSERT INTO user_sessions (admin_id, session_id, device_label, browser, os, device_type, ip_address, user_agent, is_revoked)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, FALSE)`,
        [adminId, sessionId, info.deviceLabel, info.browser, info.os, info.deviceType, info.ipAddress, info.userAgent]
    );

    if (previousLastLoginAt) {
        await db.query(
            `INSERT INTO user_security_meta (admin_id, previous_login_at, tokens_revoked_before)
             VALUES (?, ?, 0)
             ON DUPLICATE KEY UPDATE previous_login_at = VALUES(previous_login_at)`,
            [adminId, previousLastLoginAt]
        );
    }

    return sessionId;
}
