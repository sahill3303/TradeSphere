import db from '../config/db.js';
import { normalizeSymbol } from '../services/screenerPrice.service.js';

let tableReadyPromise = null;

/**
 * Ensures the chart_drawings table exists (handles both persistent boot & serverless cold starts).
 */
export async function ensureChartDrawingsTable() {
    if (!tableReadyPromise) {
        tableReadyPromise = db.query(`
            CREATE TABLE IF NOT EXISTS chart_drawings (
                id INT AUTO_INCREMENT PRIMARY KEY,
                admin_id INT NOT NULL,
                symbol VARCHAR(64) NOT NULL,
                drawings LONGTEXT NOT NULL,
                settings LONGTEXT DEFAULT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uniq_admin_symbol (admin_id, symbol),
                INDEX idx_chart_admin (admin_id),
                FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
            )
        `).catch((err) => {
            tableReadyPromise = null;
            throw err;
        });
    }
    return tableReadyPromise;
}

const PREFS_SYMBOL_KEY = '__PREFS__';

function toCanonicalSymbol(rawSymbol) {
    const normalized = normalizeSymbol(rawSymbol);
    if (!normalized || normalized === PREFS_SYMBOL_KEY) return '';
    return normalized.slice(0, 64);
}

function safeParseJson(raw, fallback) {
    if (!raw) return fallback;
    try {
        return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (_) {
        return fallback;
    }
}

function sanitizePrefs(rawPrefs) {
    if (!rawPrefs || typeof rawPrefs !== 'object') return null;
    const allowedTimeframes = new Set(['5m', '15m', '1h', '1D', '1W', '1M']);
    const out = {};

    if (typeof rawPrefs.timeframe === 'string' && allowedTimeframes.has(rawPrefs.timeframe)) {
        out.timeframe = rawPrefs.timeframe;
    }
    if (rawPrefs.chartType === 'candles' || rawPrefs.chartType === 'area') {
        out.chartType = rawPrefs.chartType;
    }
    if (typeof rawPrefs.magnetEnabled === 'boolean') {
        out.magnetEnabled = rawPrefs.magnetEnabled;
    }
    if (typeof rawPrefs.stayInTool === 'boolean') {
        out.stayInTool = rawPrefs.stayInTool;
    }
    if (rawPrefs.indicators && typeof rawPrefs.indicators === 'object') {
        const ind = rawPrefs.indicators;
        out.indicators = {
            ema: Boolean(ind.ema ?? ind.ema20 ?? ind.ema50),
            sma200: !!ind.sma200,
            rsi14: !!ind.rsi14,
        };
    }
    if (rawPrefs.indicatorParams && typeof rawPrefs.indicatorParams === 'object') {
        const p = rawPrefs.indicatorParams;
        const clampPeriod = (v, min, max, fallback) => {
            const n = Math.round(Number(v));
            return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
        };
        const cleanColor = (c, fallback) => (typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c.trim()) ? c.trim() : fallback);
        const rawEma = p.ema || p.ema20 || {};
        const validMethods = ['None', 'SMA', 'EMA', 'WMA'];
        const method = validMethods.includes(rawEma.smoothingMethod) ? rawEma.smoothingMethod : 'None';
        out.indicatorParams = {
            ema: {
                period: clampPeriod(rawEma.period, 1, 500, 20),
                color: cleanColor(rawEma.color, '#2962ff'),
                smoothingMethod: method,
                smoothingLength: clampPeriod(rawEma.smoothingLength, 1, 200, 10),
                showSmoothing: Boolean(rawEma.showSmoothing),
                smoothingColor: cleanColor(rawEma.smoothingColor, '#f59e0b'),
            },
            sma200: {
                period: clampPeriod(p.sma200?.period, 1, 500, 200),
                color: cleanColor(p.sma200?.color, '#ec4899'),
            },
            rsi14: {
                period: clampPeriod(p.rsi14?.period, 2, 100, 14),
                color: cleanColor(p.rsi14?.color, '#a855f7'),
                showMa: !!p.rsi14?.showMa,
                maPeriod: clampPeriod(p.rsi14?.maPeriod, 2, 50, 14),
                maColor: cleanColor(p.rsi14?.maColor, '#eab308'),
            },
        };
    }
    return out;
}

