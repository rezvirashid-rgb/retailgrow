import { countryPackSchema, type CountryPack, type CountryPackInput } from './country';

/**
 * Launch country packs. These are seed DATA loaded into the database; the application never branches on a
 * country code. Rates and formats must be signed off by a local accountant before real use.
 */
const bangladesh: CountryPackInput = {
  code: 'BD', name: 'Bangladesh',
  currency: { code: 'BDT', symbol: '৳', decimals: 2, grouping: 'INDIC', major: 'taka', minor: 'poisha' },
  taxModel: 'SINGLE_VAT', taxName: 'VAT', pricesIncludeTax: true, taxRounding: 'LINE', cashRounding: { increment: '1', applies: 'CASH' },
  taxCodes: [
    { code: 'STANDARD', name: 'Standard rate', isDefault: true }, { code: 'EXEMPT', name: 'Exempt', taxable: false },
  ],
  taxRules: [{ taxCode: 'STANDARD', component: 'VAT', label: 'VAT', rate: '15' }],
  taxId: { label: 'BIN', regex: '^\\d{9}-\\d{4}$', example: '000123456-0101' },
  buyerDetailsAbove: '25000',
  fiscalYear: { calendar: 'GREGORIAN', startMonth: 7 }, timezones: ['Asia/Dhaka'], phonePrefix: '+880',
  invoice: {
    title: { en: 'Tax Invoice (Mushak 6.3)', local: 'কর চালানপত্র (মূসক-৬.৩)' }, creditNoteTitle: { en: 'Credit Note (Mushak 6.7)', local: 'ক্রেডিট নোট (মূসক-৬.৭)' },
    reprintLabel: 'Duplicate copy', showAmountInWords: true,
    columns: ['sn', 'description', 'hsCode', 'unit', 'quantity', 'unitPrice', 'discount', 'taxable', 'taxRate', 'tax', 'total'],
    labels: {
      invoiceNo: { en: 'Invoice No', local: 'চালানপত্র নম্বর' }, date: { en: 'Date', local: 'তারিখ' }, seller: { en: 'Registered person', local: 'নিবন্ধিত ব্যক্তি' },
      buyer: { en: 'Buyer', local: 'ক্রেতা' }, description: { en: 'Description', local: 'বিবরণ' }, quantity: { en: 'Qty', local: 'পরিমাণ' },
      unitPrice: { en: 'Unit price', local: 'একক মূল্য' }, total: { en: 'Total', local: 'মোট' }, discount: { en: 'Discount', local: 'ছাড়' }, tax: { en: 'VAT', local: 'মূসক' },
      grandTotal: { en: 'Grand total', local: 'সর্বমোট' }, paid: { en: 'Paid', local: 'পরিশোধিত' }, change: { en: 'Change', local: 'ফেরত' }, thanks: { en: 'Thank you', local: 'ধন্যবাদ' },
    },
  },
  tenders: [
    { code: 'CASH', label: 'Cash', kind: 'CASH' }, { code: 'CARD', label: 'Card', kind: 'CARD' },
    { code: 'BKASH', label: 'bKash', kind: 'WALLET', provider: 'bkash' }, { code: 'NAGAD', label: 'Nagad', kind: 'WALLET', provider: 'nagad' },
    { code: 'SSLCOMMERZ', label: 'SSLCommerz', kind: 'CARD', provider: 'sslcommerz' }, { code: 'BANK', label: 'Bank transfer', kind: 'BANK' },
  ],
  offlineSales: true,
  complianceNotes: [
    'Only the 15% standard rate is preloaded. Confirm reduced and truncated-base rates for your goods before selling.',
    'Some retail categories must issue invoices through EFD/SDC devices. The device link is not included.',
    'Invoices above Tk 25,000 require the buyer’s name, address and BIN.',
  ],
};
const nepal: CountryPackInput = {
  code: 'NP', name: 'Nepal',
  currency: { code: 'NPR', symbol: 'Rs', decimals: 2, grouping: 'INDIC', major: 'rupees', minor: 'paisa' },
  taxModel: 'SINGLE_VAT', taxName: 'VAT', pricesIncludeTax: true, taxRounding: 'LINE', cashRounding: { increment: '1', applies: 'CASH' },
  taxCodes: [
    { code: 'STANDARD', name: 'Standard rate', isDefault: true }, { code: 'ZERO', name: 'Zero rated' }, { code: 'EXEMPT', name: 'Exempt', taxable: false },
  ],
  taxRules: [{ taxCode: 'STANDARD', component: 'VAT', label: 'VAT', rate: '13' }, { taxCode: 'ZERO', component: 'VAT', label: 'VAT', rate: '0' }],
  taxId: { label: 'PAN/VAT No', regex: '^\\d{9}$', example: '301234567' },
  buyerDetailsAbove: '10000',
  fiscalYear: { calendar: 'BIKRAM_SAMBAT', startMonth: 4 }, timezones: ['Asia/Kathmandu'], phonePrefix: '+977',
  invoice: {
    title: { en: 'Tax Invoice', local: 'कर बीजक' }, creditNoteTitle: { en: 'Credit Note', local: 'क्रेडिट नोट' }, reprintLabel: 'Copy of Original',
    showAmountInWords: true, showLocalDate: true,
    columns: ['sn', 'description', 'hsCode', 'quantity', 'unitPrice', 'discount', 'taxable', 'total'],
    labels: {
      invoiceNo: { en: 'Invoice No', local: 'बीजक नं.' }, date: { en: 'Date', local: 'मिति' }, seller: { en: 'Seller', local: 'विक्रेता' }, buyer: { en: 'Buyer', local: 'क्रेता' },
      description: { en: 'Particulars', local: 'विवरण' }, quantity: { en: 'Qty', local: 'परिमाण' }, unitPrice: { en: 'Rate', local: 'दर' }, total: { en: 'Amount', local: 'रकम' },
      discount: { en: 'Discount', local: 'छुट' }, tax: { en: 'VAT', local: 'मु.अ.कर' }, grandTotal: { en: 'Grand total', local: 'कुल जम्मा' },
      paid: { en: 'Paid', local: 'भुक्तानी' }, change: { en: 'Change', local: 'फिर्ता' }, thanks: { en: 'Thank you', local: 'धन्यवाद' },
    },
  },
  tenders: [
    { code: 'CASH', label: 'Cash', kind: 'CASH' }, { code: 'CARD', label: 'Card', kind: 'CARD' },
    { code: 'ESEWA', label: 'eSewa', kind: 'WALLET', provider: 'esewa' }, { code: 'KHALTI', label: 'Khalti', kind: 'WALLET', provider: 'khalti' },
    { code: 'FONEPAY', label: 'Fonepay QR', kind: 'WALLET', provider: 'fonepay' }, { code: 'BANK', label: 'Bank transfer', kind: 'BANK' },
  ],
  offlineSales: false,
  complianceNotes: [
    'Billing software must be enlisted with the Inland Revenue Department before live use. This is your responsibility.',
    'Sellers above the turnover threshold must report invoices to CBMS. The connector interface exists; the live link does not.',
    'Offline selling is off until the IRD position on offline invoice numbering is confirmed.',
  ],
};
const usRule = (jurisdiction: string, component: string, label: string, rate: string, extra: Partial<CountryPackInput['taxRules'][number]> = {}) =>
  ({ taxCode: '*', jurisdiction, component, label, rate, ...extra });
