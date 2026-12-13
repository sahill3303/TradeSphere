import { useState, useEffect } from 'react';
import {
    TrendingUp, TrendingDown, PlusCircle, Scissors, CheckCircle2,
    PieChart, Split, ArrowRight, ExternalLink, Clock, Layers
} from 'lucide-react';
import api from '../../api/axios';

function fmtDate(val) {
    if (!val) return '—';
    const s = val instanceof Date ? val.toISOString() : String(val);
    const m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
}

function fmtMoney(val) {
    if (val === null || val === undefined || isNaN(Number(val))) return '—';
    return `₹${Number(val).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function getStepMeta(tx) {
    const type = String(tx.type || '').toUpperCase();
    const pnl = tx.pnl !== null && tx.pnl !== undefined ? Number(tx.pnl) : null;

    switch (type) {
        case 'INITIAL_BUY':
        case 'INITIAL_SHORT':
            return {
                title: type === 'INITIAL_SHORT' ? 'Initial Short Opened' : 'Initial Buy Execution',
                badge: 'Entry',
                color: '#38bdf8',
                bg: 'rgba(56, 189, 248, 0.14)',
                border: 'rgba(56, 189, 248, 0.35)',
                icon: <TrendingUp size={15} />,
                deltaPrefix: '+',
            };
        case 'ADD_BUY':
            return {
                title: 'Added Shares (Pyramiding / Averaging)',
                badge: 'Pyramid +Qty',
                color: '#34d399',
                bg: 'rgba(52, 211, 153, 0.14)',
                border: 'rgba(52, 211, 153, 0.35)',
                icon: <PlusCircle size={15} />,
                deltaPrefix: '+',
            };
        case 'PARTIAL_EXIT': {
            const isLoss = pnl !== null && pnl < 0;
            return {
                title: isLoss ? 'Partial Loss Booking / Trim' : 'Partial Profit Booking',
                badge: isLoss ? 'Partial SL/Trim' : 'Partial Profit',
                color: isLoss ? '#f87171' : '#f59e0b',
                bg: isLoss ? 'rgba(248, 113, 113, 0.14)' : 'rgba(245, 158, 11, 0.14)',
                border: isLoss ? 'rgba(248, 113, 113, 0.35)' : 'rgba(245, 158, 11, 0.35)',
                icon: <Scissors size={15} />,
                deltaPrefix: '-',
            };
        }
        case 'MOVE_TO_PORTFOLIO':
            return {
                title: 'Moved Shares to Long-Term Portfolio',
                badge: 'Portfolio Transfer',
                color: '#d4af37',
                bg: 'rgba(212, 175, 55, 0.14)',
                border: 'rgba(212, 175, 55, 0.4)',
                icon: <PieChart size={15} />,
                deltaPrefix: '',
            };
        case 'CORPORATE_ACTION':
            return {
                title: 'Corporate Action Adjustment',
                badge: 'Split / Bonus',
                color: '#22d3ee',
                bg: 'rgba(34, 211, 238, 0.14)',
                border: 'rgba(34, 211, 238, 0.35)',
                icon: <Split size={15} />,
                deltaPrefix: '',
            };
        case 'FULL_EXIT':
        default: {
            const isLoss = pnl !== null && pnl < 0;
            return {
                title: isLoss ? 'Final Exit (Loss Booked)' : 'Final Full Exit (Position Closed)',
                badge: 'Closed All',
                color: isLoss ? '#f87171' : '#a855f7',
                bg: isLoss ? 'rgba(248, 113, 113, 0.14)' : 'rgba(168, 85, 247, 0.14)',
                border: isLoss ? 'rgba(248, 113, 113, 0.35)' : 'rgba(168, 85, 247, 0.35)',
                icon: isLoss ? <TrendingDown size={15} /> : <CheckCircle2 size={15} />,
                deltaPrefix: '-',
            };
        }
    }
}

export default function TradeLifecycleLog({ tradeId, initialTrade = null, cmp = null, onSelectSibling }) {
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [transactions, setTransactions] = useState([]);
    const [siblings, setSiblings] = useState([]);
    const [summary, setSummary] = useState(null);
    const [loadedTrade, setLoadedTrade] = useState(initialTrade);

    useEffect(() => {
        if (!tradeId) return undefined;
        let cancelled = false;
        api.get(`/trades/${tradeId}/transactions`)
            .then(({ data }) => {
                if (cancelled) return;
                if (data?.success) {
                    setTransactions(Array.isArray(data.transactions) ? data.transactions : []);
                    setSiblings(Array.isArray(data.siblings) ? data.siblings : []);
                    setSummary(data.summary || null);
                    if (data.trade) setLoadedTrade(data.trade);
                    setError('');
                } else {
                    setError('Could not load trade lifecycle.');
                }
            })
            .catch(() => {
                if (!cancelled) setError('Failed to fetch trade lifecycle log.');
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [tradeId]);

    if (loading) {
        return (
            <div style={{ padding: '1.75rem', textAlign: 'center', color: 'var(--color-text-muted)', fontSize: '0.86rem' }}>
                Loading full position lifecycle timeline...
            </div>
        );
    }

    if (error) {
        return (
            <div className="alert alert--error" style={{ margin: '0.5rem 0' }}>{error}</div>
        );
    }

    const activeTrade = loadedTrade || initialTrade;
    const totalPnl = summary ? Number(summary.totalRealizedPnl || 0) : Number(activeTrade?.total_pnl || 0);

    return (
        <div className="trade-lifecycle-wrap">
            {/* Lifecycle Summary Strip */}
            <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
                gap: '0.65rem',
                marginBottom: '1.1rem'
            }}>
                <div style={{ background: 'var(--color-surface-alt)', padding: '0.7rem 0.85rem', borderRadius: '10px', border: '1px solid var(--color-border)' }}>
                    <div style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)', marginBottom: '2px' }}>Total Bought</div>
                    <div style={{ fontSize: '1.02rem', fontWeight: 700, color: 'var(--color-text)' }}>
                        {summary?.totalBoughtQty ?? activeTrade?.quantity ?? 0} qty
                    </div>
                    <div style={{ fontSize: '0.73rem', color: '#38bdf8', fontWeight: 600 }}>
                        Avg {fmtMoney(summary?.avgBuyPrice ?? activeTrade?.entry_price)}
                    </div>
                </div>

                <div style={{ background: 'var(--color-surface-alt)', padding: '0.7rem 0.85rem', borderRadius: '10px', border: '1px solid var(--color-border)' }}>
                    <div style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)', marginBottom: '2px' }}>Total Booked / Sold</div>
                    <div style={{ fontSize: '1.02rem', fontWeight: 700, color: 'var(--color-text)' }}>
                        {summary?.totalSoldQty ?? 0} qty
                    </div>
                    <div style={{ fontSize: '0.73rem', color: totalPnl >= 0 ? '#34d399' : '#f87171', fontWeight: 700 }}>
                        Realized: {totalPnl >= 0 ? '+' : ''}{fmtMoney(totalPnl)}
                    </div>
                </div>

                <div style={{ background: 'var(--color-surface-alt)', padding: '0.7rem 0.85rem', borderRadius: '10px', border: '1px solid var(--color-border)' }}>
                    <div style={{ fontSize: '0.72rem', color: 'var(--color-text-dim)', marginBottom: '2px' }}>Still Running</div>
                    <div style={{ fontSize: '1.02rem', fontWeight: 700, color: (summary?.openTradingQty || 0) > 0 ? '#34d399' : 'var(--color-text)' }}>
                        {summary?.openTradingQty ?? (activeTrade?.status === 'OPEN' ? activeTrade.quantity : 0)} qty
                    </div>
                    <div style={{ fontSize: '0.73rem', color: 'var(--color-gold)', fontWeight: 600 }}>
                        {cmp ? `CMP ${fmtMoney(cmp)}` : `Cur Avg ${fmtMoney(summary?.currentWeightedAvg ?? activeTrade?.entry_price)}`}
                    </div>
                </div>

                {(summary?.movedToPortfolioQty || 0) > 0 && (
                    <div style={{ background: 'rgba(212, 175, 55, 0.1)', padding: '0.7rem 0.85rem', borderRadius: '10px', border: '1px solid rgba(212, 175, 55, 0.35)' }}>
                        <div style={{ fontSize: '0.72rem', color: 'var(--color-gold)', fontWeight: 600, marginBottom: '2px' }}>Moved to Portfolio</div>
                        <div style={{ fontSize: '1.02rem', fontWeight: 700, color: 'var(--color-gold)' }}>
                            {summary.movedToPortfolioQty} qty
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>
                            Held in Long-Term Portfolio
                        </div>
                    </div>
                )}
            </div>

            {/* Related Position Slices Bar (if split across partial exits / portfolio) */}
            {siblings.length > 1 && (
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.45rem',
                    flexWrap: 'wrap',
                    padding: '0.55rem 0.75rem',
                    borderRadius: '9px',
                    background: 'rgba(56, 189, 248, 0.06)',
                    border: '1px solid rgba(56, 189, 248, 0.2)',
                    marginBottom: '1rem',
                    fontSize: '0.76rem'
                }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 700, color: '#38bdf8' }}>
                        <Layers size={13} /> Position Splits ({siblings.length}):
                    </span>
                    {siblings.map(s => {
                        const isLongTerm = String(s.mode || '').toUpperCase().replace(/\s+/g, '') === 'LONGTERM';
                        const isCurrent = Number(s.trade_id) === Number(tradeId);
                        return (
                            <button
                                key={s.trade_id}
                                type="button"
                                onClick={() => onSelectSibling && onSelectSibling(s.trade_id)}
                                disabled={!onSelectSibling || isCurrent}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '0.2rem 0.55rem',
                                    borderRadius: '999px',
                                    border: `1px solid ${isCurrent ? 'var(--color-gold)' : 'var(--color-border)'}`,
                                    background: isCurrent ? 'rgba(212, 175, 55, 0.16)' : 'var(--color-surface)',
                                    color: 'var(--color-text)',
                                    fontSize: '0.73rem',
                                    fontWeight: isCurrent ? 700 : 500,
                                    cursor: onSelectSibling && !isCurrent ? 'pointer' : 'default'
                                }}
                            >
                                <span>
                                    {isLongTerm ? 'Portfolio' : s.status === 'OPEN' ? 'Running' : 'Closed Slice'}: {s.quantity} qty
                                </span>
                                {s.status === 'CLOSED' && s.total_pnl !== null && (
                                    <span style={{ color: Number(s.total_pnl) >= 0 ? '#34d399' : '#f87171', fontWeight: 700 }}>
                                        ({Number(s.total_pnl) >= 0 ? '+' : ''}{fmtMoney(s.total_pnl)})
                                    </span>
                                )}
                                {onSelectSibling && !isCurrent && <ExternalLink size={11} />}
                            </button>
                        );
                    })}
                </div>
            )}

            {/* Step-by-Step Story Timeline */}
            {transactions.length === 0 ? (
                <div style={{ padding: '1.25rem', textAlign: 'center', color: 'var(--color-text-dim)', fontSize: '0.84rem' }}>
                    No execution events recorded yet.
                </div>
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', maxHeight: '390px', overflowY: 'auto', paddingRight: '4px' }}>
                    {transactions.map((tx, idx) => {
                        const meta = getStepMeta(tx);
                        const qty = Number(tx.quantity) || 0;
                        const price = Number(tx.price) || 0;
                        const val = qty * price;
                        const hasPnl = tx.pnl !== null && tx.pnl !== undefined;
                        const pnlVal = hasPnl ? Number(tx.pnl) : 0;
                        const hasQtySnapshot = tx.qty_before !== null && tx.qty_before !== undefined && tx.qty_after !== null && tx.qty_after !== undefined;
                        const hasAvgChange =
                            tx.avg_price_before !== null &&
                            tx.avg_price_after !== null &&
                            Number(tx.avg_price_before) > 0 &&
                            Math.abs(Number(tx.avg_price_before) - Number(tx.avg_price_after)) >= 0.01;

                        return (
                            <div
                                key={tx.id || `${tx.type}-${idx}`}
                                style={{
                                    display: 'grid',
                                    gridTemplateColumns: '28px 1fr',
                                    gap: '0.65rem',
                                    alignItems: 'stretch'
                                }}
                            >
                                {/* Timeline Marker */}
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                    <div style={{
                                        width: '26px',
                                        height: '26px',
                                        borderRadius: '50%',
                                        background: meta.bg,
                                        border: `1.5px solid ${meta.border}`,
                                        color: meta.color,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        fontSize: '0.72rem',
                                        fontWeight: 800,
                                        flexShrink: 0
                                    }}>
                                        {idx + 1}
                                    </div>
                                    {idx < transactions.length - 1 && (
                                        <div style={{ width: '2px', flex: 1, background: 'var(--color-border)', marginTop: '4px', minHeight: '14px' }} />
                                    )}
                                </div>

                                {/* Step Detail Card */}
                                <div style={{
                                    background: 'var(--color-surface-alt)',
                                    border: `1px solid ${meta.border}`,
                                    borderRadius: '10px',
                                    padding: '0.7rem 0.85rem',
                                }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.35rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                            <span style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '4px',
                                                fontSize: '0.73rem',
                                                fontWeight: 700,
                                                padding: '0.16rem 0.5rem',
                                                borderRadius: '6px',
                                                background: meta.bg,
                                                color: meta.color,
                                            }}>
                                                {meta.icon} {meta.badge}
                                            </span>
                                            <strong style={{ fontSize: '0.88rem', color: 'var(--color-text)' }}>
                                                {meta.title}
                                            </strong>
                                        </div>
                                        <span style={{ fontSize: '0.75rem', color: 'var(--color-text-dim)', display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}>
                                            <Clock size={12} /> {fmtDate(tx.transaction_date || tx.created_at)}
                                        </span>
                                    </div>

                                    {/* Core Numbers Line */}
                                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.65rem', fontSize: '0.82rem', marginBottom: '0.4rem' }}>
                                        <span>
                                            <strong style={{ color: meta.color }}>{meta.deltaPrefix}{qty} qty</strong>
                                            {' '}@ <strong>{fmtMoney(price)}</strong>
                                            <span style={{ color: 'var(--color-text-dim)', marginLeft: '4px' }}>({fmtMoney(val)})</span>
                                        </span>

                                        {hasPnl && (
                                            <span style={{
                                                fontWeight: 700,
                                                padding: '0.12rem 0.48rem',
                                                borderRadius: '6px',
                                                fontSize: '0.76rem',
                                                background: pnlVal >= 0 ? 'rgba(52, 211, 153, 0.14)' : 'rgba(248, 113, 113, 0.14)',
                                                color: pnlVal >= 0 ? '#34d399' : '#f87171'
                                            }}>
                                                Realized: {pnlVal >= 0 ? '+' : ''}{fmtMoney(pnlVal)}
                                            </span>
                                        )}
                                    </div>

                                    {/* State Transition Strip: Qty Before -> After & Avg Before -> After */}
                                    {(hasQtySnapshot || tx.avg_price_after !== null) && (
                                        <div style={{
                                            display: 'flex',
                                            flexWrap: 'wrap',
                                            gap: '0.5rem',
                                            fontSize: '0.75rem',
                                            color: 'var(--color-text-muted)',
                                            padding: '0.32rem 0.55rem',
                                            borderRadius: '6px',
                                            background: 'var(--color-surface)',
                                            border: '1px solid var(--color-border)',
                                            marginBottom: tx.notes ? '0.4rem' : 0
                                        }}>
                                            {hasQtySnapshot && (
                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                    Position Qty: <strong>{tx.qty_before}</strong> <ArrowRight size={11} />{' '}
                                                    <strong style={{ color: Number(tx.qty_after) > 0 ? '#38bdf8' : 'var(--color-text)' }}>
                                                        {tx.qty_after} {tx.type === 'MOVE_TO_PORTFOLIO' ? 'in Portfolio' : Number(tx.qty_after) === 0 ? 'closed' : 'left'}
                                                    </strong>
                                                </span>
                                            )}
                                            {tx.avg_price_after !== null && tx.avg_price_after !== undefined && (
                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                    • Avg Price:{' '}
                                                    {hasAvgChange ? (
                                                        <>
                                                            <span>{fmtMoney(tx.avg_price_before)}</span>
                                                            <ArrowRight size={11} />
                                                            <strong style={{ color: '#34d399' }}>{fmtMoney(tx.avg_price_after)}</strong>
                                                        </>
                                                    ) : (
                                                        <strong style={{ color: 'var(--color-gold)' }}>{fmtMoney(tx.avg_price_after)}</strong>
                                                    )}
                                                </span>
                                            )}
                                        </div>
                                    )}

                                    {tx.notes && (
                                        <div style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', lineHeight: 1.45 }}>
                                            {tx.notes}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
