import db from '../config/db.js';
import { fetchBatchPrices, isIndianMarketActiveIST, normalizeSymbol } from '../services/screenerPrice.service.js';

const sectorCache = new Map(); // cleanSym -> { sector, ts }
const SECTOR_CACHE_TTL = 24 * 60 * 60 * 1000;
let multiWatchlistIndexPromise = null;

/**
 * Ensures watchlist_symbols allows the same stock in multiple watchlists for the same user
 * (UNIQUE KEY on (admin_id, symbol, category) instead of blocking duplicate symbol across lists).
 */
export async function ensureMultiWatchlistIndex() {
    if (!multiWatchlistIndexPromise) {
        multiWatchlistIndexPromise = (async () => {
            const [indexes] = await db.query('SHOW INDEX FROM watchlist_symbols');
            const uniqueGroups = new Map();
            for (const row of indexes) {
                if (row.Key_name === 'PRIMARY' || row.Non_unique !== 0) continue;
                if (!uniqueGroups.has(row.Key_name)) uniqueGroups.set(row.Key_name, []);
                uniqueGroups.get(row.Key_name).push(row.Column_name);
            }

            let hasCorrectComposite = false;
            for (const [keyName, cols] of uniqueGroups.entries()) {
                const colSet = new Set(cols);
                if (colSet.has('admin_id') && colSet.has('symbol') && colSet.has('category') && colSet.size === 3) {
                    hasCorrectComposite = true;
                } else if (colSet.has('symbol') && !colSet.has('category')) {
                    // Legacy unique constraint only allowed 1 category per symbol per user — drop it
                    try {
                        await db.query(`ALTER TABLE watchlist_symbols DROP INDEX \`${keyName}\``);
                    } catch (dropErr) {
                        console.warn('Could not drop legacy watchlist index:', keyName, dropErr.message);
                    }
                }
            }

            if (!hasCorrectComposite) {
                await db.query(
                    'ALTER TABLE watchlist_symbols ADD UNIQUE KEY uniq_admin_symbol_category (admin_id, symbol, category)'
                );
            }
        })().catch((err) => {
            multiWatchlistIndexPromise = null;
            console.error('ensureMultiWatchlistIndex error:', err.message);
        });
    }
    return multiWatchlistIndexPromise;
}

