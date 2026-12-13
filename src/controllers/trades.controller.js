import db from '../config/db.js';

// Helper to validate date has a valid 4-digit year between 2000 and 2099
function isValidYear(dateStr) {
    if (!dateStr) return true;
    const str = String(dateStr).trim();
    const match = str.match(/^(\d+)-(\d{2})-(\d{2})/);
    if (!match) return false;
    const yearStr = match[1];
    if (yearStr.length !== 4) return false;
    const year = parseInt(yearStr, 10);
    return year >= 2000 && year <= 2099;
}

let lifecycleSchemaReadyPromise = null;
let lifecycleSchemaCapabilities = { hasRootTradeId: false, hasExtendedTxCols: false };

async function ensureTradeLifecycleSchema() {
    if (!lifecycleSchemaReadyPromise) {
        lifecycleSchemaReadyPromise = (async () => {
            const safeAlter = async (sql) => {
                try {
                    await db.query(sql);
                } catch (err) {
                    console.error(`Lifecycle schema alter notice (${sql}):`, err.message);
                }
            };

            const [tradeColsBefore] = await db.query(
                `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trades'`
            );
            const tradeSetBefore = new Set(tradeColsBefore.map(c => c.COLUMN_NAME.toLowerCase()));
            if (!tradeSetBefore.has('parent_trade_id')) {
                await safeAlter(`ALTER TABLE trades ADD COLUMN parent_trade_id INT DEFAULT NULL`);
            }
            if (!tradeSetBefore.has('root_trade_id')) {
                await safeAlter(`ALTER TABLE trades ADD COLUMN root_trade_id INT DEFAULT NULL`);
            }
            const [idxRows] = await db.query(
                `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trades' AND INDEX_NAME = 'idx_trades_root'`
            );
            if (!idxRows || idxRows.length === 0) {
                await safeAlter(`ALTER TABLE trades ADD INDEX idx_trades_root (root_trade_id)`);
            }

            const [txColsBefore] = await db.query(
                `SELECT COLUMN_NAME, CHARACTER_MAXIMUM_LENGTH FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trade_transactions'`
            );
            const txSetBefore = new Set(txColsBefore.map(c => c.COLUMN_NAME.toLowerCase()));
            const typeCol = txColsBefore.find(c => c.COLUMN_NAME.toLowerCase() === 'type');
            if (typeCol && typeCol.CHARACTER_MAXIMUM_LENGTH && Number(typeCol.CHARACTER_MAXIMUM_LENGTH) < 32) {
                await safeAlter(`ALTER TABLE trade_transactions MODIFY COLUMN type VARCHAR(32) NOT NULL`);
            }
            const txAlters = [
                ['qty_before', 'ALTER TABLE trade_transactions ADD COLUMN qty_before INT DEFAULT NULL'],
                ['qty_after', 'ALTER TABLE trade_transactions ADD COLUMN qty_after INT DEFAULT NULL'],
                ['avg_price_before', 'ALTER TABLE trade_transactions ADD COLUMN avg_price_before DECIMAL(15,2) DEFAULT NULL'],
                ['avg_price_after', 'ALTER TABLE trade_transactions ADD COLUMN avg_price_after DECIMAL(15,2) DEFAULT NULL'],
                ['related_trade_id', 'ALTER TABLE trade_transactions ADD COLUMN related_trade_id INT DEFAULT NULL'],
            ];
            for (const [col, sql] of txAlters) {
                if (!txSetBefore.has(col)) {
                    await safeAlter(sql);
                }
            }

            const [tradeColsAfter] = await db.query(
                `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trades'`
            );
            const [txColsAfter] = await db.query(
                `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trade_transactions'`
            );
            const afterTradeSet = new Set(tradeColsAfter.map(c => c.COLUMN_NAME.toLowerCase()));
            const afterTxSet = new Set(txColsAfter.map(c => c.COLUMN_NAME.toLowerCase()));

            lifecycleSchemaCapabilities = {
                hasRootTradeId: afterTradeSet.has('root_trade_id') && afterTradeSet.has('parent_trade_id'),
                hasExtendedTxCols:
                    afterTxSet.has('qty_before') &&
                    afterTxSet.has('qty_after') &&
                    afterTxSet.has('avg_price_before') &&
                    afterTxSet.has('avg_price_after') &&
                    afterTxSet.has('related_trade_id'),
            };
            return lifecycleSchemaCapabilities;
        })().catch((err) => {
            lifecycleSchemaReadyPromise = null;
            console.error('ensureTradeLifecycleSchema error:', err.message);
            return lifecycleSchemaCapabilities;
        });
    }
    return lifecycleSchemaReadyPromise;
}