/**
 * GET /api/chart-state/:symbol
 * Fetch all saved drawings for (admin_id, canonicalSymbol) plus account-wide chart prefs.
 */
export const getChartState = async (req, res) => {
    try {
        await ensureChartDrawingsTable();
        const adminId = req.user.id;
        const canonicalSymbol = toCanonicalSymbol(req.params.symbol);

        if (!canonicalSymbol) {
            return res.status(400).json({ success: false, message: 'Valid symbol is required' });
        }

        const [rows] = await db.query(
            `SELECT symbol, drawings, settings, updated_at
             FROM chart_drawings
             WHERE admin_id = ? AND symbol IN (?, ?)`,
            [adminId, canonicalSymbol, PREFS_SYMBOL_KEY]
        );

        let drawings = [];
        let prefs = null;
        let updatedAt = null;

        for (const row of rows) {
            if (row.symbol === canonicalSymbol) {
                const parsed = safeParseJson(row.drawings, []);
                drawings = Array.isArray(parsed) ? parsed : [];
                updatedAt = row.updated_at;
            } else if (row.symbol === PREFS_SYMBOL_KEY) {
                prefs = sanitizePrefs(safeParseJson(row.settings, null));
                if (!updatedAt) updatedAt = row.updated_at;
            }
        }

        res.json({
            success: true,
            data: {
                symbol: canonicalSymbol,
                drawings,
                prefs,
                updatedAt,
            },
        });
    } catch (error) {
        console.error('getChartState error:', error);
        res.status(500).json({ success: false, message: 'Failed to load saved chart state' });
    }
};

/**
 * PUT /api/chart-state/:symbol
 * Autosave drawings for (admin_id, canonicalSymbol) and/or account-wide chart prefs.
 */
export const saveChartState = async (req, res) => {
    try {
        await ensureChartDrawingsTable();
        const adminId = req.user.id;
        const canonicalSymbol = toCanonicalSymbol(req.params.symbol);

        if (!canonicalSymbol) {
            return res.status(400).json({ success: false, message: 'Valid symbol is required' });
        }

        const { drawings, prefs } = req.body || {};
        const hasDrawings = Array.isArray(drawings);
        const sanitizedPrefs = sanitizePrefs(prefs);

        if (!hasDrawings && !sanitizedPrefs) {
            return res.status(400).json({ success: false, message: 'No drawings or chart preferences provided' });
        }

        if (hasDrawings) {
            const boundedDrawings = drawings
                .filter(d => d && typeof d === 'object' && typeof d.type === 'string')
                .slice(0, 500);

            await db.query(
                `INSERT INTO chart_drawings (admin_id, symbol, drawings)
                 VALUES (?, ?, ?)
                 ON DUPLICATE KEY UPDATE drawings = VALUES(drawings), updated_at = CURRENT_TIMESTAMP`,
                [adminId, canonicalSymbol, JSON.stringify(boundedDrawings)]
            );
        }

        if (sanitizedPrefs && Object.keys(sanitizedPrefs).length > 0) {
            await db.query(
                `INSERT INTO chart_drawings (admin_id, symbol, drawings, settings)
                 VALUES (?, ?, '[]', ?)
                 ON DUPLICATE KEY UPDATE settings = VALUES(settings), updated_at = CURRENT_TIMESTAMP`,
                [adminId, PREFS_SYMBOL_KEY, JSON.stringify(sanitizedPrefs)]
            );
        }

        res.json({
            success: true,
            data: {
                symbol: canonicalSymbol,
                savedAt: new Date().toISOString(),
            },
        });
    } catch (error) {
        console.error('saveChartState error:', error);
        res.status(500).json({ success: false, message: 'Failed to autosave chart state' });
    }
};
