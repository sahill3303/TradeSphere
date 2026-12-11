import db from '../config/db.js';

// Keep Dashboard trading analytics strictly scoped to active trading modes
// (Swing / Intraday / MTF), excluding Long-Term Portfolio holdings shown in /portfolio.
const ACTIVE_TRADE_FILTER = `COALESCE(UPPER(REPLACE(REPLACE(mode, '_', ''), ' ', '')), '') NOT IN ('LONGTERM', 'INVESTMENT')`;
const PORTFOLIO_TRADE_FILTER = `(COALESCE(UPPER(REPLACE(REPLACE(mode, '_', ''), ' ', '')), '') IN ('LONGTERM', 'INVESTMENT') OR COALESCE(UPPER(REPLACE(REPLACE(trade_type, '_', ''), ' ', '')), '') IN ('LONGTERM', 'INVESTMENT'))`;

export const getDashboardSummary = async (req, res) => {
    try {

        const adminId = req.user.id;

        // CLIENT COUNTS
        const [[{ totalClients }]] = await db.query(
            `SELECT COUNT(*) AS totalClients 
             FROM clients 
             WHERE is_deleted = FALSE AND admin_id = ?`,
            [adminId]
        );

        const [[{ activeClients }]] = await db.query(
            `SELECT COUNT(*) AS activeClients 
             FROM clients 
             WHERE status = 'ACTIVE'
             AND is_deleted = FALSE AND admin_id = ?`,
            [adminId]
        );

        // TOTAL CLIENT CAPITAL (THIS IS WHAT YOU WANT)
        const [[{ totalCapital }]] = await db.query(
            `SELECT COALESCE(SUM(capital_invested), 0) AS totalCapital
             FROM clients
             WHERE status = 'ACTIVE'
             AND is_deleted = FALSE AND admin_id = ?`,
            [adminId]
        );

        // TOTAL TRADE COUNT (ALL — Open + Closed, excluding Long-Term Portfolio)
        const [[{ allTrades }]] = await db.query(
            `SELECT COUNT(*) AS allTrades FROM trades WHERE is_deleted = FALSE AND admin_id = ? AND ${ACTIVE_TRADE_FILTER}`,
            [adminId]
        );

        // TOTAL JOURNAL/NOTE COUNT
        const [[{ totalNotes }]] = await db.query(
            `SELECT COUNT(*) AS totalNotes FROM reference_notes WHERE admin_id = ?`,
            [adminId]
        );

        // TOTAL WATCHLIST SYMBOL COUNT
        const [[{ totalWatchlist }]] = await db.query(
            `SELECT COUNT(*) AS totalWatchlist FROM watchlist_symbols WHERE admin_id = ?`,
            [adminId]
        );

        // TRADE STATS (ONLY CLOSED — for profitability ratios, excluding Long-Term Portfolio)
        const [[stats]] = await db.query(
            `SELECT 
                COUNT(*) AS closedTrades,
                COALESCE(SUM(total_pnl), 0) AS totalPnl,
                SUM(CASE WHEN total_pnl > 0 THEN 1 ELSE 0 END) AS wins,
                SUM(CASE WHEN total_pnl < 0 THEN 1 ELSE 0 END) AS losses,
                COALESCE(AVG(CASE WHEN total_pnl > 0 THEN total_pnl END), 0) AS avgWin,
                COALESCE(AVG(CASE WHEN total_pnl < 0 THEN total_pnl END), 0) AS avgLoss,
                COALESCE(SUM(CASE WHEN total_pnl > 0 THEN total_pnl ELSE 0 END), 0) AS totalGrossWin,
                COALESCE(ABS(SUM(CASE WHEN total_pnl < 0 THEN total_pnl ELSE 0 END)), 0) AS totalGrossLoss
             FROM trades
             WHERE status = 'CLOSED'
             AND is_deleted = FALSE AND admin_id = ? AND ${ACTIVE_TRADE_FILTER}`,
            [adminId]
        );

        // LONG-TERM PORTFOLIO SUMMARY (Open Holdings & Invested Capital shown in /portfolio)
        const [[portfolioStats]] = await db.query(
            `SELECT
                COUNT(CASE WHEN status = 'OPEN' THEN 1 END) AS portfolioHoldings,
                COUNT(*) AS totalPortfolioPositions,
                COALESCE(SUM(CASE WHEN status = 'OPEN' THEN COALESCE(entry_price, 0) * COALESCE(quantity, 0) ELSE 0 END), 0) AS portfolioInvested
             FROM trades
             WHERE is_deleted = FALSE AND admin_id = ? AND ${PORTFOLIO_TRADE_FILTER}`,
            [adminId]
        );

        const totalTrades = allTrades || 0;
        const portfolioHoldings = parseInt(portfolioStats?.portfolioHoldings, 10) || 0;
        const totalPortfolioPositions = parseInt(portfolioStats?.totalPortfolioPositions, 10) || 0;
        const portfolioInvested = Number(portfolioStats?.portfolioInvested || 0);
        const closedTrades = parseInt(stats.closedTrades, 10) || 0;
        const totalPnl = Number(stats.totalPnl) || 0;
        const wins = parseInt(stats.wins, 10) || 0;
        const losses = parseInt(stats.losses, 10) || 0;
        const avgWin = Number(Number(stats.avgWin || 0).toFixed(2));
        const avgLoss = Number(Number(stats.avgLoss || 0).toFixed(2));
        const totalGrossWin = Number(stats.totalGrossWin || 0);
        const totalGrossLoss = Number(stats.totalGrossLoss || 0);
        const profitFactor = totalGrossLoss > 0 ? Number((totalGrossWin / totalGrossLoss).toFixed(2)) : totalGrossWin > 0 ? Infinity : 0;

        const winRate =
            closedTrades > 0
                ? Number(((wins / closedTrades) * 100).toFixed(2))
                : 0;

        res.json({
            totalClients,
            activeClients,
            totalCapital,
            totalTrades,
            portfolioHoldings,
            totalPortfolioPositions,
            portfolioInvested,
            totalPnl,
            wins,
            losses,
            winRate,
            avgWin,
            avgLoss,
            profitFactor,
            totalNotes: totalNotes || 0,
            totalWatchlist: totalWatchlist || 0
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Dashboard summary error',
            error: error.message
        });
    }
};

