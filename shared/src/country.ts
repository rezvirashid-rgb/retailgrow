import { z } from 'zod';

const money = z.string().regex(/^\d+(\.\d{1,4})?$/, 'Enter an amount');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date');

/**
 * One row of tax law. The three tax models differ only in how these rows are arranged:
 *  - SINGLE_VAT  one component (optionally a duty before it, with VAT marked `compound`)
 *  - SPLIT_VAT   two INTRA components inside a region, one INTER component across regions
 *  - STACKED     one row per jurisdiction; a store lists the jurisdictions it sits in
 */
export const taxRuleSchema = z.object({
  taxCode: z.string().min(1).max(30),              // '*' = every taxable code without its own rule
  component: z.string().min(1).max(30),
  label: z.string().min(1).max(60),
  rate: z.string().regex(/^\d{1,3}(\.\d{1,4})?$/, 'Enter a percentage'), // percent
  scope: z.enum(['ALL', 'INTRA', 'INTER']).default('ALL'),
  jurisdiction: z.string().max(60).nullable().default(null),
  sequence: z.number().int().default(1),
  compound: z.boolean().default(false),            // charged on value + earlier components
  priceAbove: money.nullable().default(null),      // unit value strictly above
  priceUpTo: money.nullable().default(null),       // unit value up to and including
  effectiveFrom: isoDate.default('2000-01-01'),
  effectiveTo: isoDate.nullable().default(null),
});
export type TaxRule = z.infer<typeof taxRuleSchema>;

const label = z.object({ en: z.string().min(1, 'Enter the English text'), local: z.string().optional() });

export const countryPackSchema = z.object({
  code: z.string().regex(/^[A-Z]{2}$/, 'Use the two-letter country code'),
  name: z.string().min(2, 'Enter the country’s name').max(80),
  currency: z.object({
    code: z.string().regex(/^[A-Z]{3}$/, 'Use the three-letter currency code'), symbol: z.string().min(1, 'Enter the currency symbol').max(8), decimals: z.number().int().min(0).max(4),
    grouping: z.enum(['INDIC', 'WESTERN']), major: z.string().min(1, 'Enter the name of the main unit'), minor: z.string(),
  }),
  taxModel: z.enum(['SINGLE_VAT', 'SPLIT_VAT', 'STACKED']),
  taxName: z.string().min(1, 'Enter the name of the tax').max(30),
  pricesIncludeTax: z.boolean(),
  taxRounding: z.enum(['LINE', 'INVOICE']).default('LINE'),
  cashRounding: z.object({ increment: money, applies: z.enum(['NONE', 'CASH', 'ALL']) }).default({ increment: '0', applies: 'NONE' }),
  taxCodes: z.array(z.object({ code: z.string().min(1, 'Enter a code').max(30), name: z.string().min(1, 'Enter a name'), taxable: z.boolean().default(true), isDefault: z.boolean().default(false) })).min(1),
  taxRules: z.array(taxRuleSchema),
  taxId: z.object({ label: z.string(), regex: z.string(), example: z.string() }),
  buyerDetailsAbove: money.nullable().default(null),
  fiscalYear: z.object({
    calendar: z.enum(['GREGORIAN', 'BIKRAM_SAMBAT']),
    startMonth: z.number().int().min(1).max(12), startDay: z.number().int().min(1).max(28).default(1),
  }),
  timezones: z.array(z.string()).min(1, 'Add at least one time zone'),
  phonePrefix: z.string().regex(/^\+\d{1,4}$/, 'Enter a calling code such as +94'),
  invoice: z.object({
    title: label, creditNoteTitle: label, reprintLabel: z.string().default('Duplicate copy'),
    numberFormat: z.string().default('{SERIES}/{FY}/{SEQ:6}'), maxNumberLength: z.number().int().min(8).max(40).default(24),
    showAmountInWords: z.boolean().default(false), showLocalDate: z.boolean().default(false),
    columns: z.array(z.enum(['sn', 'description', 'hsCode', 'unit', 'quantity', 'unitPrice', 'discount', 'taxable', 'taxRate', 'tax', 'total'])).min(3, 'Choose at least three invoice columns'),
    labels: z.record(z.string(), label).default({}), footer: z.string().default(''),
  }),
  tenders: z.array(z.object({
    code: z.string().min(1, 'Enter a code').max(30), label: z.string().min(1, 'Enter a name'), kind: z.enum(['CASH', 'CARD', 'WALLET', 'BANK']), provider: z.string().nullable().default(null),
  })).min(1),
  offlineSales: z.boolean(),
  /** VAT paid to suppliers can be reclaimed. False where purchase tax is simply a cost (US sales tax). */
  inputTaxRecoverable: z.boolean().default(true),
  complianceNotes: z.array(z.string()).default([]),
}).superRefine((p, ctx) => {
  const codes = new Set(p.taxCodes.map((c) => c.code));
  p.taxRules.forEach((r, i) => {
    if (r.taxCode !== '*' && !codes.has(r.taxCode)) ctx.addIssue({ code: 'custom', path: ['taxRules', i, 'taxCode'], message: `Unknown tax code ${r.taxCode}` });
  });
  if (p.taxCodes.filter((c) => c.isDefault).length !== 1) ctx.addIssue({ code: 'custom', path: ['taxCodes'], message: 'Exactly one default tax code is required' });
  if (!p.tenders.some((t) => t.kind === 'CASH')) ctx.addIssue({ code: 'custom', path: ['tenders'], message: 'A cash tender is required' });
  try { if (!new RegExp(p.taxId.regex).test(p.taxId.example)) ctx.addIssue({ code: 'custom', path: ['taxId', 'example'], message: 'The example does not fit the pattern' }); } catch { ctx.addIssue({ code: 'custom', path: ['taxId', 'regex'], message: 'Invalid pattern' }); }
  for (const tz of p.timezones) {
    try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { ctx.addIssue({ code: 'custom', path: ['timezones'], message: `Unknown time zone ${tz}` }); }
  }
});
export type CountryPack = z.infer<typeof countryPackSchema>;
export type CountryPackInput = z.input<typeof countryPackSchema>;
