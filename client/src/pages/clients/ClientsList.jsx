import { useState, useEffect, useCallback } from 'react';
import { useConfirm } from '../../context/ConfirmContext';
import { X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Eye, Pencil, Trash2, RotateCcw, Loader2 } from 'lucide-react';
import api from '../../api/axios';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import Input from '../../components/ui/Input';
import { TableSkeleton } from '../../components/common/Skeleton';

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
    if (!form.capital_invested) errors.capital_invested = 'Capital amount is required.';
    else if (isNaN(form.capital_invested) || Number(form.capital_invested) < 0)
        errors.capital_invested = 'Must be a valid positive number.';
    if (!form.join_date) errors.join_date = 'Start date is required.';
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
    const [activeTab, setActiveTab] = useState('active');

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
            if (modalMode === 'add') {
                await api.post('/clients', form);
            } else {
                await api.put(`/clients/${editingId}`, form);
                if (form.status) await api.patch(`/clients/${editingId}/status`, { status: form.status });
            }
            setShowModal(false);
            fetchClients();
        } catch (err) {
            setSubmitError(err.response?.data?.message || 'Failed to save client');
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
            <div className="page__header">
                <div style={{ flex: 1, minWidth: '260px' }}>
                    <h2 className="page__title">Your Accounts</h2>
                    <p style={{ margin: '0.35rem 0 0 0', fontSize: '0.86rem', color: 'var(--color-text-muted)', lineHeight: 1.55, maxWidth: '840px' }}>
                        Before taking any real trade or adding a stock in <strong>Portfolio</strong> (not needed for Paper Trading), keep your Demat account &amp; capital added here. Many people use multiple Demat accounts for different trade styles (e.g. your own <strong>Zerodha</strong> for Swing trades, or your <strong>Mom&apos;s Groww</strong> for long-term shares) so you can easily track capital and know which account holds every trade.
                    </p>
                </div>
                <Button variant="primary" onClick={openAddModal} className="hide-mobile">+ Add Account</Button>
            </div>

            <button className="fab show-mobile" onClick={openAddModal} title="Add Account">+</button>

            <div style={{ display: 'flex', borderBottom: '1px solid var(--color-border)', marginBottom: 'var(--space-sm)' }}>
                <TabBtn active={activeTab === 'active'} onClick={() => setActiveTab('active')}>Active Accounts</TabBtn>
                <TabBtn active={activeTab === 'deleted'} onClick={() => setActiveTab('deleted')}>Recently Deleted</TabBtn>
            </div>

            {activeTab === 'active' && (
                <>
                    {loading && (
                        <Card style={{ padding: '0.85rem', overflow: 'hidden' }}>
                            <TableSkeleton
                                rows={5}
                                cols={6}
                                caption="Loading your Demat accounts..."
                                subcaption="Retrieving account holder details, brokers and allocated capital"
                            />
                        </Card>
                    )}
                    {error && <div className="alert alert--error">{error}</div>}

                    {!loading && !error && clients.length === 0 && (
                        <Card style={{ padding: '2rem 1.5rem', textAlign: 'center' }}>
                            <h3 style={{ margin: '0 0 0.5rem 0', fontSize: '1.1rem', color: 'var(--color-text)' }}>
                                Add Your First Demat Account
                            </h3>
                            <p style={{ maxWidth: '600px', margin: '0 auto 1.25rem auto', fontSize: '0.86rem', lineHeight: 1.6, color: 'var(--color-text-muted)' }}>
                                Make sure to save your account &amp; capital before opening a real trade or adding a Portfolio stock (you don&apos;t need this for Paper Trading). Add your own Demat account (e.g. Zerodha, Groww) or accounts you manage for your <strong>family and friends</strong> (like your Mom&apos;s account) so you know which account holds each trade.
                            </p>
                            <Button variant="primary" onClick={openAddModal}>+ Add Your First Account</Button>
                        </Card>
                    )}

                    {!loading && !error && clients.length > 0 && (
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

            {/* Modal code remains here... but let's keep it simple for now */}
            {showModal && (
                <div className="modal-overlay">
                    <div className="modal">
                        <div className="modal__header">
                            <h3>{modalMode === 'add' ? 'Add Demat Account' : 'Edit Account'}</h3>
                            <button onClick={() => setShowModal(false)} className="modal__close"><X size={16} /></button>
                        </div>
                        <form onSubmit={handleSubmit} className="modal__body">
                            {submitError && <div className="alert alert--error">{submitError}</div>}
                            <Input label="Account Holder Name (You, family or friends)" id="name" placeholder="e.g. My Zerodha, Mom's Groww, or Friend's Account" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} error={formErrors.name} required />
                            <Input label="Demat Broker / App" id="broker" placeholder="e.g. Zerodha, Groww, Angel One, Upstox" value={form.broker} onChange={e => setForm({ ...form, broker: e.target.value })} />
                            <Input label="Capital Allocated (₹)" id="capital_invested" type="number" placeholder="e.g. 100000" value={form.capital_invested} onChange={e => setForm({ ...form, capital_invested: e.target.value })} error={formErrors.capital_invested} required />
                            <Input label="Start Date (Optional)" id="join_date" type="date" value={form.join_date} onChange={e => setForm({ ...form, join_date: e.target.value })} />
                            {modalMode === 'edit' && (
                                <div className="form-group">
                                    <label className="form-label">Status</label>
                                    <select className="form-input" value={form.status} onChange={e => setForm({ ...form, status: e.target.value })}>
                                        <option value="ACTIVE">Active</option>
                                        <option value="INACTIVE">Inactive</option>
                                        <option value="PENDING">Pending</option>
                                    </select>
                                </div>
                            )}
                            <div className="modal__footer">
                                <Button type="button" variant="secondary" onClick={() => setShowModal(false)}>Cancel</Button>
                                <Button type="submit" variant="primary" disabled={submitting}>{submitting ? 'Saving...' : 'Save Account'}</Button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
