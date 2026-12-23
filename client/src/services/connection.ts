import { useSyncExternalStore } from 'react';

/** Whether the server answers. The browser only knows about the network cable, so real requests decide, and a small probe finds out when it is back. */
let up = navigator.onLine, timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export function reachable(now: boolean) { if (!now) { clearTimeout(timer); timer = setTimeout(probe, 4000); } if (now !== up) { up = now; for (const l of listeners) l(); } }
async function probe() { try { reachable((await fetch('/health/live', { cache: 'no-store', signal: AbortSignal.timeout(5000) })).ok); } catch { reachable(false); } }
addEventListener('online', () => void probe()); addEventListener('offline', () => reachable(false)); if (!up) reachable(false);
export const isUp = () => up;
export const onConnection = (fn: (up: boolean) => void) => subscribe(() => fn(up));
export const useConnected = () => useSyncExternalStore(subscribe, isUp);