const KNOWN_SYMBOL_SECTORS = {
    RELIANCE: 'Energy & Oil', ONGC: 'Energy & Oil', BPCL: 'Energy & Oil', IOC: 'Energy & Oil', NTPC: 'Power & Utilities', POWERGRID: 'Power & Utilities', TATAPOWER: 'Power & Utilities', ADANIPOWER: 'Power & Utilities', COALINDIA: 'Metals & Mining',
    TCS: 'IT & Technology', INFY: 'IT & Technology', WIPRO: 'IT & Technology', HCLTECH: 'IT & Technology', TECHM: 'IT & Technology', LTIM: 'IT & Technology', PERSISTENT: 'IT & Technology', COFORGE: 'IT & Technology', E2E: 'IT & Technology', NETWEB: 'IT & Technology', KPITTECH: 'IT & Technology', TATAELXSI: 'IT & Technology',
    HDFCBANK: 'Banking & Finance', ICICIBANK: 'Banking & Finance', SBIN: 'Banking & Finance', KOTAKBANK: 'Banking & Finance', AXISBANK: 'Banking & Finance', INDUSINDBK: 'Banking & Finance', AUBANK: 'Banking & Finance', BANKBARODA: 'Banking & Finance', PNB: 'Banking & Finance', BAJFINANCE: 'Banking & Finance', BAJAJFINSV: 'Banking & Finance', JIOFIN: 'Banking & Finance', LTF: 'Banking & Finance', GROWW: 'Banking & Finance', TATACAP: 'Banking & Finance', PAYTM: 'Banking & Finance', POONAWALLA: 'Banking & Finance',
    TITAN: 'Jewellery & Consumer', KALYANKJIL: 'Jewellery & Consumer', SKYGOLD: 'Jewellery & Consumer', PNGJL: 'Jewellery & Consumer', PNGSREVA: 'Jewellery & Consumer', PCJEWELLER: 'Jewellery & Consumer', SENCO: 'Jewellery & Consumer', THANGAMAYL: 'Jewellery & Consumer', GOLDIAM: 'Jewellery & Consumer',
    SUNPHARMA: 'Healthcare & Pharma', CIPLA: 'Healthcare & Pharma', DRREDDY: 'Healthcare & Pharma', DIVISLAB: 'Healthcare & Pharma', APOLLOHOSP: 'Healthcare & Pharma', LUPIN: 'Healthcare & Pharma', MAXHEALTH: 'Healthcare & Pharma', CUPID: 'Healthcare & Pharma',
    MARUTI: 'Automobiles', TATAMOTORS: 'Automobiles', 'M&M': 'Automobiles', 'BAJAJ-AUTO': 'Automobiles', EICHERMOT: 'Automobiles', HEROMOTOCO: 'Automobiles', BHARATFORG: 'Automobiles',
    ITC: 'FMCG & Consumer', HINDUNILVR: 'FMCG & Consumer', NESTLEIND: 'FMCG & Consumer', BRITANNIA: 'FMCG & Consumer', TATACONSUM: 'FMCG & Consumer', VARUNBEV: 'FMCG & Consumer', VBL: 'FMCG & Consumer', HONASA: 'FMCG & Consumer', TRENT: 'Retail & Consumer', NYKAA: 'Retail & Consumer', ETERNAL: 'Consumer Tech', ZOMATO: 'Consumer Tech',
    TATASTEEL: 'Metals & Mining', JSWSTEEL: 'Metals & Mining', HINDALCO: 'Metals & Mining', VEDL: 'Metals & Mining', JINDALSTEL: 'Metals & Mining',
    BHARTIARTL: 'Telecom & Media', HFCL: 'Telecom & Infra', STLTECH: 'Telecom & Infra', INDUS: 'Telecom & Infra',
    LT: 'Infra & Capital Goods', HAL: 'Defence & Aerospace', BEL: 'Defence & Aerospace', SOLARINDS: 'Chemicals & Defence', MAZDOCK: 'Defence & Aerospace', AEROFLEX: 'Capital Goods',
};

function inferSectorFromText(text) {
    const t = String(text || '').toLowerCase();
    if (!t) return null;
    if (/jewel|diamond|gold|gems|watch|luxury/.test(t)) return 'Jewellery & Consumer';
    if (/bank|nbfc|financ|capital|invest|brok|amc|insur|credit|fintech|ventures/.test(t)) return 'Banking & Finance';
    if (/software|it |information tech|cloud|cyber|digital|tech|systems|data/.test(t)) return 'IT & Technology';
    if (/pharma|health|hospital|diagnost|biotech|medi|clinic/.test(t)) return 'Healthcare & Pharma';
    if (/auto|motor|vehicle|tyre|ev |tractor/.test(t)) return 'Automobiles';
    if (/steel|metal|mining|alumin|copper|zinc|iron/.test(t)) return 'Metals & Mining';
    if (/oil|gas|petrol|refiner|energy|power|solar|renew/.test(t)) return 'Energy & Power';
    if (/dairy|food|fmcg|beverage|consumer|retail|apparel|fashion|cosmetic/.test(t)) return 'FMCG & Consumer';
    if (/telecom|broadband|fibre|fiber|cable/.test(t)) return 'Telecom & Infra';
    if (/infra|construct|cement|realty|real estate|housing/.test(t)) return 'Infra & Realty';
    if (/chem|fertilizer|agro|paint|polymer/.test(t)) return 'Chemicals & Materials';
    if (/defence|defense|aero|engineer|electric|industrial|machin/.test(t)) return 'Capital Goods';
    return null;
}

