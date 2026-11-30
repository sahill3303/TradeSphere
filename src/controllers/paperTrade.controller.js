import db from '../config/db.js';

// Helper to ensure paper account exists for admin
const ensureAccount = async (adminId) => {
    const [[acc]] = await db.query(`SELECT * FROM paper_accounts WHERE admin_id = ?`, [adminId]);
    if (!acc) {
        const initialCapital = 1000000.00;
        await db.query(
            `INSERT INTO paper_accounts (admin_id, virtual_balance, total_added_capital) VALUES (?, ?, ?)`,
            [adminId, initialCapital, initialCapital]
        );
        return { admin_id: adminId, virtual_balance: initialCapital, total_added_capital: initialCapital };
    }
    return acc;
};

// 🔹 GET ACCOUNT SUMMARY & METRICS
export const getAccountSummary = async (req, res) => {
    try {
        const adminId = req.user.id;
        const account = await ensureAccount(adminId);

        // Compute invested capital, total position exposure, and broker funding in OPEN trades
        const [[openSummary]] = await db.query(
            `SELECT 
                COUNT(*) as count, 
                IFNULL(SUM(IFNULL(margin_used, entry_price * quantity)), 0) as invested,
                IFNULL(SUM(entry_price * quantity), 0) as total_exposure,
                IFNULL(SUM(IFNULL(broker_funding, 0)), 0) as total_broker_funding
             FROM paper_trades WHERE admin_id = ? AND status = 'OPEN'`,
            [adminId]
        );

        // Compute realized PnL in CLOSED trades
        const [[closedSummary]] = await db.query(
            `SELECT IFNULL(SUM(realized_pnl), 0) as totalRealizedPnl, COUNT(*) as count 
             FROM paper_trades WHERE admin_id = ? AND status = 'CLOSED'`,
            [adminId]
        );

        res.json({
            success: true,
            data: {
                available_cash: Number(account.virtual_balance),
                total_added_capital: Number(account.total_added_capital),
                invested_capital: Number(openSummary.invested),
                total_exposure: Number(openSummary.total_exposure),
                total_broker_funding: Number(openSummary.total_broker_funding),
                open_trades_count: Number(openSummary.count),
                closed_trades_count: Number(closedSummary.count),
                realized_pnl: Number(closedSummary.totalRealizedPnl),
                total_portfolio_value: Number(account.virtual_balance) + Number(openSummary.invested)
            }
        });
    } catch (error) {
        console.error('getAccountSummary error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch paper account summary', error: error.message });
    }
};

// 🔹 ADD OR RESET FUNDS
export const addFunds = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { amount, action } = req.body; // action: 'ADD' | 'RESET'
        const amt = Number(amount);

        if (isNaN(amt) || amt <= 0) {
            return res.status(400).json({ success: false, message: 'Invalid amount entered' });
        }

        const account = await ensureAccount(adminId);

        if (action === 'RESET') {
            await db.query(
                `UPDATE paper_accounts SET virtual_balance = ?, total_added_capital = ? WHERE admin_id = ?`,
                [amt, amt, adminId]
            );
            return res.json({ success: true, message: `Account balance reset to ₹${amt.toLocaleString('en-IN')}` });
        } else {
            const newBalance = Number(account.virtual_balance) + amt;
            const newTotal = Number(account.total_added_capital) + amt;
            await db.query(
                `UPDATE paper_accounts SET virtual_balance = ?, total_added_capital = ? WHERE admin_id = ?`,
                [newBalance, newTotal, adminId]
            );
            return res.json({ success: true, message: `Added ₹${amt.toLocaleString('en-IN')} to simulated balance` });
        }
    } catch (error) {
        console.error('addFunds error:', error);
        res.status(500).json({ success: false, message: 'Failed to manage funds', error: error.message });
    }
};

// 🔹 GET ALL PAPER TRADES
export const getPaperTrades = async (req, res) => {
    try {
        const adminId = req.user.id;
        const [trades] = await db.query(
            `SELECT * FROM paper_trades WHERE admin_id = ? ORDER BY trade_id DESC`,
            [adminId]
        );
        res.json({ success: true, data: trades });
    } catch (error) {
        console.error('getPaperTrades error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch paper trades', error: error.message });
    }
};

