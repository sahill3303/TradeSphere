import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
    FileSpreadsheet, Plus, Trash2, Copy, Save, ClipboardPaste,
    CheckCircle2, AlertCircle, Layers, X, Loader2
} from 'lucide-react';
import api from '../../api/axios';
import StockLogo from '../common/StockLogo';
import './TradeSpreadsheetMode.css';

const todayStr = () => new Date().toISOString().split('T')[0];

const EXIT_REASONS = [
    { value: 'TARGET_HIT', label: 'Target Hit' },
    { value: 'PARTIAL_PROFIT', label: 'Partial Profit' },
    { value: 'SL_HIT', label: 'Stop Loss Hit' },
    { value: 'TRAILING_SL', label: 'Trailing SL' },
    { value: 'MANUAL', label: 'Manual Exit' },
    { value: 'EOD', label: 'EOD Close' },
    { value: 'NEWS', label: 'News / Event' },
    { value: 'OTHER', label: 'Other' },
];

const SETUPS = ['SWING', 'INTRADAY', 'MTF', 'LONG TERM'];

function makeBlankRow(defaultClientId = '') {
    return {
        _localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        trade_date: todayStr(),
        stock_name: '',
        mode: 'SWING',
        trade_type: 'LONG',
        client_id: defaultClientId ? String(defaultClientId) : '',
        entry_price: '',
        quantity: '',
        target: '',
        stop_loss: '',
        status: 'OPEN',
        exit_price: '',
        exit_date: todayStr(),
        exit_reason: 'TARGET_HIT',
        entry_notes: '',
        exit_notes: '',
    };
}

