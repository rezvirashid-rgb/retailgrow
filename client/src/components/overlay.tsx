import { CheckCircle2, X, XCircle } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react';
import { cx } from '@/utils/cx';
import { IconButton } from './ui';

/** Native dialogs give focus trapping, Escape and an inert background for free. */
export function Dialog({ open, onClose, title, children, footer, side, size = 'md' }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; side?: boolean; size?: 'sm' | 'md' | 'lg' }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) { const first = d.contains(document.activeElement) ? document.activeElement as HTMLElement : null; d.showModal(); /* The browser would pick the close button over autoFocus. */ first?.focus(); } if (!open && d.open) d.close(); }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className={cx('flex flex-col overflow-hidden border border-line bg-raised p-0 shadow-modal', side ? 'my-0 mr-0 ml-auto h-dvh max-h-none w-full max-w-xl animate-[rise_240ms_var(--ease-out)] rounded-l-2xl' : cx('m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] animate-rise rounded-2xl', { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl' }[size]))}>
      <header className="flex items-center justify-between gap-4 border-b border-line py-3 pr-3 pl-6"><h2 className="font-display text-lg font-semibold tracking-[-0.015em]">{title}</h2><IconButton label="Close" icon={X} onClick={onClose} /></header>
      <div className="relative flex-1 overflow-y-auto px-6 py-5">{children}</div>
      {footer && <footer className="flex justify-end gap-2 border-t border-line bg-sunken px-6 py-3.5">{footer}</footer>}
    </dialog>
  );
}

/** A button that opens a small panel. Arrow keys move between items; Escape and outside clicks close it. */
export function Menu({ trigger, label, children, align = 'end', className, panel }: { trigger: (p: Pick<ComponentProps<'button'>, 'onClick' | 'aria-expanded' | 'aria-haspopup'>) => ReactNode; label: string; children: (close: () => void) => ReactNode; align?: 'start' | 'end'; className?: string; /** Holds more than a list of choices, so it is announced as a dialog. */ panel?: boolean }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', out); return () => document.removeEventListener('pointerdown', out);
  }, [open]);
  return (
    <div ref={box} className="relative" onKeyDown={(e) => {
      if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); box.current?.querySelector('button')?.focus(); }
      if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { const all = [...box.current!.querySelectorAll<HTMLElement>('[role^=menuitem],[data-item]')], at = all.indexOf(document.activeElement as HTMLElement); e.preventDefault(); all.at((at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length)?.focus(); }
    }}>
      {trigger({ onClick: () => setOpen((o) => !o), 'aria-expanded': open, 'aria-haspopup': panel ? 'dialog' : 'menu' })}
      {open && <div role={panel ? 'dialog' : 'menu'} aria-label={label} className={cx('absolute z-40 mt-2 min-w-56 animate-rise rounded-xl border border-line bg-raised p-1.5 shadow-pop', align === 'end' ? 'right-0' : 'left-0', className)}>{children(() => setOpen(false))}</div>}
    </div>
  );
}
export const MenuItem = ({ children, active, className, ...p }: { active?: boolean } & ComponentProps<'button'>) => <button type="button" role={active === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={active} {...p} className={cx('flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left font-medium transition-colors hover:bg-hover focus:bg-hover focus:outline-none', active && 'text-brand-text', className)}>{children}</button>;

// Toasts --------------------------------------------------------------------------------------------------------------
interface Note { id: number; text: string; bad?: boolean }
let notes: Note[] = [], serial = 0; const listeners = new Set<() => void>(), change = (n: Note[]) => { notes = n; listeners.forEach((l) => l()); };
export const toast = (text: string, bad = false) => { const id = ++serial; change([...notes.slice(-2), { id, text, bad }]); setTimeout(() => change(notes.filter((n) => n.id !== id)), bad ? 8000 : 4000); };
export function Toasts() {
  const all = useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => notes);
  return <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex flex-col items-center gap-2 px-4">{all.map((n) => <div key={n.id} className="pointer-events-auto flex max-w-md animate-rise items-center gap-2.5 rounded-lg bg-ink-900 px-4 py-3 font-medium text-white shadow-pop dark:bg-ink-100 dark:text-ink-900">{n.bad ? <XCircle className="size-4 shrink-0 text-[#ff8f8c] dark:text-[#a82424]" aria-label="Error" /> : <CheckCircle2 className="size-4 shrink-0 text-lagoon-300 dark:text-lagoon-700" aria-hidden />}{n.text}</div>)}</div>;
}
