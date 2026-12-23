import { AlertTriangle, CheckCircle2, ChevronDown, Info, Loader2, RotateCw, Search, XCircle, type LucideIcon } from 'lucide-react';
import { createContext, use, useId, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '@/services/api';
import { cx } from '@/utils/cx';

type Variant = 'primary' | 'secondary' | 'quiet' | 'danger'; type Size = 'sm' | 'md' | 'lg';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-brand text-on-brand hover:bg-brand-hover shadow-[inset_0_1px_0_rgb(255_255_255/0.14)]',
  secondary: 'bg-surface text-text border border-line-strong hover:bg-hover hover:border-faint',
  quiet: 'text-soft hover:bg-hover hover:text-text',
  danger: 'bg-bad text-on-bad hover:brightness-95',
};
const SIZE: Record<Size, string> = { sm: 'h-8 px-2.5 gap-1.5 text-[0.8125rem]', md: 'h-10 px-4 gap-2', lg: 'h-12 px-5 gap-2 text-base' };
const button = (v: Variant, s: Size, icon = false) => cx('inline-flex shrink-0 items-center justify-center rounded-md font-semibold whitespace-nowrap transition-[background,border,color,transform] duration-150 select-none active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50', VARIANT[v], icon ? { sm: 'size-8', md: 'size-10', lg: 'size-12' }[s] : SIZE[s]);
interface ButtonLook { variant?: Variant; size?: Size; icon?: LucideIcon; busy?: boolean }
export function Button({ variant = 'secondary', size = 'md', icon: Icon, busy, className, children, type = 'button', disabled, ...p }: ButtonLook & ComponentProps<'button'>) {
  return <button {...p} type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={cx(button(variant, size), className)}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : Icon && <Icon className="size-4" aria-hidden />}{children}</button>;
}
export function LinkButton({ variant = 'secondary', size = 'md', icon: Icon, className, children, ...p }: Omit<ButtonLook, 'busy'> & ComponentProps<typeof Link>) {
  return <Link {...p} className={cx(button(variant, size), className)}>{Icon && <Icon className="size-4" aria-hidden />}{children}</Link>;
}
export function IconButton({ label, icon: Icon, variant = 'quiet', size = 'md', className, children, ...p }: { label: string; icon: LucideIcon; variant?: Variant; size?: Size } & ComponentProps<'button'>) {
  return <button type="button" title={label} aria-label={label} {...p} className={cx('relative', button(variant, size, true), className)}><Icon className="size-[1.125rem]" aria-hidden />{children}</button>;
}

