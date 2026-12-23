import type { CountryPackInput } from '@rf/shared';
/** India as pure data: split tax inside a state, single tax across states, and clothing rates that depend on price. */
export const india: CountryPackInput = {
  code: 'IN', name: 'India', currency: { code: 'INR', symbol: '₹', decimals: 2, grouping: 'INDIC', major: 'rupees', minor: 'paise' },
  taxModel: 'SPLIT_VAT', taxName: 'GST', pricesIncludeTax: true, taxRounding: 'LINE', cashRounding: { increment: '1', applies: 'ALL' },
  taxCodes: [{ code: 'GST18', name: 'GST 18%', isDefault: true }, { code: 'APPAREL', name: 'Apparel' }, { code: 'EXEMPT', name: 'Exempt', taxable: false }],
  taxRules: [
    { taxCode: 'GST18', component: 'CGST', label: 'CGST', rate: '9', scope: 'INTRA' }, { taxCode: 'GST18', component: 'SGST', label: 'SGST', rate: '9', scope: 'INTRA', sequence: 2 }, { taxCode: 'GST18', component: 'IGST', label: 'IGST', rate: '18', scope: 'INTER' },
    { taxCode: 'APPAREL', component: 'CGST', label: 'CGST', rate: '2.5', scope: 'INTRA', priceUpTo: '2500' }, { taxCode: 'APPAREL', component: 'SGST', label: 'SGST', rate: '2.5', scope: 'INTRA', sequence: 2, priceUpTo: '2500' },
    { taxCode: 'APPAREL', component: 'CGST', label: 'CGST', rate: '9', scope: 'INTRA', priceAbove: '2500' }, { taxCode: 'APPAREL', component: 'SGST', label: 'SGST', rate: '9', scope: 'INTRA', sequence: 2, priceAbove: '2500' },
  ],
  taxId: { label: 'GSTIN', regex: '^\\d{2}[A-Z]{5}\\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$', example: '27ABCDE1234F1Z5' }, buyerDetailsAbove: '50000', fiscalYear: { calendar: 'GREGORIAN', startMonth: 4 }, timezones: ['Asia/Kolkata'], phonePrefix: '+91',
  invoice: { title: { en: 'Tax Invoice' }, creditNoteTitle: { en: 'Credit Note' }, maxNumberLength: 16, numberFormat: '{SERIES}/{FY}/{SEQ:5}', columns: ['sn', 'description', 'hsCode', 'quantity', 'unitPrice', 'taxable', 'taxRate', 'tax', 'total'] },
  tenders: [{ code: 'CASH', label: 'Cash', kind: 'CASH' }, { code: 'UPI', label: 'UPI', kind: 'WALLET' }], offlineSales: true,
};
