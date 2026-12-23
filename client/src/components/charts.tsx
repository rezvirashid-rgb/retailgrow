import { Table2, TrendingDown, TrendingUp, Minus, ChartNoAxesColumn } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { cx } from '@/utils/cx';
import { Card, IconButton } from './ui';

/** Every chart can be read as a table, so nothing depends on seeing colour or using a pointer. */
export function ChartCard({ title, note, legend, chart, table, className }: { title: string; note?: ReactNode; legend?: ReactNode; chart: ReactNode; table: { head: string[]; rows: (string | number)[][] }; className?: string }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card title={title} note={note} className={className} actions={<div className="flex items-center gap-3">{!asTable && legend}<IconButton size="sm" label={asTable ? 'Show as chart' : 'Show as table'} icon={asTable ? ChartNoAxesColumn : Table2} onClick={() => setAsTable(!asTable)} /></div>}>
      {asTable ? <div className="max-h-72 overflow-auto" tabIndex={0} role="region" aria-label={`${title}, as a table`}><table className="w-full text-left"><thead className="sticky top-0 bg-surface"><tr className="border-b border-line">{table.head.map((h, i) => <th key={h} scope="col" className={cx('h-8 pr-3 text-xs font-semibold text-faint', i > 0 && 'text-right')}>{h}</th>)}</tr></thead><tbody>{table.rows.map((r, n) => <tr key={n} className="border-b border-line last:border-0">{r.map((v, i) => <td key={i} className={cx('h-9 pr-3', i > 0 && 'num text-right')}>{v}</td>)}</tr>)}</tbody></table></div> : chart}
    </Card>
  );
}
export const Legend = ({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) => <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-soft">{items.map((i) => <li key={i.label} className="flex items-center gap-1.5"><svg width="14" height="8" aria-hidden><line x1="1" y1="4" x2="13" y2="4" stroke={i.color} strokeWidth={i.dashed ? 1.5 : 2.5} strokeDasharray={i.dashed ? '4 3' : undefined} strokeLinecap="round" /></svg>{i.label}</li>)}</ul>;

export interface TrendPoint { label: string; value: number; before: number | null }
/** One measure over time against the period before. One axis, always. */
export function Trend({ data, name, format, axis, tick, height = 264 }: { data: TrendPoint[]; name: string; format: (v: number) => string; axis: (v: number) => string; tick: (label: string) => string; height?: number }) {
  return (
    <div style={{ height }} role="img" aria-label={`${name} over ${data.length} days. Use “Show as table” for the figures.`}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 6, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis dataKey="label" tickFormatter={tick} tickLine={false} axisLine={false} minTickGap={44} tickMargin={10} tick={{ fill: 'var(--text-faint)', fontSize: 12 }} />
          <YAxis tickFormatter={axis} tickLine={false} axisLine={false} width={62} tickCount={5} tick={{ fill: 'var(--text-faint)', fontSize: 12 }} />
          <Tooltip cursor={{ stroke: 'var(--line-strong)' }} isAnimationActive={false} content={({ active, payload }) => { const p = active && (payload?.[0]?.payload as TrendPoint | undefined); return p ? <div className="rounded-lg border border-line bg-raised px-3 py-2.5 shadow-pop"><p className="text-xs text-faint">{tick(p.label)}</p><p className="num mt-0.5 text-base font-semibold">{format(p.value)}</p>{p.before !== null && <p className="num text-xs text-soft">{format(p.before)} in the period before</p>}</div> : null; }} />
          <Line dataKey="before" type="monotone" stroke="var(--compare)" strokeWidth={1.5} strokeDasharray="4 4" dot={false} activeDot={false} isAnimationActive={false} connectNulls />
          <Area dataKey="value" type="monotone" stroke="var(--series-1)" strokeWidth={2} fill="var(--series-1)" fillOpacity={0.1} dot={data.length === 1} activeDot={{ r: 5, fill: 'var(--series-1)', stroke: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
/** Ranked amounts. One hue, because length already carries the value. */
export function Bars({ rows, color = 'var(--series-1)' }: { rows: { label: string; value: number; text: string; note?: string }[]; color?: string }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return <ul className="space-y-3.5">{rows.map((r) => <li key={r.label} title={`${r.label}: ${r.text}${r.note ? `, ${r.note}` : ''}`} className="group"><div className="mb-1.5 flex items-baseline justify-between gap-3"><span className="truncate font-medium">{r.label}</span><span className="num shrink-0 font-semibold">{r.text}{r.note && <span className="ml-2 font-normal text-faint">{r.note}</span>}</span></div><div className="h-2 rounded-r-full bg-sunken"><div className="h-full min-w-1 rounded-r-full transition-[width] duration-500 ease-out group-hover:brightness-110" style={{ width: `${Math.max(0, (r.value / max) * 100)}%`, background: color }} /></div></li>)}</ul>;
}
/** Parts of one whole. The legend carries every name and share. */
export function Shares({ parts }: { parts: { label: string; value: number; text: string; color: string }[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1, pct = (v: number) => `${((v / total) * 100).toFixed(v / total < 0.1 ? 1 : 0)}%`;
  return (<>
    <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={parts.map((p) => `${p.label} ${pct(p.value)}`).join(', ')}>{parts.filter((p) => p.value > 0).map((p) => <div key={p.label} title={`${p.label}: ${p.text}, ${pct(p.value)}`} style={{ flexGrow: p.value, background: p.color }} className="min-w-1 basis-0" />)}</div>
    <ul className="mt-5 divide-y divide-line">{parts.map((p) => <li key={p.label} className="flex items-center gap-3 py-2.5"><span className="size-2.5 rounded-[3px]" style={{ background: p.color }} aria-hidden /><span className="flex-1 font-medium">{p.label}</span><span className="num text-soft">{p.text}</span><span className="num w-12 text-right font-semibold">{pct(p.value)}</span></li>)}</ul>
  </>);
}

export function Delta({ value, against = 'last period', inverse, onDark }: { value: string | null | undefined; against?: string; inverse?: boolean; onDark?: boolean }) {
  if (value == null) return <span className={cx('text-xs', onDark ? 'text-lagoon-100' : 'text-faint')}>Nothing to compare with yet</span>;
  const n = Number(value), Icon = n > 0 ? TrendingUp : n < 0 ? TrendingDown : Minus, good = inverse ? n < 0 : n > 0;
  return <span className={cx('flex flex-wrap items-center gap-x-1.5 text-xs', onDark ? 'text-lagoon-100' : 'text-faint')}><span className={cx('inline-flex items-center gap-1 font-semibold', onDark ? 'text-white' : n === 0 ? 'text-soft' : good ? 'text-good-text' : 'text-bad-text')}><Icon className="size-3.5" aria-hidden />{n > 0 ? '+' : ''}{n}%</span>vs {against}</span>;
}
export const Metric = ({ label, value, delta, note }: { label: string; value: ReactNode; delta?: ReactNode; note?: ReactNode }) => <div className="card px-5 py-4.5"><p className="font-medium text-soft">{label}</p><p className="mt-1.5 text-[1.625rem] leading-8 font-semibold tracking-[-0.02em]">{value}</p><div className="mt-1.5 text-xs text-faint">{delta ?? note}</div></div>;