// Forms ---------------------------------------------------------------------------------------------------------------
const FormErrors = createContext<Record<string, string>>({});
/** Collects named inputs, sends them, and puts the server's messages next to the right field. */
export function Form({ onSubmit, children, className, id }: { onSubmit: (values: Record<string, string>) => Promise<unknown>; children: ReactNode | ((busy: boolean) => ReactNode); className?: string; id?: string }) {
  const [busy, setBusy] = useState(false), [errors, setErrors] = useState<Record<string, string>>({}), [message, setMessage] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (busy) return;
    const form = e.currentTarget, values = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v)]));
    setBusy(true); setErrors({}); setMessage(null);
    try { await onSubmit(values); } catch (x) {
      const fields = x instanceof ApiError ? x.fields : [], known = fields.filter((f) => form.elements.namedItem(f.field));
      setErrors(Object.fromEntries(known.map((f) => [f.field, f.message])));
      if (!known.length || known.length < fields.length) setMessage(fields.length && known.length < fields.length ? fields.filter((f) => !known.includes(f)).map((f) => `${f.field}: ${f.message}`).join('. ') : errorText(x));
      const first = known[0] && form.elements.namedItem(known[0].field); if (first instanceof HTMLElement) first.focus();
    } finally { setBusy(false); }
  }
  return <FormErrors value={errors}><form id={id} noValidate onSubmit={submit} className={cx('space-y-4', className)}>{message && <Alert tone="bad">{message}</Alert>}{typeof children === 'function' ? children(busy) : children}</form></FormErrors>;
}
export const errorText = (e: unknown) => (e instanceof Error && e.message) || 'Something went wrong. Try again.';
interface FieldProps { label: string; hint?: ReactNode; error?: string; optional?: boolean; className?: string }
export function Field({ label, hint, error, optional, className, children }: FieldProps & { children: (a: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId(), note = error ?? hint;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 flex items-baseline justify-between gap-2 font-semibold text-text">{label}{optional && <span className="text-xs font-normal text-faint">Optional</span>}</label>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': note ? `${id}-note` : undefined })}
      {note && <p id={`${id}-note`} className={cx('mt-1.5 text-xs', error ? 'font-medium text-bad-text' : 'text-faint')}>{note}</p>}
    </div>
  );
}
export function Input({ label, hint, error, optional, className, end, ...p }: FieldProps & { end?: ReactNode } & Omit<ComponentProps<'input'>, 'className'>) {
  const errors = use(FormErrors);
  return <Field label={label} hint={hint} error={error ?? (p.name ? errors[p.name] : undefined)} optional={optional} className={className}>{(a) => <span className="relative block"><input {...a} {...p} className={cx('field', !!end && 'pr-11')} />{end && <span className="absolute inset-y-0 right-1 flex items-center">{end}</span>}</span>}</Field>;
}
export function TextArea({ label, hint, error, optional, className, ...p }: FieldProps & Omit<ComponentProps<'textarea'>, 'className'>) {
  const errors = use(FormErrors);
  return <Field label={label} hint={hint} error={error ?? (p.name ? errors[p.name] : undefined)} optional={optional} className={className}>{(a) => <textarea rows={3} {...a} {...p} className="field" />}</Field>;
}
export function Select({ label, hint, error, optional, className, children, ...p }: FieldProps & Omit<ComponentProps<'select'>, 'className'>) {
  const errors = use(FormErrors);
  return <Field label={label} hint={hint} error={error ?? (p.name ? errors[p.name] : undefined)} optional={optional} className={className}>{(a) => <span className="relative block"><select {...a} {...p} className="field appearance-none pr-9">{children}</select><ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-faint" aria-hidden /></span>}</Field>;
}
/** A select without a visible label, for toolbars. */
export const Picker = ({ label, className, children, ...p }: { label: string } & ComponentProps<'select'>) => (
  <span className={cx('relative inline-block', className)}><select aria-label={label} {...p} className="h-10 w-full appearance-none rounded-md border border-line-strong bg-surface pr-9 pl-3 font-medium transition-colors hover:border-faint hover:bg-hover">{children}</select><ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-faint" aria-hidden /></span>
);
export const SearchBox = ({ label, className, ...p }: { label: string } & ComponentProps<'input'>) => (
  <span className={cx('relative block', className)}><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden /><input type="search" aria-label={label} placeholder={label} {...p} className="field pl-9 [&::-webkit-search-cancel-button]:hidden" /></span>
);
export function Segments<T extends string>({ label, value, options, onChange, size = 'md' }: { label: string; value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; size?: 'sm' | 'md' }) {
  return <div role="radiogroup" aria-label={label} className="inline-flex rounded-md bg-sunken p-1 ring-1 ring-line">{options.map((o) => <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)} className={cx('rounded-[0.4rem] font-semibold transition-colors', size === 'sm' ? 'h-6 px-2 text-xs' : 'h-8 px-3 text-[0.8125rem]', o.value === value ? 'bg-surface text-text shadow-[0_1px_3px_rgb(9_30_32/0.14)] dark:bg-line-strong' : 'text-soft hover:text-text')}>{o.label}</button>)}</div>;
}