const unitedStates: CountryPackInput = {
  code: 'US', name: 'United States',
  currency: { code: 'USD', symbol: '$', decimals: 2, grouping: 'WESTERN', major: 'dollars', minor: 'cents' },
  taxModel: 'STACKED', taxName: 'Sales tax', pricesIncludeTax: false, inputTaxRecoverable: false, taxRounding: 'INVOICE',
  taxCodes: [
    { code: 'STANDARD', name: 'Taxable goods', isDefault: true }, { code: 'CLOTHING', name: 'Clothing and footwear' }, { code: 'NONTAXABLE', name: 'Not taxable', taxable: false },
  ],
  taxRules: [
    usRule('NY', 'STATE', 'New York State', '4'), usRule('NY-NYC', 'CITY', 'New York City', '4.5'), usRule('NY-MCTD', 'DISTRICT', 'MCTD', '0.375'),
    ...(['NY:STATE:New York State:4', 'NY-NYC:CITY:New York City:4.5', 'NY-MCTD:DISTRICT:MCTD:0.375'].flatMap((x) => {
      const [j, c, l, r] = x.split(':');
      return [usRule(j, c, l, '0', { taxCode: 'CLOTHING', priceUpTo: '109.99' }), usRule(j, c, l, r, { taxCode: 'CLOTHING', priceAbove: '109.99' })];
    })),
    usRule('TX', 'STATE', 'Texas', '6.25'), usRule('TX-HOUSTON', 'CITY', 'Houston', '1'), usRule('TX-HOU-MTA', 'DISTRICT', 'Houston MTA', '1'),
    usRule('CA', 'STATE', 'California', '7.25'),
  ],
  taxId: { label: 'Sales tax permit', regex: '^[A-Za-z0-9-]{5,20}$', example: 'NY-123456789' },
  fiscalYear: { calendar: 'GREGORIAN', startMonth: 1 },
  timezones: ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu'], phonePrefix: '+1',
  invoice: {
    title: { en: 'Sales Receipt' }, creditNoteTitle: { en: 'Refund Receipt' }, columns: ['description', 'quantity', 'unitPrice', 'discount', 'total'],
    labels: { invoiceNo: { en: 'Receipt No' }, tax: { en: 'Sales tax' }, grandTotal: { en: 'Total' }, thanks: { en: 'Thank you for shopping with us' } },
  },
  tenders: [
    { code: 'CASH', label: 'Cash', kind: 'CASH' }, { code: 'CARD', label: 'Card', kind: 'CARD' },
    { code: 'STRIPE', label: 'Card (Stripe)', kind: 'CARD', provider: 'stripe' }, { code: 'BANK', label: 'ACH / wire', kind: 'BANK' },
  ],
  offlineSales: true,
  complianceNotes: [
    'Only sample rates (New York City, Houston, California base) are preloaded. Import current rates for every store location.',
    'Tax follows the store location for in-store sales. Delivered orders use the jurisdictions entered on the order.',
  ],
};
export const countryPacks: CountryPack[] = [bangladesh, nepal, unitedStates].map((p) => countryPackSchema.parse(p));
