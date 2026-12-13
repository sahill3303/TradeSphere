import db from '../config/db.js';
import bcrypt from 'bcrypt';

export const runMigrations = async () => {
    console.log('Running database migrations...');
    try {
        // 1. Check if columns exist in `admins` table
        const [columns] = await db.query(
            `SELECT COLUMN_NAME 
             FROM INFORMATION_SCHEMA.COLUMNS 
             WHERE TABLE_SCHEMA = DATABASE() 
               AND TABLE_NAME = 'admins'`
        );
        
        const columnNames = columns.map(c => c.COLUMN_NAME.toLowerCase());
        
        // Add is_frozen if it doesn't exist
        if (!columnNames.includes('is_frozen')) {
            console.log('Migrating: Adding is_frozen column to admins...');
            await db.query('ALTER TABLE admins ADD COLUMN is_frozen BOOLEAN DEFAULT FALSE');
        }
        
        // Add subscription_expires_at if it doesn't exist
        if (!columnNames.includes('subscription_expires_at')) {
            console.log('Migrating: Adding subscription_expires_at column to admins...');
            await db.query('ALTER TABLE admins ADD COLUMN subscription_expires_at TIMESTAMP NULL DEFAULT NULL');
        }
        
        // Add last_login_at if it doesn't exist
        if (!columnNames.includes('last_login_at')) {
            console.log('Migrating: Adding last_login_at column to admins...');
            await db.query('ALTER TABLE admins ADD COLUMN last_login_at TIMESTAMP NULL DEFAULT NULL');
        }

        // Add login_count if it doesn't exist
        if (!columnNames.includes('login_count')) {
            console.log('Migrating: Adding login_count column to admins...');
            await db.query('ALTER TABLE admins ADD COLUMN login_count INT DEFAULT 0');
        }

        // Add must_reset_password if it doesn't exist
        if (!columnNames.includes('must_reset_password')) {
            console.log('Migrating: Adding must_reset_password column to admins...');
            await db.query('ALTER TABLE admins ADD COLUMN must_reset_password BOOLEAN DEFAULT FALSE');
        }

        // Security: Scrub any plaintext passwords from the database
        if (columnNames.includes('password_plain')) {
            console.log('Migrating: Sanitizing and scrubbing plaintext passwords for user privacy...');
            await db.query('UPDATE admins SET password_plain = NULL');
        }

        // 2. Check if a superadmin exists
        const [superadmins] = await db.query(
            "SELECT id FROM admins WHERE role = 'superadmin' LIMIT 1"
        );
        
        if (superadmins.length === 0) {
            console.log('Migrating: Seeding default superadmin...');
            const email = process.env.SUPERADMIN_EMAIL || 'superadmin@tradesphere.com';
            const password = process.env.SUPERADMIN_PASSWORD || 'SuperAdmin123!';
            const passwordHash = await bcrypt.hash(password, 10);
            
            await db.query(
                `INSERT INTO admins (name, email, password_hash, role, password_plain) 
                 VALUES (?, ?, ?, 'superadmin', NULL)`,
                ['Super Admin', email, passwordHash]
            );
            console.log(`✅ Default Super Admin seeded successfully with email: ${email}`);
        } else {
            console.log('Super Admin already exists.');
        }

        // 3. Create Paper Trading and Virtual Portfolio Tables
        console.log('Checking Paper Trading tables...');
        await db.query(`
            CREATE TABLE IF NOT EXISTS paper_accounts (
                admin_id INT PRIMARY KEY,
                virtual_balance DECIMAL(15,2) DEFAULT 0.00,
                total_added_capital DECIMAL(15,2) DEFAULT 0.00,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
            )
        `);

        await db.query(`
            CREATE TABLE IF NOT EXISTS paper_trades (
                trade_id INT AUTO_INCREMENT PRIMARY KEY,
                admin_id INT NOT NULL,
                stock_name VARCHAR(255) NOT NULL,
                holding_type VARCHAR(50) DEFAULT 'TRADING',
                trade_type VARCHAR(50) DEFAULT 'SWING',
                leverage DECIMAL(5,2) DEFAULT 1.00,
                margin_used DECIMAL(15,2) DEFAULT NULL,
                broker_funding DECIMAL(15,2) DEFAULT NULL,
                entry_price DECIMAL(15,2) NOT NULL,
                quantity INT NOT NULL,
                target DECIMAL(15,2) DEFAULT NULL,
                stop_loss DECIMAL(15,2) DEFAULT NULL,
                strategy VARCHAR(255) DEFAULT NULL,
                conviction_level VARCHAR(50) DEFAULT NULL,
                notes TEXT DEFAULT NULL,
                trade_date DATE DEFAULT NULL,
                trade_mode VARCHAR(10) DEFAULT 'BUY',
                status VARCHAR(50) DEFAULT 'OPEN',
                exit_price DECIMAL(15,2) DEFAULT NULL,
                exit_date DATE DEFAULT NULL,
                exit_reason VARCHAR(255) DEFAULT NULL,
                realized_pnl DECIMAL(15,2) DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                closed_at TIMESTAMP NULL DEFAULT NULL,
                INDEX (admin_id),
                INDEX (status),
                FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
            )
        `);

        // Check if paper_trades needs new columns: trade_type, leverage, margin_used, broker_funding
        try {
            const [ptCols] = await db.query(
                `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'paper_trades'`
            );
            const ptColNames = ptCols.map(c => c.COLUMN_NAME.toLowerCase());
            if (!ptColNames.includes('trade_type')) {
                console.log('Migrating: Adding trade_type column to paper_trades...');
                await db.query(`ALTER TABLE paper_trades ADD COLUMN trade_type VARCHAR(50) DEFAULT 'SWING'`);
            }
            if (!ptColNames.includes('leverage')) {
                console.log('Migrating: Adding leverage column to paper_trades...');
                await db.query(`ALTER TABLE paper_trades ADD COLUMN leverage DECIMAL(5,2) DEFAULT 1.00`);
            }
            if (!ptColNames.includes('margin_used')) {
                console.log('Migrating: Adding margin_used column to paper_trades...');
                await db.query(`ALTER TABLE paper_trades ADD COLUMN margin_used DECIMAL(15,2) DEFAULT NULL`);
            }
            if (!ptColNames.includes('broker_funding')) {
                console.log('Migrating: Adding broker_funding column to paper_trades...');
                await db.query(`ALTER TABLE paper_trades ADD COLUMN broker_funding DECIMAL(15,2) DEFAULT NULL`);
            }
            if (!ptColNames.includes('trade_mode')) {
                console.log('Migrating: Adding trade_mode column to paper_trades...');
                await db.query(`ALTER TABLE paper_trades ADD COLUMN trade_mode VARCHAR(10) DEFAULT 'BUY'`);
            }
        } catch (e) {
            console.error('paper_trades column migration notice:', e.message);
        }
        console.log('✅ Paper Trading tables verified.');

        // 4. Clean up any orphaned watchlist symbols (symbols with no matching category)
        await db.query(`
            DELETE s FROM watchlist_symbols s
            LEFT JOIN watchlist_categories c ON s.admin_id = c.admin_id AND s.category = c.name
            WHERE c.id IS NULL
        `);
        console.log('✅ Orphaned watchlist symbols cleaned up.');

        // 5. Verify Trade Lists & Tagging Tables
        await db.query(`
            CREATE TABLE IF NOT EXISTS trade_lists (
                list_id INT AUTO_INCREMENT PRIMARY KEY,
                admin_id INT NOT NULL,
                name VARCHAR(100) NOT NULL,
                description TEXT DEFAULT NULL,
                color VARCHAR(20) DEFAULT '#d4af37',
                type VARCHAR(20) DEFAULT 'TRADES',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX (admin_id),
                FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
            )
        `);

        try {
            const [listCols] = await db.query(
                `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trade_lists'`
            );
            const listColNames = listCols.map(c => c.COLUMN_NAME.toLowerCase());
            if (!listColNames.includes('type')) {
                console.log('Migrating: Adding type column to trade_lists...');
                await db.query(`ALTER TABLE trade_lists ADD COLUMN type VARCHAR(20) DEFAULT 'TRADES'`);
            }
        } catch (e) {
            console.error('trade_lists column migration notice:', e.message);
        }

        await db.query(`
            CREATE TABLE IF NOT EXISTS trade_list_items (
                id INT AUTO_INCREMENT PRIMARY KEY,
                list_id INT NOT NULL,
                trade_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_list_trade (list_id, trade_id),
                INDEX (trade_id),
                FOREIGN KEY (list_id) REFERENCES trade_lists(list_id) ON DELETE CASCADE
            )
        `);
        console.log('✅ Trade lists and list items tables verified.');

        // 6. Verify Reference Note Logs Table & updated_at column
        await db.query(`
            CREATE TABLE IF NOT EXISTS reference_note_logs (
                id INT AUTO_INCREMENT PRIMARY KEY,
                note_id INT NOT NULL,
                admin_id INT NOT NULL,
                previous_title VARCHAR(255) DEFAULT NULL,
                new_title VARCHAR(255) DEFAULT NULL,
                previous_content LONGTEXT DEFAULT NULL,
                new_content LONGTEXT DEFAULT NULL,
                diff_summary JSON DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX (note_id),
                INDEX (admin_id),
                FOREIGN KEY (note_id) REFERENCES reference_notes(note_id) ON DELETE CASCADE
            )
        `);
        console.log('✅ Reference note logs table verified.');

        // 7. Verify Analysis Notes Table & Tenant Isolation (admin_id)
        await db.query(`
            CREATE TABLE IF NOT EXISTS analysis_notes (
                id INT AUTO_INCREMENT PRIMARY KEY,
                admin_id INT NOT NULL,
                title VARCHAR(255) NOT NULL,
                symbol VARCHAR(100) DEFAULT NULL,
                content TEXT,
                saved_price DECIMAL(15,2) DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX (admin_id),
                FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
            )
        `);

        try {
            const [analysisCols] = await db.query(
                `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'analysis_notes'`
            );
            const analysisColNames = analysisCols.map(c => c.COLUMN_NAME.toLowerCase());
            if (!analysisColNames.includes('admin_id')) {
                console.log('Migrating: Adding admin_id column to analysis_notes for tenant privacy...');
                const [firstAdmin] = await db.query('SELECT id FROM admins ORDER BY id ASC LIMIT 1');
                const defaultAdminId = firstAdmin[0]?.id || 1;
                await db.query(`ALTER TABLE analysis_notes ADD COLUMN admin_id INT NOT NULL DEFAULT ?`, [defaultAdminId]);
                await db.query(`ALTER TABLE analysis_notes ADD INDEX (admin_id)`);
                await db.query(`ALTER TABLE analysis_notes ADD CONSTRAINT fk_analysis_notes_admin FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE`);
                await db.query(`ALTER TABLE analysis_notes ALTER COLUMN admin_id DROP DEFAULT`);
            }
        } catch (e) {
            console.error('analysis_notes column migration notice:', e.message);
        }
        console.log('✅ Analysis notes multi-tenant isolation verified.');

        // 8. Verify Trade Transactions / Tranches Tables for Partial Buying & Selling
        await db.query(`
            CREATE TABLE IF NOT EXISTS trade_transactions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                trade_id INT NOT NULL,
                admin_id INT NOT NULL,
                type VARCHAR(20) NOT NULL,
                quantity INT NOT NULL,
                price DECIMAL(15,2) NOT NULL,
                pnl DECIMAL(15,2) DEFAULT NULL,
                transaction_date DATE NOT NULL,
                notes TEXT DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX (trade_id),
                INDEX (admin_id),
                FOREIGN KEY (trade_id) REFERENCES trades(trade_id) ON DELETE CASCADE,
                FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
            )
        `);

        await db.query(`
            CREATE TABLE IF NOT EXISTS paper_trade_transactions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                trade_id INT NOT NULL,
                admin_id INT NOT NULL,
                type VARCHAR(20) NOT NULL,
                quantity INT NOT NULL,
                price DECIMAL(15,2) NOT NULL,
                pnl DECIMAL(15,2) DEFAULT NULL,
                transaction_date DATE NOT NULL,
                notes TEXT DEFAULT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX (trade_id),
                INDEX (admin_id),
                FOREIGN KEY (trade_id) REFERENCES paper_trades(trade_id) ON DELETE CASCADE,
                FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
            )
        `);
        console.log('✅ Trade transactions & paper trade transactions tables verified.');

        // 8b. Ensure trade lifecycle columns on trades and trade_transactions (single ALTER statements for TiDB compatibility)
        try {
            const [tradeCols] = await db.query(
                `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trades'`
            );
            const tradeColNames = tradeCols.map(c => c.COLUMN_NAME.toLowerCase());
            if (!tradeColNames.includes('parent_trade_id')) {
                await db.query(`ALTER TABLE trades ADD COLUMN parent_trade_id INT DEFAULT NULL`);
            }
            if (!tradeColNames.includes('root_trade_id')) {
                await db.query(`ALTER TABLE trades ADD COLUMN root_trade_id INT DEFAULT NULL`);
            }
            try {
                const [idxRows] = await db.query(
                    `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trades' AND INDEX_NAME = 'idx_trades_root'`
                );
                if (!idxRows || idxRows.length === 0) {
                    await db.query(`ALTER TABLE trades ADD INDEX idx_trades_root (root_trade_id)`);
                }
            } catch (idxErr) {
                console.error('idx_trades_root notice:', idxErr.message);
            }

            const [txCols] = await db.query(
                `SELECT COLUMN_NAME, CHARACTER_MAXIMUM_LENGTH FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'trade_transactions'`
            );
            const txColNames = txCols.map(c => c.COLUMN_NAME.toLowerCase());
            const typeCol = txCols.find(c => c.COLUMN_NAME.toLowerCase() === 'type');
            if (typeCol && typeCol.CHARACTER_MAXIMUM_LENGTH && Number(typeCol.CHARACTER_MAXIMUM_LENGTH) < 32) {
                try {
                    await db.query(`ALTER TABLE trade_transactions MODIFY COLUMN type VARCHAR(32) NOT NULL`);
                } catch (modErr) {
                    console.error('trade_transactions.type modify notice:', modErr.message);
                }
            }
            const missingTxAlters = [
                ['qty_before', 'ALTER TABLE trade_transactions ADD COLUMN qty_before INT DEFAULT NULL'],
                ['qty_after', 'ALTER TABLE trade_transactions ADD COLUMN qty_after INT DEFAULT NULL'],
                ['avg_price_before', 'ALTER TABLE trade_transactions ADD COLUMN avg_price_before DECIMAL(15,2) DEFAULT NULL'],
                ['avg_price_after', 'ALTER TABLE trade_transactions ADD COLUMN avg_price_after DECIMAL(15,2) DEFAULT NULL'],
                ['related_trade_id', 'ALTER TABLE trade_transactions ADD COLUMN related_trade_id INT DEFAULT NULL'],
            ];
            for (const [colName, sql] of missingTxAlters) {
                if (!txColNames.includes(colName)) {
                    await db.query(sql);
                }
            }
        } catch (lifecycleErr) {
            console.error('trade lifecycle schema notice:', lifecycleErr.message);
        }

        // 9. Verify Chart Drawings & Account Workspace Preferences Table
        await db.query(`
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
        `);
        console.log('✅ Chart drawings & workspace prefs table verified.');

        console.log('✅ Database migrations and seed completed.');
    } catch (err) {
        console.error('❌ Migration failed:', err);
    }
};