export const getMonthlyPerformance = async (req, res) => {
    try {
        const adminId = req.user.id;
        const requestedYear = req.query.year ? String(req.query.year).trim() : null;

        const params = [adminId];
        const yearCondition = requestedYear && /^\d{4}$/.test(requestedYear)
            ? `AND YEAR(COALESCE(trade_date, created_at)) = ?`
            : '';
        if (yearCondition) params.push(Number(requestedYear));

        const [rows] = await db.query(`
            SELECT
                DATE_FORMAT(COALESCE(trade_date, created_at), '%Y-%m') AS month_key,
                DATE_FORMAT(COALESCE(trade_date, created_at), '%b') AS month,
                stock_name,
                trade_type,
                entry_price,
                quantity,
                leverage,
                total_pnl
            FROM trades
            WHERE status = 'CLOSED'
              AND is_deleted = FALSE
              AND admin_id = ?
              AND entry_price > 0
              AND quantity > 0
              AND ${ACTIVE_TRADE_FILTER}
              ${yearCondition}
        `, params);

        const monthMap = {};
        for (const row of rows) {
            if (!row.month_key) continue;

            const entryPrice = Number(row.entry_price) || 0;
            const quantity = Number(row.quantity) || 0;
            const lev = Number(row.leverage) || 1;
            const totalPnl = Number(row.total_pnl) || 0;
            const invested = lev > 0 ? (entryPrice * quantity) / lev : entryPrice * quantity;
            if (invested <= 0) continue;

            if (!monthMap[row.month_key]) {
                monthMap[row.month_key] = {
                    month: row.month,
                    profit: 0,
                    loss: 0,
                    netPnl: 0,
                    totalInvested: 0,
                    tradeCount: 0,
                    stocks: {} // Aggregate pnl & invested per stock for capital-weighted return
                };
            }

            const m = monthMap[row.month_key];
            m.profit += totalPnl > 0 ? totalPnl : 0;
            m.loss += totalPnl < 0 ? totalPnl : 0;
            m.netPnl += totalPnl;
            m.totalInvested += invested;
            m.tradeCount += 1;

            if (!m.stocks[row.stock_name]) {
                m.stocks[row.stock_name] = { pnl: 0, invested: 0 };
            }
            m.stocks[row.stock_name].pnl += totalPnl;
            m.stocks[row.stock_name].invested += invested;
        }

        const formatted = Object.keys(monthMap).sort().map(mKey => {
            const m = monthMap[mKey];
            const monthReturnPct = m.totalInvested > 0
                ? Number(((m.netPnl / m.totalInvested) * 100).toFixed(2))
                : 0;

            const stocks = Object.keys(m.stocks).map(stk => {
                const s = m.stocks[stk];
                const stockReturnPct = s.invested > 0
                    ? Number(((s.pnl / s.invested) * 100).toFixed(2))
                    : 0;
                return {
                    stock_name: stk,
                    returnPercentage: stockReturnPct
                };
            }).sort((a, b) => b.returnPercentage - a.returnPercentage);

            return {
                monthKey: mKey,
                month: m.month,
                profit: Number(m.profit.toFixed(2)),
                loss: Number(m.loss.toFixed(2)),
                returnPercentage: monthReturnPct,
                averageCapital: m.tradeCount > 0 ? Number((m.totalInvested / m.tradeCount).toFixed(2)) : 0,
                stocks
            };
        });

        res.json(formatted);

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Monthly performance error',
            error: error.message
        });
    }
};

export const getWinLossDistribution = async (req, res) => {
    try {
        const adminId = req.user.id;
        const [[stats]] = await db.query(`
            SELECT
                SUM(CASE WHEN total_pnl > 0 THEN 1 ELSE 0 END) AS wins,
                SUM(CASE WHEN total_pnl < 0 THEN 1 ELSE 0 END) AS losses,
                SUM(CASE WHEN total_pnl = 0 THEN 1 ELSE 0 END) AS breakeven
            FROM trades
            WHERE status = 'CLOSED'
            AND is_deleted = FALSE AND admin_id = ? AND ${ACTIVE_TRADE_FILTER}
        `, [adminId]);

        res.json(stats);

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Win/Loss distribution error',
            error: error.message
        });
    }
};

export const getRecentTrades = async (req, res) => {
    try {
        const adminId = req.user.id;
        const [rows] = await db.query(`
            SELECT
                trade_id,
                stock_name,
                trade_type,
                total_pnl,
                status,
                COALESCE(trade_date, created_at) AS trade_date,
                exit_date,
                created_at
            FROM trades
            WHERE is_deleted = FALSE
              AND admin_id = ?
              AND ${ACTIVE_TRADE_FILTER}
            ORDER BY COALESCE(exit_date, trade_date, created_at) DESC, created_at DESC, trade_id DESC
            LIMIT 5
        `, [adminId]);

        res.json(rows);

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: 'Recent trades error',
            error: error.message
        });
    }
};