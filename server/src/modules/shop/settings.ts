import { z } from 'zod';
const line = (n: number) => z.string().trim().max(n).default('');
/** How an online shop sells. Every field has a safe default, so a shop saved by an older version still opens. */
export const shopSettings = z.object({
  delivery: z.boolean().default(true), pickup: z.boolean().default(false), cod: z.boolean().default(false), payAtStore: z.boolean().default(true),
  /** Largest order that may be paid on delivery. */ codLimit: z.number().positive().nullable().default(null),
  /** Unpaid orders one customer may have open at once. */ maxUnpaid: z.number().int().min(1).max(20).default(3),
  gateways: z.array(z.number().int().positive()).max(10).default([]), gatewayNames: z.record(z.string(), z.string().max(40)).default({}),
  /** Payments the customer makes in their own app and staff confirm by reference. */
  manual: z.array(z.object({ code: z.string().max(30), instructions: z.string().trim().min(1).max(500) })).max(6).default([]),
  announcement: line(200), contact: z.object({ phone: line(30), email: line(200), whatsapp: line(30), facebook: line(200), instagram: line(200) }).prefault({}),
  policies: z.object({ returns: line(8000), delivery: line(8000), privacy: line(8000), terms: line(8000), about: line(8000) }).prefault({}),
  reviews: z.boolean().default(true), reminders: z.boolean().default(true),
});
export type ShopSettings = z.output<typeof shopSettings>;
const colour = (d: string) => z.string().regex(/^#[0-9a-f]{6}$/i, 'Choose a colour').default(d);
export const shopTheme = z.object({ primary: colour('#005f60'), accent: colour('#c56001'), heading: z.string().trim().max(90).default(''), text: z.string().trim().max(240).default(''), street: z.boolean().default(true), light: z.enum(['MORNING', 'EVENING', 'NIGHT']).default('EVENING') });
export type ShopTheme = z.output<typeof shopTheme>;
export const settingsOf = (v: unknown): ShopSettings => shopSettings.parse(v ?? {}); export const themeOf = (v: unknown): ShopTheme => shopTheme.parse(v ?? {});
