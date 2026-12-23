import { useSyncExternalStore } from 'react';
export type Theme = 'system' | 'light' | 'dark';
const listeners = new Set<() => void>(), media = matchMedia('(prefers-color-scheme: dark)');
export const getTheme = () => (localStorage.getItem('rf.theme') as Theme | null) ?? 'system';
const apply = () => { const t = getTheme(); document.documentElement.dataset.theme = t === 'dark' || (t === 'system' && media.matches) ? 'dark' : 'light'; listeners.forEach((l) => l()); };
media.addEventListener('change', apply);
export const setTheme = (t: Theme) => { localStorage.setItem('rf.theme', t); apply(); };
export const useTheme = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, getTheme);
