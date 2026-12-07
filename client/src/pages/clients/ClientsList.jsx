import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useConfirm } from '../../context/ConfirmContext';
import { Link, useSearchParams } from 'react-router-dom';
import { X, Eye, Pencil, Trash2, RotateCcw, Loader2, Shield, Users, Briefcase, Landmark, LayoutGrid, Table as TableIcon, Calendar, ArrowUpRight } from 'lucide-react';
import api from '../../api/axios';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import Input from '../../components/ui/Input';
import { TableSkeleton, CardSkeleton } from '../../components/common/Skeleton';
import '../trades/PaperTrade.css';

// ── Constants ─────────────────────────────────────────────────────────────────
const STATUS_BADGE = {
    ACTIVE: 'badge--green',
    INACTIVE: 'badge--red',
    PENDING: 'badge--yellow',
};

const BLANK_FORM = {
    name: '',
    broker: '',
    capital_invested: '',
    join_date: '',
    status: 'ACTIVE',
};

function fmtLakhs(val) {
    if (!val) return '—';
    const num = Number(val);
    const abs = Math.abs(num);
    const sign = num >= 0 ? '' : '-';
    if (abs < 1000) {
        return sign + `₹${abs}`;
    }
    if (abs < 100000) {
        return sign + `₹${(abs / 1000).toFixed(1).replace(/\.0$/, '')}k`;
    }
    const lakhs = abs / 100000;
    return sign + `₹${lakhs.toFixed(2)}L`;
}

function validate(form) {
    const errors = {};
    if (!form.name.trim()) errors.name = 'Account holder name is required.';
    if (form.capital_invested === '' || form.capital_invested === null || form.capital_invested === undefined) {
        errors.capital_invested = 'Capital amount is required.';
    } else if (isNaN(form.capital_invested) || Number(form.capital_invested) < 0) {
        errors.capital_invested = 'Must be a valid positive number.';
    }
    return errors;
}

function toDateInput(raw) {
    if (!raw) return '';
    return new Date(raw).toISOString().split('T')[0];
}

// ── Tab button ────────────────────────────────────────────────────────────────
function TabBtn({ active, onClick, children }) {
    return (
        <button
            onClick={onClick}
            style={{
                background: 'none',
                border: 'none',
                borderBottom: active ? '2px solid var(--color-primary)' : '2px solid transparent',
                color: active ? 'var(--color-primary)' : 'var(--color-text-muted)',
                fontFamily: 'var(--font-family)',
                fontWeight: active ? 600 : 500,
                fontSize: 'var(--font-size-sm)',
                padding: '0.5rem 1rem',
                cursor: 'pointer',
                transition: 'color var(--transition), border-color var(--transition)',
                whiteSpace: 'nowrap',
            }}
        >
            {children}
        </button>
    );
}

function ActionBtn({ color, onClick, disabled, children }) {
    return (
        <button
            onClick={onClick}
            disabled={disabled}
            style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0.35rem 0.65rem',
                fontSize: '0.75rem',
                fontWeight: 600,
                color: color,
                background: 'transparent',
                border: `1px solid ${color}`,
                borderRadius: '6px',
                cursor: disabled ? 'not-allowed' : 'pointer',
                opacity: disabled ? 0.5 : 1,
            }}
        >
            {children}
        </button>
    );
}

