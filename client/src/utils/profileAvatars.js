// Automatically imports every avatar image placed in client/src/assets/avatars/
// Supported extensions: .png, .jpg, .jpeg, .webp, .svg
const avatarModules = import.meta.glob(
    '../assets/avatars/*.{png,jpg,jpeg,webp,svg,PNG,JPG,JPEG,WEBP,SVG}',
    { eager: true, import: 'default' }
);

function formatAvatarLabel(filename) {
    return filename
        .replace(/\.[^/.]+$/, '')
        .replace(/[-_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export const PROFILE_AVATARS = Object.entries(avatarModules)
    .map(([modulePath, url]) => {
        const filename = modulePath.split('/').pop() || modulePath;
        return {
            id: filename,
            label: formatAvatarLabel(filename) || 'Trader Avatar',
            url,
        };
    })
    .sort((a, b) => a.label.localeCompare(b.label));

/**
 * Resolves a stored avatar identifier (filename or stem) to its bundled image URL.
 * Returns null if unset or if the file no longer exists in client/src/assets/avatars/.
 */
export function resolveAvatarUrl(avatarId) {
    if (!avatarId || typeof avatarId !== 'string') return null;
    const clean = avatarId.trim();
    if (!clean || clean === 'default' || clean === 'initial') return null;

    const exact = PROFILE_AVATARS.find((a) => a.id === clean);
    if (exact) return exact.url;

    const lower = clean.toLowerCase();
    const ci = PROFILE_AVATARS.find(
        (a) => a.id.toLowerCase() === lower || a.id.replace(/\.[^/.]+$/, '').toLowerCase() === lower
    );
    return ci ? ci.url : null;
}