// 🔹 OPEN PAPER TRADE (BUY & INTRADAY SHORT SELL)
export const openPaperTrade = async (req, res) => {
    try {
        const adminId = req.user.id;
        const {
            stock_name,
            holding_type, // 'TRADING' or 'INVESTMENT'
            trade_type = 'SWING', // 'INTRADAY', 'SWING', 'MTF', 'LONG TERM'
            trade_mode = 'BUY', // 'BUY' | 'SELL'
            mode,
            leverage = 1,
            entry_price,
            quantity,
            target,
            stop_loss,
            strategy,
            conviction_level,
            notes,
            trade_date
        } = req.body;

        if (!stock_name || !entry_price || !quantity) {
            return res.status(400).json({ success: false, message: 'Stock Symbol, Entry Price, and Quantity are required' });
        }

        const price = Number(entry_price);
        const qty = Number(quantity);
        if (price <= 0 || qty <= 0) {
            return res.status(400).json({ success: false, message: 'Entry Price and Quantity must be greater than zero' });
        }

        // Standardize Trade Type & Holding Type
        const cleanTradeType = ['INTRADAY', 'SWING', 'MTF', 'LONG TERM'].includes(trade_type) ? trade_type : 'SWING';
        const finalHoldingType = cleanTradeType === 'LONG TERM' ? 'INVESTMENT' : (holding_type || 'TRADING');

        // Trade Mode: 'BUY' (Long) vs 'SELL' (Short Sell)
        // Rule: Selling without buying (Short Selling) is ONLY permitted in INTRADAY
        const cleanTradeMode = (mode || trade_mode || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
        if (cleanTradeMode === 'SELL' && cleanTradeType !== 'INTRADAY') {
            return res.status(400).json({
                success: false,
                message: 'Short Selling (SELL without owning shares) is only supported in INTRADAY (MIS) trading. Cash Delivery (SWING), MTF, and LONG TERM only permit BUY positions.'
            });
        }

        // Leverage handling:
        // SWING and LONG TERM are cash delivery (1x)
        // INTRADAY can have up to 5x (or user chosen >= 1)
        // MTF can have up to 4x (or user chosen >= 1)
        let lev = 1;
        if (cleanTradeType === 'INTRADAY' || cleanTradeType === 'MTF') {
            lev = Math.max(1, Number(leverage) || 1);
        }

        const totalCost = Number((price * qty).toFixed(2)); // Total Position Exposure
        const marginUsed = Number((totalCost / lev).toFixed(2)); // Capital required from user's wallet
        const brokerFunding = Number((totalCost - marginUsed).toFixed(2)); // Capital funded by broker

        const account = await ensureAccount(adminId);

        if (Number(account.virtual_balance) < marginUsed) {
            return res.status(400).json({
                success: false,
                message: `Insufficient virtual cash margin (Available: ₹${Number(account.virtual_balance).toLocaleString('en-IN')}, Required Margin: ₹${marginUsed.toLocaleString('en-IN')} for ${cleanTradeType} ${lev}x). Please add funds or reduce quantity.`
            });
        }

        // Deduct only margin_used from virtual cash
        const newBalance = Number((Number(account.virtual_balance) - marginUsed).toFixed(2));
        await db.query(`UPDATE paper_accounts SET virtual_balance = ? WHERE admin_id = ?`, [newBalance, adminId]);

        // Insert trade
        const [result] = await db.query(
            `INSERT INTO paper_trades (
                admin_id, stock_name, holding_type, trade_type, trade_mode, leverage,
                margin_used, broker_funding, entry_price, quantity,
                target, stop_loss, strategy, conviction_level, notes,
                trade_date, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')`,
            [
                adminId,
                stock_name.trim().toUpperCase(),
                finalHoldingType,
                cleanTradeType,
                cleanTradeMode,
                lev,
                marginUsed,
                brokerFunding,
                price,
                qty,
                target ? Number(target) : null,
                stop_loss ? Number(stop_loss) : null,
                strategy || null,
                conviction_level || null,
                notes || null,
                trade_date || new Date().toISOString().split('T')[0]
            ]
        );

        res.status(201).json({
            success: true,
            message: `${cleanTradeType} ${cleanTradeMode === 'SELL' ? 'SHORT SELL' : 'BUY'} position opened with ${lev}x leverage (Margin Invested: ₹${marginUsed.toLocaleString('en-IN')}, Broker Funded: ₹${brokerFunding.toLocaleString('en-IN')})`,
            trade_id: result.insertId,
            trade_mode: cleanTradeMode,
            margin_used: marginUsed,
            broker_funding: brokerFunding,
            total_cost: totalCost,
            adjusted_price: Number((price / lev).toFixed(2))
        });
    } catch (error) {
        console.error('openPaperTrade error:', error);
        res.status(500).json({ success: false, message: 'Failed to place paper trade', error: error.message });
    }
};

// 🔹 EXIT PAPER TRADE
export const exitPaperTrade = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { id } = req.params;
        const { exit_price, exit_date, exit_reason } = req.body;

        if (!exit_price) {
            return res.status(400).json({ success: false, message: 'Exit price is required' });
        }
        const exitP = Number(exit_price);
        if (exitP <= 0) {
            return res.status(400).json({ success: false, message: 'Invalid exit price' });
        }

        // Check if trade exists and is OPEN
        const [[trade]] = await db.query(
            `SELECT * FROM paper_trades WHERE trade_id = ? AND admin_id = ?`,
            [id, adminId]
        );

        if (!trade) {
            return res.status(404).json({ success: false, message: 'Paper trade not found' });
        }
        if (trade.status !== 'OPEN') {
            return res.status(400).json({ success: false, message: 'Trade is already closed' });
        }

        const price = Number(trade.entry_price);
        const qty = Number(trade.quantity);
        const marginUsed = trade.margin_used !== null ? Number(trade.margin_used) : Number((price * qty).toFixed(2));
        
        // P&L calculation:
        // BUY: (Exit Price - Entry Price) * Quantity
        // SELL (Short): (Entry Price - Exit Price) * Quantity
        const isShortSell = trade.trade_mode === 'SELL';
        const realizedPnl = isShortSell
            ? Number(((price - exitP) * qty).toFixed(2))
            : Number(((exitP - price) * qty).toFixed(2));

        // In leveraged trading, the broker loan is settled and the trader receives:
        // Cash Returned = Margin Used + Realized P&L (floored at 0 if loss wiped out margin)
        const returnedCash = Math.max(0, Number((marginUsed + realizedPnl).toFixed(2)));

        // Add funds back to account
        const account = await ensureAccount(adminId);
        const updatedBalance = Number((Number(account.virtual_balance) + returnedCash).toFixed(2));
        await db.query(`UPDATE paper_accounts SET virtual_balance = ? WHERE admin_id = ?`, [updatedBalance, adminId]);

        // Mark trade closed
        const closeDate = exit_date || new Date().toISOString().split('T')[0];
        await db.query(
            `UPDATE paper_trades SET 
                status = 'CLOSED', 
                exit_price = ?, 
                exit_date = ?, 
                exit_reason = ?, 
                realized_pnl = ?, 
                closed_at = NOW() 
             WHERE trade_id = ? AND admin_id = ?`,
            [exitP, closeDate, exit_reason || 'Manual Exit', realizedPnl, id, adminId]
        );

        res.json({
            success: true,
            message: `Trade closed. Realized P&L: ₹${realizedPnl.toLocaleString('en-IN')}`,
            realized_pnl: realizedPnl,
            returned_cash: returnedCash
        });
    } catch (error) {
        console.error('exitPaperTrade error:', error);
        res.status(500).json({ success: false, message: 'Failed to exit trade', error: error.message });
    }
};

