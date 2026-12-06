import { SalesDraftFinancialStateSchema, SalesDraftInvoiceSchema, SalesIssuedInvoiceSchema, SalesInvoiceLineSchema } from '@liass-ohada/shared/sales';

const pending = {
  status: 'PENDING_RULE', description: 'LENOVO THINK PAD', quantity: '2',
  unitPrice: '24444', currency: 'XOF', subtotal: '48888',
  fiscalClassification: { group: 'B', status: 'DECLARED' },
  taxRate: null, taxAmount: null, total: null,
};

describe('Draft financial state boundary', () => {
  test('retains the known subtotal and declared group without fabricating tax', () => {
    expect(SalesDraftFinancialStateSchema.parse(pending)).toEqual(pending);
  });
  test('requires classification and explicitly unavailable amounts for pending rules', () => {
    for (const patch of [{ fiscalClassification: null }, { taxRate: '0' }, { taxAmount: '0' }, { total: '0' }]) {
      expect(SalesDraftFinancialStateSchema.safeParse({ ...pending, ...patch }).success).toBe(false);
    }
  });
  test('pending financial state cannot satisfy a complete invoice line', () => {
    const { status: _status, currency: _currency, ...financial } = pending;
    expect(SalesInvoiceLineSchema.safeParse({ ...financial, id: 'line-1', position: 1,
      createdAt: '2026-12-05T10:00:00.000Z', updatedAt: '2026-12-05T10:00:00.000Z' }).success).toBe(false);
  });
  test('a pending draft cannot be parsed as an issued financial snapshot', () => {
    const now = '2026-12-05T10:00:00.000Z';
    const draft = SalesDraftInvoiceSchema.parse({ id: 'SINV-1', status: 'DRAFT', currency: 'XOF',
      lines: [{ id: 'line-1', position: 1, description: pending.description,
        quantity: pending.quantity, unitPrice: pending.unitPrice,
        fiscalClassification: pending.fiscalClassification, taxResolution: 'PENDING_RULE',
        subtotal: pending.subtotal, taxRate: null, taxAmount: null, total: null,
        createdAt: now, updatedAt: now }],
      lineCount: 1, subtotal: '48888', taxResolution: 'PENDING_RULE', taxTotal: null,
      total: null, version: 1, createdAt: now, updatedAt: now });
    expect(SalesIssuedInvoiceSchema.safeParse({ ...draft, status: 'ISSUED',
      invoiceNumber: '1', issueDate: '2026-12-05', issuedAt: now }).success).toBe(false);
  });
});
