export const AVATAR_CACHE_KEY = 'ts_user_avatar';
const EMAIL_AVATAR_MAP_KEY = 'ts_known_email_avatars';

export function lookupAvatarByEmail(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) return null;
    try {
        const raw = localStorage.getItem(EMAIL_AVATAR_MAP_KEY);
        const map = raw ? JSON.parse(raw) : {};
        return typeof map[cleanEmail] === 'string' && map[cleanEmail] ? map[cleanEmail] : null;
    } catch {
        return null;
    }
}

export function syncCachedAvatar(preferences, email = null) {
    try {
        const av = preferences?.avatar;
        if (av && typeof av === 'string') {
            localStorage.setItem(AVATAR_CACHE_KEY, av);
        } else {
            localStorage.removeItem(AVATAR_CACHE_KEY);
        }
        const cleanEmail = String(email || '').trim().toLowerCase();
        if (cleanEmail) {
            const raw = localStorage.getItem(EMAIL_AVATAR_MAP_KEY);
            const map = raw ? JSON.parse(raw) : {};
            if (av && typeof av === 'string') {
                map[cleanEmail] = av;
            } else {
                delete map[cleanEmail];
            }
            localStorage.setItem(EMAIL_AVATAR_MAP_KEY, JSON.stringify(map));
        }
    } catch {
        // Ignore storage errors
    }
}
