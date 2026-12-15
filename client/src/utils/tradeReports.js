import { downloadWorkbookXlsx } from './excelReport';

const cCurr = (v, tone) => (v != null && Number.isFinite(Number(v)) ? { v: Number(Number(v).toFixed(2)), type: 'currency', tone } : '—');
const cPct = (v, tone) => (v != null && Number.isFinite(Number(v)) ? { v: Number(Number(v).toFixed(2)), type: 'percent', tone } : '—');
const cInt = (v) => (v != null && Number.isFinite(Number(v)) ? { v: Math.round(Number(v)), type: 'int' } : '—');
const cBold = (v) => ({ v: String(v ?? ''), type: 'text', tone: 'bold' });

function fmtDateStr(val) {
    if (!val) return '—';
    const s = val instanceof Date ? val.toISOString() : String(val);
    const m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : s.slice(0, 10);
}

function calcHoldDays(startVal, endVal) {
    if (!startVal) return '—';
    const s = Date.parse(String(startVal).slice(0, 10) + 'T00:00:00Z');
    const e = endVal
        ? Date.parse(String(endVal).slice(0, 10) + 'T00:00:00Z')
        : Date.now();
    if (!Number.isFinite(s) || !Number.isFinite(e)) return '—';
    return Math.max(0, Math.round((e - s) / 86400000));
}

function resolveCmp(prices, stockName, fallback) {
    const raw = prices?.[stockName];
    if (raw != null) {
        const num = typeof raw === 'object' ? Number(raw.price) : Number(String(raw).replace(/,/g, ''));
        if (Number.isFinite(num) && num > 0) return num;
    }
    const fb = Number(fallback);
    return Number.isFinite(fb) ? fb : 0;
}

function resolveSide(t) {
    const raw = String(t.trade_type || t.trade_mode || 'LONG').toUpperCase();
    if (raw === 'SELL' || raw === 'SHORT') return 'SHORT';
    return 'LONG';
}

function resolveSetup(t) {
    if (t.mode) return String(t.mode).toUpperCase();
    if (t.holding_type === 'INVESTMENT' || t.trade_type === 'LONG TERM') return 'LONG TERM';
    if (t.trade_type && !['LONG', 'SHORT', 'BUY', 'SELL'].includes(String(t.trade_type).toUpperCase())) {
        return String(t.trade_type).toUpperCase();
    }
    return 'SWING';
}

function isPaperInvestment(t) {
    if (!t) return false;
    return t.holding_type === 'INVESTMENT' || String(t.trade_type || '').toUpperCase() === 'LONG TERM';
}

function todayFileDate() {
    return new Date().toISOString().slice(0, 10);
}

