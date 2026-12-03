import { salesFiscalStatus } from '@/lambda/domains/sales/references/sales-fiscal-status';
import { FiscalRepository } from '@/lambda/domains/fiscal-compliance/core/fiscal-repository';
import type { SalesInvoice } from '@liass-ohada/shared/sales';
const invoice = { id: 'invoice', status: 'ISSUED', fiscalPreparationIntent: { automatic: true, commandId: 'command' } } as unknown as SalesInvoice;
beforeEach(() => { jest.restoreAllMocks(); });
test('legacy invoice does not acquire fiscal status', async () => {
  expect(await salesFiscalStatus('org', { ...invoice, fiscalPreparationIntent: undefined })).toBeUndefined();
});
test('missing buyer and operator remain blocked and never certified', async () => {
  jest.spyOn(FiscalRepository, 'getSalesV1Certification').mockResolvedValue({ preparationSnapshot: { fiscal: {}, readiness: { localInputsComplete: false, issues: [] } } } as never);
  expect(await salesFiscalStatus('org', invoice)).toEqual({ status: 'BLOCKED', diagnostics: ['BUYER_REQUIRED', 'OPERATOR_REQUIRED', 'PROVIDER_DISABLED'], environment: 'TEST' });
});
test('payment diagnostic is actionable while temporary failure stays pending', async () => {
  jest.spyOn(FiscalRepository, 'getSalesV1Certification').mockResolvedValue(undefined);
  const read = jest.spyOn(FiscalRepository, 'salesRecoveryStatus').mockResolvedValue({ diagnostic: 'FISCAL_PAYMENT_DECLARATION_INCOMPLETE' });
  expect(await salesFiscalStatus('org', invoice)).toMatchObject({ status: 'BLOCKED', diagnostics: ['PAYMENT_REQUIRED'] });
  expect(read).toHaveBeenCalledWith('org', 'invoice', 'command');
  read.mockResolvedValue({ diagnostic: 'PREPARATION_TEMPORARILY_UNAVAILABLE' });
  expect(await salesFiscalStatus('org', invoice)).toMatchObject({ status: 'PENDING' });
});