async function recordTradeTransaction({
    trade_id,
    admin_id,
    type,
    quantity,
    price,
    pnl = null,
    transaction_date,
    notes = null,
    qty_before = null,
    qty_after = null,
    avg_price_before = null,
    avg_price_after = null,
    related_trade_id = null,
}) {
    const caps = await ensureTradeLifecycleSchema();
    const safeDate = transaction_date || new Date().toISOString().split('T')[0];
    if (caps?.hasExtendedTxCols) {
        await db.query(
            `INSERT INTO trade_transactions (
                trade_id, admin_id, type, quantity, price, pnl, transaction_date, notes,
                qty_before, qty_after, avg_price_before, avg_price_after, related_trade_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                trade_id,
                admin_id,
                type,
                quantity,
                price,
                pnl,
                safeDate,
                notes,
                qty_before,
                qty_after,
                avg_price_before,
                avg_price_after,
                related_trade_id,
            ]
        );
    } else {
        await db.query(
            `INSERT INTO trade_transactions (
                trade_id, admin_id, type, quantity, price, pnl, transaction_date, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [trade_id, admin_id, type, quantity, price, pnl, safeDate, notes]
        );
    }
}

// 🔹 OPEN TRADE
export const openTrade = async (req, res) => {
    try {
        const {
            stock_name,
            trade_type,
            mode,
            leverage,
            entry_price,
            quantity,
            target,
            stop_loss,
            strategy,
            conviction_level,
            entry_nifty_mood,
            entry_notes,
            trade_date,
            client_ids
        } = req.body;

        // Basic validation
        if (!stock_name || !trade_type || !mode || !entry_price || !quantity || !client_ids || client_ids.length === 0) {
            return res.status(400).json({
                message: "Required fields missing"
            });
        }

        if (trade_date && !isValidYear(trade_date)) {
            return res.status(400).json({
                message: "Invalid trade date. Year must be between 2000 and 2099."
            });
        }

        const adminId = req.user.id;
        const lev = leverage || 1;

        const [result] = await db.query(
            `INSERT INTO trades (
                stock_name, trade_type, mode, leverage, entry_price,
                quantity, target, stop_loss, strategy, conviction_level,
                entry_nifty_mood, entry_notes, trade_date, status, admin_id
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)`,
            [
                stock_name, trade_type, mode, lev, entry_price,
                quantity, target, stop_loss, strategy, conviction_level,
                entry_nifty_mood, entry_notes, trade_date || null, adminId
            ]
        );

        const trade_id = result.insertId;

        const openPostTasks = [];
        if (client_ids && client_ids.length > 0) {
            const values = client_ids.map(cid => [trade_id, cid]);
            openPostTasks.push(db.query(`INSERT INTO trade_clients (trade_id, client_id) VALUES ?`, [values]));
        }
        openPostTasks.push(
            recordTradeTransaction({
                trade_id,
                admin_id: adminId,
                type: trade_type === 'SHORT' ? 'INITIAL_SHORT' : 'INITIAL_BUY',
                quantity,
                price: entry_price,
                transaction_date: trade_date || new Date().toISOString().split('T')[0],
                notes: entry_notes || 'Initial Position Execution',
                qty_before: 0,
                qty_after: Number(quantity),
                avg_price_before: 0,
                avg_price_after: Number(entry_price),
                related_trade_id: trade_id,
            }).catch(trxErr => console.error('Failed to record initial trade transaction:', trxErr))
        );
        await Promise.all(openPostTasks);

        res.status(201).json({
            message: "Trade opened successfully",
            trade_id
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Open trade error",
            error: error.message
        });
    }
};

// 🔹 ADD NOTE TO TRADE
export const addTradeNote = async (req, res) => {
    try {
        const { trade_id } = req.params;
        const { note_text } = req.body;

        if (!note_text) {
            return res.status(400).json({
                message: "Note text is required"
            });
        }

        // Check if trade exists (scoped to admin)
        const [[trade]] = await db.query(
            `SELECT status FROM trades 
             WHERE trade_id = ? AND admin_id = ? AND is_deleted = FALSE`,
            [trade_id, req.user.id]
        );

        if (!trade) {
            return res.status(404).json({
                message: "Trade not found"
            });
        }

        await db.query(
            `INSERT INTO trade_notes (trade_id, note_text)
             VALUES (?, ?)`,
            [trade_id, note_text]
        );

        res.json({
            message: "Note added successfully"
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Add note error",
            error: error.message
        });
    }
};

// 🔹 EXIT TRADE
export const exitTrade = async (req, res) => {
    try {
        const { trade_id } = req.params;

        await ensureTradeLifecycleSchema();

        const {
            exit_price,
            exit_nifty_mood,
            exit_reason,
            exit_emotion,
            conclusion,
            exit_notes,
            exit_date,
            quantity: exitQuantity,
            move_remaining_to_portfolio = false
        } = req.body;

        if (!exit_price) {
            return res.status(400).json({
                message: "Exit price required"
            });
        }

        if (exit_date && !isValidYear(exit_date)) {
            return res.status(400).json({
                message: "Invalid exit date. Year must be between 2000 and 2099."
            });
        }

        // Fetch trade (scoped to admin)
        const [[trade]] = await db.query(
            `SELECT *
             FROM trades
             WHERE trade_id = ? AND admin_id = ? AND is_deleted = FALSE`,
            [trade_id, req.user.id]
        );

        if (!trade) {
            return res.status(404).json({
                message: "Trade not found"
            });
        }

        if (trade.status !== 'OPEN') {
            return res.status(400).json({
                message: "Trade already closed"
            });
        }

        const finalQuantity = exitQuantity ? Number(exitQuantity) : trade.quantity;

        if (isNaN(finalQuantity) || finalQuantity <= 0 || finalQuantity > trade.quantity) {
            return res.status(400).json({
                message: `Exit quantity must be between 1 and ${trade.quantity}`
            });
        }

        const { trade_type, entry_price } = trade;
        let pnl = 0;

        if (trade_type === 'LONG') {
            pnl = (Number(exit_price) - Number(entry_price)) * finalQuantity;
        } else {
            pnl = (Number(entry_price) - Number(exit_price)) * finalQuantity;
        }

        pnl = Number(pnl.toFixed(2));

        const finalNotes = exit_notes || conclusion || null;
        const actualExitDate = exit_date || new Date().toISOString().split('T')[0];

        const isPartial = finalQuantity < trade.quantity;
        const effectiveExitReason = isPartial 
            ? (exit_reason || 'PARTIAL_PROFIT') 
            : (exit_reason || null);

        if (isPartial) {
            const caps = await ensureTradeLifecycleSchema();
            const remainingQuantity = Number(trade.quantity) - finalQuantity;
            const qtyBefore = Number(trade.quantity);
            const avgBefore = Number(trade.entry_price);
            const rootId = trade.root_trade_id || Number(trade.trade_id);
            const moveRemToPortfolio = Boolean(move_remaining_to_portfolio) && remainingQuantity > 0;

            const insertColumns = [
                'stock_name', 'trade_type', 'mode', 'leverage', 'entry_price',
                'quantity', 'target', 'stop_loss', 'strategy', 'conviction_level',
                'entry_nifty_mood', 'entry_notes', 'trade_date', 'status',
                'exit_price', 'exit_nifty_mood', 'exit_reason', 'exit_emotion',
                'conclusion', 'exit_notes', 'total_pnl', 'exit_date', 'closed_at',
                'admin_id', 'created_at'
            ];
            const insertParams = [
                trade.stock_name,
                trade.trade_type,
                trade.mode,
                trade.leverage || 1,
                trade.entry_price,
                finalQuantity,
                trade.target,
                trade.stop_loss,
                trade.strategy,
                trade.conviction_level,
                trade.entry_nifty_mood,
                trade.entry_notes,
                trade.trade_date,
                exit_price,
                exit_nifty_mood || null,
                effectiveExitReason,
                exit_emotion || null,
                finalNotes,
                finalNotes,
                pnl,
                actualExitDate,
                req.user.id,
                trade.created_at || new Date()
            ];
            let valuesPlaceholders = `?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CLOSED', ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?`;
            if (caps?.hasRootTradeId) {
                insertColumns.push('parent_trade_id', 'root_trade_id');
                valuesPlaceholders += ', ?, ?';
                insertParams.push(Number(trade_id), rootId);
            }

            const origUpdateSql = moveRemToPortfolio
                ? `UPDATE trades SET quantity = ?, mode = 'LONG TERM', leverage = 1${caps?.hasRootTradeId ? ', root_trade_id = COALESCE(root_trade_id, ?)' : ''} WHERE trade_id = ? AND admin_id = ?`
                : `UPDATE trades SET quantity = ?${caps?.hasRootTradeId ? ', root_trade_id = COALESCE(root_trade_id, ?)' : ''} WHERE trade_id = ? AND admin_id = ?`;
            const origUpdateParams = caps?.hasRootTradeId
                ? [remainingQuantity, rootId, trade_id, req.user.id]
                : [remainingQuantity, trade_id, req.user.id];

            // Round-trip A: Insert closed slice, update continuing row, and fetch clients/lists/notes in parallel
            const [
                [insertResult],
                ,
                [clients],
                [lists],
                [notes]
            ] = await Promise.all([
                db.query(`INSERT INTO trades (${insertColumns.join(', ')}) VALUES (${valuesPlaceholders})`, insertParams),
                db.query(origUpdateSql, origUpdateParams),
                db.query(`SELECT client_id FROM trade_clients WHERE trade_id = ?`, [trade_id]),
                db.query(`SELECT list_id FROM trade_list_items WHERE trade_id = ?`, [trade_id]),
                db.query(`SELECT note_text, created_at FROM trade_notes WHERE trade_id = ?`, [trade_id]),
            ]);

            const newClosedTradeId = insertResult.insertId;
            const nowTs = new Date();
            const closedPartialNote = `⚡ Partial Exit Booked: ${finalQuantity} qty @ ₹${Number(exit_price).toFixed(2)} (${pnl >= 0 ? '+' : ''}₹${pnl.toLocaleString('en-IN')}). Reason: ${effectiveExitReason}.${finalNotes ? ` Notes: "${finalNotes}"` : ''} (From ${qtyBefore} qty; ${remainingQuantity} qty ${moveRemToPortfolio ? 'moved to Long-Term Portfolio' : 'kept running'})`;
            const openPartialNote = moveRemToPortfolio
                ? `⚡ Partial Exit Booked: Sold ${finalQuantity} qty @ ₹${Number(exit_price).toFixed(2)} (${pnl >= 0 ? '+' : ''}₹${pnl.toLocaleString('en-IN')}). Moved remaining ${remainingQuantity} qty @ Avg ₹${avgBefore.toFixed(2)} to Long-Term Portfolio.${finalNotes ? ` Notes: "${finalNotes}"` : ''}`
                : `⚡ Partial Profit/Loss Booked: Sold ${finalQuantity} qty @ ₹${Number(exit_price).toFixed(2)} (${pnl >= 0 ? '+' : ''}₹${pnl.toLocaleString('en-IN')}). ${remainingQuantity} qty remaining in position. Reason: ${effectiveExitReason}.${finalNotes ? ` Notes: "${finalNotes}"` : ''}`;

            const noteRows = [
                ...notes.map(n => [newClosedTradeId, n.note_text, n.created_at || nowTs]),
                [newClosedTradeId, closedPartialNote, nowTs],
                [Number(trade_id), openPartialNote, nowTs],
            ];

            const txRows = caps?.hasExtendedTxCols
                ? [
                    [
                        rootId, req.user.id, 'PARTIAL_EXIT', finalQuantity, exit_price, pnl, actualExitDate,
                        finalNotes || effectiveExitReason || 'Partial Exit Booked',
                        qtyBefore, remainingQuantity, avgBefore, avgBefore, newClosedTradeId
                    ],
                    ...(moveRemToPortfolio ? [[
                        rootId, req.user.id, 'MOVE_TO_PORTFOLIO', remainingQuantity, avgBefore, null, actualExitDate,
                        `Kept remaining ${remainingQuantity} shares after partial booking and moved them from ${trade.mode} to Long-Term Portfolio`,
                        remainingQuantity, remainingQuantity, avgBefore, avgBefore, Number(trade_id)
                    ]] : [])
                ]
                : [
                    [rootId, req.user.id, 'PARTIAL_EXIT', finalQuantity, exit_price, pnl, actualExitDate, finalNotes || effectiveExitReason || 'Partial Exit Booked'],
                    ...(moveRemToPortfolio ? [[
                        rootId, req.user.id, 'MOVE_TO_PORTFOLIO', remainingQuantity, avgBefore, null, actualExitDate,
                        `Kept remaining ${remainingQuantity} shares after partial booking and moved them from ${trade.mode} to Long-Term Portfolio`
                    ]] : [])
                ];

            const txInsertSql = caps?.hasExtendedTxCols
                ? `INSERT INTO trade_transactions (trade_id, admin_id, type, quantity, price, pnl, transaction_date, notes, qty_before, qty_after, avg_price_before, avg_price_after, related_trade_id) VALUES ?`
                : `INSERT INTO trade_transactions (trade_id, admin_id, type, quantity, price, pnl, transaction_date, notes) VALUES ?`;

            // Round-trip B: Batch insert clients, lists, notes, and lifecycle transactions in parallel
            const batchWrites = [
                db.query(`INSERT INTO trade_notes (trade_id, note_text, created_at) VALUES ?`, [noteRows]),
                db.query(txInsertSql, [txRows]).catch(tErr => console.error('Failed to record partial exit transaction:', tErr)),
            ];
            if (clients.length > 0) {
                batchWrites.push(db.query(`INSERT INTO trade_clients (trade_id, client_id) VALUES ?`, [clients.map(c => [newClosedTradeId, c.client_id])]));
            }
            if (lists.length > 0) {
                batchWrites.push(db.query(`INSERT INTO trade_list_items (list_id, trade_id) VALUES ?`, [lists.map(l => [l.list_id, newClosedTradeId])]));
            }
            await Promise.all(batchWrites);

            return res.json({
                message: moveRemToPortfolio
                    ? `Booked ${finalQuantity} qty and moved remaining ${remainingQuantity} qty to Long-Term Portfolio.`
                    : `Partially exited ${finalQuantity} qty. ${remainingQuantity} qty remaining.`,
                is_partial: true,
                moved_remaining_to_portfolio: moveRemToPortfolio,
                exited_trade_id: newClosedTradeId,
                remaining_quantity: remainingQuantity,
                exited_quantity: finalQuantity,
                total_pnl: pnl
            });
        }

        const caps = await ensureTradeLifecycleSchema();
        const rootId = trade.root_trade_id || Number(trade_id);
        const qtyBefore = Number(trade.quantity);
        const avgBefore = Number(trade.entry_price);

        // Full exit: update trade & record FULL_EXIT transaction in parallel
        await Promise.all([
            db.query(
                `UPDATE trades
                 SET exit_price = ?,
                     exit_nifty_mood = ?,
                     exit_reason = ?,
                     exit_emotion = ?,
                     conclusion = ?,
                     exit_notes = ?,
                     total_pnl = ?,
                     exit_date = ?,
                     quantity = ?,
                     ${caps?.hasRootTradeId ? 'root_trade_id = COALESCE(root_trade_id, ?),' : ''}
                     status = 'CLOSED',
                     closed_at = NOW()
                 WHERE trade_id = ? AND admin_id = ?`,
                caps?.hasRootTradeId
                    ? [
                        exit_price,
                        exit_nifty_mood || null,
                        exit_reason || null,
                        exit_emotion || null,
                        finalNotes,
                        finalNotes,
                        pnl,
                        actualExitDate,
                        finalQuantity,
                        rootId,
                        trade_id,
                        req.user.id
                    ]
                    : [
                        exit_price,
                        exit_nifty_mood || null,
                        exit_reason || null,
                        exit_emotion || null,
                        finalNotes,
                        finalNotes,
                        pnl,
                        actualExitDate,
                        finalQuantity,
                        trade_id,
                        req.user.id
                    ]
            ),
            recordTradeTransaction({
                trade_id: rootId,
                admin_id: req.user.id,
                type: 'FULL_EXIT',
                quantity: finalQuantity,
                price: exit_price,
                pnl,
                transaction_date: actualExitDate,
                notes: finalNotes || exit_reason || 'Full Position Exited',
                qty_before: qtyBefore,
                qty_after: 0,
                avg_price_before: avgBefore,
                avg_price_after: avgBefore,
                related_trade_id: Number(trade_id),
            }).catch(tErr => console.error('Failed to record full exit transaction:', tErr)),
        ]);

        res.json({
            message: "Trade closed successfully",
            is_partial: false,
            total_pnl: pnl,
            quantity: finalQuantity
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Exit trade error",
            error: error.message
        });
    }
};

// 🔹 ADD QUANTITY TO OPEN TRADE (PARTIAL BUYING / PYRAMIDING)
export const addTradeQuantity = async (req, res) => {
    try {
        await ensureTradeLifecycleSchema();
        const adminId = req.user.id;
        const { trade_id } = req.params;
        const { quantity, price, trade_date, execution_date, notes } = req.body;

        const addQty = Number(quantity);
        const addPrice = Number(price);

        if (!addQty || isNaN(addQty) || addQty <= 0) {
            return res.status(400).json({ success: false, message: 'Valid addition quantity is required' });
        }
        if (!addPrice || isNaN(addPrice) || addPrice <= 0) {
            return res.status(400).json({ success: false, message: 'Valid purchase price is required' });
        }

        const [[trade]] = await db.query(
            `SELECT * FROM trades WHERE trade_id = ? AND admin_id = ? AND is_deleted = FALSE`,
            [trade_id, adminId]
        );

        if (!trade) {
            return res.status(404).json({ success: false, message: 'Trade not found' });
        }
        if (trade.status !== 'OPEN') {
            return res.status(400).json({ success: false, message: 'Cannot add shares to a closed position' });
        }

        const currentQty = Number(trade.quantity);
        const currentPrice = Number(trade.entry_price);
        const newTotalQty = currentQty + addQty;
        const newWeightedAvg = Number((((currentQty * currentPrice) + (addQty * addPrice)) / newTotalQty).toFixed(2));
        const rootId = trade.root_trade_id || Number(trade_id);

        const trxDate = trade_date || execution_date || new Date().toISOString().split('T')[0];

        // Run trade update, ledger insert, and audit note in parallel
        await Promise.all([
            db.query(
                `UPDATE trades SET quantity = ?, entry_price = ?, root_trade_id = COALESCE(root_trade_id, ?) WHERE trade_id = ? AND admin_id = ?`,
                [newTotalQty, newWeightedAvg, rootId, trade_id, adminId]
            ),
            recordTradeTransaction({
                trade_id: rootId,
                admin_id: adminId,
                type: 'ADD_BUY',
                quantity: addQty,
                price: addPrice,
                pnl: null,
                transaction_date: trxDate,
                notes: notes ? notes.trim() : `Added ${addQty} shares @ ₹${addPrice.toFixed(2)} (Avg ₹${currentPrice.toFixed(2)} → ₹${newWeightedAvg.toFixed(2)})`,
                qty_before: currentQty,
                qty_after: newTotalQty,
                avg_price_before: currentPrice,
                avg_price_after: newWeightedAvg,
                related_trade_id: Number(trade_id),
            }),
            db.query(
                `INSERT INTO trade_notes (trade_id, note_text) VALUES (?, ?)`,
                [
                    trade_id,
                    `⚡ Added ${addQty} shares @ ₹${addPrice.toFixed(2)} on ${trxDate}. Position updated: ${currentQty} → ${newTotalQty} shares. Weighted Avg Entry: ₹${currentPrice.toFixed(2)} → ₹${newWeightedAvg.toFixed(2)}.${notes ? ` Notes: "${notes.trim()}"` : ''}`
                ]
            ),
        ]);

        res.json({
            success: true,
            message: `Added ${addQty} shares @ ₹${addPrice.toFixed(2)}. New average price: ₹${newWeightedAvg.toFixed(2)} across ${newTotalQty} shares.`,
            new_quantity: newTotalQty,
            new_entry_price: newWeightedAvg
        });
    } catch (error) {
        console.error('addTradeQuantity error:', error);
        res.status(500).json({ success: false, message: 'Failed to add quantity to trade', error: error.message });
    }
};

// 🔹 GET TRADE TRANSACTION TRANCHES / LIFECYCLE LEDGER
export const getTradeTransactions = async (req, res) => {
    try {
        await ensureTradeLifecycleSchema();
        const adminId = req.user.id;
        const { trade_id } = req.params;

        const [[trade]] = await db.query(
            `SELECT * FROM trades WHERE trade_id = ? AND admin_id = ?`,
            [trade_id, adminId]
        );

        if (!trade) {
            return res.status(404).json({ success: false, message: 'Trade not found' });
        }

        const rootId = trade.root_trade_id || trade.trade_id;

        // Fetch all sibling slices/positions sharing the same root lineage
        const [siblings] = await db.query(
            `SELECT trade_id, stock_name, mode, trade_type, status, quantity, entry_price, exit_price, total_pnl, trade_date, exit_date, parent_trade_id, root_trade_id, created_at, closed_at
             FROM trades
             WHERE admin_id = ? AND is_deleted = FALSE AND (trade_id = ? OR root_trade_id = ?)
             ORDER BY created_at ASC, trade_id ASC`,
            [adminId, rootId, rootId]
        );

        const siblingIds = siblings.length > 0 ? siblings.map(s => s.trade_id) : [Number(trade_id)];

        const [rows] = await db.query(
            `SELECT * FROM trade_transactions
             WHERE admin_id = ? AND (trade_id IN (?) OR related_trade_id IN (?))
             ORDER BY transaction_date ASC, created_at ASC, id ASC`,
            [adminId, siblingIds, siblingIds]
        );

        let transactions = rows;
        if (transactions.length === 0) {
            transactions = [{
                id: 0,
                trade_id: trade.trade_id,
                admin_id: trade.admin_id,
                type: trade.trade_type === 'SHORT' ? 'INITIAL_SHORT' : 'INITIAL_BUY',
                quantity: trade.quantity,
                price: trade.entry_price,
                pnl: null,
                qty_before: 0,
                qty_after: trade.quantity,
                avg_price_before: 0,
                avg_price_after: trade.entry_price,
                related_trade_id: trade.trade_id,
                transaction_date: trade.trade_date || trade.created_at,
                notes: trade.entry_notes || 'Initial position entry',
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
                    pnl: trade.total_pnl,
                    qty_before: trade.quantity,
                    qty_after: 0,
                    avg_price_before: trade.entry_price,
                    avg_price_after: trade.entry_price,
                    related_trade_id: trade.trade_id,
                    transaction_date: trade.exit_date || trade.closed_at,
                    notes: trade.exit_notes || trade.exit_reason || 'Full Position Exit',
                    created_at: trade.closed_at
                });
            }
        }

        // Compute aggregate lifecycle metrics
        let totalBoughtQty = 0;
        let totalBoughtCost = 0;
        let totalSoldQty = 0;
        let totalSoldValue = 0;
        let totalRealizedPnl = 0;
        let movedToPortfolioQty = 0;

        for (const tx of transactions) {
            const q = Number(tx.quantity) || 0;
            const p = Number(tx.price) || 0;
            if (tx.type === 'INITIAL_BUY' || tx.type === 'INITIAL_SHORT' || tx.type === 'ADD_BUY') {
                totalBoughtQty += q;
                totalBoughtCost += q * p;
            } else if (tx.type === 'PARTIAL_EXIT' || tx.type === 'FULL_EXIT') {
                totalSoldQty += q;
                totalSoldValue += q * p;
                if (tx.pnl !== null && tx.pnl !== undefined) {
                    totalRealizedPnl += Number(tx.pnl) || 0;
                }
            } else if (tx.type === 'MOVE_TO_PORTFOLIO') {
                movedToPortfolioQty += q;
            }
        }

        const openTradingQty = siblings
            .filter(s => s.status === 'OPEN' && String(s.mode || '').toUpperCase().replace(/\s+/g, '') !== 'LONGTERM')
            .reduce((acc, s) => acc + (Number(s.quantity) || 0), 0);
        const portfolioOpenQty = siblings
            .filter(s => s.status === 'OPEN' && String(s.mode || '').toUpperCase().replace(/\s+/g, '') === 'LONGTERM')
            .reduce((acc, s) => acc + (Number(s.quantity) || 0), 0);

        res.json({
            success: true,
            trade,
            root_trade_id: rootId,
            siblings,
            summary: {
                totalBoughtQty,
                avgBuyPrice: totalBoughtQty > 0 ? Number((totalBoughtCost / totalBoughtQty).toFixed(2)) : Number(trade.entry_price),
                totalSoldQty,
                avgSellPrice: totalSoldQty > 0 ? Number((totalSoldValue / totalSoldQty).toFixed(2)) : null,
                totalRealizedPnl: Number(totalRealizedPnl.toFixed(2)),
                movedToPortfolioQty: portfolioOpenQty > 0 ? portfolioOpenQty : movedToPortfolioQty,
                openTradingQty,
                portfolioOpenQty,
                currentWeightedAvg: Number(trade.entry_price),
                lineageCount: siblings.length,
            },
            transactions
        });
    } catch (error) {
        console.error('getTradeTransactions error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch trade ledger', error: error.message });
    }
};