// ── 1. TRADES & JOURNAL COMPLETE WORKBOOK ────────────────────────────────────
export function downloadTradesWorkbook({ trades = [], deletedTrades = [], prices = {}, scopeLabel = 'All Accounts' }) {
    const active = trades.filter(t => t.status === 'OPEN');
    const closed = trades.filter(t => t.status === 'CLOSED');

    let activeCapitalTotal = 0;
    let activeUnrealizedTotal = 0;

    const activeColumns = [
        { header: '#', width: 6 },
        { header: 'Stock', width: 16 },
        { header: 'Side', width: 9 },
        { header: 'Setup', width: 12 },
        { header: 'Account', width: 18 },
        { header: 'Entry Date', width: 13 },
        { header: 'Qty', width: 9 },
        { header: 'Entry ₹', width: 14 },
        { header: 'Live CMP ₹', width: 14 },
        { header: 'Capital Deployed ₹', width: 19 },
        { header: 'Target ₹', width: 13 },
        { header: 'Stop Loss ₹', width: 13 },
        { header: 'Unrealized P&L ₹', width: 18 },
        { header: 'Return %', width: 12 },
        { header: 'Lists / Tags', width: 20 },
        { header: 'Notes', width: 34 },
    ];

    const activeRows = active.map((t, idx) => {
        const qty = Number(t.quantity || 0);
        const entry = Number(t.entry_price || 0);
        const lev = Number(t.leverage || 1) || 1;
        const deployed = (entry * qty) / lev;
        const cmp = resolveCmp(prices, t.stock_name, entry);
        const side = resolveSide(t);
        const pnl = side === 'SHORT' ? (entry - cmp) * qty : (cmp - entry) * qty;
        const retPct = deployed > 0 ? (pnl / deployed) * 100 : 0;

        activeCapitalTotal += deployed;
        activeUnrealizedTotal += pnl;

        const listsLabel = Array.isArray(t.lists) && t.lists.length
            ? t.lists.map(l => l.name).filter(Boolean).join(', ')
            : '—';

        return [
            cInt(idx + 1),
            cBold(t.stock_name),
            side,
            resolveSetup(t),
            t.client_name || '—',
            fmtDateStr(t.trade_date || t.created_at),
            cInt(qty),
            cCurr(entry),
            cCurr(cmp),
            cCurr(deployed),
            Number(t.target) > 0 ? cCurr(Number(t.target)) : '—',
            Number(t.stop_loss) > 0 ? cCurr(Number(t.stop_loss)) : '—',
            cCurr(pnl, 'signed'),
            cPct(retPct, 'signed'),
            listsLabel,
            t.notes || '',
        ];
    });

    if (active.length > 0) {
        const activeRetPct = activeCapitalTotal > 0 ? (activeUnrealizedTotal / activeCapitalTotal) * 100 : 0;
        activeRows.push({
            isTotal: true,
            cells: [
                '',
                `TOTAL (${active.length} Open)`,
                '', '', '', '', '', '', '',
                cCurr(activeCapitalTotal),
                '', '',
                cCurr(activeUnrealizedTotal, 'signed'),
                cPct(activeRetPct, 'signed'),
                '', '',
            ],
        });
    }

    let closedCapitalTotal = 0;
    let closedRealizedTotal = 0;
    let wins = 0;
    let losses = 0;

    const closedColumns = [
        { header: '#', width: 6 },
        { header: 'Stock', width: 16 },
        { header: 'Side', width: 9 },
        { header: 'Setup', width: 12 },
        { header: 'Account', width: 18 },
        { header: 'Entry Date', width: 13 },
        { header: 'Exit Date', width: 13 },
        { header: 'Hold Days', width: 11 },
        { header: 'Qty', width: 9 },
        { header: 'Entry ₹', width: 14 },
        { header: 'Exit ₹', width: 14 },
        { header: 'Capital Deployed ₹', width: 19 },
        { header: 'Realized P&L ₹', width: 18 },
        { header: 'Return %', width: 12 },
        { header: 'Outcome', width: 11 },
        { header: 'Exit Reason', width: 22 },
        { header: 'Notes', width: 34 },
    ];

    const closedRows = closed.map((t, idx) => {
        const qty = Number(t.quantity || 0);
        const entry = Number(t.entry_price || 0);
        const exitPx = Number(t.exit_price || entry);
        const lev = Number(t.leverage || 1) || 1;
        const deployed = (entry * qty) / lev;
        const side = resolveSide(t);
        const pnl = t.total_pnl != null
            ? Number(t.total_pnl)
            : (side === 'SHORT' ? (entry - exitPx) * qty : (exitPx - entry) * qty);
        const retPct = deployed > 0 ? (pnl / deployed) * 100 : 0;

        closedCapitalTotal += deployed;
        closedRealizedTotal += pnl;
        if (pnl > 0) wins++;
        else if (pnl < 0) losses++;

        const outcome = pnl > 0 ? 'WIN' : (pnl < 0 ? 'LOSS' : 'BREAKEVEN');
        return [
            cInt(idx + 1),
            cBold(t.stock_name),
            side,
            resolveSetup(t),
            t.client_name || '—',
            fmtDateStr(t.trade_date || t.created_at),
            fmtDateStr(t.exit_date),
            calcHoldDays(t.trade_date || t.created_at, t.exit_date),
            cInt(qty),
            cCurr(entry),
            cCurr(exitPx),
            cCurr(deployed),
            cCurr(pnl, 'signed'),
            cPct(retPct, 'signed'),
            outcome,
            t.exit_reason || '—',
            t.notes || '',
        ];
    });

    if (closed.length > 0) {
        const closedRetPct = closedCapitalTotal > 0 ? (closedRealizedTotal / closedCapitalTotal) * 100 : 0;
        closedRows.push({
            isTotal: true,
            cells: [
                '',
                `TOTAL (${closed.length} Closed)`,
                '', '', '', '', '', '', '', '', '',
                cCurr(closedCapitalTotal),
                cCurr(closedRealizedTotal, 'signed'),
                cPct(closedRetPct, 'signed'),
                `${wins}W / ${losses}L`,
                '', '',
            ],
        });
    }

    const totalClosedDecided = wins + losses;
    const winRate = totalClosedDecided > 0 ? (wins / totalClosedDecided) * 100 : 0;
    const netCombinedPnl = activeUnrealizedTotal + closedRealizedTotal;

    const summaryColumns = [
        { header: 'Trades & Journal Report Metric', width: 32 },
        { header: 'Value', width: 24 },
        { header: 'Details', width: 34 },
    ];
    const summaryRows = [
        [cBold('Report Generated'), fmtDateStr(new Date()), new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })],
        [cBold('Scope'), scopeLabel, `${trades.length} total trade records`],
        [cBold('Active Open Trades'), cInt(active.length), 'Sheet 1: Active Trades'],
        [cBold('Active Capital Deployed'), cCurr(activeCapitalTotal), 'Margin-adjusted deployed capital'],
        [cBold('Live Unrealized P&L'), cCurr(activeUnrealizedTotal, 'signed'), cPct(activeCapitalTotal > 0 ? (activeUnrealizedTotal / activeCapitalTotal) * 100 : 0, 'signed')],
        [cBold('Closed Historical Trades'), cInt(closed.length), 'Sheet 2: Closed Trades'],
        [cBold('Closed Capital Deployed'), cCurr(closedCapitalTotal), `${wins} Wins / ${losses} Losses`],
        [cBold('Win Rate %'), cPct(winRate, 'pos'), totalClosedDecided > 0 ? `${wins} wins out of ${totalClosedDecided} decided` : '—'],
        [cBold('Total Realized P&L'), cCurr(closedRealizedTotal, 'signed'), cPct(closedCapitalTotal > 0 ? (closedRealizedTotal / closedCapitalTotal) * 100 : 0, 'signed')],
        { isTotal: true, cells: ['Net Combined P&L (Realized + Unrealized)', cCurr(netCombinedPnl, 'signed'), 'Combined open & booked performance'] },
    ];

    const sheets = [
        { name: 'Active Trades', columns: activeColumns, rows: activeRows },
        { name: 'Closed Trades', columns: closedColumns, rows: closedRows },
        { name: 'Summary', columns: summaryColumns, rows: summaryRows },
    ];

    if (Array.isArray(deletedTrades) && deletedTrades.length > 0) {
        sheets.push({
            name: 'Deleted Trades',
            columns: [
                { header: '#', width: 6 },
                { header: 'Stock', width: 16 },
                { header: 'Status', width: 10 },
                { header: 'Account', width: 18 },
                { header: 'Qty', width: 9 },
                { header: 'Entry ₹', width: 14 },
                { header: 'P&L ₹', width: 16 },
                { header: 'Entry Date', width: 13 },
            ],
            rows: deletedTrades.map((t, idx) => [
                cInt(idx + 1),
                cBold(t.stock_name),
                t.status || '—',
                t.client_name || '—',
                cInt(t.quantity),
                cCurr(Number(t.entry_price || 0)),
                cCurr(Number(t.total_pnl || 0), 'signed'),
                fmtDateStr(t.trade_date || t.created_at),
            ]),
        });
    }

    downloadWorkbookXlsx(`TradeSphere_Trades_Report_${todayFileDate()}.xlsx`, sheets);
}

