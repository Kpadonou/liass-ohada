import { salesFiscalStatus } from '@/lambda/domains/sales/references/sales-fiscal-status';
import { FiscalRepository } from '@/lambda/domains/fiscal-compliance/core/fiscal-repository';
import { SalesFiscalExecutionService } from '@/lambda/domains/fiscal-compliance/core/sales-fiscal-execution';
import type { SalesInvoice } from '@liass-ohada/shared/sales';
const invoice = { id: 'invoice', status: 'ISSUED', fiscalPreparationIntent: { automatic: true, commandId: 'command' } } as unknown as SalesInvoice;
beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(SalesFiscalExecutionService, 'readStatus').mockResolvedValue({ status: 'PENDING',
    diagnostics: [], environment: 'TEST', providerStatus: 'NOT_STARTED', confirmed: false,
    evidenceOrigin: null, total: null, mismatchFields: [], uncertainOperation: null,
    recoveryCommandId: null, activationAvailable: false } as never);
});
test('confirmed shared attempt is exposed as immutable TEST receipt evidence', async () => {
  const preparationRead = jest.spyOn(FiscalRepository, 'getSalesV1Certification');
  const read = jest.spyOn(SalesFiscalExecutionService, 'readStatus').mockResolvedValue({
    status: 'CONFIRMED', diagnostics: [], environment: 'TEST', providerStatus: 'CONFIRMED',
    evidenceOrigin: 'DGI_TEST', total: 1000, mismatchFields: [],
    uncertainOperation: null, recoveryCommandId: null,
    receipt: { dateTime: 'synthetic-date', qrCode: 'synthetic-qr', codeMECeFDGI: 'synthetic-code', counters: '1/1', nim: 'synthetic-nim' },
    activationAvailable: false,
  } as never);
  const result = await salesFiscalStatus('org', invoice);
  expect(result).toMatchObject({ status: 'CONFIRMED', environment: 'TEST',
    providerStatus: 'CONFIRMED', evidenceOrigin: 'DGI_TEST',
    receipt: { codeMECeFDGI: 'synthetic-code', qrCode: 'synthetic-qr' } });
  expect(preparationRead).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledWith('org', 'invoice');
});
test('legacy invoice does not acquire fiscal status', async () => {
  expect(await salesFiscalStatus('org', { ...invoice, fiscalPreparationIntent: undefined })).toBeUndefined();
});
test('missing buyer and operator remain blocked and never certified', async () => {
  jest.spyOn(FiscalRepository, 'getSalesV1Certification').mockResolvedValue({ preparationSnapshot: { fiscal: {}, readiness: { localInputsComplete: false, issues: [] } } } as never);
  expect(await salesFiscalStatus('org', invoice)).toEqual({ status: 'BLOCKED', diagnostics: ['BUYER_REQUIRED', 'OPERATOR_REQUIRED', 'PROVIDER_DISABLED'], environment: 'TEST', activationAvailable: false });
});
test('payment diagnostic is actionable while temporary failure stays pending', async () => {
  jest.spyOn(FiscalRepository, 'getSalesV1Certification').mockResolvedValue(undefined);
  const read = jest.spyOn(FiscalRepository, 'salesRecoveryStatus').mockResolvedValue({ diagnostic: 'FISCAL_PAYMENT_DECLARATION_INCOMPLETE' });
  expect(await salesFiscalStatus('org', invoice)).toMatchObject({ status: 'BLOCKED', diagnostics: ['PAYMENT_REQUIRED'] });
  expect(read).toHaveBeenCalledWith('org', 'invoice', 'command');
  read.mockResolvedValue({ diagnostic: 'PREPARATION_TEMPORARILY_UNAVAILABLE' });
  expect(await salesFiscalStatus('org', invoice)).toMatchObject({ status: 'PENDING' });
});
