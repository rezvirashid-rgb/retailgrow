import type { CountryPack } from './country';
/** Everything printed on an invoice or credit note, frozen when it is issued. Reprints never read live data. */
export interface InvoiceDocument {
  kind: 'INVOICE' | 'CREDIT_NOTE'; number: string; originalNumber: string | null; originalDate: string | null; reason: string | null;
  issuedAt: string; businessDate: string; localDate: string | null; fiscalYear: string; timezone: string;
  currency: CountryPack['currency']; taxName: string; pricesIncludeTax: boolean; layout: CountryPack['invoice'];
  seller: { name: string; address: string | null; phone: string | null; email: string | null; taxIdLabel: string; taxRegNo: string | null };
  store: { code: string; name: string; address: string | null; phone: string | null }; terminal: string | null; cashier: string | null;
  buyer: { name: string | null; phone: string | null; address: string | null; taxRegNo: string | null; certificate: string | null } | null;
  lines: { sn: number; sku: string; description: string; hsCode: string | null; unit: string; quantity: string; unitPrice: string; discount: string; taxable: string; taxRate: string; tax: string; total: string }[];
  offers: { code: string; name: string; amount: string }[];
  subtotal: string; discount: string; taxable: string; tax: string; roundOff: string; total: string;
  taxSummary: { label: string; rate: string; taxable: string; amount: string }[];
  payments: { label: string; amount: string; reference: string | null }[]; paid: string; change: string; credit: string;
  amountInWords: string | null; note: string | null;
  loyalty?: { earned: number; redeemed: number; balance: number };
}
