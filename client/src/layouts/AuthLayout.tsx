import { Navigate, Outlet, useSearchParams } from 'react-router';
import { useAuth } from '@/app/session';
import { Weave, Wordmark } from '@/components/brand';
const safe = (to: string | null) => (to?.startsWith('/') && !to.startsWith('//') ? to : '/');
export function AuthLayout() {
  const auth = useAuth(), [q] = useSearchParams();
  if (auth.status === 'in') return <Navigate to={safe(q.get('to'))} replace />;
  return (
    <div className="grid min-h-dvh bg-surface lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <main className="flex flex-col px-6 py-8 sm:px-12">
        <Wordmark />
        <div className="m-auto w-full max-w-[23rem] py-12"><Outlet /></div>
        <p className="text-xs text-faint">Sales, stock and accounts for shops in more than one country.</p>
      </main>
      <aside className="relative m-3 hidden overflow-hidden rounded-2xl bg-lagoon-700 lg:block" aria-hidden><Weave cols={9} rows={11} seed={23} className="absolute inset-0 size-full" /></aside>
    </div>
  );
}