// 🔹 DELETE PAPER TRADE
export const deletePaperTrade = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { id } = req.params;

        const [[trade]] = await db.query(
            `SELECT * FROM paper_trades WHERE trade_id = ? AND admin_id = ?`,
            [id, adminId]
        );

        if (!trade) {
            return res.status(404).json({ success: false, message: 'Trade not found' });
        }

        // If trade was open, restore the initial margin investment
        if (trade.status === 'OPEN') {
            const marginUsed = trade.margin_used !== null ? Number(trade.margin_used) : Number((Number(trade.entry_price) * Number(trade.quantity)).toFixed(2));
            const account = await ensureAccount(adminId);
            const updatedBalance = Number((Number(account.virtual_balance) + marginUsed).toFixed(2));
            await db.query(`UPDATE paper_accounts SET virtual_balance = ? WHERE admin_id = ?`, [updatedBalance, adminId]);
        }

        await db.query(`DELETE FROM paper_trades WHERE trade_id = ? AND admin_id = ?`, [id, adminId]);

        res.json({ success: true, message: 'Trade deleted successfully' });
    } catch (error) {
        console.error('deletePaperTrade error:', error);
        res.status(500).json({ success: false, message: 'Failed to delete trade', error: error.message });
    }
};

// 🔹 UPDATE HOLDING TYPE (TRADING <-> INVESTMENT)
export const updatePaperTradeCategory = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { id } = req.params;
        const { holding_type, trade_type } = req.body;

        const [[trade]] = await db.query(
            `SELECT * FROM paper_trades WHERE trade_id = ? AND admin_id = ?`,
            [id, adminId]
        );

        if (!trade) {
            return res.status(404).json({ success: false, message: 'Trade not found' });
        }

        if (trade.trade_mode === 'SELL') {
            return res.status(400).json({
                success: false,
                message: 'Short Selling (SELL) positions cannot be converted to Long-Term Investment or Swing Delivery. Intraday short positions must be squared off before market close.'
            });
        }

        const newHoldingType = holding_type || (trade.holding_type === 'INVESTMENT' ? 'TRADING' : 'INVESTMENT');
        let newTradeType = trade_type || (newHoldingType === 'INVESTMENT' ? 'LONG TERM' : 'SWING');
        let newLeverage = trade.leverage;
        let newMarginUsed = trade.margin_used;
        let newBrokerFunding = trade.broker_funding;

        // If converting to Long-Term delivery or Swing, leverage becomes 1.00
        if (newHoldingType === 'INVESTMENT' || newTradeType === 'LONG TERM' || newTradeType === 'SWING') {
            const totalPositionCost = Number((Number(trade.entry_price) * Number(trade.quantity)).toFixed(2));
            const currentMargin = trade.margin_used !== null ? Number(trade.margin_used) : totalPositionCost;
            const fundingToClear = Number((totalPositionCost - currentMargin).toFixed(2));

            if (fundingToClear > 0) {
                const account = await ensureAccount(adminId);
                if (Number(account.virtual_balance) < fundingToClear) {
                    return res.status(400).json({
                        success: false,
                        message: `Cannot convert to Cash Delivery: additional capital of ₹${fundingToClear.toLocaleString('en-IN')} required to clear broker leverage funding.`
                    });
                }
                // Deduct remaining funding to convert to 100% cash delivery
                const newBalance = Number((Number(account.virtual_balance) - fundingToClear).toFixed(2));
                await db.query(`UPDATE paper_accounts SET virtual_balance = ? WHERE admin_id = ?`, [newBalance, adminId]);
            }

            newLeverage = 1.00;
            newMarginUsed = totalPositionCost;
            newBrokerFunding = 0.00;
        }

        await db.query(
            `UPDATE paper_trades SET holding_type = ?, trade_type = ?, leverage = ?, margin_used = ?, broker_funding = ? WHERE trade_id = ? AND admin_id = ?`,
            [newHoldingType, newTradeType, newLeverage, newMarginUsed, newBrokerFunding, id, adminId]
        );

        res.json({
            success: true,
            message: `Position switched to ${newHoldingType === 'INVESTMENT' ? 'Long-Term Investment' : `${newTradeType} Trading`}`
        });
    } catch (error) {
        console.error('updatePaperTradeCategory error:', error);
        res.status(500).json({ success: false, message: 'Failed to update category', error: error.message });
    }
};