// 🔹 GET ALL TRADES
export const getAllTrades = async (req, res) => {
    try {
        const {
            page = 1,
            limit = 200,
            status,
            mode,
            sort = "created_at",
            order = "DESC"
        } = req.query;

        const offset = (page - 1) * limit;

        let where = "WHERE t.is_deleted = FALSE AND t.admin_id = ?";
        let values = [req.user.id];

        if (status) {
            where += " AND t.status = ?";
            values.push(status);
        }

        if (mode) {
            const cleanMode = String(mode).trim().toUpperCase();
            if (cleanMode.replace(/\s+/g, '') === 'LONGTERM') {
                where += " AND (UPPER(t.mode) = 'LONG TERM' OR UPPER(t.mode) = 'LONGTERM')";
            } else {
                where += " AND UPPER(t.mode) = ?";
                values.push(cleanMode);
            }
        }

        const allowedSort = ['created_at', 'trade_date', 'stock_name', 'mode', 'status', 'total_pnl', 'entry_price', 'quantity'];
        const sortCol = allowedSort.includes(sort) ? sort : 'created_at';
        const orderDir = String(order).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

        const [rows] = await db.query(
            `SELECT 
                trade_id, stock_name, trade_type, mode, entry_price,
                quantity, target, stop_loss, total_pnl, status, created_at, closed_at, leverage, trade_date,
                strategy, conviction_level, entry_nifty_mood, entry_notes, exit_price, exit_date, exit_reason, exit_notes, conclusion
             FROM trades t
             ${where}
             ORDER BY t.${sortCol} ${orderDir}
             LIMIT ? OFFSET ?`,
            [...values, Number(limit), Number(offset)]
        );

        // Attach list tags to trades
        if (rows.length > 0) {
            const tradeIds = rows.map(r => r.trade_id);
            const [itemRows] = await db.query(`
                SELECT tli.trade_id, tl.list_id, tl.name, tl.color
                FROM trade_list_items tli
                JOIN trade_lists tl ON tli.list_id = tl.list_id
                WHERE tli.trade_id IN (?)
            `, [tradeIds]);

            const listMap = {};
            for (const item of itemRows) {
                if (!listMap[item.trade_id]) listMap[item.trade_id] = [];
                listMap[item.trade_id].push({ list_id: item.list_id, name: item.name, color: item.color });
            }

            for (const r of rows) {
                r.lists = listMap[r.trade_id] || [];
            }
        }

        const [[{ total }]] = await db.query(
            `SELECT COUNT(*) as total FROM trades t ${where}`,
            values
        );

        res.json({
            total,
            page: Number(page),
            limit: Number(limit),
            trades: rows
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Get trades error",
            error: error.message
        });
    }
};

