import { cx } from '@/utils/cx';
/** Four tiles from one grid: two solid, two quarter-turns, one copper spark. The same tiles make the pattern on the sign-in page. */
export const Mark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" className={cx('size-8 shrink-0', className)} aria-hidden>
    <rect width="32" height="32" rx="9" className="fill-lagoon-700 dark:fill-lagoon-600" />
    <path d="M8 8h7.500v7.500H8z" fill="#fff" />
    <path d="M16.500 8a7.500 7.500 0 0 1 7.500 7.500h-7.500zM8 16.500h7.500V24A7.500 7.500 0 0 1 8 16.500z" className="fill-lagoon-300" />
    <circle cx="20.250" cy="20.250" r="3.750" className="fill-copper-400" />
  </svg>
);
export const Wordmark = ({ name = 'RetailFlow', className }: { name?: string; className?: string }) => (
  <span className={cx('inline-flex items-center gap-2.5', className)}><Mark /><span className="font-display text-[1.125rem] font-semibold tracking-[-0.02em]">{name}</span></span>
);

const SHAPES = ['M0 0h40v40H0z', 'M0 0a40 40 0 0 1 40 40H0z', 'M40 0v40A40 40 0 0 1 0 0z', 'M0 40A40 40 0 0 1 40 0v40z', 'M0 0h40A40 40 0 0 1 0 40z', 'M20 4a16 16 0 1 1 0 32 16 16 0 0 1 0-32z', ''];
const TONES = ['fill-lagoon-600', 'fill-lagoon-500', 'fill-lagoon-300', 'fill-lagoon-800', 'fill-lagoon-100', 'fill-lagoon-600'];
/** Woven geometry in brand tones. Decorative, and always the same for the same seed. */
export function Weave({ cols = 10, rows = 14, seed = 7, className }: { cols?: number; rows?: number; seed?: number; className?: string }) {
  let s = seed; const next = (n: number) => { s = (s * 48271) % 2147483647; return s % n; };
  return (
    <svg viewBox={`0 0 ${cols * 40} ${rows * 40}`} preserveAspectRatio="xMidYMid slice" className={className} aria-hidden>
      {Array.from({ length: cols * rows }, (_, i) => { const d = SHAPES[next(SHAPES.length)], tone = next(17) === 0 ? 'fill-copper-400' : TONES[next(TONES.length)]; return d ? <path key={i} d={d} className={tone} transform={`translate(${(i % cols) * 40} ${Math.floor(i / cols) * 40}) scale(1.008)`} /> : null; })}
    </svg>
  );
}
