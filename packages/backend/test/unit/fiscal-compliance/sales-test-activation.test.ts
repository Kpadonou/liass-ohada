import { salesFiscalTestExecutionEnabled } from '@/lambda/domains/fiscal-compliance/core/sales-test-activation';

const keys = ['FISCAL_REAL_TEST_ENABLED', 'FISCAL_EXECUTION_MODE', 'SALES_FISCAL_TEST_ENABLED',
  'SALES_FISCAL_TEST_ORG_ID', 'SALES_FISCAL_A05_APPROVAL_REFERENCE',
  'SALES_FISCAL_B01_ACCEPTANCE_REFERENCE', 'SALES_FISCAL_D09_APPROVAL_REFERENCE',
  'SALES_FISCAL_A15_APPROVAL_REFERENCE', 'SALES_FISCAL_D15_APPROVAL_REFERENCE', 'STAGE'] as const;
const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
afterEach(() => { for (const key of keys) {
  if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key];
} });

function configure() {
  process.env.FISCAL_REAL_TEST_ENABLED = '1';
  process.env.FISCAL_EXECUTION_MODE = 'REAL_TEST';
  process.env.SALES_FISCAL_TEST_ENABLED = '1';
  process.env.SALES_FISCAL_TEST_ORG_ID = 'approved-org';
  process.env.SALES_FISCAL_A05_APPROVAL_REFERENCE = 'A05-approved-record';
  process.env.SALES_FISCAL_B01_ACCEPTANCE_REFERENCE = 'B01-test-acceptance';
  process.env.SALES_FISCAL_D09_APPROVAL_REFERENCE = 'D09-cutover-acceptance';
  process.env.SALES_FISCAL_A15_APPROVAL_REFERENCE = 'A15-runtime-approval';
  process.env.SALES_FISCAL_D15_APPROVAL_REFERENCE = 'D15-runtime-approval';
  process.env.STAGE = 'test';
}

test('Sales execution stays disabled unless every shared and Sales TEST gate matches', () => {
  for (const key of keys) delete process.env[key];
  expect(salesFiscalTestExecutionEnabled('approved-org')).toBe(false);
  configure();
  expect(salesFiscalTestExecutionEnabled('other-org')).toBe(false);
  expect(salesFiscalTestExecutionEnabled('approved-org')).toBe(true);
  process.env.STAGE = 'prod';
  expect(salesFiscalTestExecutionEnabled('approved-org')).toBe(false);
});

test('A05/B01 references must be bounded nonempty references', () => {
  configure();
  process.env.SALES_FISCAL_A05_APPROVAL_REFERENCE = '  ';
  expect(salesFiscalTestExecutionEnabled('approved-org')).toBe(false);
  process.env.SALES_FISCAL_A05_APPROVAL_REFERENCE = 'A05\nforged';
  expect(salesFiscalTestExecutionEnabled('approved-org')).toBe(false);
  process.env.SALES_FISCAL_A05_APPROVAL_REFERENCE = 'a'.repeat(201);
  expect(salesFiscalTestExecutionEnabled('approved-org')).toBe(false);
});