// 🔹 GET TRADE BY ID (WITH NOTES, CLIENTS & LISTS)
export const getTradeById = async (req, res) => {
    try {
        const { trade_id } = req.params;

        const [[trade]] = await db.query(
            `SELECT * FROM trades
             WHERE trade_id = ? AND admin_id = ? AND is_deleted = FALSE`,
            [trade_id, req.user.id]
        );

        if (!trade) {
            return res.status(404).json({
                message: "Trade not found"
            });
        }

        const [notes] = await db.query(
            `SELECT note_id, note_text, created_at
             FROM trade_notes
             WHERE trade_id = ?
             ORDER BY created_at ASC`,
            [trade_id]
        );

        const [clients] = await db.query(
            `SELECT c.client_id, c.name 
             FROM trade_clients tc
             JOIN clients c ON tc.client_id = c.client_id
             WHERE tc.trade_id = ?`,
            [trade_id]
        );

        const [lists] = await db.query(
            `SELECT tl.list_id, tl.name, tl.color
             FROM trade_list_items tli
             JOIN trade_lists tl ON tli.list_id = tl.list_id
             WHERE tli.trade_id = ?`,
            [trade_id]
        );

        res.json({
            trade,
            notes,
            clients,
            lists
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Get trade error",
            error: error.message
        });
    }
};

// 🔹 UPDATE TRADE (EVERYTHING EDITABLE)
export const updateTrade = async (req, res) => {
    try {
        const { trade_id } = req.params;
        const rawUpdates = req.body || {};
        const updates = {
            ...rawUpdates,
            strategy: rawUpdates.strategy !== undefined ? rawUpdates.strategy : rawUpdates.setup_strategy,
            entry_notes: rawUpdates.entry_notes !== undefined ? rawUpdates.entry_notes : rawUpdates.notes,
            conviction_level: rawUpdates.conviction_level !== undefined ? rawUpdates.conviction_level : rawUpdates.conviction_rating,
        };

        // Check trade exists
        const [[trade]] = await db.query(
            `SELECT * FROM trades
             WHERE trade_id = ? AND admin_id = ? AND is_deleted = FALSE`,
            [trade_id, req.user.id]
        );

        if (!trade) {
            return res.status(404).json({ message: "Trade not found" });
        }

        if (updates.trade_date && !isValidYear(updates.trade_date)) {
            return res.status(400).json({ message: "Invalid trade date. Year must be between 2000 and 2099." });
        }

        if (updates.exit_date && !isValidYear(updates.exit_date)) {
            return res.status(400).json({ message: "Invalid exit date. Year must be between 2000 and 2099." });
        }

        const allowedFields = [
            "stock_name",
            "trade_type",
            "mode",
            "leverage",
            "entry_price",
            "quantity",
            "target",
            "stop_loss",
            "strategy",
            "conviction_level",
            "entry_nifty_mood",
            "entry_notes",
            "trade_date",
            "status",
            "exit_price",
            "exit_nifty_mood",
            "exit_reason",
            "exit_emotion",
            "conclusion",
            "exit_notes",
            "exit_date"
        ];

        const fields = [];
        const values = [];

        // Track changes for PNL recalculation
        let needsPnlRecalc = false;
        let newEntryPrice = trade.entry_price;
        let newQuantity = trade.quantity;
        let newExitPrice = trade.exit_price;
        let newTradeType = trade.trade_type;

        for (let key of allowedFields) {
            if (updates[key] !== undefined) {
                fields.push(`${key} = ?`);
                values.push(updates[key]);
                
                if (key === 'entry_price') newEntryPrice = updates[key];
                if (key === 'quantity') newQuantity = updates[key];
                if (key === 'exit_price') newExitPrice = updates[key];
                if (key === 'trade_type') newTradeType = updates[key];
                if (['entry_price', 'quantity', 'exit_price', 'trade_type'].includes(key)) {
                    needsPnlRecalc = true;
                }
            }
        }

        // Keep exit_notes and conclusion in sync if one is provided
        if (updates.exit_notes !== undefined && updates.conclusion === undefined) {
            fields.push("conclusion = ?");
            values.push(updates.exit_notes);
        } else if (updates.conclusion !== undefined && updates.exit_notes === undefined) {
            fields.push("exit_notes = ?");
            values.push(updates.conclusion);
        }

        // Recalculate P&L if closed and relevant fields changed
        const currentStatus = updates.status !== undefined ? updates.status : trade.status;
        if (currentStatus === 'CLOSED' && needsPnlRecalc && newExitPrice) {
            let pnl = 0;
            if (newTradeType === 'LONG') {
                pnl = (Number(newExitPrice) - Number(newEntryPrice)) * Number(newQuantity);
            } else {
                pnl = (Number(newEntryPrice) - Number(newExitPrice)) * Number(newQuantity);
            }
            pnl = Number(pnl.toFixed(2));
            fields.push("total_pnl = ?");
            values.push(pnl);
        }

        if (fields.length > 0) {
            await db.query(
                `UPDATE trades
                 SET ${fields.join(", ")}
                 WHERE trade_id = ? AND admin_id = ?`,
                [...values, trade_id, req.user.id]
            );
        }

        // Update clients if provided
        if (updates.client_ids && Array.isArray(updates.client_ids)) {
            await db.query(`DELETE FROM trade_clients WHERE trade_id = ?`, [trade_id]);
            if (updates.client_ids.length > 0) {
                const clientValues = updates.client_ids.map(cid => [trade_id, cid]);
                await db.query(`INSERT INTO trade_clients (trade_id, client_id) VALUES ?`, [clientValues]);
            }
        }

        res.json({ message: "Trade updated successfully" });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Update trade error",
            error: error.message
        });
    }
};

