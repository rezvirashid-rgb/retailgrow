import type { CSSProperties } from 'react';

/** A parcel that travels along the road to the stage the order has reached. The list below says the same in words. */
export function Parcel({ stages, reached }: { stages: string[]; reached: number }) {
  const at = reached / (stages.length - 1);
  return <div aria-hidden data-parcel={reached} className="road mt-6" style={{ '--at': at } as CSSProperties}>
    <span className="road-line" /><span className="road-done" />
    {stages.map((s, i) => <span key={s} className={`road-stop ${i <= reached ? 'bg-brand' : 'bg-line'}`} style={{ left: `${(i / (stages.length - 1)) * 100}%` }} />)}
    <span className={`road-parcel ${reached > 0 && reached < stages.length - 1 ? 'moving' : ''}`}>
      <svg viewBox="0 0 64 60" width="56" height="52"><path d="M32 4 60 18 32 32 4 18Z" fill="var(--accent)" /><path d="M4 18 32 32v26L4 44Z" fill="var(--brand)" /><path d="M60 18 32 32v26l28-14Z" fill="var(--brand)" opacity=".8" /><path d="M18 11 46 25v10l-6 3V28L12 14Z" fill="#f4efe4" /></svg>
    </span>
  </div>;
}