export default function ClientsList() {
    const confirmAction = useConfirm();
    const [searchParams, setSearchParams] = useSearchParams();
    const [activeTab, setActiveTab] = useState('active');
    const [viewMode, setViewMode] = useState('cards'); // 'cards' | 'table'

    const [clients, setClients] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [deletingId, setDeletingId] = useState(null);

    const [deleted, setDeleted] = useState([]);
    const [deletedLoading, setDeletedLoading] = useState(false);
    const [deletedError, setDeletedError] = useState('');
    const [restoringId, setRestoringId] = useState(null);
    const [hardDeletingId, setHardDeletingId] = useState(null);

    const [modalMode, setModalMode] = useState('add');
    const [showModal, setShowModal] = useState(false);
    const [editingId, setEditingId] = useState(null);
    const [form, setForm] = useState(BLANK_FORM);
    const [formErrors, setFormErrors] = useState({});
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState('');

    const fetchClients = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const { data } = await api.get('/clients');
            setClients(data.data);
        } catch {
            setError('Failed to load accounts.');
        } finally {
            setLoading(false);
        }
    }, []);

    const fetchDeleted = useCallback(async () => {
        setDeletedLoading(true);
        setDeletedError('');
        try {
            const { data } = await api.get('/clients/deleted');
            setDeleted(data);
        } catch {
            setDeletedError('Failed to load deleted accounts.');
        } finally {
            setDeletedLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchClients();
    }, [fetchClients]);

    useEffect(() => {
        if (activeTab === 'deleted') fetchDeleted();
    }, [activeTab, fetchDeleted]);

    useEffect(() => {
        if (searchParams.get('new') === '1') {
            openAddModal();
            setSearchParams({}, { replace: true });
        }
    }, [searchParams, setSearchParams]);

    const openAddModal = () => {
        setModalMode('add');
        setEditingId(null);
        setForm(BLANK_FORM);
        setFormErrors({});
        setSubmitError('');
        setShowModal(true);
    };

    const openEditModal = (client) => {
        setModalMode('edit');
        setEditingId(client.client_id);
        setForm({
            name: client.name,
            broker: client.broker || '',
            capital_invested: client.capital_invested,
            join_date: toDateInput(client.join_date),
            status: client.status,
        });
        setFormErrors({});
        setSubmitError('');
        setShowModal(true);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        const errors = validate(form);
        setFormErrors(errors);
        if (Object.keys(errors).length > 0) return;

        setSubmitting(true);
        setSubmitError('');
        try {
            const payload = {
                name: form.name.trim(),
                broker: form.broker ? form.broker.trim() : '',
                capital_invested: Number(form.capital_invested),
                join_date: form.join_date ? form.join_date : null,
                status: form.status || 'ACTIVE',
            };
            if (modalMode === 'add') {
                await api.post('/clients', payload);
            } else {
                await api.put(`/clients/${editingId}`, payload);
                if (form.status) await api.patch(`/clients/${editingId}/status`, { status: form.status });
            }
            setShowModal(false);
            await fetchClients();
        } catch (err) {
            setSubmitError(err.response?.data?.message || 'Failed to save account. Please check values and try again.');
        } finally {
            setSubmitting(false);
        }
    };

    const handleDelete = async (id, name) => {
        confirmAction({
            title: 'Remove Account',
            message: `Move "${name}" to Recently Deleted?`,
            variant: 'warning',
            onConfirm: async () => {
                setDeletingId(id);
                try {
                    await api.delete(`/clients/${id}`);
                    setClients(clients.filter(c => c.client_id !== id));
                } catch (err) {
                    alert(err.response?.data?.message || 'Delete failed');
                } finally {
                    setDeletingId(null);
                }
            }
        });
    };

    const handleRestore = async (id, name) => {
        confirmAction({
            title: 'Restore Account',
            message: `Restore "${name}" to your active accounts?`,
            variant: 'primary',
            onConfirm: async () => {
                setRestoringId(id);
                try {
                    await api.patch(`/clients/${id}/restore`);
                    setDeleted(deleted.filter(c => c.client_id !== id));
                    fetchClients();
                } catch (err) {
                    alert(err.response?.data?.message || 'Restore failed');
                } finally {
                    setRestoringId(null);
                }
            }
        });
    };

    const handleHardDelete = async (id, name) => {
        confirmAction({
            title: 'Permanent Delete',
            message: `Permanently delete "${name}"? This action CANNOT be undone.`,
            variant: 'danger',
            onConfirm: async () => {
                setHardDeletingId(id);
                try {
                    await api.delete(`/clients/${id}/permanent`);
                    setDeleted(deleted.filter(c => c.client_id !== id));
                } catch (err) {
                    alert(err.response?.data?.message || 'Delete failed');
                } finally {
                    setHardDeletingId(null);
                }
            }
        });
    };

    return (
        <div className="page">
            <div className="page__header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexDirection: 'row', gap: '0.5rem' }}>
                <div>
                    <h2 className="page__title" style={{ margin: 0 }}>Your Accounts</h2>
                    <p className="hide-mobile" style={{ margin: '0.2rem 0 0 0', fontSize: '0.86rem', color: 'var(--color-text-muted)' }}>
                        Centralized registry of Demat accounts, broker platforms, and allocated trading capital.
                    </p>
                </div>
                <Button variant="primary" size="small" onClick={openAddModal}>+ Add Account</Button>
            </div>

            {/* Structured Account Policy Summary (hidden on mobile once at least 1 account exists) */}
            <div className={clients.length > 0 ? 'hide-mobile' : ''} style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
                gap: '0.75rem',
            }}>
                <div className="card" style={{ padding: '0.9rem 1.05rem', display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
                    <div style={{
                        width: '34px', height: '34px', borderRadius: '8px', flexShrink: 0,
                        background: 'var(--color-gold-soft)', color: 'var(--color-gold)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center'
                    }}>
                        <Shield size={17} />
                    </div>
                    <div>
                        <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--color-text)', marginBottom: '2px' }}>
                            Required for Trades &amp; Portfolio
                        </div>
                        <div style={{ fontSize: '0.77rem', lineHeight: 1.45, color: 'var(--color-text-muted)' }}>
                            Link live trades and holdings to an account here to track capital allocation and account-level returns.
                        </div>
                    </div>
                </div>

                <div className="card" style={{ padding: '0.9rem 1.05rem', display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
                    <div style={{
                        width: '34px', height: '34px', borderRadius: '8px', flexShrink: 0,
                        background: 'rgba(59, 130, 246, 0.12)', color: '#3b82f6',
                        display: 'flex', alignItems: 'center', justifyContent: 'center'
                    }}>
                        <Users size={17} />
                    </div>
                    <div>
                        <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--color-text)', marginBottom: '2px' }}>
                            Multi-Account &amp; Family Support
                        </div>
                        <div style={{ fontSize: '0.77rem', lineHeight: 1.45, color: 'var(--color-text-muted)' }}>
                            Separate strategies across brokers (e.g. own Zerodha for Swing, family &amp; friends&apos; Groww for Long-Term).
                        </div>
                    </div>
                </div>

                <div className="card" style={{ padding: '0.9rem 1.05rem', display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
                    <div style={{
                        width: '34px', height: '34px', borderRadius: '8px', flexShrink: 0,
                        background: 'var(--color-success-soft)', color: 'var(--color-success)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center'
                    }}>
                        <Briefcase size={17} />
                    </div>
                    <div>
                        <div style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--color-text)', marginBottom: '2px' }}>
                            Paper Trading Independent
                        </div>
                        <div style={{ fontSize: '0.77rem', lineHeight: 1.45, color: 'var(--color-text-muted)' }}>
                            Simulated practice trades run with virtual funds and do not require linking a Demat account.
                        </div>
                    </div>
                </div>
            </div>

            <button className="fab show-mobile" onClick={openAddModal} title="Add Account">+</button>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--color-border)', marginBottom: 'var(--space-sm)', gap: '0.75rem', flexWrap: 'wrap', paddingBottom: '0.25rem' }}>
                <div style={{ display: 'flex' }}>
                    <TabBtn active={activeTab === 'active'} onClick={() => setActiveTab('active')}>Active Accounts</TabBtn>
                    <TabBtn active={activeTab === 'deleted'} onClick={() => setActiveTab('deleted')}>Recently Deleted</TabBtn>
                </div>

                {activeTab === 'active' && (
                    <div className="view-mode-toggle" style={{ margin: '0 0 0.25rem 0' }}>
                        <button
                            type="button"
                            className={`view-mode-btn ${viewMode === 'cards' ? 'active' : ''}`}
                            onClick={() => setViewMode('cards')}
                            title="Cards view"
                        >
                            <LayoutGrid size={15} /> Cards
                        </button>
                        <button
                            type="button"
                            className={`view-mode-btn ${viewMode === 'table' ? 'active' : ''}`}
                            onClick={() => setViewMode('table')}
                            title="Table view"
                        >
                            <TableIcon size={15} /> Table
                        </button>
                    </div>
                )}
            </div>

            {activeTab === 'active' && (
                <>
                    {loading && (
                        viewMode === 'cards' ? (
                            <CardSkeleton count={3} caption="Loading your Demat accounts..." subcaption="Retrieving account holder details, brokers and allocated capital" />
                        ) : (
                            <Card style={{ padding: '0.85rem', overflow: 'hidden' }}>
                                <TableSkeleton
                                    rows={5}
                                    cols={6}
                                    caption="Loading your Demat accounts..."
                                    subcaption="Retrieving account holder details, brokers and allocated capital"
                                />
                            </Card>
                        )
                    )}
                    {error && <div className="alert alert--error">{error}</div>}

                    {!loading && !error && clients.length === 0 && (
                        <Card style={{ padding: '2.25rem 1.5rem', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.65rem' }}>
                            <div style={{
                                width: '48px', height: '48px', borderRadius: '14px',
                                background: 'var(--color-gold-soft)', border: '1px solid rgba(212, 175, 55, 0.3)',
                                color: 'var(--color-gold)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                marginBottom: '0.25rem'
                            }}>
                                <Landmark size={24} />
                            </div>
                            <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700, color: 'var(--color-text)' }}>
                                No Demat Accounts Registered
                            </h3>
                            <p style={{ maxWidth: '520px', margin: '0 0 0.65rem 0', fontSize: '0.86rem', lineHeight: 1.55, color: 'var(--color-text-muted)' }}>
                                Register your primary Demat account and allocated capital to begin logging live trades and portfolio positions — or add portfolios for family and friends.
                            </p>
                            <Button variant="primary" onClick={openAddModal}>+ Add Your First Account</Button>
                        </Card>
                    )}

                    {!loading && !error && clients.length > 0 && viewMode === 'cards' && (
                        <div style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
                            gap: '1rem',
                        }}>
                            {clients.map((client) => (
                                <Card
                                    key={client.client_id}
                                    style={{
                                        padding: '1.15rem 1.25rem',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '0.85rem',
                                        justifyContent: 'space-between',
                                    }}
                                >
                                    <div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem', marginBottom: '0.75rem' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
                                                <div style={{
                                                    width: '38px',
                                                    height: '38px',
                                                    borderRadius: '10px',
                                                    background: 'var(--color-gold-soft)',
                                                    border: '1px solid rgba(212, 175, 55, 0.25)',
                                                    color: 'var(--color-gold)',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    fontWeight: 800,
                                                    fontSize: '0.95rem',
                                                    flexShrink: 0,
                                                }}>
                                                    {String(client.name || '?').trim().charAt(0).toUpperCase()}
                                                </div>
                                                <div style={{ minWidth: 0 }}>
                                                    <div style={{ fontWeight: 700, fontSize: '0.95rem', color: 'var(--color-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        {client.name}
                                                    </div>
                                                    <div style={{ fontSize: '0.76rem', color: 'var(--color-text-muted)', marginTop: '2px' }}>
                                                        {client.broker ? `Broker: ${client.broker}` : 'Broker not specified'}
                                                    </div>
                                                </div>
                                            </div>
                                            <span className={`badge ${STATUS_BADGE[client.status] ?? ''}`} style={{ fontSize: '0.66rem', flexShrink: 0 }}>
                                                {client.status === 'ACTIVE' ? 'ACTIVE' : client.status || 'INACTIVE'}
                                            </span>
                                        </div>

                                        <div style={{
                                            background: 'var(--color-surface-alt)',
                                            border: '1px solid var(--color-border)',
                                            borderRadius: '10px',
                                            padding: '0.75rem 0.9rem',
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            gap: '0.75rem',
                                        }}>
                                            <div>
                                                <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--color-text-dim)', marginBottom: '2px' }}>
                                                    Capital Allocated
                                                </div>
                                                <div style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--color-gold)' }}>
                                                    {fmtLakhs(client.capital_invested)}
                                                </div>
                                                <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>
                                                    ₹{Number(client.capital_invested || 0).toLocaleString('en-IN')}
                                                </div>
                                            </div>
                                            {client.join_date && (
                                                <div style={{ textAlign: 'right' }}>
                                                    <div style={{ fontSize: '0.68rem', color: 'var(--color-text-dim)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                        <Calendar size={11} /> Started
                                                    </div>
                                                    <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--color-text)' }}>
                                                        {toDateInput(client.join_date)}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--color-border)', paddingTop: '0.75rem', gap: '0.5rem' }}>
                                        <Link
                                            to={`/clients/${client.client_id}`}
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '4px',
                                                fontSize: '0.78rem',
                                                fontWeight: 600,
                                                color: 'var(--color-gold)',
                                                textDecoration: 'none',
                                            }}
                                        >
                                            View Portfolio <ArrowUpRight size={14} />
                                        </Link>
                                        <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
                                            <button onClick={() => openEditModal(client)} className="table-btn-icon" title="Edit">
                                                <Pencil size={15} />
                                            </button>
                                            <button onClick={() => handleDelete(client.client_id, client.name)} disabled={deletingId === client.client_id} className="table-btn-icon danger" title="Delete">
                                                {deletingId === client.client_id ? <Loader2 size={15} className="spin" /> : <Trash2 size={15} />}
                                            </button>
                                        </div>
                                    </div>
                                </Card>
                            ))}
                        </div>
                    )}

                    {!loading && !error && clients.length > 0 && viewMode === 'table' && (
                        <Card style={{ padding: 0, overflow: 'hidden' }}>
                            <div className="table-container">
                                <table className="data-table">
                                    <thead>
                                        <tr>
                                            <th style={{ width: '40%' }}>Account / Holder Name</th>
                                            <th className="hide-col-mobile">Demat Broker</th>
                                            <th style={{ width: '25%' }}>Capital</th>
                                            <th style={{ width: '15%' }}>Status</th>
                                            <th className="hide-col-mobile">Started</th>
                                            <th style={{ width: '20%', textAlign: 'right' }}>Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {clients.map((client) => (
                                            <tr key={client.client_id}>
                                                <td style={{ fontWeight: 600, fontSize: '0.8rem', width: '40%' }}>{client.name}</td>
                                                <td className="hide-col-mobile">{client.broker ?? '—'}</td>
                                                <td style={{ fontSize: '0.8rem', width: '25%' }}>{fmtLakhs(client.capital_invested)}</td>
                                                <td style={{ width: '15%' }}>
                                                    <span className={`badge ${STATUS_BADGE[client.status] ?? ''}`} style={{ fontSize: '0.55rem', padding: '0.15rem 0.3rem' }}>
                                                        {client.status === 'ACTIVE' ? 'ACT' : 'INA'}
                                                    </span>
                                                </td>
                                                <td className="hide-col-mobile">{toDateInput(client.join_date) || '—'}</td>
                                                <td style={{ width: '20%' }}>
                                                    <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', justifyContent: 'flex-end' }}>
                                                        <Link to={`/clients/${client.client_id}`} className="table-btn-icon" title="View">
                                                            <Eye size={16} />
                                                        </Link>
                                                        <button onClick={() => openEditModal(client)} className="table-btn-icon" title="Edit">
                                                            <Pencil size={16} />
                                                        </button>
                                                        <button onClick={() => handleDelete(client.client_id, client.name)} disabled={deletingId === client.client_id} className="table-btn-icon danger" title="Delete">
                                                            {deletingId === client.client_id ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />}
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </Card>
                    )}
                </>
            )}

            {activeTab === 'deleted' && (
                <>
                    {deletedLoading && (
                        <Card style={{ padding: '0.85rem', overflow: 'hidden' }}>
                            <TableSkeleton
                                rows={4}
                                cols={3}
                                caption="Loading recently deleted accounts..."
                                subcaption="Fetching archived accounts for restoration or permanent removal"
                            />
                        </Card>
                    )}
                    {deletedError && <div className="alert alert--error">{deletedError}</div>}

                    {!deletedLoading && !deletedError && deleted.length === 0 && (
                        <Card className="empty-state"><p>No deleted accounts found.</p></Card>
                    )}

                    {!deletedLoading && !deletedError && deleted.length > 0 && (
                        <Card style={{ padding: 0, overflow: 'hidden' }}>
                            <div className="table-container">
                                <table className="data-table">
                                    <thead>
                                        <tr>
                                            <th>Name</th>
                                            <th>Deleted At</th>
                                            <th style={{ textAlign: 'right' }}>Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {deleted.map((client) => (
                                            <tr key={client.client_id}>
                                                <td>{client.name}</td>
                                                <td>{new Date(client.deleted_at).toLocaleDateString()}</td>
                                                <td style={{ width: '20%' }}>
                                                    <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', justifyContent: 'flex-end' }}>
                                                        <ActionBtn onClick={() => handleRestore(client.client_id, client.name)}
                                                            disabled={restoringId === client.client_id} color="var(--color-success)">
                                                            {restoringId === client.client_id ? <Loader2 size={14} className="spin" /> : <><RotateCcw size={14} style={{ marginRight: '4px' }} /> Restore</>}
                                                        </ActionBtn>
                                                        <ActionBtn onClick={() => handleHardDelete(client.client_id, client.name)}
                                                            disabled={hardDeletingId === client.client_id} color="var(--color-danger)">
                                                            {hardDeletingId === client.client_id ? <Loader2 size={14} className="spin" /> : <><Trash2 size={14} style={{ marginRight: '4px' }} /> Delete</>}
                                                        </ActionBtn>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </Card>
                    )}
                </>
            )}

            {/* Add / Edit Demat Account Modal (Portal to body for clean z-index & layout) */}
            {showModal && typeof document !== 'undefined' && createPortal(
                <div className="modal-overlay" onClick={() => !submitting && setShowModal(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()}>
                        <div className="modal__header">
                            <h3 className="modal__title">{modalMode === 'add' ? 'Add Demat Account' : 'Edit Account'}</h3>
                            <button type="button" onClick={() => !submitting && setShowModal(false)} className="modal__close" disabled={submitting}>
                                <X size={16} />
                            </button>
                        </div>
                        <form onSubmit={handleSubmit} noValidate>
                            <div className="modal__body">
                                {submitError && <div className="alert alert--error">{submitError}</div>}
                                <Input
                                    label="Account Holder Name (You, family or friends)"
                                    id="name"
                                    placeholder="e.g. My Zerodha, Mom's Groww, or Friend's Account"
                                    value={form.name}
                                    onChange={e => setForm({ ...form, name: e.target.value })}
                                    error={formErrors.name}
                                    disabled={submitting}
                                    autoComplete="off"
                                    required
                                />
                                <Input
                                    label="Demat Broker / App"
                                    id="broker"
                                    placeholder="e.g. Zerodha, Groww, Angel One, Upstox"
                                    value={form.broker}
                                    onChange={e => setForm({ ...form, broker: e.target.value })}
                                    disabled={submitting}
                                    autoComplete="off"
                                />
                                <Input
                                    label="Capital Allocated (₹)"
                                    id="capital_invested"
                                    type="number"
                                    step="any"
                                    min="0"
                                    placeholder="e.g. 100000"
                                    value={form.capital_invested}
                                    onChange={e => setForm({ ...form, capital_invested: e.target.value })}
                                    error={formErrors.capital_invested}
                                    disabled={submitting}
                                    required
                                />
                                <Input
                                    label="Start Date (Optional)"
                                    id="join_date"
                                    type="date"
                                    value={form.join_date}
                                    onChange={e => setForm({ ...form, join_date: e.target.value })}
                                    disabled={submitting}
                                />
                                {modalMode === 'edit' && (
                                    <div className="form-group">
                                        <label className="form-label">Status</label>
                                        <select
                                            className="form-input"
                                            value={form.status}
                                            onChange={e => setForm({ ...form, status: e.target.value })}
                                            disabled={submitting}
                                        >
                                            <option value="ACTIVE">Active</option>
                                            <option value="INACTIVE">Inactive</option>
                                            <option value="PENDING">Pending</option>
                                        </select>
                                    </div>
                                )}
                            </div>
                            <div className="modal__footer">
                                <Button type="button" variant="secondary" onClick={() => setShowModal(false)} disabled={submitting}>
                                    Cancel
                                </Button>
                                <Button type="submit" variant="primary" disabled={submitting}>
                                    {submitting ? (
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                            <Loader2 size={15} className="spin" /> Saving Account...
                                        </span>
                                    ) : 'Save Account'}
                                </Button>
                            </div>
                        </form>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}
