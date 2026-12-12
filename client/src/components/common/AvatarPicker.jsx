import { Check } from 'lucide-react';
import { PROFILE_AVATARS, resolveAvatarUrl } from '../../utils/profileAvatars';

/**
 * Renders the user's selected profile avatar image, or falls back to their initial letter.
 */
export function UserAvatar({ user, avatarId = null, name = null, className = '' }) {
    const resolvedId = avatarId !== null ? avatarId : user?.preferences?.avatar;
    const displayName = name !== null ? name : user?.name;
    const avatarUrl = resolveAvatarUrl(resolvedId);

    if (avatarUrl) {
        return (
            <img
                src={avatarUrl}
                alt={displayName || 'Trader Avatar'}
                className={`ts-avatar-img ${className}`.trim()}
            />
        );
    }

    return <>{displayName?.trim()?.[0]?.toUpperCase() || 'U'}</>;
}

/**
 * Interactive grid picker for selecting a profile avatar from client/src/assets/avatars/.
 */
export function AvatarPicker({ value, onChange, userName = '', compact = false, grid4x4 = false, grid5x5 = false, showLabels = !compact && !grid4x4 && !grid5x5 }) {
    const hasAvatars = PROFILE_AVATARS.length > 0;
    const initialChar = userName?.trim()?.[0]?.toUpperCase() || 'U';
    const isInitialSelected = !value || !resolveAvatarUrl(value);

    if (compact && !hasAvatars) {
        return null;
    }

    const gridClass = [
        'avatar-picker__grid',
        compact ? 'avatar-picker__grid--compact' : '',
        grid4x4 ? 'avatar-picker__grid--4x4' : '',
        grid5x5 ? 'avatar-picker__grid--5x5' : '',
    ].filter(Boolean).join(' ');

    return (
        <div className={`avatar-picker ${compact ? 'avatar-picker--compact' : ''} ${grid4x4 ? 'avatar-picker--4x4' : ''} ${grid5x5 ? 'avatar-picker--5x5' : ''}`.trim()}>
            <div className="avatar-picker__label-row">
                <span className="avatar-picker__title">
                    {compact ? 'Choose Profile Avatar (Optional)' : 'Choose Your Trader Avatar'}
                </span>
                {hasAvatars && (
                    <span className="avatar-picker__count">
                        {PROFILE_AVATARS.length} available
                    </span>
                )}
            </div>

            {!hasAvatars ? (
                <div className="avatar-picker__empty">
                    No preset avatar images found yet. Drop <code>.png</code>, <code>.jpg</code>, or <code>.webp</code> files into{' '}
                    <code>client/src/assets/avatars/</code> and they will automatically appear here.
                </div>
            ) : (
                <div className={gridClass}>
                    {/* Initial letter fallback option */}
                    <button
                        type="button"
                        onClick={() => onChange('')}
                        className={`avatar-picker__option ${isInitialSelected ? 'is-selected' : ''}`}
                        title="Use initial letter badge"
                        aria-pressed={isInitialSelected}
                    >
                        <span className="avatar-picker__circle avatar-picker__circle--initial">
                            {initialChar}
                        </span>
                        {showLabels && <span className="avatar-picker__name">Initial</span>}
                        {isInitialSelected && (
                            <span className="avatar-picker__check" aria-hidden="true">
                                <Check size={10} strokeWidth={3} />
                            </span>
                        )}
                    </button>

                    {PROFILE_AVATARS.map((item) => {
                        const selected = value === item.id;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => onChange(item.id)}
                                className={`avatar-picker__option ${selected ? 'is-selected' : ''}`}
                                title={item.label}
                                aria-pressed={selected}
                            >
                                <span className="avatar-picker__circle">
                                    <img src={item.url} alt={item.label} loading="lazy" />
                                </span>
                                {showLabels && <span className="avatar-picker__name">{item.label}</span>}
                                {selected && (
                                    <span className="avatar-picker__check" aria-hidden="true">
                                        <Check size={10} strokeWidth={3} />
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
