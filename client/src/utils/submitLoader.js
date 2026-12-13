// Global task submission tracker for all user-triggered mutations via axios

const activeTasks = new Map(); // id -> label
const listeners = new Set();
let seq = 0;

function notify() {
    const entries = Array.from(activeTasks.values());
    const snapshot = {
        activeCount: activeTasks.size,
        label: entries.length > 0 ? entries[entries.length - 1] : '',
    };
    listeners.forEach((cb) => {
        try {
            cb(snapshot);
        } catch {
            // Ignore listener errors
        }
    });
}

export function shouldTrackSubmit(config) {
    if (!config || config.skipGlobalLoader) return false;
    const method = String(config.method || '').toLowerCase();
    if (!['post', 'put', 'patch', 'delete'].includes(method)) return false;

    const url = String(config.url || '');
    const ignoredPrefixes = [
        '/auth/login',
        '/auth/register',
        '/auth/logout',
        '/chart-state',
        '/bot/chat',
    ];
    return !ignoredPrefixes.some((prefix) => url.startsWith(prefix));
}

export function inferSubmitLabel(method = '', url = '') {
    const m = String(method).toLowerCase();
    const u = String(url).toLowerCase();

    if (u.includes('/exit')) return 'Closing position & locking P&L...';
    if (u.includes('/add-quantity')) return 'Adding shares & updating average...';
    if (u.includes('/to-portfolio')) return 'Moving shares to Long-Term Portfolio...';
    if (u.includes('/to-trades')) return 'Moving holding to Active Trades...';
    if (u.includes('/corporate-action')) return 'Applying corporate action...';
    if (u.includes('/trades/bulk')) return 'Saving Excel spreadsheet changes...';
    if (u.startsWith('/trades')) {
        if (m === 'post') return 'Executing trade...';
        if (m === 'delete') return 'Removing trade...';
        return 'Updating trade...';
    }
    if (u.startsWith('/paper-trades')) {
        if (m === 'post') return 'Executing paper trade...';
        if (m === 'delete') return 'Deleting paper trade...';
        return 'Updating paper portfolio...';
    }
    if (u.startsWith('/clients')) {
        if (m === 'delete') return 'Deleting Demat account...';
        return 'Saving Demat account...';
    }
    if (u.startsWith('/watchlist')) return 'Updating watchlist...';
    if (u.startsWith('/notes') || u.startsWith('/analysis-notes')) return 'Saving journal note...';
    if (u.startsWith('/auth/preferences')) return 'Saving preferences...';
    if (u.startsWith('/auth/profile')) return 'Updating profile...';
    if (u.startsWith('/auth/')) return 'Updating account security...';
    if (m === 'delete') return 'Deleting item...';
    return 'Submitting task...';
}

export function createSubmitId() {
    seq += 1;
    return `sub_${seq}_${Date.now()}`;
}

export function beginSubmit(id, label = 'Submitting task...') {
    if (!id) return;
    activeTasks.set(id, label || 'Submitting task...');
    notify();
}

export function endSubmit(id) {
    if (!id || !activeTasks.has(id)) return;
    activeTasks.delete(id);
    notify();
}

export function subscribeSubmitLoader(cb) {
    listeners.add(cb);
    const entries = Array.from(activeTasks.values());
    cb({
        activeCount: activeTasks.size,
        label: entries.length > 0 ? entries[entries.length - 1] : '',
    });
    return () => {
        listeners.delete(cb);
    };
}