async function resolveSymbolSector(cleanSym) {
    const cached = sectorCache.get(cleanSym);
    if (cached && Date.now() - cached.ts < SECTOR_CACHE_TTL) {
        return cached.sector;
    }

    if (KNOWN_SYMBOL_SECTORS[cleanSym]) {
        const s = KNOWN_SYMBOL_SECTORS[cleanSym];
        sectorCache.set(cleanSym, { sector: s, ts: Date.now() });
        return s;
    }

    let resolvedSector = null;
    try {
        const searchRes = await fetch(
            `https://groww.in/v1/api/search/v1/entity?app=false&page=0&q=${encodeURIComponent(cleanSym)}&size=5`,
            {
                headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/122' },
                signal: AbortSignal.timeout(3000),
            }
        );
        if (searchRes.ok) {
            const sJson = await searchRes.json();
            const match = (sJson.content || []).find(r =>
                r.entity_type === 'Stocks' &&
                (String(r.nse_scrip_code || '').toUpperCase() === cleanSym || String(r.bse_scrip_code || '').toUpperCase() === cleanSym)
            ) || (sJson.content || []).find(r => r.entity_type === 'Stocks');

            if (match?.search_id) {
                const detRes = await fetch(
                    `https://groww.in/v1/api/stocks_data/v1/company/search_id/${encodeURIComponent(match.search_id)}?fields=ALL`,
                    {
                        headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/122' },
                        signal: AbortSignal.timeout(3500),
                    }
                );
                if (detRes.ok) {
                    const detail = await detRes.json();
                    const rawSector = detail?.header?.industryName || detail?.details?.sector || detail?.header?.sectorName || '';
                    resolvedSector = inferSectorFromText(rawSector) || (rawSector ? rawSector.trim() : null);
                }
                if (!resolvedSector && match?.title) {
                    resolvedSector = inferSectorFromText(match.title);
                }
            }
        }
    } catch (_) {}

    const finalSector = resolvedSector || inferSectorFromText(cleanSym) || 'General';
    sectorCache.set(cleanSym, { sector: finalSector, ts: Date.now() });
    return finalSector;
}

// Fetch all watchlist symbols for this user
export const getWatchlist = async (req, res) => {
    try {
        const adminId = req.user.id;
        const [rows] = await db.query(
            `SELECT s.* 
             FROM watchlist_symbols s
             INNER JOIN watchlist_categories c ON s.admin_id = c.admin_id AND s.category = c.name
             WHERE s.admin_id = ? 
             ORDER BY s.created_at DESC`,
            [adminId]
        );
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to fetch watchlist' });
    }
};

// Add a symbol to watchlist (allows the same symbol in multiple watchlists)
export const addWatchlistSymbol = async (req, res) => {
    const { symbol, name, category } = req.body;
    if (!symbol) return res.status(400).json({ success: false, message: 'Symbol is required' });

    const cat = category || 'Short';
    const adminId = req.user.id;

    try {
        await ensureMultiWatchlistIndex();
        const [catExists] = await db.query(
            'SELECT id FROM watchlist_categories WHERE name = ? AND admin_id = ?',
            [cat, adminId]
        );
        if (catExists.length === 0) {
            return res.status(400).json({ success: false, message: `Watchlist category '${cat}' does not exist` });
        }

        await db.query(
            `INSERT INTO watchlist_symbols (symbol, name, category, admin_id) VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE name=VALUES(name), created_at=CURRENT_TIMESTAMP`,
            [symbol.toUpperCase(), name || null, cat, adminId]
        );
        res.status(201).json({ success: true, message: 'Symbol added to watchlist' });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to add symbol' });
    }
};

// Add multiple selected symbols into another watchlist without removing from current list
export const bulkAddWatchlistSymbols = async (req, res) => {
    const { items, category } = req.body;
    const adminId = req.user.id;
    if (!category || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, message: 'Category and items are required' });
    }

    try {
        await ensureMultiWatchlistIndex();
        const [catExists] = await db.query(
            'SELECT id FROM watchlist_categories WHERE name = ? AND admin_id = ?',
            [category, adminId]
        );
        if (catExists.length === 0) {
            return res.status(400).json({ success: false, message: `Watchlist category '${category}' does not exist` });
        }

        const sanitized = items
            .map(it => ({
                symbol: String(it?.symbol || '').trim().toUpperCase(),
                name: it?.name || null,
            }))
            .filter(it => Boolean(it.symbol));

        if (sanitized.length === 0) {
            return res.status(400).json({ success: false, message: 'No valid symbols provided' });
        }

        for (const it of sanitized) {
            await db.query(
                `INSERT INTO watchlist_symbols (symbol, name, category, admin_id) VALUES (?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE name=VALUES(name), created_at=CURRENT_TIMESTAMP`,
                [it.symbol, it.name, category, adminId]
            );
        }

        res.status(201).json({
            success: true,
            message: `${sanitized.length} stock${sanitized.length === 1 ? '' : 's'} added to ${category}`,
        });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to add selected stocks' });
    }
};

