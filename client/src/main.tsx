import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { router } from '@/app/router';
import { SessionProvider } from '@/app/session';
import { Toasts } from '@/components/overlay';
import { ApiError } from '@/services/api';
import '@/styles/app.css';

/** Retry only what may pass next time: lost connections and server faults, never a refusal. */
const client = new QueryClient({ defaultOptions: { queries: { networkMode: 'always', staleTime: 30_000, retry: (n, e) => n < 2 && (!(e instanceof ApiError) || e.status === 0 || e.status >= 502) }, mutations: { networkMode: 'always', retry: false } } });
if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js');
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={client}><SessionProvider><RouterProvider router={router} /></SessionProvider><Toasts /></QueryClientProvider></StrictMode>);
