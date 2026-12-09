import { salesFiscalTestExecutionEnabled } from '@/lambda/domains/fiscal-compliance/core/sales-test-activation';
import { SalesFiscalExecutionService } from '@/lambda/domains/fiscal-compliance/core/sales-fiscal-execution';
import { FiscalAttemptStore } from '@/lambda/domains/fiscal-compliance/persistence/fiscal-attempt-store';

const keys = ['FISCAL_REAL_TEST_ENABLED', 'FISCAL_EXECUTION_MODE', 'SALES_FISCAL_TEST_ENABLED',
  'SALES_FISCAL_TEST_ORG_ID', 'SALES_FISCAL_APPROVAL_BUNDLE_SHA256', 'SALES_FISCAL_TEST_AVAILABLE', 'STAGE'] as const;
const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
afterEach(() => { for (const key of keys) {
  if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key];
} });

function configure() {
  process.env.FISCAL_REAL_TEST_ENABLED = '1';
  process.env.FISCAL_EXECUTION_MODE = 'REAL_TEST';
  process.env.SALES_FISCAL_TEST_ENABLED = '1';
  process.env.SALES_FISCAL_TEST_ORG_ID = 'approved-org';
  process.env.SALES_FISCAL_APPROVAL_BUNDLE_SHA256 = 'a'.repeat(64);
  process.env.STAGE = 'test';
}

test('Sales execution stays disabled unless every shared and Sales TEST gate matches', () => {
  for (const key of keys) delete process.env[key];
  expect(salesFiscalTestExecutionEnabled('approved-org')).toBe(false);
  configure();
  expect(salesFiscalTestExecutionEnabled('other-org')).toBe(false);
  expect(salesFiscalTestExecutionEnabled('approved-org')).toBe(false);
  process.env.STAGE = 'prod';
  expect(salesFiscalTestExecutionEnabled('approved-org')).toBe(false);
});

test('arbitrary evidence references or bundle digests cannot satisfy the missing approval gate', () => {
  configure();
  process.env.SALES_FISCAL_APPROVAL_BUNDLE_SHA256 = 'not-a-digest';
  expect(salesFiscalTestExecutionEnabled('approved-org')).toBe(false);
  process.env.SALES_FISCAL_APPROVAL_BUNDLE_SHA256 = 'b'.repeat(64);
  expect(salesFiscalTestExecutionEnabled('approved-org')).toBe(false);
});

test('attempt status cannot advertise activation from a loose availability flag', async () => {
  configure();
  process.env.SALES_FISCAL_TEST_AVAILABLE = '1';
  jest.spyOn(FiscalAttemptStore.prototype, 'readForStatus').mockResolvedValue(undefined);
  const result = await SalesFiscalExecutionService.readStatus('approved-org', 'invoice');
  expect(result.activationAvailable).toBe(false);
});
