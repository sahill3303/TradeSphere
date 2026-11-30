import { useState, useEffect, useRef, useMemo } from 'react';
import { 
    X, 
    Pencil, 
    History, 
    Clock, 
    Plus, 
    Check, 
    RotateCcw, 
    FileText, 
    AlertCircle,
    Sparkles,
    Search,
    Trash2,
    ArrowRight,
    LayoutGrid,
    List,
    PlusCircle,
    MinusCircle,
    Eye,
    Save
} from 'lucide-react';
import { useConfirm } from '../../context/ConfirmContext';
import api from '../../api/axios';
import { CardSkeleton } from '../../components/common/Skeleton';
import './Notes.css';

export default function Notes() {
    const confirmAction = useConfirm();

    // Notes data state
    const [notes, setNotes] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    // Search and View Mode
    const [searchQuery, setSearchQuery] = useState('');
    const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'list'

    // Create New Note state
    const [isCreating, setIsCreating] = useState(false);
    const [newTitle, setNewTitle] = useState('');
    const [newContent, setNewContent] = useState('');
    const [creatingSubmitting, setCreatingSubmitting] = useState(false);
    const [createError, setCreateError] = useState('');

    // In-Place Edit Note state
    const [editingNoteId, setEditingNoteId] = useState(null);
    const [editTitle, setEditTitle] = useState('');
    const [editContent, setEditContent] = useState('');
    const [editSubmitting, setEditSubmitting] = useState(false);
    const [editError, setEditError] = useState('');

    // Success Banner notification
    const [toastMessage, setToastMessage] = useState('');

    // Revision History Modal state
    const [historyModalNote, setHistoryModalNote] = useState(null);
    const [historyLogs, setHistoryLogs] = useState([]);
    const [historyLoading, setHistoryLoading] = useState(false);
    const [historyError, setHistoryError] = useState('');
    const [selectedLogId, setSelectedLogId] = useState(null);
    const [historyViewTab, setHistoryViewTab] = useState('changes'); // 'changes' | 'full'

    const newTitleInputRef = useRef(null);
    const editTitleInputRef = useRef(null);

    useEffect(() => {
        fetchNotes();
    }, []);

    const showToast = (msg) => {
        setToastMessage(msg);
        setTimeout(() => setToastMessage(''), 3500);
    };

    const fetchNotes = async () => {
        setLoading(true);
        setError('');
        try {
            const res = await api.get('/notes');
            setNotes(res.data.data || []);
        } catch (err) {
            setError('Failed to load notes. Please refresh the page.');
        } finally {
            setLoading(false);
        }
    };

    // Date formatting helper
    const formatDate = (dateStr) => {
        if (!dateStr) return '—';
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        return d.toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    };

    const isNoteEdited = (note) => {
        if (!note) return false;
        if (Number(note.edit_count) > 0) return true;
        if (!note.updated_at || !note.created_at) return false;
        const diffMs = Math.abs(new Date(note.updated_at).getTime() - new Date(note.created_at).getTime());
        return diffMs > 2000;
    };

    // ── Create New Note ───────────────────────────────────────
    const handleStartCreate = () => {
        setIsCreating(true);
        setNewTitle('');
        setNewContent('');
        setCreateError('');
        setTimeout(() => {
            if (newTitleInputRef.current) newTitleInputRef.current.focus();
        }, 80);
    };

    const handleCancelCreate = () => {
        setIsCreating(false);
        setNewTitle('');
        setNewContent('');
        setCreateError('');
    };

    const handleSaveNewNote = async (e) => {
        e.preventDefault();
        setCreateError('');

        if (!newTitle.trim()) {
            setCreateError('Please enter a title for your note.');
            return;
        }

        setCreatingSubmitting(true);
        try {
            const res = await api.post('/notes', {
                title: newTitle.trim(),
                content: newContent
            });
            setNotes([res.data.data, ...notes]);
            setIsCreating(false);
            setNewTitle('');
            setNewContent('');
            showToast('Note created successfully!');
        } catch (err) {
            setCreateError(err.response?.data?.message || 'Failed to create note');
        } finally {
            setCreatingSubmitting(false);
        }
    };

    // ── In-Place Edit Note ────────────────────────────────────
    const handleStartEdit = (note) => {
        setEditingNoteId(note.note_id);
        setEditTitle(note.title || '');
        setEditContent(note.content || '');
        setEditError('');
        setTimeout(() => {
            if (editTitleInputRef.current) editTitleInputRef.current.focus();
        }, 80);
    };

    const handleCancelEdit = () => {
        setEditingNoteId(null);
        setEditTitle('');
        setEditContent('');
        setEditError('');
    };

    const handleSaveEdit = async (e) => {
        e.preventDefault();
        setEditError('');

        if (!editTitle.trim()) {
            setEditError('Title cannot be empty.');
            return;
        }

        setEditSubmitting(true);
        try {
            const res = await api.put(`/notes/${editingNoteId}`, {
                title: editTitle.trim(),
                content: editContent
            });

            const updated = res.data.data;
            setNotes(prev => prev.map(n => n.note_id === updated.note_id ? updated : n));
            setEditingNoteId(null);
            showToast(`Note updated & revision saved.`);
        } catch (err) {
            setEditError(err.response?.data?.message || 'Failed to update note');
        } finally {
            setEditSubmitting(false);
        }
    };

    // ── Delete Note ───────────────────────────────────────────
    const handleDeleteNote = (note) => {
        confirmAction({
            title: 'Delete Note',
            message: `Are you sure you want to delete "${note.title}"? All revision logs for this note will also be removed.`,
            variant: 'danger',
            confirmLabel: 'Delete Note',
            onConfirm: async () => {
                try {
                    await api.delete(`/notes/${note.note_id}`);
                    setNotes(prev => prev.filter(n => n.note_id !== note.note_id));
                    if (editingNoteId === note.note_id) handleCancelEdit();
                    if (historyModalNote?.note_id === note.note_id) closeHistoryModal();
                    showToast('Note deleted.');
                } catch (err) {
                    alert('Failed to delete note');
                }
            }
        });
    };

    // ── Revision History Modal ────────────────────────────────
    const openHistoryModal = async (note) => {
        setHistoryModalNote(note);
        setHistoryLogs([]);
        setHistoryLoading(true);
        setHistoryError('');
        setHistoryViewTab('changes');

        try {
            const res = await api.get(`/notes/${note.note_id}/logs`);
            const logs = res.data.data || [];
            setHistoryLogs(logs);
            if (logs.length > 0) {
                setSelectedLogId(logs[0].id);
            }
        } catch (err) {
            setHistoryError('Failed to load revision logs for this note.');
        } finally {
            setHistoryLoading(false);
        }
    };

    const closeHistoryModal = () => {
        setHistoryModalNote(null);
        setHistoryLogs([]);
        setSelectedLogId(null);
    };

    const handleRestoreLogVersion = (log) => {
        confirmAction({
            title: 'Restore This Version',
            message: `Restore note to the revision from ${formatDate(log.created_at)}? This will update the note content and record a new restore revision.`,
            variant: 'warning',
            confirmLabel: 'Restore Version',
            onConfirm: async () => {
                try {
                    const restoredTitle = log.previous_title || historyModalNote.title;
                    const restoredContent = log.previous_content !== null ? log.previous_content : '';

                    const res = await api.put(`/notes/${log.note_id}`, {
                        title: restoredTitle,
                        content: restoredContent
                    });

                    const updated = res.data.data;
                    setNotes(prev => prev.map(n => n.note_id === updated.note_id ? updated : n));
                    closeHistoryModal();
                    showToast('Previous version restored successfully!');
                } catch (err) {
                    alert('Failed to restore revision');
                }
            }
        });
    };

    // Filter notes by search query
    const filteredNotes = useMemo(() => {
        if (!searchQuery.trim()) return notes;
        const q = searchQuery.toLowerCase().trim();
        return notes.filter(n => 
            (n.title && n.title.toLowerCase().includes(q)) ||
            (n.content && n.content.toLowerCase().includes(q))
        );
    }, [notes, searchQuery]);

    return (
        <div className="page notes-page">
            {/* Toast notification */}
            {toastMessage && (
                <div className="notes-toast">
                    <Check size={16} />
                    <span>{toastMessage}</span>
                </div>
            )}

            {/* ── Page Header & Controls ── */}
            <div className="notes-header-row">
                <div>
                    <h2 className="page__title">Notepad</h2>
                    <p className="page__subtitle">
                        Personal trading rules, to-do lists, and reference SOPs with simple revision tracking.
                    </p>
                </div>

                <div className="notes-header-actions">
                    <button 
                        type="button" 
                        className="btn btn--primary notes-create-trigger-btn"
                        onClick={handleStartCreate}
                    >
                        <Plus size={16} /> New Note
                    </button>
                </div>
            </div>

            {/* ── Filter / Search Bar ── */}
            <div className="notes-toolbar">
                <div className="notes-search-wrapper">
                    <Search size={16} className="notes-search-icon" />
                    <input 
                        type="text"
                        className="notes-search-input"
                        placeholder="Search notes by title or keyword..."
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                    />
                    {searchQuery && (
                        <button 
                            type="button" 
                            className="notes-search-clear" 
                            onClick={() => setSearchQuery('')}
                            title="Clear search"
                        >
                            <X size={14} />
                        </button>
                    )}
                </div>

                <div className="notes-view-toggles">
                    <button 
                        type="button"
                        className={`notes-view-btn ${viewMode === 'grid' ? 'active' : ''}`}
                        onClick={() => setViewMode('grid')}
                        title="Grid View"
                    >
                        <LayoutGrid size={16} />
                    </button>
                    <button 
                        type="button"
                        className={`notes-view-btn ${viewMode === 'list' ? 'active' : ''}`}
                        onClick={() => setViewMode('list')}
                        title="List View"
                    >
                        <List size={16} />
                    </button>
                </div>
            </div>

            {/* ── New Note Creator Box (Expands when clicked) ── */}
            {isCreating && (
                <div className="notes-create-card card">
                    <div className="notes-create-card__header">
                        <div className="notes-create-card__title">
                            <Sparkles size={16} className="text-gold" />
                            <span>Create New Note</span>
                        </div>
                        <button 
                            type="button" 
                            className="notes-card-close-btn" 
                            onClick={handleCancelCreate}
                            title="Close"
                        >
                            <X size={16} />
                        </button>
                    </div>

                    {createError && (
                        <div className="alert alert--error" style={{ marginBottom: '1rem', fontSize: '0.85rem' }}>
                            <AlertCircle size={14} style={{ marginRight: '6px' }} />
                            {createError}
                        </div>
                    )}

                    <form onSubmit={handleSaveNewNote}>
                        <div className="notes-form-group">
                            <label className="notes-form-label">Title *</label>
                            <input 
                                ref={newTitleInputRef}
                                type="text"
                                className="notes-title-input"
                                placeholder="e.g. Risk Management Checklist, Daily Routine..."
                                value={newTitle}
                                onChange={e => setNewTitle(e.target.value)}
                                required
                            />
                        </div>

                        <div className="notes-form-group">
                            <label className="notes-form-label">Note Content</label>
                            <textarea 
                                className="notes-content-textarea"
                                placeholder="Write your notes, rules, or thesis here..."
                                value={newContent}
                                onChange={e => setNewContent(e.target.value)}
                                rows={7}
                            />
                        </div>

                        <div className="notes-create-card__actions">
                            <button 
                                type="button" 
                                className="btn btn--secondary"
                                onClick={handleCancelCreate}
                            >
                                Cancel
                            </button>
                            <button 
                                type="submit" 
                                className="btn btn--primary"
                                disabled={creatingSubmitting}
                            >
                                {creatingSubmitting ? 'Saving Note…' : <><Plus size={16} /> Save Note</>}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* ── Notes Grid / List ── */}
            {loading && (
                <CardSkeleton 
                    count={3} 
                    caption="Loading personal notes & reference sheets..." 
                    subcaption="Retrieving recorded checklists, SOPs, and edit history" 
                />
            )}

            {error && <div className="alert alert--error">{error}</div>}

            {!loading && filteredNotes.length === 0 && (
                <div className="notes-empty-card">
                    <FileText size={38} className="notes-empty-icon" />
                    <h3>{searchQuery ? 'No matching notes found' : 'No Notes Yet'}</h3>
                    <p>
                        {searchQuery 
                            ? `No notes match "${searchQuery}". Try clearing your search.` 
                            : 'Click "+ New Note" above to write your first trading checklist or SOP.'}
                    </p>
                    {!searchQuery && !isCreating && (
                        <button 
                            type="button" 
                            className="btn btn--primary" 
                            style={{ marginTop: '1rem' }}
                            onClick={handleStartCreate}
                        >
                            <Plus size={16} /> Create Your First Note
                        </button>
                    )}
                </div>
            )}

            {!loading && filteredNotes.length > 0 && (
                <div className={`notes-container notes-container--${viewMode}`}>
                    {filteredNotes.map(note => {
                        const isEditingThis = editingNoteId === note.note_id;
                        const edited = isNoteEdited(note);
                        const revisionCount = Number(note.edit_count || 0);

                        // ── IN-PLACE EDIT MODE CARD ──
                        if (isEditingThis) {
                            return (
                                <div key={note.note_id} className="note-card note-card--editing-mode card">
                                    <div className="note-editing-badge">
                                        <Pencil size={13} /> Editing Note
                                    </div>

                                    {editError && (
                                        <div className="alert alert--error" style={{ marginBottom: '0.85rem', fontSize: '0.82rem' }}>
                                            <AlertCircle size={14} style={{ marginRight: '6px' }} />
                                            {editError}
                                        </div>
                                    )}

                                    <form onSubmit={handleSaveEdit}>
                                        <div className="notes-form-group">
                                            <input 
                                                ref={editTitleInputRef}
                                                type="text"
                                                className="notes-title-input"
                                                value={editTitle}
                                                onChange={e => setEditTitle(e.target.value)}
                                                placeholder="Note title..."
                                                required
                                            />
                                        </div>

                                        <div className="notes-form-group">
                                            <textarea 
                                                className="notes-content-textarea"
                                                value={editContent}
                                                onChange={e => setEditContent(e.target.value)}
                                                rows={9}
                                                placeholder="Write your note content here..."
                                            />
                                        </div>

                                        <div className="note-editing-actions-bar">
                                            <span className="notes-char-count">
                                                {editContent.length} chars · {editContent.trim().split(/\s+/).filter(Boolean).length} words
                                            </span>

                                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                                                <button 
                                                    type="button" 
                                                    className="btn btn--secondary btn--sm"
                                                    onClick={handleCancelEdit}
                                                >
                                                    Cancel
                                                </button>
                                                <button 
                                                    type="submit" 
                                                    className="btn btn--primary btn--sm"
                                                    disabled={editSubmitting}
                                                >
                                                    {editSubmitting ? 'Saving…' : <><Check size={14} /> Save Changes</>}
                                                </button>
                                            </div>
                                        </div>
                                    </form>
                                </div>
                            );
                        }

                        // ── STANDARD VIEW CARD ──
                        return (
                            <div key={note.note_id} className="note-card card">
                                {/* Top Header with Title and Actions */}
                                <div className="note-card__top">
                                    <h3 className="note-card__title" title={note.title}>
                                        {note.title}
                                    </h3>

                                    <div className="note-card__quick-actions">
                                        <button 
                                            type="button" 
                                            className="note-action-icon-btn note-action-icon-btn--edit"
                                            onClick={() => handleStartEdit(note)}
                                            title="Edit note"
                                        >
                                            <Pencil size={14} />
                                        </button>

                                        {revisionCount > 0 && (
                                            <button 
                                                type="button" 
                                                className="note-action-icon-btn note-action-icon-btn--history"
                                                onClick={() => openHistoryModal(note)}
                                                title={`View ${revisionCount} revisions & changes`}
                                            >
                                                <History size={14} />
                                            </button>
                                        )}

                                        <button 
                                            type="button" 
                                            className="note-action-icon-btn note-action-icon-btn--delete"
                                            onClick={() => handleDeleteNote(note)}
                                            title="Delete note"
                                        >
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                </div>

                                {/* Metadata Row */}
                                <div className="note-card__meta">
                                    <span className="note-meta-date">
                                        {formatDate(note.created_at)}
                                    </span>

                                    {edited && (
                                        <span className="note-meta-edited" title={`Last updated: ${formatDate(note.updated_at)}`}>
                                            <Clock size={11} /> Edited: {formatDate(note.updated_at)}
                                        </span>
                                    )}

                                    {revisionCount > 0 && (
                                        <button 
                                            type="button" 
                                            className="note-meta-history-pill"
                                            onClick={() => openHistoryModal(note)}
                                            title="Click to view visual changes log"
                                        >
                                            <History size={11} />
                                            {revisionCount} {revisionCount === 1 ? 'revision' : 'revisions'}
                                        </button>
                                    )}
                                </div>

                                {/* Note Body */}
                                {note.content && (
                                    <div className="note-card__body">
                                        {note.content}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {/* ── SIMPLE REVISION HISTORY MODAL ── */}
            {historyModalNote && (
                <div className="notes-modal-overlay" onClick={closeHistoryModal}>
                    <div 
                        className="notes-modal-dialog" 
                        onClick={e => e.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                    >
                        {/* Modal Header */}
                        <div className="notes-modal-header">
                            <div>
                                <div className="notes-modal-title">
                                    <History size={18} className="text-gold" />
                                    <span>Version History</span>
                                </div>
                                <div className="notes-modal-subtitle">
                                    Note: <strong>{historyModalNote.title}</strong>
                                </div>
                            </div>

                            <button 
                                type="button" 
                                className="notes-modal-close"
                                onClick={closeHistoryModal}
                                title="Close history"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Modal Content */}
                        <div className="notes-modal-body">
                            {historyLoading && (
                                <div className="notes-modal-loading">
                                    <div className="loading-spinner" />
                                    <p>Loading edit history…</p>
                                </div>
                            )}

                            {historyError && (
                                <div className="alert alert--error">{historyError}</div>
                            )}

                            {!historyLoading && historyLogs.length === 0 && (
                                <div className="notes-modal-empty">
                                    <FileText size={32} />
                                    <p>This note is in its original state. No prior revisions logged yet.</p>
                                </div>
                            )}

                            {!historyLoading && historyLogs.length > 0 && (
                                <div className="notes-history-layout">
                                    {/* Left: Revisions Timeline List */}
                                    <div className="notes-history-sidebar">
                                        <div className="notes-history-sidebar-title">
                                            Revisions ({historyLogs.length})
                                        </div>

                                        <div className="notes-history-list">
                                            {historyLogs.map((log, index) => {
                                                const revNum = historyLogs.length - index;
                                                const isSelected = selectedLogId === log.id;
                                                const isLatest = index === 0;

                                                return (
                                                    <button
                                                        key={log.id}
                                                        type="button"
                                                        className={`notes-history-item ${isSelected ? 'active' : ''}`}
                                                        onClick={() => setSelectedLogId(log.id)}
                                                    >
                                                        <div className="notes-history-item__top">
                                                            <span className="notes-history-item__num">
                                                                Revision #{revNum}
                                                            </span>
                                                            {isLatest && (
                                                                <span className="notes-history-item__latest-badge">
                                                                    Latest
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="notes-history-item__date">
                                                            {formatDate(log.created_at)}
                                                        </div>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    {/* Right: Simple Human-Friendly Diff View */}
                                    <div className="notes-history-detail">
                                        {(() => {
                                            const activeLog = historyLogs.find(l => l.id === selectedLogId) || historyLogs[0];
                                            if (!activeLog) return null;

                                            const diff = activeLog.diff_summary || {};
                                            const titleChanged = diff.titleChanged || (activeLog.previous_title !== activeLog.new_title);
                                            const lineDiff = diff.lineDiff || [];

                                            // Extract added and removed parts cleanly without code clutter
                                            const addedLines = lineDiff
                                                .filter(l => l.type === 'added')
                                                .map(l => l.text.trim())
                                                .filter(Boolean);

                                            const removedLines = lineDiff
                                                .filter(l => l.type === 'removed')
                                                .map(l => l.text.trim())
                                                .filter(Boolean);

                                            const hasContentChanges = addedLines.length > 0 || removedLines.length > 0;

                                            return (
                                                <div className="notes-history-view-card">
                                                    {/* Top bar of selected revision */}
                                                    <div className="notes-history-view-bar">
                                                        <div>
                                                            <span className="notes-view-rev-tag">
                                                                Revision Details
                                                            </span>
                                                            <span className="notes-view-rev-date">
                                                                Saved on {formatDate(activeLog.created_at)}
                                                            </span>
                                                        </div>

                                                        <button 
                                                            type="button" 
                                                            className="btn btn--secondary btn--sm notes-restore-btn"
                                                            onClick={() => handleRestoreLogVersion(activeLog)}
                                                            title="Restore note to this exact version"
                                                        >
                                                            <RotateCcw size={13} /> Restore This Version
                                                        </button>
                                                    </div>

                                                    {/* View Mode Tabs: Simple What Changed vs Full Previous Note */}
                                                    <div className="notes-diff-tabs">
                                                        <button 
                                                            type="button" 
                                                            className={`notes-diff-tab ${historyViewTab === 'changes' ? 'active' : ''}`}
                                                            onClick={() => setHistoryViewTab('changes')}
                                                        >
                                                            <Sparkles size={13} /> What Changed
                                                        </button>
                                                        <button 
                                                            type="button" 
                                                            className={`notes-diff-tab ${historyViewTab === 'full' ? 'active' : ''}`}
                                                            onClick={() => setHistoryViewTab('full')}
                                                        >
                                                            <Eye size={13} /> Previous Full Note
                                                        </button>
                                                    </div>

                                                    {/* TAB 1: SIMPLE HUMAN-READABLE CHANGES */}
                                                    {historyViewTab === 'changes' && (
                                                        <div className="notes-simple-diff-container">
                                                            {/* 1. Title Change (if any) */}
                                                            {titleChanged && (
                                                                <div className="simple-diff-card simple-diff-card--title">
                                                                    <div className="simple-diff-card__label">
                                                                        Title Updated:
                                                                    </div>
                                                                    <div className="simple-diff-title-row">
                                                                        <span className="simple-diff-old-text">
                                                                            {activeLog.previous_title || '(No previous title)'}
                                                                        </span>
                                                                        <ArrowRight size={13} className="text-dim" />
                                                                        <span className="simple-diff-new-text">
                                                                            {activeLog.new_title}
                                                                        </span>
                                                                    </div>
                                                                </div>
                                                            )}

                                                            {/* 2. Added Content (Clean green list) */}
                                                            {addedLines.length > 0 && (
                                                                <div className="simple-diff-card simple-diff-card--added">
                                                                    <div className="simple-diff-card__header text-success">
                                                                        <PlusCircle size={15} />
                                                                        <span>
                                                                            Added ({addedLines.length} {addedLines.length === 1 ? 'part' : 'parts'})
                                                                        </span>
                                                                    </div>
                                                                    <div className="simple-diff-list">
                                                                        {addedLines.map((line, idx) => (
                                                                            <div key={idx} className="simple-diff-line simple-diff-line--added">
                                                                                <span className="simple-diff-marker">+</span>
                                                                                <span>{line}</span>
                                                                            </div>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                            )}

                                                            {/* 3. Removed Content (Clean red list) */}
                                                            {removedLines.length > 0 && (
                                                                <div className="simple-diff-card simple-diff-card--removed">
                                                                    <div className="simple-diff-card__header text-danger">
                                                                        <MinusCircle size={15} />
                                                                        <span>
                                                                            Removed ({removedLines.length} {removedLines.length === 1 ? 'part' : 'parts'})
                                                                        </span>
                                                                    </div>
                                                                    <div className="simple-diff-list">
                                                                        {removedLines.map((line, idx) => (
                                                                            <div key={idx} className="simple-diff-line simple-diff-line--removed">
                                                                                <span className="simple-diff-marker">-</span>
                                                                                <span>{line}</span>
                                                                            </div>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                            )}

                                                            {/* 4. If neither added nor removed (e.g. minor whitespace or unchanged) */}
                                                            {!titleChanged && !hasContentChanges && (
                                                                <div className="simple-diff-card simple-diff-card--neutral">
                                                                    <Sparkles size={16} className="text-gold" />
                                                                    <span>Minor formatting or whitespace update.</span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}

                                                    {/* TAB 2: FULL PREVIOUS VERSION */}
                                                    {historyViewTab === 'full' && (
                                                        <div className="notes-previous-full-view">
                                                            <div className="notes-previous-full-title">
                                                                {activeLog.previous_title || historyModalNote.title}
                                                            </div>
                                                            <div className="notes-previous-full-content">
                                                                {activeLog.previous_content || '(Empty note content)'}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })()}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