// 🔹 DELETE TRADE (soft delete)
export const deleteTrade = async (req, res) => {
    try {
        const { trade_id } = req.params;

        const [result] = await db.query(
            `UPDATE trades SET is_deleted = TRUE, deleted_at = NOW()
             WHERE trade_id = ? AND admin_id = ? AND is_deleted = FALSE`,
            [trade_id, req.user.id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: "Trade not found"
            });
        }

        res.json({ message: "Trade deleted successfully" });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Delete trade error",
            error: error.message
        });
    }
};

// 🔹 GET DELETED TRADES
export const getDeletedTrades = async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT trade_id, stock_name, status, total_pnl, deleted_at
             FROM trades
             WHERE is_deleted = TRUE AND admin_id = ?
             ORDER BY deleted_at DESC`,
            [req.user.id]
        );

        res.json(rows);

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Fetch deleted trades error",
            error: error.message
        });
    }
};

export const restoreTrade = async (req, res) => {
    try {
        const { trade_id } = req.params;

        const [result] = await db.query(
            `UPDATE trades SET is_deleted = FALSE, deleted_at = NULL
             WHERE trade_id = ? AND admin_id = ? AND is_deleted = TRUE`,
            [trade_id, req.user.id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: "Deleted trade not found"
            });
        }

        res.json({ message: "Trade restored successfully" });

    } catch (error) {
        console.error(error);
        res.status(500).json({
            message: "Restore trade error",
            error: error.message
        });
    }
};

// 🔹 HARD DELETE TRADE (permanent — only soft-deleted trades)
export const hardDeleteTrade = async (req, res) => {
    try {
        const { trade_id } = req.params;

        const [[trade]] = await db.query(
            `SELECT trade_id FROM trades WHERE trade_id = ? AND admin_id = ? AND is_deleted = TRUE`,
            [trade_id, req.user.id]
        );

        if (!trade) {
            return res.status(404).json({ message: "Deleted trade not found" });
        }

        // Delete child rows first (FK constraints)
        await db.query(`DELETE FROM trade_notes WHERE trade_id = ?`, [trade_id]);
        await db.query(`DELETE FROM trade_list_items WHERE trade_id = ?`, [trade_id]);
        await db.query(`DELETE FROM trade_clients WHERE trade_id = ?`, [trade_id]);

        // Now permanently delete the trade
        await db.query(`DELETE FROM trades WHERE trade_id = ?`, [trade_id]);

        res.json({ message: "Trade permanently deleted" });

    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Hard delete trade error", error: error.message });
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// 🔹 TRADE LISTS (TAGS) CONTROLLERS
// ─────────────────────────────────────────────────────────────────────────────

// 🔹 TRADE LISTS (TAGS)
export const getTradeLists = async (req, res) => {
    try {
        const adminId = req.user.id;
        const type = req.query.type ? String(req.query.type).trim().toUpperCase() : null;

        let typeCondition = '';
        const params = [adminId, adminId];
        if (type) {
            typeCondition = 'AND (l.type = ? OR (l.type IS NULL AND ? = "TRADES"))';
            params.push(type, type);
        }

        const [lists] = await db.query(`
            SELECT 
                l.list_id,
                l.name,
                l.description,
                l.color,
                COALESCE(l.type, 'TRADES') AS type,
                l.created_at,
                COUNT(DISTINCT t.trade_id) AS trade_count,
                SUM(CASE WHEN t.status = 'OPEN' THEN 1 ELSE 0 END) AS open_count,
                SUM(CASE WHEN t.status = 'CLOSED' THEN 1 ELSE 0 END) AS closed_count,
                COALESCE(SUM(t.entry_price * t.quantity), 0) AS total_capital,
                COALESCE(SUM(t.total_pnl), 0) AS total_pnl,
                SUM(CASE WHEN t.status = 'CLOSED' AND t.total_pnl > 0 THEN 1 ELSE 0 END) AS win_count,
                COALESCE(GROUP_CONCAT(DISTINCT t.trade_id), '') AS trade_ids_str
            FROM trade_lists l
            LEFT JOIN trade_list_items li ON l.list_id = li.list_id
            LEFT JOIN trades t ON li.trade_id = t.trade_id AND t.is_deleted = FALSE AND t.admin_id = ?
            WHERE l.admin_id = ? ${typeCondition}
            GROUP BY l.list_id
            ORDER BY l.created_at DESC
        `, params);

        const mappedLists = lists.map(l => ({
            ...l,
            trade_ids: l.trade_ids_str ? l.trade_ids_str.split(',').map(Number) : []
        }));

        res.json({ success: true, lists: mappedLists });
    } catch (err) {
        console.error('getTradeLists error:', err);
        res.status(500).json({ success: false, message: 'Failed to fetch trade lists', error: err.message });
    }
};

// CREATE NEW TRADE LIST
export const createTradeList = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { name, description, color, type } = req.body;
        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, message: 'List name is required' });
        }

        const listType = (type || 'TRADES').trim().toUpperCase();

        const [result] = await db.query(
            `INSERT INTO trade_lists (admin_id, name, description, color, type) VALUES (?, ?, ?, ?, ?)`,
            [adminId, name.trim(), description ? description.trim() : null, color || '#d4af37', listType]
        );

        res.status(201).json({
            success: true,
            message: 'Trade list created successfully',
            list: {
                list_id: result.insertId,
                name: name.trim(),
                description: description ? description.trim() : null,
                color: color || '#d4af37',
                type: listType
            }
        });
    } catch (err) {
        console.error('createTradeList error:', err);
        res.status(500).json({ success: false, message: 'Failed to create trade list', error: err.message });
    }
};

// DELETE TRADE LIST
export const deleteTradeList = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { list_id } = req.params;

        // 1. Delete associated trade_list_items first so foreign key constraints never block deletion
        await db.query(
            `DELETE FROM trade_list_items WHERE list_id = ?`,
            [list_id]
        );

        // 2. Delete the list record
        const [result] = await db.query(
            `DELETE FROM trade_lists WHERE list_id = ? AND admin_id = ?`,
            [list_id, adminId]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ success: false, message: 'List not found' });
        }

        res.json({ success: true, message: 'List deleted successfully' });
    } catch (err) {
        console.error('deleteTradeList error:', err);
        res.status(500).json({ success: false, message: 'Failed to delete trade list', error: err.message });
    }
};

// ADD TRADES TO LIST (Enforces: each trade belongs to at most ONE list)
export const addTradesToList = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { list_id } = req.params;
        const { trade_ids } = req.body;

        if (!Array.isArray(trade_ids) || trade_ids.length === 0) {
            return res.status(400).json({ success: false, message: 'At least one trade ID is required' });
        }

        // Verify list exists for this admin
        const [[list]] = await db.query(
            `SELECT list_id FROM trade_lists WHERE list_id = ? AND admin_id = ?`,
            [list_id, adminId]
        );
        if (!list) {
            return res.status(404).json({ success: false, message: 'List not found' });
        }

        // Remove these trades from any previous list so a trade can only belong to ONE list
        await db.query(
            `DELETE FROM trade_list_items WHERE trade_id IN (?)`,
            [trade_ids]
        );

        // Insert new association
        const values = trade_ids.map(tid => [list_id, tid]);
        await db.query(
            `INSERT IGNORE INTO trade_list_items (list_id, trade_id) VALUES ?`,
            [values]
        );

        res.json({ success: true, message: `Moved ${trade_ids.length} trade(s) to list` });
    } catch (err) {
        console.error('addTradesToList error:', err);
        res.status(500).json({ success: false, message: 'Failed to add trades to list', error: err.message });
    }
};

// REMOVE TRADES FROM LIST
export const removeTradesFromList = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { list_id } = req.params;
        const { trade_ids } = req.body;

        if (!Array.isArray(trade_ids) || trade_ids.length === 0) {
            return res.status(400).json({ success: false, message: 'At least one trade ID is required' });
        }

        const [[list]] = await db.query(
            `SELECT list_id FROM trade_lists WHERE list_id = ? AND admin_id = ?`,
            [list_id, adminId]
        );
        if (!list) {
            return res.status(404).json({ success: false, message: 'List not found' });
        }

        await db.query(
            `DELETE FROM trade_list_items WHERE list_id = ? AND trade_id IN (?)`,
            [list_id, trade_ids]
        );

        res.json({ success: true, message: 'Trade(s) removed from list' });
    } catch (err) {
        console.error('removeTradesFromList error:', err);
        res.status(500).json({ success: false, message: 'Failed to remove trades from list', error: err.message });
    }
};

// REMOVE SINGLE TRADE FROM ANY LIST
export const removeTradeFromAllLists = async (req, res) => {
    try {
        const adminId = req.user.id;
        const { trade_id } = req.params;

        const [[trade]] = await db.query(
            `SELECT trade_id FROM trades WHERE trade_id = ? AND admin_id = ?`,
            [trade_id, adminId]
        );
        if (!trade) {
            return res.status(404).json({ success: false, message: 'Trade not found' });
        }

        await db.query(`DELETE FROM trade_list_items WHERE trade_id = ?`, [trade_id]);
        res.json({ success: true, message: 'Trade removed from list' });
    } catch (err) {
        console.error('removeTradeFromAllLists error:', err);
        res.status(500).json({ success: false, message: 'Failed to remove trade from list', error: err.message });
    }
};

// 🔹 MOVE TRADE TO PORTFOLIO (Switch full or partial qty to LONG TERM conviction holding)
export const moveToPortfolio = async (req, res) => {
    try {
        await ensureTradeLifecycleSchema();
        const adminId = req.user.id;
        const { trade_id } = req.params;
        const { move_quantity, notes, move_date } = req.body || {};

        const [[trade]] = await db.query(
            `SELECT * FROM trades WHERE trade_id = ? AND admin_id = ? AND is_deleted = FALSE`,
            [trade_id, adminId]
        );

        if (!trade) {
            return res.status(404).json({ message: "Trade not found" });
        }

        const totalQty = Number(trade.quantity);
        const avgEntry = Number(trade.entry_price);
        const reqMoveQty = move_quantity ? Number(move_quantity) : totalQty;
        if (isNaN(reqMoveQty) || reqMoveQty <= 0 || reqMoveQty > totalQty) {
            return res.status(400).json({ message: `Move quantity must be between 1 and ${totalQty}` });
        }

        const rootId = trade.root_trade_id || Number(trade_id);
        const transferDate = move_date || new Date().toISOString().split('T')[0];

        if (reqMoveQty < totalQty) {
            const remainingOpenQty = totalQty - reqMoveQty;

            if (!trade.root_trade_id) {
                await db.query(`UPDATE trades SET root_trade_id = ? WHERE trade_id = ?`, [rootId, trade_id]);
            }

            // Reduce open trade qty
            await db.query(
                `UPDATE trades SET quantity = ? WHERE trade_id = ? AND admin_id = ?`,
                [remainingOpenQty, trade_id, adminId]
            );

            // Create Long-Term Portfolio holding for moved portion
            const [insertRes] = await db.query(
                `INSERT INTO trades (
                    stock_name, trade_type, mode, leverage, entry_price,
                    quantity, target, stop_loss, strategy, conviction_level,
                    entry_nifty_mood, entry_notes, trade_date, status,
                    admin_id, created_at, parent_trade_id, root_trade_id
                )
                VALUES (?, ?, 'LONG TERM', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?)`,
                [
                    trade.stock_name,
                    trade.trade_type,
                    trade.entry_price,
                    reqMoveQty,
                    trade.target,
                    trade.stop_loss,
                    trade.strategy,
                    trade.conviction_level,
                    trade.entry_nifty_mood,
                    trade.entry_notes,
                    trade.trade_date,
                    adminId,
                    trade.created_at || new Date(),
                    Number(trade_id),
                    rootId,
                ]
            );
            const newPortfolioId = insertRes.insertId;

            const [clients] = await db.query(`SELECT client_id FROM trade_clients WHERE trade_id = ?`, [trade_id]);
            if (clients.length > 0) {
                await db.query(`INSERT INTO trade_clients (trade_id, client_id) VALUES ?`, [clients.map(c => [newPortfolioId, c.client_id])]);
            }

            const [existingNotes] = await db.query(`SELECT note_text, created_at FROM trade_notes WHERE trade_id = ?`, [trade_id]);
            if (existingNotes.length > 0) {
                await db.query(
                    `INSERT INTO trade_notes (trade_id, note_text, created_at) VALUES ?`,
                    [existingNotes.map(n => [newPortfolioId, n.note_text, n.created_at])]
                );
            }

            const transferNote = `📦 Partial Transfer to Long-Term Portfolio: Moved ${reqMoveQty} qty @ Avg ₹${avgEntry.toFixed(2)} to Portfolio (${remainingOpenQty} qty left in ${trade.mode}).${notes ? ` Notes: "${notes.trim()}"` : ''}`;
            await db.query(`INSERT INTO trade_notes (trade_id, note_text) VALUES ?`, [[[trade_id, transferNote], [newPortfolioId, transferNote]]]);

            await recordTradeTransaction({
                trade_id: rootId,
                admin_id: adminId,
                type: 'MOVE_TO_PORTFOLIO',
                quantity: reqMoveQty,
                price: avgEntry,
                pnl: null,
                transaction_date: transferDate,
                notes: notes ? notes.trim() : `Moved ${reqMoveQty} shares to Long-Term Portfolio (${remainingOpenQty} kept in ${trade.mode})`,
                qty_before: totalQty,
                qty_after: remainingOpenQty,
                avg_price_before: avgEntry,
                avg_price_after: avgEntry,
                related_trade_id: newPortfolioId,
            });

            return res.json({
                success: true,
                partial: true,
                portfolio_trade_id: newPortfolioId,
                moved_quantity: reqMoveQty,
                remaining_quantity: remainingOpenQty,
                message: `Moved ${reqMoveQty} shares to Long-Term Portfolio. ${remainingOpenQty} shares remain active.`
            });
        }

        await db.query(
            `UPDATE trades 
             SET mode = 'LONG TERM', leverage = 1, root_trade_id = COALESCE(root_trade_id, ?)
             WHERE trade_id = ? AND admin_id = ? AND is_deleted = FALSE`,
            [rootId, trade_id, adminId]
        );

        const transferNote = `📦 Moved to Long-Term Portfolio: ${totalQty} shares @ Avg ₹${avgEntry.toFixed(2)} transitioned from ${trade.mode} to LONG TERM holding.${notes ? ` Notes: "${notes.trim()}"` : ''}`;
        await db.query(`INSERT INTO trade_notes (trade_id, note_text) VALUES (?, ?)`, [trade_id, transferNote]);

        try {
            await recordTradeTransaction({
                trade_id: rootId,
                admin_id: adminId,
                type: 'MOVE_TO_PORTFOLIO',
                quantity: totalQty,
                price: avgEntry,
                pnl: null,
                transaction_date: transferDate,
                notes: notes ? notes.trim() : `Moved entire remaining ${totalQty} shares from ${trade.mode} to Long-Term Portfolio`,
                qty_before: totalQty,
                qty_after: totalQty,
                avg_price_before: avgEntry,
                avg_price_after: avgEntry,
                related_trade_id: Number(trade_id),
            });
        } catch (tErr) {
            console.error('Failed to record MOVE_TO_PORTFOLIO transaction:', tErr);
        }

        res.json({ success: true, message: "Trade successfully moved to Long-Term Portfolio" });
    } catch (error) {
        console.error("Move to portfolio error:", error);
        res.status(500).json({ message: "Failed to move trade to portfolio", error: error.message });
    }
};

// 🔹 MOVE FROM PORTFOLIO TO ACTIVE TRADES (Switch back to SWING trading)
export const moveToTrades = async (req, res) => {
    try {
        const { trade_id } = req.params;
        const [result] = await db.query(
            `UPDATE trades 
             SET mode = 'SWING', leverage = 1 
             WHERE trade_id = ? AND admin_id = ? AND is_deleted = FALSE`,
            [trade_id, req.user.id]
        );

        if (result.affectedRows === 0) {
            return res.status(404).json({ message: "Holding not found" });
        }

        res.json({ success: true, message: "Holding successfully moved to Active Trades (Swing)" });
    } catch (error) {
        console.error("Move to trades error:", error);
        res.status(500).json({ message: "Failed to move holding to active trades", error: error.message });
    }
};

// 🔹 APPLY CORPORATE ACTION (STOCK SPLIT, BONUS ISSUE, REVERSE SPLIT, CUSTOM ADJUSTMENT)
export const applyCorporateAction = async (req, res) => {
    try {
        const { trade_id } = req.params;
        const adminId = req.user.id;
        const {
            action_type,      // 'STOCK_SPLIT' | 'BONUS_ISSUE' | 'REVERSE_SPLIT' | 'CUSTOM_ADJUSTMENT'
            ratio_from = 1,   // e.g. 1
            ratio_to = 1,     // e.g. 10
            adjust_target_sl = true,
            ex_date,
            notes,
            custom_quantity,
            custom_entry_price
        } = req.body;

        const [[trade]] = await db.query(
            `SELECT * FROM trades WHERE trade_id = ? AND admin_id = ? AND is_deleted = FALSE`,
            [trade_id, adminId]
        );

        if (!trade) {
            return res.status(404).json({ success: false, message: 'Position not found' });
        }

        const oldQty = Number(trade.quantity);
        const oldPrice = Number(trade.entry_price);
        const oldTarget = trade.target ? Number(trade.target) : null;
        const oldStopLoss = trade.stop_loss ? Number(trade.stop_loss) : null;
        const oldInvested = (oldPrice * oldQty) / (Number(trade.leverage) || 1);

        let newQty = oldQty;
        let newPrice = oldPrice;
        let newTarget = oldTarget;
        let newStopLoss = oldStopLoss;
        let multiplier = 1;
        let actionLabel = 'Corporate Action';
        let ratioStr = `${ratio_from}:${ratio_to}`;

        const numFrom = parseFloat(ratio_from) || 1;
        const numTo = parseFloat(ratio_to) || 1;

        if (action_type === 'STOCK_SPLIT') {
            // e.g. 1:10 split (1 old share becomes 10 new shares)
            multiplier = numTo / numFrom;
            if (multiplier <= 0 || isNaN(multiplier)) {
                return res.status(400).json({ success: false, message: 'Invalid split ratio' });
            }
            newQty = Math.round(oldQty * multiplier);
            newPrice = Number((oldPrice / multiplier).toFixed(4));
            actionLabel = `Stock Split (${ratio_from}:${ratio_to})`;
        } else if (action_type === 'BONUS_ISSUE') {
            // e.g. 1:1 bonus (1 bonus for every 1 held => multiplier = 2)
            // e.g. 2:1 bonus (2 bonus for every 1 held => multiplier = 3)
            multiplier = 1 + (numTo / numFrom);
            if (multiplier <= 0 || isNaN(multiplier)) {
                return res.status(400).json({ success: false, message: 'Invalid bonus ratio' });
            }
            newQty = Math.round(oldQty * multiplier);
            newPrice = Number((oldPrice / multiplier).toFixed(4));
            actionLabel = `Bonus Issue (${ratio_to}:${ratio_from})`;
        } else if (action_type === 'REVERSE_SPLIT') {
            // e.g. 10:1 consolidation (10 old shares become 1 new share)
            multiplier = numTo / numFrom;
            if (multiplier <= 0 || isNaN(multiplier)) {
                return res.status(400).json({ success: false, message: 'Invalid reverse split ratio' });
            }
            newQty = Math.max(1, Math.round(oldQty * multiplier));
            newPrice = Number((oldPrice / multiplier).toFixed(4));
            actionLabel = `Reverse Split / Consolidation (${ratio_from}:${ratio_to})`;
        } else if (action_type === 'CUSTOM_ADJUSTMENT') {
            if (custom_quantity && Number(custom_quantity) > 0) {
                newQty = Math.round(Number(custom_quantity));
            }
            if (custom_entry_price && Number(custom_entry_price) > 0) {
                newPrice = Number(Number(custom_entry_price).toFixed(4));
            }
            actionLabel = 'Custom Position Adjustment';
            ratioStr = 'Custom';
        } else {
            return res.status(400).json({ success: false, message: 'Unknown corporate action type' });
        }

        // Target and Stop Loss adjustments
        if (adjust_target_sl && multiplier !== 1) {
            if (newTarget !== null) newTarget = Number((newTarget / multiplier).toFixed(2));
            if (newStopLoss !== null) newStopLoss = Number((newStopLoss / multiplier).toFixed(2));
        }

        // Apply Update to trades table
        await db.query(
            `UPDATE trades 
             SET quantity = ?, entry_price = ?, target = ?, stop_loss = ?
             WHERE trade_id = ?`,
            [newQty, newPrice, newTarget, newStopLoss, trade_id]
        );

        // Proportionately update trade_clients if client accounts are assigned
        if (multiplier !== 1) {
            try {
                const [clients] = await db.query(
                    `SELECT client_id, quantity FROM trade_clients WHERE trade_id = ?`,
                    [trade_id]
                );
                for (const c of clients) {
                    if (c.quantity) {
                        const updatedClientQty = Math.round(Number(c.quantity) * multiplier);
                        await db.query(
                            `UPDATE trade_clients SET quantity = ? WHERE trade_id = ? AND client_id = ?`,
                            [updatedClientQty, trade_id, c.client_id]
                        );
                    }
                }
            } catch (err) {
                console.error("Non-fatal: client allocation update error:", err);
            }
        }

        // Insert Audit Journal Note
        const dateStr = ex_date || new Date().toISOString().split('T')[0];
        const newInvested = (newPrice * newQty) / (Number(trade.leverage) || 1);
        const auditNote = `🏛️ Corporate Action Applied: ${actionLabel} (Ex-Date: ${dateStr}).