// Status and feedback -------------------------------------------------------------------------------------------------
export type Tone = 'neutral' | 'brand' | 'good' | 'warn' | 'bad' | 'accent';
const SOFT: Record<Tone, string> = { neutral: 'bg-sunken text-soft ring-line', brand: 'bg-brand-soft text-brand-text ring-brand/15', good: 'bg-good-soft text-good-text ring-good/20', warn: 'bg-warn-soft text-warn-text ring-warn/30', bad: 'bg-bad-soft text-bad-text ring-bad/20', accent: 'bg-accent-soft text-accent-text ring-accent/25' };
const DOT: Record<Tone, string> = { neutral: 'bg-faint', brand: 'bg-brand', good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad', accent: 'bg-accent' };
export const Badge = ({ tone = 'neutral', dot, children }: { tone?: Tone; dot?: boolean; children: ReactNode }) => <span className={cx('inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap ring-1 ring-inset', SOFT[tone])}>{dot && <span className={cx('size-1.5 rounded-full', DOT[tone])} aria-hidden />}{children}</span>;
const STATUS: Record<string, Tone> = { COMPLETED: 'good', ACTIVE: 'good', PAID: 'good', DELIVERED: 'good', APPROVED: 'good', RECEIVED: 'good', RESOLVED: 'good', SENT: 'good', OPEN: 'brand', CONFIRMED: 'brand', PACKED: 'brand', SHIPPED: 'brand', SENDING: 'brand', SCHEDULED: 'brand', PENDING: 'warn', HELD: 'warn', PARTIAL: 'warn', PARTIALLY_RETURNED: 'warn', PARTIALLY_RECEIVED: 'warn', PAUSED: 'warn', RETURNED: 'accent', FAILED: 'bad', REJECTED: 'bad', BLOCKED: 'bad', UNPAID: 'bad' };
export const sentence = (code: string) => code.charAt(0) + code.slice(1).toLowerCase().replaceAll('_', ' ');
export const Status = ({ value }: { value: string }) => <Badge tone={STATUS[value] ?? 'neutral'} dot>{sentence(value)}</Badge>;

const ALERT_ICON: Partial<Record<Tone, LucideIcon>> = { good: CheckCircle2, warn: AlertTriangle, bad: XCircle };
export function Alert({ tone = 'brand', title, children, action }: { tone?: Tone; title?: string; children?: ReactNode; action?: ReactNode }) {
  const Icon = ALERT_ICON[tone] ?? Info;
  return <div role={tone === 'bad' ? 'alert' : 'status'} className={cx('flex items-start gap-3 rounded-lg px-3.5 py-3 ring-1 ring-inset', SOFT[tone])}><Icon className="mt-0.5 size-4 shrink-0" aria-hidden /><div className="min-w-0 flex-1">{title && <p className="font-semibold">{title}</p>}{children && <div>{children}</div>}</div>{action}</div>;
}
export const Skeleton = ({ className }: { className?: string }) => <span aria-hidden className={cx('block animate-shimmer rounded-md bg-[linear-gradient(90deg,var(--sunken)_25%,var(--line)_50%,var(--sunken)_75%)] bg-[length:200%_100%]', className)} />;
export const Empty = ({ icon: Icon = Info, title, children, action, className }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode; className?: string }) => (
  <div className={cx('flex flex-col items-center px-6 py-12 text-center', className)}>
    <span className="mb-4 grid size-12 place-items-center rounded-xl bg-brand-soft text-brand-text"><Icon className="size-5" aria-hidden /></span>
    <p className="text-base font-semibold">{title}</p>{children && <p className="mt-1 max-w-sm text-soft">{children}</p>}{action && <div className="mt-5">{action}</div>}
  </div>
);
export const Failed = ({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) => (
  <div role="alert" className={cx('flex flex-col items-center px-6 py-12 text-center', className)}>
    <span className="mb-4 grid size-12 place-items-center rounded-xl bg-bad-soft text-bad-text"><AlertTriangle className="size-5" aria-hidden /></span>
    <p className="text-base font-semibold">This could not be loaded</p><p className="mt-1 max-w-sm text-soft">{errorText(error)}</p>
    {error instanceof ApiError && error.correlationId && error.status >= 500 && <p className="mt-2 text-xs text-faint">Reference {error.correlationId.slice(0, 8)}</p>}
    {onRetry && <Button className="mt-5" icon={RotateCw} onClick={onRetry}>Try again</Button>}
  </div>
);

// Layout --------------------------------------------------------------------------------------------------------------
export const PageHeader = ({ title, children, actions }: { title: ReactNode; children?: ReactNode; actions?: ReactNode }) => (
  <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
    <div className="min-w-0"><h1 className="font-display text-[1.75rem] leading-9 font-semibold tracking-[-0.025em]">{title}</h1>{children && <p className="mt-1 text-soft">{children}</p>}</div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </header>
);
export const Card = ({ title, note, actions, children, className, flush }: { title?: ReactNode; note?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) => (
  <section className={cx('card flex min-w-0 flex-col', className)}>
    {(title || actions) && <header className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-4 pb-2"><div><h2 className="text-base font-semibold">{title}</h2>{note && <p className="text-xs text-faint">{note}</p>}</div>{actions}</header>}
    <div className={cx('flex-1', !flush && 'px-5 pb-5', !flush && !title && 'pt-5')}>{children}</div>
  </section>
);
