import db from '../config/db.js';

// Helper to ensure paper account exists for admin (starts at ₹0 until user deposits virtual funds)
const ensureAccount = async (adminId) => {
    const [[acc]] = await db.query(`SELECT * FROM paper_accounts WHERE admin_id = ?`, [adminId]);
    if (!acc) {
        const initialCapital = 0.00;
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

// 🔹 ADD, WITHDRAW OR RESET FUNDS
export const addFunds = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { amount, action } = req.body; // action: 'ADD' | 'WITHDRAW' | 'RESET'
        const amt = Number(amount);

        if (isNaN(amt) || (action === 'RESET' ? amt < 0 : amt <= 0)) {
            return res.status(400).json({ success: false, message: 'Please enter a valid amount' });
        }

        const account = await ensureAccount(adminId);

        if (action === 'RESET') {
            await db.query(
                `UPDATE paper_accounts SET virtual_balance = ?, total_added_capital = ? WHERE admin_id = ?`,
                [amt, amt, adminId]
            );
            return res.json({ success: true, message: `Wallet reset to ₹${amt.toLocaleString('en-IN')}` });
        } else if (action === 'WITHDRAW') {
            const currentBal = Number(account.virtual_balance);
            if (amt > currentBal) {
                return res.status(400).json({
                    success: false,
                    message: `Cannot withdraw ₹${amt.toLocaleString('en-IN')} — only ₹${currentBal.toLocaleString('en-IN')} available.`
                });
            }
            const newBalance = currentBal - amt;
            const newTotal = Math.max(0, Number(account.total_added_capital) - amt);
            await db.query(
                `UPDATE paper_accounts SET virtual_balance = ?, total_added_capital = ? WHERE admin_id = ?`,
                [newBalance, newTotal, adminId]
            );
            return res.json({ success: true, message: `Withdrew ₹${amt.toLocaleString('en-IN')} from virtual wallet` });
        } else {
            const newBalance = Number(account.virtual_balance) + amt;
            const newTotal = Number(account.total_added_capital) + amt;
            await db.query(
                `UPDATE paper_accounts SET virtual_balance = ?, total_added_capital = ? WHERE admin_id = ?`,
                [newBalance, newTotal, adminId]
            );
            return res.json({ success: true, message: `Added ₹${amt.toLocaleString('en-IN')} to virtual wallet` });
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

        const tradeId = result.insertId;

        // Record initial execution transaction
        try {
            await db.query(
                `INSERT INTO paper_trade_transactions (
                    trade_id, admin_id, type, quantity, price, transaction_date, notes
                ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    tradeId,
                    adminId,
                    cleanTradeMode === 'SELL' ? 'INITIAL_SHORT' : 'INITIAL_BUY',
                    qty,
                    price,
                    trade_date || new Date().toISOString().split('T')[0],
                    notes || 'Initial Position Execution'
                ]
            );
        } catch (trxErr) {
            console.error('Failed to record initial paper transaction:', trxErr);
        }

        res.status(201).json({
            success: true,
            message: `${cleanTradeType} ${cleanTradeMode === 'SELL' ? 'SHORT SELL' : 'BUY'} position opened with ${lev}x leverage (Margin Invested: ₹${marginUsed.toLocaleString('en-IN')}, Broker Funded: ₹${brokerFunding.toLocaleString('en-IN')})`,
            trade_id: tradeId,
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

// 🔹 EXIT PAPER TRADE (FULL OR PARTIAL BOOKING)
export const exitPaperTrade = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { id } = req.params;
        const { exit_price, exit_date, exit_reason, quantity: exitQuantity } = req.body;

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
        const currentQty = Number(trade.quantity);
        const finalExitQty = exitQuantity ? Number(exitQuantity) : currentQty;

        if (isNaN(finalExitQty) || finalExitQty <= 0 || finalExitQty > currentQty) {
            return res.status(400).json({ success: false, message: `Exit quantity must be between 1 and ${currentQty}` });
        }

        const isShortSell = trade.trade_mode === 'SELL';
        const isPartial = finalExitQty < currentQty;
        const closeDate = exit_date || new Date().toISOString().split('T')[0];

        // Realized P&L on the exited portion
        const realizedPnl = isShortSell
            ? Number(((price - exitP) * finalExitQty).toFixed(2))
            : Number(((exitP - price) * finalExitQty).toFixed(2));

        // Margin and funding proportions
        const totalMarginUsed = trade.margin_used !== null ? Number(trade.margin_used) : Number(((price * currentQty) / (trade.leverage || 1)).toFixed(2));
        const totalBrokerFund = trade.broker_funding !== null ? Number(trade.broker_funding) : Math.max(0, (price * currentQty) - totalMarginUsed);

        const marginFreed = Number(((totalMarginUsed / currentQty) * finalExitQty).toFixed(2));
        const brokerFreed = Number(((totalBrokerFund / currentQty) * finalExitQty).toFixed(2));

        // Cash Returned to virtual account = marginFreed + realizedPnl
        const returnedCash = Math.max(0, Number((marginFreed + realizedPnl).toFixed(2)));

        // Add funds back to account
        const account = await ensureAccount(adminId);
        const updatedBalance = Number((Number(account.virtual_balance) + returnedCash).toFixed(2));
        await db.query(`UPDATE paper_accounts SET virtual_balance = ? WHERE admin_id = ?`, [updatedBalance, adminId]);

        if (isPartial) {
            const remainingQty = currentQty - finalExitQty;
            const remainingMargin = Math.max(0, Number((totalMarginUsed - marginFreed).toFixed(2)));
            const remainingBroker = Math.max(0, Number((totalBrokerFund - brokerFreed).toFixed(2)));

            // Keep trade OPEN with updated quantity and margin
            await db.query(
                `UPDATE paper_trades SET 
                    quantity = ?, 
                    margin_used = ?, 
                    broker_funding = ? 
                 WHERE trade_id = ? AND admin_id = ?`,
                [remainingQty, remainingMargin, remainingBroker, id, adminId]
            );

            // Record transaction in paper_trade_transactions
            await db.query(
                `INSERT INTO paper_trade_transactions (
                    trade_id, admin_id, type, quantity, price, pnl, transaction_date, notes
                ) VALUES (?, ?, 'PARTIAL_EXIT', ?, ?, ?, ?, ?)`,
                [id, adminId, finalExitQty, exitP, realizedPnl, closeDate, exit_reason || 'Partial Profit Booking']
            );

            return res.json({
                success: true,
                is_partial: true,
                message: `Booked ${finalExitQty} shares. ${remainingQty} shares remaining in position. Realized P&L: ₹${realizedPnl.toLocaleString('en-IN')}`,
                realized_pnl: realizedPnl,
                returned_cash: returnedCash,
                remaining_quantity: remainingQty
            });
        } else {
            // Full exit: mark trade CLOSED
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

            // Record transaction in paper_trade_transactions
            await db.query(
                `INSERT INTO paper_trade_transactions (
                    trade_id, admin_id, type, quantity, price, pnl, transaction_date, notes
                ) VALUES (?, ?, 'FULL_EXIT', ?, ?, ?, ?, ?)`,
                [id, adminId, finalExitQty, exitP, realizedPnl, closeDate, exit_reason || 'Full Exit']
            );

            return res.json({
                success: true,
                is_partial: false,
                message: `Trade closed. Realized P&L: ₹${realizedPnl.toLocaleString('en-IN')}`,
                realized_pnl: realizedPnl,
                returned_cash: returnedCash
            });
        }
    } catch (error) {
        console.error('exitPaperTrade error:', error);
        res.status(500).json({ success: false, message: 'Failed to exit trade', error: error.message });
    }
};

// 🔹 ADD QUANTITY TO OPEN PAPER TRADE (PARTIAL BUYING / PYRAMIDING)
export const addPaperTradeQuantity = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { id } = req.params;
        const { quantity, price, trade_date, notes } = req.body;

        const addQty = Number(quantity);
        const addPrice = Number(price);
        if (!addQty || isNaN(addQty) || addQty <= 0) {
            return res.status(400).json({ success: false, message: 'Valid addition quantity is required' });
        }
        if (!addPrice || isNaN(addPrice) || addPrice <= 0) {
            return res.status(400).json({ success: false, message: 'Valid purchase price is required' });
        }

        const [[trade]] = await db.query(
            `SELECT * FROM paper_trades WHERE trade_id = ? AND admin_id = ?`,
            [id, adminId]
        );

        if (!trade) {
            return res.status(404).json({ success: false, message: 'Paper trade not found' });
        }
        if (trade.status !== 'OPEN') {
            return res.status(400).json({ success: false, message: 'Cannot add to a closed trade' });
        }

        const currentQty = Number(trade.quantity);
        const currentPrice = Number(trade.entry_price);
        const lev = Number(trade.leverage) || 1;

        // Weighted Average Price calculation:
        // (currentQty * currentPrice + addQty * addPrice) / (currentQty + addQty)
        const newTotalQty = currentQty + addQty;
        const newWeightedAvgPrice = Number((((currentQty * currentPrice) + (addQty * addPrice)) / newTotalQty).toFixed(2));

        // Margin required for added quantity
        const addedExposure = addQty * addPrice;
        const addedMargin = Number((addedExposure / lev).toFixed(2));
        const addedBrokerFund = Number(Math.max(0, addedExposure - addedMargin).toFixed(2));

        // Check virtual cash balance
        const account = await ensureAccount(adminId);
        if (Number(account.virtual_balance) < addedMargin) {
            return res.status(400).json({
                success: false,
                message: `Insufficient virtual cash. Required margin: ₹${addedMargin.toLocaleString('en-IN')}, Available: ₹${Number(account.virtual_balance).toLocaleString('en-IN')}`
            });
        }

        // Deduct added margin from account
        const updatedBalance = Number((Number(account.virtual_balance) - addedMargin).toFixed(2));
        await db.query(`UPDATE paper_accounts SET virtual_balance = ? WHERE admin_id = ?`, [updatedBalance, adminId]);

        // New total margin and funding
        const newTotalMargin = Number(((Number(trade.margin_used) || 0) + addedMargin).toFixed(2));
        const newTotalBroker = Number(((Number(trade.broker_funding) || 0) + addedBrokerFund).toFixed(2));

        // Update trade
        await db.query(
            `UPDATE paper_trades SET 
                quantity = ?, 
                entry_price = ?, 
                margin_used = ?, 
                broker_funding = ? 
             WHERE trade_id = ? AND admin_id = ?`,
            [newTotalQty, newWeightedAvgPrice, newTotalMargin, newTotalBroker, id, adminId]
        );

        const trxDate = trade_date || new Date().toISOString().split('T')[0];

        // Insert into paper_trade_transactions
        await db.query(
            `INSERT INTO paper_trade_transactions (
                trade_id, admin_id, type, quantity, price, transaction_date, notes
            ) VALUES (?, ?, 'ADD_BUY', ?, ?, ?, ?)`,
            [id, adminId, addQty, addPrice, trxDate, notes || `Added ${addQty} shares @ ₹${addPrice.toFixed(2)}`]
        );

        res.json({
            success: true,
            message: `Successfully added ${addQty} shares @ ₹${addPrice.toFixed(2)}. New average price: ₹${newWeightedAvgPrice.toFixed(2)} across ${newTotalQty} shares.`,
            new_quantity: newTotalQty,
            new_entry_price: newWeightedAvgPrice,
            new_margin_used: newTotalMargin
        });
    } catch (error) {
        console.error('addPaperTradeQuantity error:', error);
        res.status(500).json({ success: false, message: 'Failed to add quantity to paper trade', error: error.message });
    }
};

// 🔹 GET PAPER TRADE TRANSACTION TRANCHES / LEDGER
export const getPaperTradeTransactions = async (req, res) => {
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

        const [rows] = await db.query(
            `SELECT * FROM paper_trade_transactions WHERE trade_id = ? ORDER BY transaction_date ASC, id ASC`,
            [id]
        );

        // If no transactions recorded yet (e.g. legacy trade), synthesize initial record
        let transactions = rows;
        if (transactions.length === 0) {
            transactions = [{
                id: 0,
                trade_id: trade.trade_id,
                admin_id: trade.admin_id,
                type: trade.trade_mode === 'SELL' ? 'INITIAL_SHORT' : 'INITIAL_BUY',
                quantity: trade.quantity,
                price: trade.entry_price,
                pnl: null,
                transaction_date: trade.trade_date || trade.created_at,
                notes: 'Initial position entry',
                created_at: trade.created_at
            }];
            if (trade.status === 'CLOSED') {
                transactions.push({
                    id: -1,
                    trade_id: trade.trade_id,
                    admin_id: trade.admin_id,
                    type: 'FULL_EXIT',
                    quantity: trade.quantity,
                    price: trade.exit_price,
                    pnl: trade.realized_pnl,
                    transaction_date: trade.exit_date || trade.closed_at,
                    notes: trade.exit_reason || 'Exit',
                    created_at: trade.closed_at
                });
            }
        }

        res.json({
            success: true,
            trade,
            transactions
        });
    } catch (error) {
        console.error('getPaperTradeTransactions error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch trade ledger', error: error.message });
    }
};

// 🔹 UPDATE PAPER TRADE PARAMETERS (EDIT PRICE, QTY, TARGET, SL, NOTES, CONVICTION, STRATEGY, DATE)
export const updatePaperTrade = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { id } = req.params;
        const {
            entry_price,
            quantity,
            target,
            stop_loss,
            strategy,
            conviction_level,
            notes,
            trade_date,
            exit_price
        } = req.body;

        const [[trade]] = await db.query(
            `SELECT * FROM paper_trades WHERE trade_id = ? AND admin_id = ?`,
            [id, adminId]
        );

        if (!trade) {
            return res.status(404).json({ success: false, message: 'Trade not found' });
        }

        const newEntryPrice = (entry_price !== undefined && entry_price !== null && entry_price !== '') 
            ? Number(entry_price) 
            : Number(trade.entry_price);
        const newQuantity = (quantity !== undefined && quantity !== null && quantity !== '') 
            ? Number(quantity) 
            : Number(trade.quantity);

        if (isNaN(newEntryPrice) || newEntryPrice <= 0) {
            return res.status(400).json({ success: false, message: 'Entry price must be a positive number' });
        }
        if (isNaN(newQuantity) || newQuantity <= 0) {
            return res.status(400).json({ success: false, message: 'Quantity must be a positive number' });
        }

        const leverage = Number(trade.leverage) || 1;

        if (trade.status === 'OPEN') {
            const oldMarginUsed = trade.margin_used !== null ? Number(trade.margin_used) : Number((Number(trade.entry_price) * Number(trade.quantity) / leverage).toFixed(2));
            const newTotalVal = Number((newEntryPrice * newQuantity).toFixed(2));
            const newMarginUsed = Number((newTotalVal / leverage).toFixed(2));
            const newBrokerFunding = Number((newTotalVal - newMarginUsed).toFixed(2));
            const marginDelta = Number((newMarginUsed - oldMarginUsed).toFixed(2));

            if (marginDelta > 0) {
                const account = await ensureAccount(adminId);
                if (Number(account.virtual_balance) < marginDelta) {
                    return res.status(400).json({
                        success: false,
                        message: `Insufficient virtual cash. Additional ₹${marginDelta.toLocaleString('en-IN', { minimumFractionDigits: 2 })} margin required, but only ₹${Number(account.virtual_balance).toLocaleString('en-IN', { minimumFractionDigits: 2 })} available.`
                    });
                }
                const updatedBalance = Number((Number(account.virtual_balance) - marginDelta).toFixed(2));
                await db.query(`UPDATE paper_accounts SET virtual_balance = ? WHERE admin_id = ?`, [updatedBalance, adminId]);
            } else if (marginDelta < 0) {
                const account = await ensureAccount(adminId);
                const updatedBalance = Number((Number(account.virtual_balance) + Math.abs(marginDelta)).toFixed(2));
                await db.query(`UPDATE paper_accounts SET virtual_balance = ? WHERE admin_id = ?`, [updatedBalance, adminId]);
            }

            await db.query(
                `UPDATE paper_trades SET 
                    entry_price = ?,
                    quantity = ?,
                    margin_used = ?,
                    broker_funding = ?,
                    target = COALESCE(?, target),
                    stop_loss = COALESCE(?, stop_loss),
                    strategy = COALESCE(?, strategy),
                    conviction_level = COALESCE(?, conviction_level),
                    notes = COALESCE(?, notes),
                    trade_date = COALESCE(?, trade_date)
                 WHERE trade_id = ? AND admin_id = ?`,
                [
                    newEntryPrice,
                    newQuantity,
                    newMarginUsed,
                    newBrokerFunding,
                    target !== undefined ? (target ? Number(target) : null) : null,
                    stop_loss !== undefined ? (stop_loss ? Number(stop_loss) : null) : null,
                    strategy !== undefined ? strategy : null,
                    conviction_level !== undefined ? conviction_level : null,
                    notes !== undefined ? notes : null,
                    trade_date !== undefined && trade_date ? trade_date : null,
                    id,
                    adminId
                ]
            );

            // Keep primary transaction record updated if it exists
            try {
                await db.query(
                    `UPDATE paper_trade_transactions 
                     SET price = ?, quantity = ?, total_amount = ? 
                     WHERE trade_id = ? AND (type = 'BUY' OR type = 'SELL') 
                     ORDER BY id ASC LIMIT 1`,
                    [newEntryPrice, newQuantity, newTotalVal, id]
                );
            } catch (_) {}
        } else {
            // CLOSED trade update
            const newExitPrice = (exit_price !== undefined && exit_price !== null && exit_price !== '') 
                ? Number(exit_price) 
                : (trade.exit_price !== null ? Number(trade.exit_price) : null);

            await db.query(
                `UPDATE paper_trades SET 
                    entry_price = ?,
                    quantity = ?,
                    exit_price = COALESCE(?, exit_price),
                    target = COALESCE(?, target),
                    stop_loss = COALESCE(?, stop_loss),
                    strategy = COALESCE(?, strategy),
                    conviction_level = COALESCE(?, conviction_level),
                    notes = COALESCE(?, notes),
                    trade_date = COALESCE(?, trade_date)
                 WHERE trade_id = ? AND admin_id = ?`,
                [
                    newEntryPrice,
                    newQuantity,
                    newExitPrice,
                    target !== undefined ? (target ? Number(target) : null) : null,
                    stop_loss !== undefined ? (stop_loss ? Number(stop_loss) : null) : null,
                    strategy !== undefined ? strategy : null,
                    conviction_level !== undefined ? conviction_level : null,
                    notes !== undefined ? notes : null,
                    trade_date !== undefined && trade_date ? trade_date : null,
                    id,
                    adminId
                ]
            );
        }

        res.json({
            success: true,
            message: 'Paper trade updated successfully'
        });
    } catch (error) {
        console.error('updatePaperTrade error:', error);
        res.status(500).json({ success: false, message: 'Failed to update paper trade', error: error.message });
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