Qty adjusted: ${oldQty} → ${newQty} shares.
Avg Entry Price adjusted: ₹${oldPrice.toFixed(2)} → ₹${newPrice.toFixed(2)}.
Cost Basis: ₹${oldInvested.toLocaleString('en-IN', { maximumFractionDigits: 2 })} → ₹${newInvested.toLocaleString('en-IN', { maximumFractionDigits: 2 })} (Preserved).${notes ? `\nNotes: "${notes.trim()}"` : ''}`;

        await db.query(
            `INSERT INTO trade_notes (trade_id, note_text, created_at) VALUES (?, ?, NOW())`,
            [trade_id, auditNote]
        );

        try {
            const rootId = trade.root_trade_id || Number(trade_id);
            await recordTradeTransaction({
                trade_id: rootId,
                admin_id: adminId,
                type: 'CORPORATE_ACTION',
                quantity: newQty,
                price: newPrice,
                pnl: null,
                transaction_date: dateStr,
                notes: `${actionLabel}${notes ? `: ${notes.trim()}` : ''}`,
                qty_before: oldQty,
                qty_after: newQty,
                avg_price_before: oldPrice,
                avg_price_after: newPrice,
                related_trade_id: Number(trade_id),
            });
        } catch (tErr) {
            console.error('Failed to record corporate action transaction:', tErr);
        }

        res.json({
            success: true,
            message: `${actionLabel} applied successfully`,
            adjusted: {
                trade_id: Number(trade_id),
                stock_name: trade.stock_name,
                old_quantity: oldQty,
                new_quantity: newQty,
                old_entry_price: oldPrice,
                new_entry_price: newPrice,
                target: newTarget,
                stop_loss: newStopLoss,
                action_type,
                ratio: ratioStr
            }
        });
    } catch (error) {
        console.error("applyCorporateAction error:", error);
        res.status(500).json({ success: false, message: "Failed to apply corporate action", error: error.message });
    }
};

// 🔹 BULK SYNC TRADES (Desktop Excel Spreadsheet Mode — batch create open/closed & close/update existing)
export const bulkSyncTrades = async (req, res) => {
    try {
        await ensureTradeLifecycleSchema();
        const adminId = req.user.id;
        const { creates = [], updates = [] } = req.body || {};

        if (!Array.isArray(creates) || !Array.isArray(updates) || (creates.length === 0 && updates.length === 0)) {
            return res.status(400).json({ success: false, message: 'No spreadsheet changes to save.' });
        }

        // Load user's valid clients once for ownership validation & default fallback
        const [ownedClients] = await db.query(
            `SELECT client_id FROM clients WHERE admin_id = ? AND is_deleted = FALSE AND status = 'ACTIVE'`,
            [adminId]
        );
        const ownedClientSet = new Set(ownedClients.map(c => Number(c.client_id)));
        const fallbackClientId = ownedClients.length > 0 ? Number(ownedClients[0].client_id) : null;

        let createdCount = 0;
        let updatedCount = 0;
        let closedCount = 0;
        const rowErrors = [];

        // 1. Batch Create Open or Already-Closed Historical Trades
        for (let i = 0; i < creates.length; i++) {
            const row = creates[i];
            const stockName = String(row.stock_name || '').trim().toUpperCase();
            const entryPrice = Number(row.entry_price);
            const quantity = Number(row.quantity);
            const tradeType = String(row.trade_type || 'LONG').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
            const modeRaw = String(row.mode || 'SWING').trim().toUpperCase().replace(/\s+/g, ' ');
            const mode = modeRaw === 'LONGTERM' ? 'LONG TERM' : (['INTRADAY', 'SWING', 'MTF', 'LONG TERM'].includes(modeRaw) ? modeRaw : 'SWING');
            const leverage = mode === 'LONG TERM' || mode === 'SWING' ? 1 : (Number(row.leverage) || 1);
            const status = String(row.status || 'OPEN').toUpperCase() === 'CLOSED' ? 'CLOSED' : 'OPEN';
            const tradeDate = row.trade_date || new Date().toISOString().split('T')[0];

            if (!stockName || isNaN(entryPrice) || entryPrice <= 0 || isNaN(quantity) || quantity <= 0) {
                rowErrors.push(`New Row #${i + 1}: Valid Symbol, Entry Price, and Quantity are required.`);
                continue;
            }
            if (!isValidYear(tradeDate)) {
                rowErrors.push(`New Row #${i + 1} (${stockName}): Invalid Entry Date year.`);
                continue;
            }

            let exitPrice = row.exit_price !== '' && row.exit_price !== null && row.exit_price !== undefined ? Number(row.exit_price) : null;
            let exitDate = row.exit_date || null;
            let totalPnl = null;

            if (status === 'CLOSED') {
                if (!exitPrice || isNaN(exitPrice) || exitPrice <= 0) {
                    rowErrors.push(`New Row #${i + 1} (${stockName}): Exit Price is required for CLOSED trades.`);
                    continue;
                }
                if (exitDate && !isValidYear(exitDate)) {
                    rowErrors.push(`New Row #${i + 1} (${stockName}): Invalid Exit Date year.`);
                    continue;
                }
                if (!exitDate) exitDate = tradeDate;
                totalPnl = tradeType === 'SHORT'
                    ? Number(((entryPrice - exitPrice) * quantity).toFixed(2))
                    : Number(((exitPrice - entryPrice) * quantity).toFixed(2));
            }

            const clientIds = Array.isArray(row.client_ids)
                ? row.client_ids.map(Number).filter(cid => ownedClientSet.has(cid))
                : [];
            const effectiveClientIds = clientIds.length > 0 ? clientIds : (fallbackClientId ? [fallbackClientId] : []);
            if (effectiveClientIds.length === 0) {
                rowErrors.push(`New Row #${i + 1} (${stockName}): Please create at least one Active Demat Account first.`);
                continue;
            }

            const rawTarget = row.target !== '' && row.target !== null && row.target !== undefined ? Number(row.target) : null;
            const target = rawTarget !== null && Number.isFinite(rawTarget) ? rawTarget : null;
            const rawSl = row.stop_loss !== '' && row.stop_loss !== null && row.stop_loss !== undefined ? Number(row.stop_loss) : null;
            const stopLoss = rawSl !== null && Number.isFinite(rawSl) ? rawSl : null;
            const entryNotes = row.entry_notes ? String(row.entry_notes).trim() : null;
            const exitNotes = row.exit_notes ? String(row.exit_notes).trim() : null;
            const exitReason = row.exit_reason ? String(row.exit_reason).trim() : (status === 'CLOSED' ? 'TARGET_HIT' : null);

            const [insertResult] = await db.query(
                `INSERT INTO trades (
                    stock_name, trade_type, mode, leverage, entry_price,
                    quantity, target, stop_loss, strategy, entry_notes,
                    trade_date, status, exit_price, exit_reason,
                    conclusion, exit_notes, total_pnl, exit_date, closed_at, admin_id
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    stockName,
                    tradeType,
                    mode,
                    leverage,
                    entryPrice,
                    Math.round(quantity),
                    target,
                    stopLoss,
                    row.strategy || null,
                    entryNotes,
                    tradeDate,
                    status,
                    status === 'CLOSED' ? exitPrice : null,
                    status === 'CLOSED' ? exitReason : null,
                    status === 'CLOSED' ? exitNotes : null,
                    status === 'CLOSED' ? exitNotes : null,
                    totalPnl,
                    status === 'CLOSED' ? exitDate : null,
                    status === 'CLOSED' ? new Date() : null,
                    adminId,
                ]
            );

            const newTradeId = insertResult.insertId;
            await db.query(
                `INSERT INTO trade_clients (trade_id, client_id) VALUES ?`,
                [effectiveClientIds.map(cid => [newTradeId, cid])]
            );

            try {
                await recordTradeTransaction({
                    trade_id: newTradeId,
                    admin_id: adminId,
                    type: tradeType === 'SHORT' ? 'INITIAL_SHORT' : 'INITIAL_BUY',
                    quantity: Math.round(quantity),
                    price: entryPrice,
                    pnl: null,
                    transaction_date: tradeDate,
                    notes: entryNotes || 'Added via Excel Sheet Mode',
                    qty_before: 0,
                    qty_after: Math.round(quantity),
                    avg_price_before: 0,
                    avg_price_after: entryPrice,
                    related_trade_id: newTradeId,
                });

                if (status === 'CLOSED') {
                    await recordTradeTransaction({
                        trade_id: newTradeId,
                        admin_id: adminId,
                        type: 'FULL_EXIT',
                        quantity: Math.round(quantity),
                        price: exitPrice,
                        pnl: totalPnl,
                        transaction_date: exitDate,
                        notes: exitNotes || exitReason || 'Historical Exit (Excel Sheet)',
                        qty_before: Math.round(quantity),
                        qty_after: 0,
                        avg_price_before: entryPrice,
                        avg_price_after: entryPrice,
                        related_trade_id: newTradeId,
                    });
                }
            } catch (trxErr) {
                console.error('Non-fatal bulk create transaction log error:', trxErr.message);
            }
            if (status === 'CLOSED') {
                closedCount++;
            }
            createdCount++;
        }

        // 2. Batch Update / Close Existing Open Trades from Sheet
        for (let i = 0; i < updates.length; i++) {
            const row = updates[i];
            const tradeId = Number(row.trade_id);
            if (!tradeId) continue;

            const [[existing]] = await db.query(
                `SELECT * FROM trades WHERE trade_id = ? AND admin_id = ? AND is_deleted = FALSE`,
                [tradeId, adminId]
            );
            if (!existing) continue;

            const entryPrice = row.entry_price !== undefined ? Number(row.entry_price) : Number(existing.entry_price);
            const quantity = row.quantity !== undefined ? Math.round(Number(row.quantity)) : Number(existing.quantity);
            const tradeType = row.trade_type ? (String(row.trade_type).toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG') : existing.trade_type;
            const rawUpdTarget = row.target === '' || row.target === null ? null : (row.target !== undefined ? Number(row.target) : existing.target);
            const target = rawUpdTarget !== null && Number.isFinite(Number(rawUpdTarget)) ? Number(rawUpdTarget) : null;
            const rawUpdSl = row.stop_loss === '' || row.stop_loss === null ? null : (row.stop_loss !== undefined ? Number(row.stop_loss) : existing.stop_loss);
            const stopLoss = rawUpdSl !== null && Number.isFinite(Number(rawUpdSl)) ? Number(rawUpdSl) : null;
            const tradeDate = row.trade_date !== undefined ? row.trade_date : existing.trade_date;
            const entryNotes = row.entry_notes !== undefined ? (row.entry_notes ? String(row.entry_notes).trim() : null) : existing.entry_notes;
            const nextStatus = row.status ? String(row.status).toUpperCase() : existing.status;

            if (isNaN(entryPrice) || entryPrice <= 0 || isNaN(quantity) || quantity <= 0) {
                rowErrors.push(`Existing Trade (${existing.stock_name}): Entry Price and Qty must be positive.`);
                continue;
            }
            if (tradeDate && !isValidYear(tradeDate)) {
                rowErrors.push(`Existing Trade (${existing.stock_name}): Invalid Entry Date.`);
                continue;
            }

            if (nextStatus === 'CLOSED') {
                const exitPrice = row.exit_price !== '' && row.exit_price !== null && row.exit_price !== undefined
                    ? Number(row.exit_price)
                    : Number(existing.exit_price);
                if (!exitPrice || isNaN(exitPrice) || exitPrice <= 0) {
                    rowErrors.push(`Existing Trade (${existing.stock_name}): Exit Price is required to close.`);
                    continue;
                }
                const exitDate = row.exit_date || new Date().toISOString().split('T')[0];
                if (!isValidYear(exitDate)) {
                    rowErrors.push(`Existing Trade (${existing.stock_name}): Invalid Exit Date.`);
                    continue;
                }
                const exitNotes = row.exit_notes !== undefined ? (row.exit_notes ? String(row.exit_notes).trim() : null) : existing.exit_notes;
                const exitReason = row.exit_reason || existing.exit_reason || 'TARGET_HIT';
                const pnl = tradeType === 'SHORT'
                    ? Number(((entryPrice - exitPrice) * quantity).toFixed(2))
                    : Number(((exitPrice - entryPrice) * quantity).toFixed(2));
                const rootId = existing.root_trade_id || tradeId;

                await db.query(
                    `UPDATE trades
                     SET entry_price = ?, quantity = ?, target = ?, stop_loss = ?, trade_date = ?,
                         entry_notes = ?, status = 'CLOSED', exit_price = ?, exit_date = ?,
                         exit_reason = ?, exit_notes = ?, conclusion = ?, total_pnl = ?,
                         root_trade_id = COALESCE(root_trade_id, ?), closed_at = COALESCE(closed_at, NOW())
                     WHERE trade_id = ? AND admin_id = ?`,
                    [entryPrice, quantity, target, stopLoss, tradeDate, entryNotes, exitPrice, exitDate, exitReason, exitNotes, exitNotes, pnl, rootId, tradeId, adminId]
                );

                if (existing.status === 'OPEN') {
                    try {
                        await recordTradeTransaction({
                            trade_id: rootId,
                            admin_id: adminId,
                            type: 'FULL_EXIT',
                            quantity,
                            price: exitPrice,
                            pnl,
                            transaction_date: exitDate,
                            notes: exitNotes || exitReason || 'Closed via Excel Sheet Mode',
                            qty_before: Number(existing.quantity),
                            qty_after: 0,
                            avg_price_before: Number(existing.entry_price),
                            avg_price_after: entryPrice,
                            related_trade_id: tradeId,
                        });
                    } catch (trxErr) {
                        console.error('Non-fatal bulk close transaction log error:', trxErr.message);
                    }
                    closedCount++;
                }
            } else {
                await db.query(
                    `UPDATE trades
                     SET entry_price = ?, quantity = ?, target = ?, stop_loss = ?, trade_date = ?, entry_notes = ?
                     WHERE trade_id = ? AND admin_id = ?`,
                    [entryPrice, quantity, target, stopLoss, tradeDate, entryNotes, tradeId, adminId]
                );
            }
            updatedCount++;
        }

        if (rowErrors.length > 0 && createdCount === 0 && updatedCount === 0) {
            return res.status(400).json({ success: false, message: rowErrors[0], errors: rowErrors });
        }

        res.json({
            success: true,
            createdCount,
            updatedCount,
            closedCount,
            errors: rowErrors,
            message: `Saved ${createdCount} new trade(s) and updated ${updatedCount} trade(s)${closedCount ? ` (${closedCount} closed)` : ''}.`
        });
    } catch (error) {
        console.error('bulkSyncTrades error:', error);
        res.status(500).json({ success: false, message: 'Bulk spreadsheet sync failed', error: error.message });
    }
};