// ── 2. INVESTMENT PORTFOLIO COMPLETE WORKBOOK ────────────────────────────────
export function downloadPortfolioWorkbook({ holdings = [], prices = {}, priceDetails = {} }) {
    const active = holdings.filter(t => t.status === 'OPEN');
    const exited = holdings.filter(t => t.status === 'CLOSED');

    let totalInvested = 0;
    let totalValuation = 0;
    let totalDaysPnl = 0;

    // Precompute valuation for weight %
    const precomputedActive = active.map(t => {
        const qty = Number(t.quantity || 0);
        const entry = Number(t.entry_price || 0);
        const cmp = resolveCmp(prices, t.stock_name, entry);
        const invested = entry * qty;
        const curVal = cmp * qty;
        const dayPct = Number(priceDetails?.[t.stock_name]?.percentChange || 0);
        const dayPnl = (curVal * dayPct) / 100;
        const unrealized = curVal - invested;
        const retPct = invested > 0 ? (unrealized / invested) * 100 : 0;

        totalInvested += invested;
        totalValuation += curVal;
        totalDaysPnl += dayPnl;

        return { t, qty, entry, cmp, invested, curVal, dayPct, dayPnl, unrealized, retPct };
    });

    const currentColumns = [
        { header: '#', width: 6 },
        { header: 'Stock', width: 16 },
        { header: 'Account', width: 18 },
        { header: 'Buy Date', width: 13 },
        { header: 'Hold Days', width: 11 },
        { header: 'Qty', width: 9 },
        { header: 'Avg Buy ₹', width: 14 },
        { header: 'Live CMP ₹', width: 14 },
        { header: 'Invested ₹', width: 16 },
        { header: 'Current Value ₹', width: 17 },
        { header: 'Day Chg %', width: 12 },
        { header: 'Day P&L ₹', width: 15 },
        { header: 'Unrealized P&L ₹', width: 18 },
        { header: 'Total Return %', width: 14 },
        { header: 'Weight %', width: 11 },
        { header: 'Target ₹', width: 13 },
        { header: 'Lists', width: 18 },
        { header: 'Notes', width: 34 },
    ];

    const currentRows = precomputedActive.map((item, idx) => {
        const { t, qty, entry, cmp, invested, curVal, dayPct, dayPnl, unrealized, retPct } = item;
        const weightPct = totalValuation > 0 ? (curVal / totalValuation) * 100 : 0;
        const listsLabel = Array.isArray(t.lists) && t.lists.length
            ? t.lists.map(l => l.name).filter(Boolean).join(', ')
            : '—';
        return [
            cInt(idx + 1),
            cBold(t.stock_name),
            t.client_name || '—',
            fmtDateStr(t.trade_date || t.created_at),
            calcHoldDays(t.trade_date || t.created_at, null),
            cInt(qty),
            cCurr(entry),
            cCurr(cmp),
            cCurr(invested),
            cCurr(curVal),
            cPct(dayPct, 'signed'),
            cCurr(dayPnl, 'signed'),
            cCurr(unrealized, 'signed'),
            cPct(retPct, 'signed'),
            cPct(weightPct),
            Number(t.target) > 0 ? cCurr(Number(t.target)) : '—',
            listsLabel,
            t.notes || '',
        ];
    });

    const totalUnrealized = totalValuation - totalInvested;
    const totalUnrealizedPct = totalInvested > 0 ? (totalUnrealized / totalInvested) * 100 : 0;
    const totalDayPct = totalValuation > 0 ? (totalDaysPnl / totalValuation) * 100 : 0;

    if (active.length > 0) {
        currentRows.push({
            isTotal: true,
            cells: [
                '',
                `TOTAL (${active.length} Holdings)`,
                '', '', '', '', '', '',
                cCurr(totalInvested),
                cCurr(totalValuation),
                cPct(totalDayPct, 'signed'),
                cCurr(totalDaysPnl, 'signed'),
                cCurr(totalUnrealized, 'signed'),
                cPct(totalUnrealizedPct, 'signed'),
                cPct(100),
                '', '', '',
            ],
        });
    }

    let exitedCostTotal = 0;
    let exitedValueTotal = 0;
    let realizedTotal = 0;
    let exitedWins = 0;
    let exitedLosses = 0;

    const exitedColumns = [
        { header: '#', width: 6 },
        { header: 'Stock', width: 16 },
        { header: 'Account', width: 18 },
        { header: 'Buy Date', width: 13 },
        { header: 'Exit Date', width: 13 },
        { header: 'Hold Days', width: 11 },
        { header: 'Qty', width: 9 },
        { header: 'Avg Buy ₹', width: 14 },
        { header: 'Exit Price ₹', width: 14 },
        { header: 'Invested ₹', width: 16 },
        { header: 'Realized Value ₹', width: 17 },
        { header: 'Realized P&L ₹', width: 18 },
        { header: 'Return %', width: 13 },
        { header: 'Outcome', width: 11 },
        { header: 'Exit Reason', width: 22 },
        { header: 'Notes', width: 34 },
    ];

    const exitedRows = exited.map((t, idx) => {
        const qty = Number(t.quantity || 0);
        const entry = Number(t.entry_price || 0);
        const exitPx = Number(t.exit_price || entry);
        const invested = entry * qty;
        const realizedVal = exitPx * qty;
        const pnl = t.total_pnl != null ? Number(t.total_pnl) : (realizedVal - invested);
        const retPct = invested > 0 ? (pnl / invested) * 100 : 0;

        exitedCostTotal += invested;
        exitedValueTotal += realizedVal;
        realizedTotal += pnl;
        if (pnl > 0) exitedWins++;
        else if (pnl < 0) exitedLosses++;

        return [
            cInt(idx + 1),
            cBold(t.stock_name),
            t.client_name || '—',
            fmtDateStr(t.trade_date || t.created_at),
            fmtDateStr(t.exit_date),
            calcHoldDays(t.trade_date || t.created_at, t.exit_date),
            cInt(qty),
            cCurr(entry),
            cCurr(exitPx),
            cCurr(invested),
            cCurr(realizedVal),
            cCurr(pnl, 'signed'),
            cPct(retPct, 'signed'),
            pnl > 0 ? 'PROFIT' : (pnl < 0 ? 'LOSS' : 'BREAKEVEN'),
            t.exit_reason || '—',
            t.notes || '',
        ];
    });

    if (exited.length > 0) {
        const exitedRetPct = exitedCostTotal > 0 ? (realizedTotal / exitedCostTotal) * 100 : 0;
        exitedRows.push({
            isTotal: true,
            cells: [
                '',
                `TOTAL (${exited.length} Exited)`,
                '', '', '', '', '', '', '',
                cCurr(exitedCostTotal),
                cCurr(exitedValueTotal),
                cCurr(realizedTotal, 'signed'),
                cPct(exitedRetPct, 'signed'),
                `${exitedWins}W / ${exitedLosses}L`,
                '', '',
            ],
        });
    }

    const netWealthCreated = totalUnrealized + realizedTotal;
    const summaryColumns = [
        { header: 'Investment Portfolio Summary', width: 32 },
        { header: 'Value', width: 22 },
        { header: 'Notes', width: 34 },
    ];
    const summaryRows = [
        [cBold('Report Generated'), fmtDateStr(new Date()), new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })],
        [cBold('Current Active Holdings'), cInt(active.length), 'Sheet 1: Current Holdings'],
        [cBold('Invested Capital (Current)'), cCurr(totalInvested), 'Cost basis of active holdings'],
        [cBold('Current Portfolio Valuation'), cCurr(totalValuation), "Marked to live CMP"],
        [cBold("Today's Portfolio P&L"), cCurr(totalDaysPnl, 'signed'), cPct(totalDayPct, 'signed')],
        [cBold('Unrealized P&L (Current)'), cCurr(totalUnrealized, 'signed'), cPct(totalUnrealizedPct, 'signed')],
        [cBold('Exited Stocks Count'), cInt(exited.length), 'Sheet 2: Exited Stocks'],
        [cBold('Booked Realized P&L (Exited)'), cCurr(realizedTotal, 'signed'), `${exitedWins} Profitable / ${exitedLosses} Loss exits`],
        { isTotal: true, cells: ['Net Wealth Created (Unrealized + Booked)', cCurr(netWealthCreated, 'signed'), 'Overall equity portfolio wealth'] },
    ];

    downloadWorkbookXlsx(`TradeSphere_Portfolio_Report_${todayFileDate()}.xlsx`, [
        { name: 'Current Holdings', columns: currentColumns, rows: currentRows },
        { name: 'Exited Stocks', columns: exitedColumns, rows: exitedRows },
        { name: 'Summary', columns: summaryColumns, rows: summaryRows },
    ]);
}