function toInputDate(val) {
    if (!val) return todayStr();
    const s = String(val);
    const m = s.match(/(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : todayStr();
}

function computeRowPnl(row) {
    const ep = Number(row.entry_price);
    const qty = Number(row.quantity);
    const xp = Number(row.exit_price);
    if (!ep || !qty || !xp || row.status !== 'CLOSED') return null;
    const raw = String(row.trade_type || 'LONG').toUpperCase() === 'SHORT'
        ? (ep - xp) * qty
        : (xp - ep) * qty;
    return Number(raw.toFixed(2));
}

export default function TradeSpreadsheetMode({ openTrades = [], clients = [], onSynced, onNeedAccount }) {
    const defaultClientId = clients.length > 0 ? String(clients[0].client_id) : '';
    const [sheetTab, setSheetTab] = useState('new'); // 'new' | 'manage'
    const [selectedDefaultClient, setSelectedDefaultClient] = useState(defaultClientId);

    const [newRows, setNewRows] = useState(() =>
        Array.from({ length: 6 }, () => makeBlankRow(defaultClientId))
    );

    const [manageRows, setManageRows] = useState([]);
    const [dirtyManageIds, setDirtyManageIds] = useState(() => new Set());

    const [showPasteBox, setShowPasteBox] = useState(false);
    const [pasteText, setPasteText] = useState('');
    const [saving, setSaving] = useState(false);
    const [feedback, setFeedback] = useState(null); // { type: 'success' | 'error', text }

    // Stock autocomplete (same search & suggestion UX as OpenTrade)
    const [activeSymbolRowIdx, setActiveSymbolRowIdx] = useState(null);
    const [symbolSuggestions, setSymbolSuggestions] = useState([]);
    const [searchingSymbol, setSearchingSymbol] = useState(false);
    const [highlightedSuggestIdx, setHighlightedSuggestIdx] = useState(0);
    const [suggestAnchor, setSuggestAnchor] = useState(null);

    const gridRef = useRef(null);
    const symbolSearchTimerRef = useRef(null);
    const activeSymbolInputRef = useRef(null);
    const suggestionsPortalRef = useRef(null);

    const closeSymbolSuggestions = useCallback(() => {
        setActiveSymbolRowIdx(null);
        setSymbolSuggestions([]);
        setHighlightedSuggestIdx(0);
    }, []);

    useEffect(() => {
        const handleOutside = (e) => {
            if (
                activeSymbolInputRef.current &&
                activeSymbolInputRef.current.contains(e.target)
            ) {
                return;
            }
            if (
                suggestionsPortalRef.current &&
                suggestionsPortalRef.current.contains(e.target)
            ) {
                return;
            }
            closeSymbolSuggestions();
        };
        document.addEventListener('mousedown', handleOutside);
        return () => {
            document.removeEventListener('mousedown', handleOutside);
            if (symbolSearchTimerRef.current) clearTimeout(symbolSearchTimerRef.current);
        };
    }, [closeSymbolSuggestions]);

    // Sync default client when clients finish loading
    useEffect(() => {
        if (clients.length > 0 && !selectedDefaultClient) {
            const firstId = String(clients[0].client_id);
            setSelectedDefaultClient(firstId);
            setNewRows(prev => prev.map(r => (r.client_id ? r : { ...r, client_id: firstId })));
        }
    }, [clients, selectedDefaultClient]);

    // Sync openTrades into Manage sheet whenever parent list refreshes
    useEffect(() => {
        setManageRows(
            openTrades.map(t => ({
                trade_id: t.trade_id,
                trade_date: toInputDate(t.trade_date || t.created_at),
                stock_name: t.stock_name || '',
                mode: String(t.mode || 'SWING').toUpperCase(),
                trade_type: String(t.trade_type || 'LONG').toUpperCase(),
                entry_price: t.entry_price ?? '',
                quantity: t.quantity ?? '',
                target: t.target ?? '',
                stop_loss: t.stop_loss ?? '',
                status: 'OPEN',
                exit_price: '',
                exit_date: todayStr(),
                exit_reason: 'TARGET_HIT',
                entry_notes: t.entry_notes || '',
                exit_notes: '',
            }))
        );
        setDirtyManageIds(new Set());
    }, [openTrades]);

    const handleCellKeyDown = (e, rowIdx, colIdx, totalRows) => {
        if (!gridRef.current) return;
        let nextRow = rowIdx;
        if (e.key === 'ArrowDown' || (e.key === 'Enter' && e.target.tagName !== 'SELECT')) {
            if (e.key === 'Enter') e.preventDefault();
            nextRow = Math.min(totalRows - 1, rowIdx + 1);
        } else if (e.key === 'ArrowUp' && e.target.tagName !== 'SELECT') {
            nextRow = Math.max(0, rowIdx - 1);
        } else {
            return;
        }
        const selector = `[data-excel-row="${nextRow}"][data-excel-col="${colIdx}"]`;
        const targetEl = gridRef.current.querySelector(selector);
        if (targetEl && !targetEl.disabled) {
            targetEl.focus();
            if (targetEl.select) targetEl.select();
        }
    };

    const updateNewRow = (idx, patch) => {
        setNewRows(prev => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
        setFeedback(null);
    };

    const syncSuggestAnchor = (inputEl) => {
        if (!inputEl) return;
        const rect = inputEl.getBoundingClientRect();
        const width = Math.max(300, Math.min(360, window.innerWidth - 24));
        const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
        setSuggestAnchor({
            top: rect.bottom + 4,
            left,
            width,
        });
    };

    const handleSymbolCellChange = (idx, rawValue, inputEl) => {
        const upperVal = rawValue.toUpperCase();
        updateNewRow(idx, { stock_name: upperVal });
        activeSymbolInputRef.current = inputEl;
        syncSuggestAnchor(inputEl);

        if (symbolSearchTimerRef.current) clearTimeout(symbolSearchTimerRef.current);

        const trimmed = upperVal.trim();
        if (trimmed.length < 2) {
            setSymbolSuggestions([]);
            setActiveSymbolRowIdx(null);
            return;
        }

        setActiveSymbolRowIdx(idx);
        symbolSearchTimerRef.current = setTimeout(async () => {
            try {
                setSearchingSymbol(true);
                const { data } = await api.get(`/watchlist/search?q=${encodeURIComponent(trimmed)}`);
                const list = (data?.success && data?.data) ? data.data : (Array.isArray(data) ? data : []);
                if (list.length > 0) {
                    setSymbolSuggestions(list.slice(0, 6));
                    setHighlightedSuggestIdx(0);
                    syncSuggestAnchor(inputEl);
                } else {
                    setSymbolSuggestions([]);
                }
            } catch (err) {
                console.error('Excel symbol search failed:', err);
                setSymbolSuggestions([]);
            } finally {
                setSearchingSymbol(false);
            }
        }, 260);
    };

    const handleSelectSymbolSuggestion = (idx, suggestion) => {
        const cleanSymbol = (suggestion.symbol
            ? suggestion.symbol.replace(/^[A-Z]+:/, '')
            : (suggestion.ticker || suggestion.name || '')
        ).trim().toUpperCase();
        if (!cleanSymbol) return;
        updateNewRow(idx, { stock_name: cleanSymbol });
        closeSymbolSuggestions();
    };

    const updateManageRow = (tradeId, patch) => {
        setManageRows(prev => prev.map(r => (r.trade_id === tradeId ? { ...r, ...patch } : r)));
        setDirtyManageIds(prev => {
            const next = new Set(prev);
            next.add(tradeId);
            return next;
        });
        setFeedback(null);
    };

    const handleAddRows = (count) => {
        setNewRows(prev => [
            ...prev,
            ...Array.from({ length: count }, () => makeBlankRow(selectedDefaultClient))
        ]);
    };

    const handleDuplicateNewRow = (idx) => {
        setNewRows(prev => {
            const src = prev[idx];
            const copy = {
                ...src,
                _localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            };
            const next = [...prev];
            next.splice(idx + 1, 0, copy);
            return next;
        });
    };

    const handleDeleteNewRow = (idx) => {
        setNewRows(prev => (prev.length <= 1 ? [makeBlankRow(selectedDefaultClient)] : prev.filter((_, i) => i !== idx)));
    };

    const handleApplyPaste = () => {
        const lines = pasteText
            .split(/\r?\n/)
            .map(l => l.trim())
            .filter(Boolean);
        if (lines.length === 0) return;

        const parsed = lines.map(line => {
            const cols = line.includes('\t') ? line.split('\t') : line.split(',');
            const clean = (i) => (cols[i] || '').trim();
            const sym = clean(0).toUpperCase().replace(/[^A-Z0-9._-]/g, '');
            const tDate = clean(1);
            const ep = clean(2).replace(/[₹,\s]/g, '');
            const qty = clean(3).replace(/[,\s]/g, '');
            const xp = clean(4).replace(/[₹,\s]/g, '');
            const xDate = clean(5);
            const note = clean(6);
            const isClosed = Boolean(xp && Number(xp) > 0);
            return {
                ...makeBlankRow(selectedDefaultClient),
                stock_name: sym,
                trade_date: /^\d{4}-\d{2}-\d{2}$/.test(tDate) ? tDate : todayStr(),
                entry_price: ep,
                quantity: qty,
                status: isClosed ? 'CLOSED' : 'OPEN',
                exit_price: isClosed ? xp : '',
                exit_date: /^\d{4}-\d{2}-\d{2}$/.test(xDate) ? xDate : todayStr(),
                entry_notes: note,
            };
        }).filter(r => r.stock_name);

        if (parsed.length > 0) {
            setNewRows(prev => {
                const nonBlank = prev.filter(r => r.stock_name.trim() || r.entry_price || r.quantity);
                return [...nonBlank, ...parsed, makeBlankRow(selectedDefaultClient)];
            });
            setPasteText('');
            setShowPasteBox(false);
            setFeedback({ type: 'success', text: `Imported ${parsed.length} row(s) from clipboard into the sheet.` });
        }
    };

    const filledNewRows = useMemo(
        () => newRows.filter(r => r.stock_name.trim() || r.entry_price || r.quantity),
        [newRows]
    );

    const summaryStats = useMemo(() => {
        let openCount = 0;
        let closedCount = 0;
        let capital = 0;
        let pnl = 0;

        if (sheetTab === 'new') {
            for (const r of filledNewRows) {
                const ep = Number(r.entry_price) || 0;
                const qty = Number(r.quantity) || 0;
                capital += ep * qty;
                if (r.status === 'CLOSED') {
                    closedCount++;
                    const rowPnl = computeRowPnl(r);
                    if (rowPnl !== null) pnl += rowPnl;
                } else {
                    openCount++;
                }
            }
        } else {
            for (const r of manageRows) {
                const ep = Number(r.entry_price) || 0;
                const qty = Number(r.quantity) || 0;
                capital += ep * qty;
                if (r.status === 'CLOSED') {
                    closedCount++;
                    const rowPnl = computeRowPnl(r);
                    if (rowPnl !== null) pnl += rowPnl;
                } else {
                    openCount++;
                }
            }
        }

        return {
            openCount,
            closedCount,
            capital: Number(capital.toFixed(2)),
            pnl: Number(pnl.toFixed(2)),
        };
    }, [sheetTab, filledNewRows, manageRows]);

    const handleSaveSheet = async () => {
        if (clients.length === 0 && filledNewRows.length > 0) {
            if (onNeedAccount) onNeedAccount();
            return;
        }

        setFeedback(null);

        const creates = filledNewRows.map(r => ({
            stock_name: r.stock_name.trim().toUpperCase(),
            trade_type: r.trade_type,
            mode: r.mode,
            entry_price: r.entry_price,
            quantity: r.quantity,
            target: r.target,
            stop_loss: r.stop_loss,
            trade_date: r.trade_date,
            status: r.status,
            exit_price: r.status === 'CLOSED' ? r.exit_price : null,
            exit_date: r.status === 'CLOSED' ? r.exit_date : null,
            exit_reason: r.status === 'CLOSED' ? r.exit_reason : null,
            entry_notes: r.entry_notes,
            exit_notes: r.status === 'CLOSED' ? r.exit_notes : null,
            client_ids: r.client_id ? [Number(r.client_id)] : (selectedDefaultClient ? [Number(selectedDefaultClient)] : []),
        }));

        const updates = manageRows
            .filter(r => dirtyManageIds.has(r.trade_id))
            .map(r => ({
                trade_id: r.trade_id,
                entry_price: r.entry_price,
                quantity: r.quantity,
                target: r.target,
                stop_loss: r.stop_loss,
                trade_date: r.trade_date,
                entry_notes: r.entry_notes,
                status: r.status,
                exit_price: r.status === 'CLOSED' ? r.exit_price : null,
                exit_date: r.status === 'CLOSED' ? r.exit_date : null,
                exit_reason: r.status === 'CLOSED' ? r.exit_reason : null,
                exit_notes: r.status === 'CLOSED' ? r.exit_notes : null,
            }));

        if (creates.length === 0 && updates.length === 0) {
            setFeedback({ type: 'error', text: 'Enter at least one new trade row or modify an active trade before saving.' });
            return;
        }

        // Client-side validation for quick clear feedback
        for (let i = 0; i < creates.length; i++) {
            const c = creates[i];
            if (!c.stock_name || !c.entry_price || Number(c.entry_price) <= 0 || !c.quantity || Number(c.quantity) <= 0) {
                setFeedback({ type: 'error', text: `New Row #${i + 1}: Please fill Symbol, Entry ₹, and Qty.` });
                return;
            }
            if (c.status === 'CLOSED' && (!c.exit_price || Number(c.exit_price) <= 0)) {
                setFeedback({ type: 'error', text: `New Row #${i + 1} (${c.stock_name}): Enter Exit Price ₹ for Closed trades.` });
                return;
            }
        }
        for (const u of updates) {
            if (u.status === 'CLOSED' && (!u.exit_price || Number(u.exit_price) <= 0)) {
                const match = manageRows.find(m => m.trade_id === u.trade_id);
                setFeedback({ type: 'error', text: `Trade ${match?.stock_name || ''}: Enter Exit Price ₹ to close this trade.` });
                return;
            }
        }

        setSaving(true);
        try {
            const { data } = await api.post('/trades/bulk', { creates, updates });
            if (data?.success) {
                setFeedback({
                    type: 'success',
                    text: data.message + (data.errors?.length ? ` (${data.errors.join(' | ')})` : '')
                });
                if (creates.length > 0 && (!data.errors || data.errors.length === 0)) {
                    setNewRows(Array.from({ length: 5 }, () => makeBlankRow(selectedDefaultClient)));
                }
                setDirtyManageIds(new Set());
                if (onSynced) await onSynced();
            } else {
                setFeedback({ type: 'error', text: data?.message || 'Failed to save spreadsheet changes.' });
            }
        } catch (err) {
            setFeedback({
                type: 'error',
                text: err.response?.data?.message || 'Failed to sync spreadsheet changes.'
            });
        } finally {
            setSaving(false);
        }
    };

    const totalPendingSaves = filledNewRows.length + dirtyManageIds.size;

    return (
        <div className="excel-sheet-shell">
            {/* Top Toolbar */}
            <div className="excel-sheet-toolbar">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--color-gold)', fontWeight: 700, fontSize: '0.9rem' }}>
                        <FileSpreadsheet size={18} />
                        <span>Excel Sheet Mode</span>
                    </div>

                    <div className="excel-sheet-tabs">
                        <button
                            type="button"
                            className={`excel-sheet-tab ${sheetTab === 'new' ? 'active' : ''}`}
                            onClick={() => setSheetTab('new')}
                        >
                            <Plus size={14} /> Add New / Old Trades ({filledNewRows.length} filled)
                        </button>
                        <button
                            type="button"
                            className={`excel-sheet-tab ${sheetTab === 'manage' ? 'active' : ''}`}
                            onClick={() => setSheetTab('manage')}
                        >
                            <Layers size={14} /> Active Trades ({manageRows.length})
                            {dirtyManageIds.size > 0 && (
                                <span style={{
                                    background: sheetTab === 'manage' ? 'rgba(0,0,0,0.2)' : 'rgba(212,175,55,0.25)',
                                    padding: '0 6px',
                                    borderRadius: '999px',
                                    fontSize: '0.7rem'
                                }}>
                                    {dirtyManageIds.size} edited
                                </span>
                            )}
                        </button>
                    </div>
                </div>

                <div className="excel-sheet-actions">
                    {sheetTab === 'new' && (
                        <>
                            {clients.length > 0 && (
                                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>
                                    <span>Default Account:</span>
                                    <select
                                        className="excel-cell-select"
                                        style={{
                                            width: 'auto',
                                            height: '30px',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: '6px',
                                            background: 'var(--color-surface)',
                                            padding: '0 0.5rem'
                                        }}
                                        value={selectedDefaultClient}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            setSelectedDefaultClient(val);
                                            setNewRows(prev => prev.map(r => (!r.stock_name.trim() ? { ...r, client_id: val } : r)));
                                        }}
                                    >
                                        {clients.map(c => (
                                            <option key={c.client_id} value={String(c.client_id)}>{c.name}</option>
                                        ))}
                                    </select>
                                </label>
                            )}
                            <button type="button" className="excel-btn" onClick={() => setShowPasteBox(p => !p)}>
                                <ClipboardPaste size={14} /> Paste CSV / Excel
                            </button>
                            <button type="button" className="excel-btn" onClick={() => handleAddRows(1)}>
                                <Plus size={14} /> +1 Row
                            </button>
                            <button type="button" className="excel-btn" onClick={() => handleAddRows(5)}>
                                <Plus size={14} /> +5 Rows
                            </button>
                        </>
                    )}

                    <button
                        type="button"
                        className="excel-btn excel-btn--primary"
                        onClick={handleSaveSheet}
                        disabled={saving || totalPendingSaves === 0}
                    >
                        {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
                        <span>{saving ? 'Saving...' : `Save Sheet (${totalPendingSaves})`}</span>
                    </button>
                </div>
            </div>

            {/* Guidance & Feedback Strip */}
            <div className="excel-hint-strip">
                <span>
                    Tip: Use <strong>Tab / Enter / ↑ ↓</strong> keys just like Excel. Set Status to <strong>CLOSED</strong> to record historical closed trades or close running positions with notes.
                </span>
                {clients.length === 0 && (
                    <button
                        type="button"
                        onClick={onNeedAccount}
                        style={{
                            border: 'none',
                            background: 'rgba(245, 158, 11, 0.16)',
                            color: '#f59e0b',
                            borderRadius: '6px',
                            padding: '0.2rem 0.55rem',
                            fontSize: '0.73rem',
                            fontWeight: 700,
                            cursor: 'pointer'
                        }}
                    >
                        + Create Demat Account First
                    </button>
                )}
            </div>

            {showPasteBox && sheetTab === 'new' && (
                <div className="excel-paste-box">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#38bdf8' }}>
                            Paste rows copied from Excel / Google Sheets (Columns: Symbol, Entry Date YYYY-MM-DD, Entry Price, Qty, Exit Price [opt], Exit Date [opt], Notes [opt])
                        </span>
                        <button type="button" className="excel-icon-btn" onClick={() => setShowPasteBox(false)}>
                            <X size={15} />
                        </button>
                    </div>
                    <textarea
                        rows={4}
                        className="form-input"
                        style={{ width: '100%', fontSize: '0.78rem', fontFamily: 'monospace' }}
                        placeholder={'RELIANCE\t2026-01-10\t1280\t50\t1390\t2026-02-02\tBreakout swing exit\nINFY\t2026-02-15\t1540\t30\t\t\tHolding above 20EMA'}
                        value={pasteText}
                        onChange={(e) => setPasteText(e.target.value)}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                        <button type="button" className="excel-btn" onClick={() => setShowPasteBox(false)}>Cancel</button>
                        <button type="button" className="excel-btn excel-btn--primary" onClick={handleApplyPaste} disabled={!pasteText.trim()}>
                            Import Rows to Sheet
                        </button>
                    </div>
                </div>
            )}

            {feedback && (
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '0.55rem 1rem',
                    fontSize: '0.8rem',
                    fontWeight: 600,
                    background: feedback.type === 'success' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
                    color: feedback.type === 'success' ? '#34d399' : '#f87171',
                    borderBottom: '1px solid var(--color-border)'
                }}>
                    {feedback.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                    <span>{feedback.text}</span>
                </div>
            )}

            {/* Spreadsheet Grid */}
            <div className="excel-grid-scroll" ref={gridRef}>
                {sheetTab === 'new' ? (
                    <table className="excel-table" style={{ minWidth: '1580px' }}>
                        <thead>
                            <tr>
                                <th style={{ width: '38px', textAlign: 'center' }}>#</th>
                                <th style={{ width: '125px' }}>Entry Date</th>
                                <th style={{ width: '125px' }}>Stock Symbol *</th>
                                <th style={{ width: '105px' }}>Setup</th>
                                <th style={{ width: '82px' }}>Side</th>
                                <th style={{ width: '130px' }}>Demat Account</th>
                                <th style={{ width: '95px', textAlign: 'right' }}>Entry ₹ *</th>
                                <th style={{ width: '75px', textAlign: 'right' }}>Qty *</th>
                                <th style={{ width: '90px', textAlign: 'right' }}>Target ₹</th>
                                <th style={{ width: '90px', textAlign: 'right' }}>SL ₹</th>
                                <th style={{ width: '92px' }}>Status</th>
                                <th style={{ width: '95px', textAlign: 'right' }}>Exit ₹</th>
                                <th style={{ width: '125px' }}>Exit Date</th>
                                <th style={{ width: '115px' }}>P&L ₹ (Auto)</th>
                                <th style={{ width: '120px' }}>Exit Reason</th>
                                <th style={{ width: '190px' }}>Trade / Exit Notes</th>
                                <th style={{ width: '64px', textAlign: 'center' }}>Row</th>
                            </tr>
                        </thead>
                        <tbody>
                            {newRows.map((row, idx) => {
                                const isDirty = Boolean(row.stock_name.trim() || row.entry_price || row.quantity);
                                const isClosed = row.status === 'CLOSED';
                                const rowPnl = computeRowPnl(row);

                                return (
                                    <tr key={row._localId} className={isDirty ? 'is-dirty' : ''}>
                                        <td className="excel-row-num">{idx + 1}</td>
                                        <td>
                                            <input
                                                type="date"
                                                min="2000-01-01"
                                                max="2099-12-31"
                                                data-excel-row={idx}
                                                data-excel-col={0}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 0, newRows.length)}
                                                className="excel-cell-input"
                                                value={row.trade_date}
                                                onChange={(e) => updateNewRow(idx, { trade_date: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                                <input
                                                    type="text"
                                                    placeholder="Search e.g. TCS"
                                                    data-excel-row={idx}
                                                    data-excel-col={1}
                                                    autoComplete="off"
                                                    onFocus={(e) => {
                                                        activeSymbolInputRef.current = e.target;
                                                        if (symbolSuggestions.length > 0 && row.stock_name.trim().length >= 2) {
                                                            setActiveSymbolRowIdx(idx);
                                                            syncSuggestAnchor(e.target);
                                                        }
                                                    }}
                                                    onKeyDown={(e) => {
                                                        const dropdownOpenHere = activeSymbolRowIdx === idx && symbolSuggestions.length > 0;
                                                        if (dropdownOpenHere) {
                                                            if (e.key === 'ArrowDown') {
                                                                e.preventDefault();
                                                                setHighlightedSuggestIdx(prev => (prev + 1) % symbolSuggestions.length);
                                                                return;
                                                            }
                                                            if (e.key === 'ArrowUp') {
                                                                e.preventDefault();
                                                                setHighlightedSuggestIdx(prev => (prev - 1 + symbolSuggestions.length) % symbolSuggestions.length);
                                                                return;
                                                            }
                                                            if (e.key === 'Enter') {
                                                                e.preventDefault();
                                                                const picked = symbolSuggestions[highlightedSuggestIdx] || symbolSuggestions[0];
                                                                if (picked) handleSelectSymbolSuggestion(idx, picked);
                                                                return;
                                                            }
                                                            if (e.key === 'Escape') {
                                                                e.preventDefault();
                                                                closeSymbolSuggestions();
                                                                return;
                                                            }
                                                        }
                                                        handleCellKeyDown(e, idx, 1, newRows.length);
                                                    }}
                                                    className="excel-cell-input excel-cell-input--symbol"
                                                    style={{ paddingRight: (searchingSymbol && activeSymbolRowIdx === idx) ? '24px' : undefined }}
                                                    value={row.stock_name}
                                                    onChange={(e) => handleSymbolCellChange(idx, e.target.value, e.target)}
                                                />
                                                {searchingSymbol && activeSymbolRowIdx === idx && (
                                                    <Loader2
                                                        size={13}
                                                        className="spin"
                                                        style={{ position: 'absolute', right: '6px', color: 'var(--color-gold)', pointerEvents: 'none' }}
                                                    />
                                                )}
                                            </div>
                                        </td>
                                        <td>
                                            <select
                                                data-excel-row={idx}
                                                data-excel-col={2}
                                                className="excel-cell-select"
                                                value={row.mode}
                                                onChange={(e) => updateNewRow(idx, { mode: e.target.value })}
                                            >
                                                {SETUPS.map(s => <option key={s} value={s}>{s}</option>)}
                                            </select>
                                        </td>
                                        <td>
                                            <select
                                                data-excel-row={idx}
                                                data-excel-col={3}
                                                className="excel-cell-select"
                                                value={row.trade_type}
                                                onChange={(e) => updateNewRow(idx, { trade_type: e.target.value })}
                                            >
                                                <option value="LONG">LONG</option>
                                                <option value="SHORT">SHORT</option>
                                            </select>
                                        </td>
                                        <td>
                                            <select
                                                data-excel-row={idx}
                                                data-excel-col={4}
                                                className="excel-cell-select"
                                                value={row.client_id}
                                                onChange={(e) => updateNewRow(idx, { client_id: e.target.value })}
                                            >
                                                {clients.length === 0 ? (
                                                    <option value="">No account</option>
                                                ) : (
                                                    clients.map(c => (
                                                        <option key={c.client_id} value={String(c.client_id)}>{c.name}</option>
                                                    ))
                                                )}
                                            </select>
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                step="any"
                                                min="0"
                                                placeholder="0.00"
                                                data-excel-row={idx}
                                                data-excel-col={5}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 5, newRows.length)}
                                                className="excel-cell-input excel-cell-input--num"
                                                value={row.entry_price}
                                                onChange={(e) => updateNewRow(idx, { entry_price: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                min="1"
                                                placeholder="0"
                                                data-excel-row={idx}
                                                data-excel-col={6}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 6, newRows.length)}
                                                className="excel-cell-input excel-cell-input--num"
                                                value={row.quantity}
                                                onChange={(e) => updateNewRow(idx, { quantity: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                step="any"
                                                placeholder="Opt."
                                                data-excel-row={idx}
                                                data-excel-col={7}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 7, newRows.length)}
                                                className="excel-cell-input excel-cell-input--num"
                                                value={row.target}
                                                onChange={(e) => updateNewRow(idx, { target: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                step="any"
                                                placeholder="Opt."
                                                data-excel-row={idx}
                                                data-excel-col={8}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 8, newRows.length)}
                                                className="excel-cell-input excel-cell-input--num"
                                                value={row.stop_loss}
                                                onChange={(e) => updateNewRow(idx, { stop_loss: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <select
                                                data-excel-row={idx}
                                                data-excel-col={9}
                                                className="excel-cell-select"
                                                style={{
                                                    fontWeight: 700,
                                                    color: isClosed ? '#34d399' : '#f59e0b'
                                                }}
                                                value={row.status}
                                                onChange={(e) => updateNewRow(idx, { status: e.target.value })}
                                            >
                                                <option value="OPEN">OPEN</option>
                                                <option value="CLOSED">CLOSED</option>
                                            </select>
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                step="any"
                                                placeholder={isClosed ? 'Exit ₹*' : '—'}
                                                disabled={!isClosed}
                                                data-excel-row={idx}
                                                data-excel-col={10}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 10, newRows.length)}
                                                className="excel-cell-input excel-cell-input--num"
                                                value={row.exit_price}
                                                onChange={(e) => updateNewRow(idx, { exit_price: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="date"
                                                min="2000-01-01"
                                                max="2099-12-31"
                                                disabled={!isClosed}
                                                data-excel-row={idx}
                                                data-excel-col={11}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 11, newRows.length)}
                                                className="excel-cell-input"
                                                value={row.exit_date}
                                                onChange={(e) => updateNewRow(idx, { exit_date: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <div
                                                className="excel-cell-pnl"
                                                style={{
                                                    color: rowPnl === null ? 'var(--color-text-dim)' : rowPnl >= 0 ? '#34d399' : '#f87171'
                                                }}
                                            >
                                                {rowPnl === null ? '—' : `${rowPnl >= 0 ? '+' : ''}₹${rowPnl.toLocaleString('en-IN')}`}
                                            </div>
                                        </td>
                                        <td>
                                            <select
                                                disabled={!isClosed}
                                                className="excel-cell-select"
                                                value={row.exit_reason}
                                                onChange={(e) => updateNewRow(idx, { exit_reason: e.target.value })}
                                            >
                                                {EXIT_REASONS.map(er => (
                                                    <option key={er.value} value={er.value}>{er.label}</option>
                                                ))}
                                            </select>
                                        </td>
                                        <td>
                                            <input
                                                type="text"
                                                placeholder={isClosed ? 'Entry / Exit note...' : 'Setup thesis / note...'}
                                                data-excel-row={idx}
                                                data-excel-col={12}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 12, newRows.length)}
                                                className="excel-cell-input"
                                                value={isClosed ? (row.exit_notes || row.entry_notes) : row.entry_notes}
                                                onChange={(e) => {
                                                    const v = e.target.value;
                                                    updateNewRow(
                                                        idx,
                                                        isClosed ? { exit_notes: v, entry_notes: row.entry_notes || v } : { entry_notes: v }
                                                    );
                                                }}
                                            />
                                        </td>
                                        <td>
                                            <div className="excel-row-actions">
                                                <button
                                                    type="button"
                                                    className="excel-icon-btn"
                                                    title="Duplicate row below"
                                                    onClick={() => handleDuplicateNewRow(idx)}
                                                >
                                                    <Copy size={13} />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="excel-icon-btn excel-icon-btn--danger"
                                                    title="Delete row"
                                                    onClick={() => handleDeleteNewRow(idx)}
                                                >
                                                    <Trash2 size={13} />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                ) : manageRows.length === 0 ? (
                    <div style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                        No open trades right now. Switch to <strong>Add New / Old Trades</strong> to add positions in Excel view!
                    </div>
                ) : (
                    <table className="excel-table" style={{ minWidth: '1460px' }}>
                        <thead>
                            <tr>
                                <th style={{ width: '38px', textAlign: 'center' }}>#</th>
                                <th style={{ width: '125px' }}>Symbol</th>
                                <th style={{ width: '95px' }}>Setup</th>
                                <th style={{ width: '122px' }}>Entry Date</th>
                                <th style={{ width: '92px', textAlign: 'right' }}>Entry ₹</th>
                                <th style={{ width: '75px', textAlign: 'right' }}>Qty</th>
                                <th style={{ width: '90px', textAlign: 'right' }}>Target ₹</th>
                                <th style={{ width: '90px', textAlign: 'right' }}>SL ₹</th>
                                <th style={{ width: '98px' }}>Status</th>
                                <th style={{ width: '96px', textAlign: 'right' }}>Exit ₹</th>
                                <th style={{ width: '122px' }}>Exit Date</th>
                                <th style={{ width: '115px', textAlign: 'right' }}>P&L ₹ (Auto)</th>
                                <th style={{ width: '120px' }}>Exit Reason</th>
                                <th style={{ width: '210px' }}>Notes / Exit Remarks</th>
                            </tr>
                        </thead>
                        <tbody>
                            {manageRows.map((row, idx) => {
                                const isDirty = dirtyManageIds.has(row.trade_id);
                                const isClosed = row.status === 'CLOSED';
                                const rowPnl = computeRowPnl(row);

                                return (
                                    <tr key={row.trade_id} className={isDirty ? 'is-dirty' : ''}>
                                        <td className="excel-row-num">{idx + 1}</td>
                                        <td>
                                            <div className="excel-cell-input excel-cell-input--symbol" style={{ display: 'flex', alignItems: 'center' }}>
                                                {row.stock_name}
                                            </div>
                                        </td>
                                        <td>
                                            <div className="excel-cell-input" style={{ display: 'flex', alignItems: 'center', color: 'var(--color-text-muted)', fontSize: '0.75rem' }}>
                                                {row.mode} ({row.trade_type})
                                            </div>
                                        </td>
                                        <td>
                                            <input
                                                type="date"
                                                min="2000-01-01"
                                                max="2099-12-31"
                                                data-excel-row={idx}
                                                data-excel-col={0}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 0, manageRows.length)}
                                                className="excel-cell-input"
                                                value={row.trade_date}
                                                onChange={(e) => updateManageRow(row.trade_id, { trade_date: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                step="any"
                                                data-excel-row={idx}
                                                data-excel-col={1}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 1, manageRows.length)}
                                                className="excel-cell-input excel-cell-input--num"
                                                value={row.entry_price}
                                                onChange={(e) => updateManageRow(row.trade_id, { entry_price: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                min="1"
                                                data-excel-row={idx}
                                                data-excel-col={2}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 2, manageRows.length)}
                                                className="excel-cell-input excel-cell-input--num"
                                                value={row.quantity}
                                                onChange={(e) => updateManageRow(row.trade_id, { quantity: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                step="any"
                                                data-excel-row={idx}
                                                data-excel-col={3}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 3, manageRows.length)}
                                                className="excel-cell-input excel-cell-input--num"
                                                value={row.target}
                                                onChange={(e) => updateManageRow(row.trade_id, { target: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                step="any"
                                                data-excel-row={idx}
                                                data-excel-col={4}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 4, manageRows.length)}
                                                className="excel-cell-input excel-cell-input--num"
                                                value={row.stop_loss}
                                                onChange={(e) => updateManageRow(row.trade_id, { stop_loss: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <select
                                                className="excel-cell-select"
                                                style={{ fontWeight: 700, color: isClosed ? '#34d399' : '#f59e0b' }}
                                                value={row.status}
                                                onChange={(e) => updateManageRow(row.trade_id, { status: e.target.value })}
                                            >
                                                <option value="OPEN">OPEN</option>
                                                <option value="CLOSED">CLOSE NOW</option>
                                            </select>
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                step="any"
                                                placeholder={isClosed ? 'Exit ₹*' : '—'}
                                                disabled={!isClosed}
                                                data-excel-row={idx}
                                                data-excel-col={5}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 5, manageRows.length)}
                                                className="excel-cell-input excel-cell-input--num"
                                                value={row.exit_price}
                                                onChange={(e) => updateManageRow(row.trade_id, { exit_price: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="date"
                                                min="2000-01-01"
                                                max="2099-12-31"
                                                disabled={!isClosed}
                                                data-excel-row={idx}
                                                data-excel-col={6}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 6, manageRows.length)}
                                                className="excel-cell-input"
                                                value={row.exit_date}
                                                onChange={(e) => updateManageRow(row.trade_id, { exit_date: e.target.value })}
                                            />
                                        </td>
                                        <td>
                                            <div
                                                className="excel-cell-pnl"
                                                style={{
                                                    color: rowPnl === null ? 'var(--color-text-dim)' : rowPnl >= 0 ? '#34d399' : '#f87171'
                                                }}
                                            >
                                                {rowPnl === null ? '—' : `${rowPnl >= 0 ? '+' : ''}₹${rowPnl.toLocaleString('en-IN')}`}
                                            </div>
                                        </td>
                                        <td>
                                            <select
                                                disabled={!isClosed}
                                                className="excel-cell-select"
                                                value={row.exit_reason}
                                                onChange={(e) => updateManageRow(row.trade_id, { exit_reason: e.target.value })}
                                            >
                                                {EXIT_REASONS.map(er => (
                                                    <option key={er.value} value={er.value}>{er.label}</option>
                                                ))}
                                            </select>
                                        </td>
                                        <td>
                                            <input
                                                type="text"
                                                placeholder={isClosed ? 'Closing remark / lesson...' : 'Trade note...'}
                                                data-excel-row={idx}
                                                data-excel-col={7}
                                                onKeyDown={(e) => handleCellKeyDown(e, idx, 7, manageRows.length)}
                                                className="excel-cell-input"
                                                value={isClosed ? row.exit_notes : row.entry_notes}
                                                onChange={(e) => updateManageRow(
                                                    row.trade_id,
                                                    isClosed ? { exit_notes: e.target.value } : { entry_notes: e.target.value }
                                                )}
                                            />
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </div>

            {/* Bottom Summary Bar */}
            <div className="excel-sheet-footer">
                <div className="excel-stats-group">
                    <span>Open Rows: <strong>{summaryStats.openCount}</strong></span>
                    <span>Closed Rows: <strong>{summaryStats.closedCount}</strong></span>
                    <span>Capital Value: <strong>₹{summaryStats.capital.toLocaleString('en-IN')}</strong></span>
                    {summaryStats.closedCount > 0 && (
                        <span>
                            Sheet Realized P&L:{' '}
                            <strong style={{ color: summaryStats.pnl >= 0 ? '#34d399' : '#f87171' }}>
                                {summaryStats.pnl >= 0 ? '+' : ''}₹{summaryStats.pnl.toLocaleString('en-IN')}
                            </strong>
                        </span>
                    )}
                </div>
                <button
                    type="button"
                    className="excel-btn excel-btn--primary"
                    onClick={handleSaveSheet}
                    disabled={saving || totalPendingSaves === 0}
                >
                    {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
                    <span>{saving ? 'Saving Changes...' : `Save All (${totalPendingSaves})`}</span>
                </button>
            </div>

            {/* Stock Symbol Autocomplete Suggestions Portal (matches OpenTrade) */}
            {activeSymbolRowIdx !== null && symbolSuggestions.length > 0 && suggestAnchor && typeof document !== 'undefined' && createPortal(
                <div
                    ref={suggestionsPortalRef}
                    className="stock-suggestions-dropdown"
                    style={{
                        position: 'fixed',
                        top: `${suggestAnchor.top}px`,
                        left: `${suggestAnchor.left}px`,
                        width: `${suggestAnchor.width}px`,
                        zIndex: 10400,
                        marginTop: 0,
                    }}
                >
                    {symbolSuggestions.map((s, sIdx) => {
                        const cleanSym = (s.symbol ? s.symbol.replace(/^[A-Z]+:/, '') : (s.ticker || '')).toUpperCase();
                        const isHi = sIdx === highlightedSuggestIdx;
                        return (
                            <button
                                key={`${cleanSym}-${sIdx}`}
                                type="button"
                                className="stock-suggestion-item"
                                style={isHi ? { background: 'rgba(var(--color-accent-rgb, 212, 175, 55), 0.14)' } : undefined}
                                onMouseEnter={() => setHighlightedSuggestIdx(sIdx)}
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    handleSelectSymbolSuggestion(activeSymbolRowIdx, s);
                                }}
                            >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                                    <StockLogo symbol={s.symbol || s.ticker} size={22} />
                                    <span className="stock-suggestion-name">{s.name}</span>
                                </span>
                                <span className="stock-suggestion-symbol">{cleanSym || s.symbol || s.ticker}</span>
                            </button>
                        );
                    })}
                </div>,
                document.body
            )}
        </div>
    );
}
