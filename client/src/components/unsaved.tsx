import { useEffect } from 'react';
import { useBlocker, useLocation } from 'react-router';
import { setUnsaved, unsaved } from '@/services/unsaved';
import { Ask } from './pickers';

/** Screens where typing would be lost by leaving. */
const EDITORS = /\/(new|edit)$|^\/(online|settings)$/;

/** Asks before unsaved typing is thrown away, whether the page is left by a link, the back button or closing the tab. */
export function Unsaved() {
  const { pathname } = useLocation(), stay = useBlocker(({ currentLocation, nextLocation }) => unsaved() && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => { setUnsaved(false); }, [pathname]);
  useEffect(() => {
    const typed = (e: Event) => { const t = e.target as HTMLInputElement; if (EDITORS.test(location.pathname) && t.closest('main') && t.type !== 'search' && t.getAttribute('role') !== 'combobox') setUnsaved(true); };
    const closing = (e: BeforeUnloadEvent) => { if (unsaved()) e.preventDefault(); };
    document.addEventListener('input', typed, true); window.addEventListener('beforeunload', closing);
    return () => { document.removeEventListener('input', typed, true); window.removeEventListener('beforeunload', closing); };
  }, []);
  return stay.state === 'blocked' ? <Ask title="Leave without saving?" text="What you typed on this page will be lost." button="Leave" danger onClose={() => stay.reset()} onYes={async () => { setUnsaved(false); stay.proceed(); }} /> : null;
}