// Bulk remove selected symbols from current watchlist
export const bulkRemoveWatchlistSymbols = async (req, res) => {
    const { ids } = req.body;
    const adminId = req.user.id;
    const cleanIds = Array.isArray(ids)
        ? ids.map(n => Number(n)).filter(n => Number.isInteger(n) && n > 0)
        : [];
    if (cleanIds.length === 0) {
        return res.status(400).json({ success: false, message: 'Valid symbol IDs required' });
    }

    try {
        const placeholders = cleanIds.map(() => '?').join(',');
        await db.query(
            `DELETE FROM watchlist_symbols WHERE admin_id = ? AND id IN (${placeholders})`,
            [adminId, ...cleanIds]
        );
        res.json({ success: true, message: `Removed ${cleanIds.length} stock${cleanIds.length === 1 ? '' : 's'}` });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to remove selected stocks' });
    }
};

// Remove a symbol from watchlist
export const removeWatchlistSymbol = async (req, res) => {
    const { id } = req.params;
    const adminId = req.user.id;
    try {
        await db.query('DELETE FROM watchlist_symbols WHERE id = ? AND admin_id = ?', [id, adminId]);
        res.json({ success: true, message: 'Symbol removed from watchlist' });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to remove symbol' });
    }
};

// Search stocks using Groww public JSON search with Yahoo Finance fallback
export const searchStocks = async (req, res) => {
    const { q } = req.query;
    if (!q) return res.json({ success: true, data: [] });

    try {
        // Tier 1: Groww Equity Search JSON
        try {
            const growwRes = await fetch(
                `https://groww.in/v1/api/search/v1/entity?app=false&page=0&q=${encodeURIComponent(q)}&size=10`,
                {
                    headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120' },
                    signal: AbortSignal.timeout(4000)
                }
            );
            if (growwRes.ok) {
                const json = await growwRes.json();
                const mapped = (json.content || [])
                    .filter(r => r.entity_type === 'Stocks' && (r.nse_scrip_code || r.bse_scrip_code))
                    .map(r => {
                        const code = r.nse_scrip_code || r.bse_scrip_code;
                        const prefix = r.nse_scrip_code ? 'NSE' : 'BSE';
                        return {
                            name: r.title || r.company_short_name || code,
                            symbol: `${prefix}:${code}`,
                            searchId: r.search_id,
                        };
                    });
                if (mapped.length > 0) {
                    return res.json({ success: true, data: mapped });
                }
            }
        } catch (_) {}

        // Tier 2: Yahoo Finance Search JSON Fallback
        const yRes = await fetch(
            `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0`,
            { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(4000) }
        );
        if (!yRes.ok) throw new Error('Stock search failed');
        const yJson = await yRes.json();
        const mappedYahoo = (yJson.quotes || [])
            .filter(item => item.exchange === 'NSI' || item.exchange === 'BSE' || item.exchange === 'BOM')
            .map(item => {
                const clean = String(item.symbol || '').replace(/\.(NS|BO)$/i, '');
                const prefix = item.exchange === 'NSI' ? 'NSE' : 'BSE';
                return {
                    name: item.shortname || item.longname || clean,
                    symbol: `${prefix}:${clean}`,
                };
            });

        res.json({ success: true, data: mappedYahoo });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to search stocks' });
    }
};

export const getCategories = async (req, res) => {
    try {
        const adminId = req.user.id;
        const [rows] = await db.query(
            'SELECT * FROM watchlist_categories WHERE admin_id = ? ORDER BY created_at ASC',
            [adminId]
        );
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to fetch categories' });
    }
};

