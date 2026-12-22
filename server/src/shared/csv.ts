/** CSV writer. Leading =,+,-,@ in text is neutralised so spreadsheets do not run it as a formula. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!Array.isArray(rows) || !rows.length) return '\uFEFF';
  const cols = Object.keys(rows[0]).filter((k) => k !== 'rowVer' && !(rows[0][k] && typeof rows[0][k] === 'object' && !(rows[0][k] instanceof Date)));
  const cell = (v: unknown) => {
    let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
}
export function parseCsv(input: string): Record<string, string>[] {
  const rows: string[][] = [[]]; let cur = '', quoted = false; const s = input.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else quoted = false; } else cur += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { rows.at(-1)!.push(cur); cur = ''; }
    else if (c === '\n') { rows.at(-1)!.push(cur.replace(/\r$/, '')); cur = ''; rows.push([]); }
    else cur += c;
  }
  rows.at(-1)!.push(cur.replace(/\r$/, ''));
  const [head, ...body] = rows.filter((r) => r.length > 1 || r[0]?.trim());
  return (body ?? []).map((r) => Object.fromEntries((head ?? []).map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}
