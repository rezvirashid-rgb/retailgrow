/** Code 128 bar widths for symbols 0 to 106, taken from the published symbol table. */
const W = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ');
/** Symbols for a text: pairs of digits when it is all digits, otherwise one per character. */
export function code128(text: string): number[] {
  const digits = /^\d{4,}$/.test(text) && text.length % 2 === 0, start = digits ? 105 : 104, data = digits ? text.match(/../g)!.map(Number) : [...text].map((c) => { const n = c.charCodeAt(0) - 32; if (n < 0 || n > 94) throw new Error(`“${c}” cannot be printed as a barcode`); return n; });
  return [start, ...data, data.reduce((s, d, i) => s + d * (i + 1), start) % 103, 106];
}
export function Barcode({ text, className }: { text: string; className?: string }) {
  let x = 10; const bars: [number, number][] = [];
  try { for (const s of code128(text)) [...W[s]].forEach((w, i) => { if (i % 2 === 0) bars.push([x, Number(w)]); x += Number(w); }); } catch { return <span className={className}>{text}</span>; }
  return <svg role="img" aria-label={`Barcode ${text}`} viewBox={`0 0 ${x + 10} 40`} preserveAspectRatio="none" shapeRendering="crispEdges" className={className}><path d={bars.map(([a, w]) => `M${a} 0h${w}v40h-${w}z`).join('')} fill="#000" /></svg>;
}