// ── 3. PAPER TRADING & PAPER PORTFOLIO COMPLETE WORKBOOK ─────────────────────
export function downloadPaperWorkbook({ trades = [], prices = {}, summary = {} }) {
    const openTrades = trades.filter(t => t.status === 'OPEN' && !isPaperInvestment(t));
    const openPortfolio = trades.filter(t => t.status === 'OPEN' && isPaperInvestment(t));
    const closedAll = trades.filter(t => t.status === 'CLOSED');

    const buildOpenColumns = (isPortfolioSheet) => [
        { header: '#', width: 6 },
        { header: 'Stock', width: 16 },
        { header: isPortfolioSheet ? 'Segment' : 'Type', width: 12 },
        { header: 'Side', width: 9 },
        { header: 'Entry Date', width: 13 },
        { header: 'Qty', width: 9 },
        { header: 'Entry ₹', width: 14 },
        { header: 'Live CMP ₹', width: 14 },
        { header: isPortfolioSheet ? 'Invested ₹' : 'Margin Deployed ₹', width: 18 },
        { header: 'Current Value ₹', width: 16 },
        { header: 'Target ₹', width: 13 },
        { header: 'Stop Loss ₹', width: 13 },
        { header: 'Unrealized P&L ₹', width: 18 },
        { header: 'Return %', width: 12 },
        { header: 'Strategy', width: 22 },
        { header: 'Notes', width: 32 },
    ];

    const mapOpenGroup = (list, labelWhenEmpty) => {
        let marginTotal = 0;
        let valTotal = 0;
        let pnlTotal = 0;
        const rows = list.map((t, idx) => {
            const qty = Number(t.quantity || 0);
            const entry = Number(t.entry_price || 0);
            const lev = Number(t.leverage || 1) || 1;
            const margin = (entry * qty) / lev;
            const cmp = resolveCmp(prices, t.stock_name, entry);
            const curVal = cmp * qty;
            const isShort = String(t.trade_mode || '').toUpperCase() === 'SELL';
            const pnl = isShort ? (entry - cmp) * qty : (cmp - entry) * qty;
            const retPct = margin > 0 ? (pnl / margin) * 100 : 0;

            marginTotal += margin;
            valTotal += curVal;
            pnlTotal += pnl;

            return [
                cInt(idx + 1),
                cBold(t.stock_name),
                resolveSetup(t),
                isShort ? 'SHORT' : 'BUY',
                fmtDateStr(t.trade_date || t.created_at),
                cInt(qty),
                cCurr(entry),
                cCurr(cmp),
                cCurr(margin),
                cCurr(curVal),
                Number(t.target) > 0 ? cCurr(Number(t.target)) : '—',
                Number(t.stop_loss) > 0 ? cCurr(Number(t.stop_loss)) : '—',
                cCurr(pnl, 'signed'),
                cPct(retPct, 'signed'),
                t.strategy || '—',
                t.notes || '',
            ];
        });
        if (list.length > 0) {
            rows.push({
                isTotal: true,
                cells: [
                    '',
                    `TOTAL (${list.length} ${labelWhenEmpty})`,
                    '', '', '', '', '', '',
                    cCurr(marginTotal),
                    cCurr(valTotal),
                    '', '',
                    cCurr(pnlTotal, 'signed'),
                    cPct(marginTotal > 0 ? (pnlTotal / marginTotal) * 100 : 0, 'signed'),
                    '', '',
                ],
            });
        }
        return { rows, marginTotal, valTotal, pnlTotal };
    };

    const activeTradesMapped = mapOpenGroup(openTrades, 'Open');
    const paperPortfolioMapped = mapOpenGroup(openPortfolio, 'Holdings');

    let closedCostTotal = 0;
    let closedRealizedTotal = 0;
    let wins = 0;
    let losses = 0;

    const closedColumns = [
        { header: '#', width: 6 },
        { header: 'Stock', width: 16 },
        { header: 'Segment', width: 12 },
        { header: 'Side', width: 9 },
        { header: 'Entry Date', width: 13 },
        { header: 'Exit Date', width: 13 },
        { header: 'Hold Days', width: 11 },
        { header: 'Qty', width: 9 },
        { header: 'Entry ₹', width: 14 },
        { header: 'Exit ₹', width: 14 },
        { header: 'Capital ₹', width: 16 },
        { header: 'Realized P&L ₹', width: 18 },
        { header: 'Return %', width: 12 },
        { header: 'Outcome', width: 11 },
        { header: 'Exit Reason', width: 24 },
        { header: 'Notes', width: 32 },
    ];

    const closedRows = closedAll.map((t, idx) => {
        const qty = Number(t.quantity || 0);
        const entry = Number(t.entry_price || 0);
        const exitPx = Number(t.exit_price || entry);
        const lev = Number(t.leverage || 1) || 1;
        const margin = (entry * qty) / lev;
        const isShort = String(t.trade_mode || '').toUpperCase() === 'SELL';
        const pnl = t.total_pnl != null ? Number(t.total_pnl) : (isShort ? (entry - exitPx) * qty : (exitPx - entry) * qty);
        const retPct = margin > 0 ? (pnl / margin) * 100 : 0;

        closedCostTotal += margin;
        closedRealizedTotal += pnl;
        if (pnl > 0) wins++;
        else if (pnl < 0) losses++;

        return [
            cInt(idx + 1),
            cBold(t.stock_name),
            resolveSetup(t),
            isShort ? 'SHORT' : 'BUY',
            fmtDateStr(t.trade_date || t.created_at),
            fmtDateStr(t.exit_date),
            calcHoldDays(t.trade_date || t.created_at, t.exit_date),
            cInt(qty),
            cCurr(entry),
            cCurr(exitPx),
            cCurr(margin),
            cCurr(pnl, 'signed'),
            cPct(retPct, 'signed'),
            pnl > 0 ? 'WIN' : (pnl < 0 ? 'LOSS' : 'BREAKEVEN'),
            t.exit_reason || '—',
            t.notes || '',
        ];
    });

    if (closedAll.length > 0) {
        closedRows.push({
            isTotal: true,
            cells: [
                '',
                `TOTAL (${closedAll.length} Closed)`,
                '', '', '', '', '', '', '', '',
                cCurr(closedCostTotal),
                cCurr(closedRealizedTotal, 'signed'),
                cPct(closedCostTotal > 0 ? (closedRealizedTotal / closedCostTotal) * 100 : 0, 'signed'),
                `${wins}W / ${losses}L`,
                '', '',
            ],
        });
    }

    const totalOpenMargin = activeTradesMapped.marginTotal + paperPortfolioMapped.marginTotal;
    const totalOpenUnrealized = activeTradesMapped.pnlTotal + paperPortfolioMapped.pnlTotal;
    const availCash = Number(summary.available_cash || 0);
    const totalAdded = Number(summary.total_added_capital || 0);
    const netWorth = availCash + totalOpenMargin + totalOpenUnrealized;
    const totalDecided = wins + losses;
    const winRate = totalDecided > 0 ? (wins / totalDecided) * 100 : 0;

    const summaryColumns = [
        { header: 'Paper Trading & Portfolio Metric', width: 34 },
        { header: 'Value', width: 22 },
        { header: 'Notes', width: 34 },
    ];
    const summaryRows = [
        [cBold('Report Generated'), fmtDateStr(new Date()), new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })],
        [cBold('Available Virtual Cash'), cCurr(availCash), `Total Virtual Funds Added: ₹${totalAdded.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`],
        [cBold('Active Paper Trades'), cInt(openTrades.length), 'Sheet 1: Active Trades (Intraday/Swing/MTF)'],
        [cBold('Active Paper Portfolio'), cInt(openPortfolio.length), 'Sheet 2: Paper Portfolio (Long-Term)'],
        [cBold('Active Deployed Margin'), cCurr(totalOpenMargin), 'Open trades + paper portfolio cost'],
        [cBold('Live Unrealized P&L'), cCurr(totalOpenUnrealized, 'signed'), cPct(totalOpenMargin > 0 ? (totalOpenUnrealized / totalOpenMargin) * 100 : 0, 'signed')],
        [cBold('Closed Paper Positions'), cInt(closedAll.length), 'Sheet 3: Closed Paper Trades'],
        [cBold('Win Rate %'), cPct(winRate, 'pos'), totalDecided > 0 ? `${wins} Wins / ${losses} Losses` : '—'],
        [cBold('Booked Realized P&L'), cCurr(closedRealizedTotal, 'signed'), cPct(closedCostTotal > 0 ? (closedRealizedTotal / closedCostTotal) * 100 : 0, 'signed')],
        { isTotal: true, cells: ['Live Paper Account Net Worth', cCurr(netWorth), totalAdded > 0 ? cPct(((netWorth - totalAdded) / totalAdded) * 100, 'signed') : ''] },
    ];

    downloadWorkbookXlsx(`TradeSphere_Paper_Report_${todayFileDate()}.xlsx`, [
        { name: 'Active Trades', columns: buildOpenColumns(false), rows: activeTradesMapped.rows },
        { name: 'Paper Portfolio', columns: buildOpenColumns(true), rows: paperPortfolioMapped.rows },
        { name: 'Closed Paper Trades', columns: closedColumns, rows: closedRows },
        { name: 'Summary', columns: summaryColumns, rows: summaryRows },
    ]);
}