export const addCategory = async (req, res) => {
    const { name } = req.body;
    if (!name) return res.status(400).json({ success: false, message: 'Category name is required' });
    const adminId = req.user.id;

    try {
        await db.query(
            'INSERT INTO watchlist_categories (name, admin_id) VALUES (?, ?)',
            [name, adminId]
        );
        res.status(201).json({ success: true, message: 'Category created' });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Failed to create category' });
    }
};

export const removeCategory = async (req, res) => {
    const { id } = req.params;
    const adminId = req.user.id;
    try {
        const [rows] = await db.query(
            'SELECT id, name FROM watchlist_categories WHERE (id = ? OR name = ?) AND admin_id = ?',
            [id, id, adminId]
        );
        if (rows.length > 0) {
            const catName = rows[0].name;
            const catId = rows[0].id;
            await db.query(
                'DELETE FROM watchlist_symbols WHERE category = ? AND admin_id = ?',
                [catName, adminId]
            );
            await db.query('DELETE FROM watchlist_categories WHERE id = ? AND admin_id = ?', [catId, adminId]);
            return res.json({ success: true, message: `Watchlist '${catName}' and its stocks removed successfully` });
        }
        res.status(404).json({ success: false, message: 'Watchlist category not found' });
    } catch (err) {
        console.error('Failed to remove category:', err);
        res.status(500).json({ success: false, message: 'Failed to remove category' });
    }
};

export const getPrices = async (req, res) => {
    const { symbols } = req.query;
    if (!symbols) return res.json({ success: true, data: {} });

    try {
        const symbolArray = symbols.split(',').map(s => s.trim()).filter(Boolean);
        const priceMap = await fetchBatchPrices(symbolArray);
        const maxAge = isIndianMarketActiveIST() ? 45 : 600;
        res.set('Cache-Control', `private, max-age=${maxAge}`);
        res.json({ success: true, data: priceMap });
    } catch (err) {
        console.error('getPrices error:', err.message);
        res.status(500).json({ success: false, message: 'Failed to fetch prices' });
    }
};

// Fetch all ticker symbols for user across all categories (Long, SSF, weekly, etc.)
export const getTickerSymbols = async (req, res) => {
    try {
        let adminId = req.user?.id;
        if (!adminId) {
            const [adminRows] = await db.query("SELECT id FROM admins WHERE role = 'admin' ORDER BY id ASC LIMIT 1");
            adminId = adminRows.length > 0 ? adminRows[0].id : 13;
        }

        const [rows] = await db.query(
            `SELECT s.symbol, s.name, s.category 
             FROM watchlist_symbols s
             INNER JOIN watchlist_categories c ON s.admin_id = c.admin_id AND s.category = c.name
             WHERE s.admin_id = ? 
             ORDER BY s.category ASC, s.created_at DESC`,
            [adminId]
        );
        res.json({ success: true, data: rows });
    } catch (err) {
        console.error('getTickerSymbols error:', err);
        res.status(500).json({ success: false, message: 'Failed to fetch ticker symbols' });
    }
};

export const getWatchlistSectors = async (req, res) => {
    const { symbols } = req.query;
    if (!symbols) return res.json({ success: true, data: {} });

    try {
        const rawList = String(symbols).split(',').map(s => s.trim()).filter(Boolean).slice(0, 80);
        const sectorMap = {};
        const uniqueClean = new Map();

        for (const rawSym of rawList) {
            const clean = normalizeSymbol(rawSym);
            if (!clean) continue;
            if (!uniqueClean.has(clean)) uniqueClean.set(clean, []);
            uniqueClean.get(clean).push(rawSym);
        }

        const cleanKeys = Array.from(uniqueClean.keys());
        await Promise.all(
            cleanKeys.map(async (clean) => {
                const sec = await resolveSymbolSector(clean);
                sectorMap[clean] = sec;
                for (const rawSym of uniqueClean.get(clean)) {
                    sectorMap[rawSym] = sec;
                }
            })
        );

        res.set('Cache-Control', 'private, max-age=3600');
        res.json({ success: true, data: sectorMap });
    } catch (err) {
        console.error('getWatchlistSectors error:', err.message);
        res.status(500).json({ success: false, message: 'Failed to resolve sectors' });
    }
};

