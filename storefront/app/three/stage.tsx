import { Box } from 'lucide-react';
import { Component, lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode } from 'react';
import { setView } from './mode';

export function useView() {
  const [on, set] = useState(false);
  useEffect(() => { const read = () => set(document.documentElement.classList.contains('three')); read(); addEventListener('view', read); return () => removeEventListener('view', read); }, []);
  return on;
}
export function ViewSwitch({ className = '' }: { className?: string }) {
  const on = useView();
  return <button type="button" aria-pressed={!on} onClick={() => setView(on ? 'simple' : '3d')} className={`chip bg-paper ${className}`}><Box aria-hidden className="size-4" />{on ? 'Simple view' : 'Show in 3D'}</button>;
}
/** A scene that fails (no graphics, a lost connection) leaves the ordinary page in place. */
class Safe extends Component<{ children: ReactNode; onFail: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onFail(); }
  render() { return this.state.failed ? null : this.props.children; }
}
const Canvas3D = lazy(() => import('./canvas'));
export type SceneProps = { progress: MutableRefObject<number> };

/**
 * A walk through a room. The page is as tall as the walk; the picture stays on screen while it scrolls.
 * The poster is real content, so it is there at once and remains when 3D is off.
 */
export function Stage({ length, poster, scene, over, label }: { length: number; label: string; poster: ReactNode; scene: (p: SceneProps) => ReactNode; over?: (at: number, go: (to: number) => void) => ReactNode }) {
  const on = useView(), box = useRef<HTMLElement>(null), progress = useRef(0), [at, setAt] = useState(0), [seen, setSeen] = useState(true), [ready, setReady] = useState(false), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!on) return void setReady(false);
    // The page can scroll after the room has gone but before these listeners are removed.
    const read = () => { if (!box.current) return; const r = box.current.getBoundingClientRect(), far = r.height - innerHeight; progress.current = far > 0 ? Math.min(1, Math.max(0, -r.top / far)) : 0; setAt(Math.round(progress.current * 50) / 50); };
    read(); addEventListener('scroll', read, { passive: true }); addEventListener('resize', read);
    const eye = new IntersectionObserver(([e]) => setSeen(e.isIntersecting)); eye.observe(box.current!);
    return () => { removeEventListener('scroll', read); removeEventListener('resize', read); eye.disconnect(); };
  }, [on]);
  const go = (to: number) => { const el = box.current!; scrollTo({ top: el.offsetTop + (el.offsetHeight - innerHeight) * to, behavior: 'smooth' }); };
  const live = on && !failed;
  return <section ref={box} aria-label={label} className="stage" style={{ '--walk': length } as CSSProperties}>
    <div className="stage-view">
      <div className={`stage-poster ${live && ready ? 'invisible' : ''}`}>{poster}</div>
      {live && <Safe onFail={() => { setFailed(true); document.documentElement.classList.remove('three'); }}><Suspense fallback={null}><div className={`absolute inset-0 transition-opacity duration-700 ${ready ? 'opacity-100' : 'opacity-0'}`} aria-hidden><Canvas3D running={seen} onReady={() => setReady(true)}>{scene({ progress })}</Canvas3D></div></Suspense></Safe>}
      {live && ready && over?.(at, go)}
      {live && <ViewSwitch className="absolute top-3 right-3 z-10" />}
    </div>
  </section>;
}
