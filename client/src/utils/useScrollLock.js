import { useEffect } from 'react';

let activeLockCount = 0;
let savedStyles = null;

/**
 * Locks scrolling on root document, body, and the app's main scroll container (#main-content)
 * using reference counting so stacked modals never prematurely unlock background scroll.
 */
export function useScrollLock(isLocked) {
    useEffect(() => {
        if (!isLocked) return undefined;

        const html = document.documentElement;
        const body = document.body;
        const mainContent = document.getElementById('main-content');

        if (activeLockCount === 0) {
            savedStyles = {
                htmlOverflow: html.style.overflow,
                bodyOverflow: body.style.overflow,
                mainOverflowY: mainContent ? mainContent.style.overflowY : '',
            };
        }
        activeLockCount += 1;

        html.style.overflow = 'hidden';
        body.style.overflow = 'hidden';
        if (mainContent) {
            mainContent.style.overflowY = 'hidden';
        }

        return () => {
            activeLockCount = Math.max(0, activeLockCount - 1);
            if (activeLockCount === 0 && savedStyles) {
                html.style.overflow = savedStyles.htmlOverflow;
                body.style.overflow = savedStyles.bodyOverflow;
                const currentMain = document.getElementById('main-content');
                if (currentMain) {
                    currentMain.style.overflowY = savedStyles.mainOverflowY;
                }
                savedStyles = null;
            }
        };
    }, [isLocked]);
}

