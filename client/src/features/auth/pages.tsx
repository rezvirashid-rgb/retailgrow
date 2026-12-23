import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth, useSession } from '@/app/session';
import { Wordmark } from '@/components/brand';
import { toast } from '@/components/overlay';
import { Alert, Button, Form, IconButton, Input, LinkButton } from '@/components/ui';
import { api, ApiError } from '@/services/api';

const Title = ({ children, note }: { children: ReactNode; note?: ReactNode }) => <div className="mb-7"><h1 className="font-display text-[2rem] leading-10 font-semibold tracking-[-0.03em]">{children}</h1>{note && <p className="mt-1.5 text-base text-soft">{note}</p>}</div>;
export function PasswordInput(p: { label: string; name: string; autoComplete: string; hint?: string }) {
  const [shown, setShown] = useState(false);
  return <Input {...p} type={shown ? 'text' : 'password'} required end={<IconButton size="sm" label={shown ? 'Hide password' : 'Show password'} icon={shown ? EyeOff : Eye} onClick={() => setShown(!shown)} />} />;
}
export function SignIn() {
  const auth = useAuth(), [needsCode, setNeedsCode] = useState(false);
  return (
    <>
      <Title note="Welcome back. Enter your details to open your shop.">Sign in</Title>
      {auth.status === 'failed' && <div className="mb-4"><Alert tone="bad" action={<button className="font-semibold underline" onClick={auth.retry}>Try again</button>}>The server could not be reached.</Alert></div>}
      <Form onSubmit={async (v) => {
        try { await api.signIn({ email: v.email, password: v.password, code: v.code || undefined }); } catch (e) { if (e instanceof ApiError && e.code === 'MFA_REQUIRED' && !needsCode) { setNeedsCode(true); return; } throw e; }
        if ('reload' in auth) await auth.reload();
      }}>{(busy) => <>
        <Input label="Email" name="email" type="email" autoComplete="username" autoFocus required />
        <PasswordInput label="Password" name="password" autoComplete="current-password" />
        {needsCode && <Input label="Sign-in code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus hint="The 6 digits shown in your authenticator app" />}
        <Button type="submit" variant="primary" size="lg" busy={busy} className="w-full">Sign in</Button>
        <p className="text-center"><Link to="/forgot-password" className="font-semibold text-brand-text underline-offset-4 hover:underline">Forgot your password?</Link></p>
      </>}</Form>
    </>
  );
}
export function ForgotPassword() {
  const [sent, setSent] = useState('');
  if (sent) return <><Title note={<>If <strong className="text-text">{sent}</strong> has an account, a link is on its way. It works for 30 minutes.</>}>Check your email</Title><LinkButton to="/sign-in" icon={ArrowLeft} size="lg" className="w-full">Back to sign in</LinkButton></>;
  return <><Title note="We will email you a link to choose a new one.">Reset your password</Title>
    <Form onSubmit={async (v) => { await api.post('/auth/forgot-password', { email: v.email }); setSent(v.email); }}>{(busy) => <><Input label="Email" name="email" type="email" autoComplete="username" autoFocus required /><Button type="submit" variant="primary" size="lg" busy={busy} className="w-full">Email me a link</Button><LinkButton to="/sign-in" variant="quiet" icon={ArrowLeft} className="w-full">Back to sign in</LinkButton></>}</Form></>;
}
export function ResetPassword() {
  const [q] = useSearchParams(), token = q.get('token') ?? '', [done, setDone] = useState(false);
  if (done) return <><Title note="You can sign in with it now. Every other device has been signed out.">Password changed</Title><LinkButton to="/sign-in" variant="primary" size="lg" className="w-full">Sign in</LinkButton></>;
  if (token.length < 20) return <><Title note="It may have been cut short by your email app.">This link is not complete</Title><LinkButton to="/forgot-password" variant="primary" size="lg" className="w-full">Get a new link</LinkButton></>;
  return <><Title>Choose a new password</Title><Form onSubmit={async (v) => { await api.post('/auth/reset-password', { token, password: v.password }); setDone(true); }}>{(busy) => <><PasswordInput label="New password" name="password" autoComplete="new-password" hint="At least 10 characters" /><Button type="submit" variant="primary" size="lg" busy={busy} className="w-full">Save password</Button></>}</Form></>;
}
/** Shown instead of the app until a temporary password has been replaced. */
export function FirstPassword() {
  const { reload, signOut, me } = useSession();
  return <main className="grid min-h-dvh place-items-center bg-surface p-6"><div className="w-full max-w-[23rem]"><Wordmark className="mb-10" /><Title note={`Hello ${me.user.name}. You signed in with a temporary password, so choose your own first.`}>Choose your password</Title>
    <Form onSubmit={async (v) => { await api.post('/auth/change-password', { current: v.current, password: v.password }); toast('Password saved'); await reload(); }}>{(busy) => <><PasswordInput label="Temporary password" name="current" autoComplete="current-password" /><PasswordInput label="New password" name="password" autoComplete="new-password" hint="At least 10 characters" /><Button type="submit" variant="primary" size="lg" busy={busy} className="w-full">Save and continue</Button><Button variant="quiet" className="w-full" onClick={signOut}>Sign out</Button></>}</Form></div></main>;
}
