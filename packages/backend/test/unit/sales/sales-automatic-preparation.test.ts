import { OrganizationRepository } from "@/lambda/shared/repositories/organization-repository";
import { FiscalRepository } from "@/lambda/domains/fiscal-compliance/core/fiscal-repository";
import { mockClient } from 'aws-sdk-client-mock';
import { DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import { SalesAutomaticPreparation } from '@/lambda/domains/sales/references/sales-automatic-preparation';
import * as projection from '@/lambda/domains/sales/references/sales-invoice-v1-projection';
import { OrganizationFiscalRepository } from '@/lambda/shared/repositories/organization-fiscal-repository';
import { SalesPaymentRepository } from '@/lambda/domains/sales/invoices/sales-payment-repository';
import { SalesV1DurablePreparation } from '@/lambda/domains/fiscal-compliance/core/sales-v1-durable-preparation';
import { calculationBinding } from '@/lambda/domains/sales/authority/commercial-policy';
import type { SalesIssuedInvoice } from '@liass-ohada/shared/sales';
const db = mockClient(DynamoDBClient);
const invoice = { id: 'invoice', status: 'ISSUED', currency: 'XOF', calculationBinding: calculationBinding('XOF'),
  treatmentReviewReference: 'review', customerSnapshot: { name: 'Synthetic buyer', fiscalIdentity: { kind: 'NO_IFU', explicitlyDeclared: true } }, fiscalOperatorSnapshot: { id: 'issuer', name: 'Synthetic issuer' }, fiscalPreparationIntent: { automatic: true, commandId: '11111111-1111-4111-8111-111111111111', requestedBy: 'issuer' } } as unknown as SalesIssuedInvoice;
beforeEach(() => {
  jest.restoreAllMocks();
  jest.spyOn(OrganizationRepository, "getOrganization").mockResolvedValue({ country: "BJ" } as never);
  db.reset(); process.env.STAGE = 'dev'; db.on(PutItemCommand).resolves({});
  jest.spyOn(FiscalRepository, 'getSalesV1Certification').mockResolvedValue(undefined);
  jest.spyOn(projection, 'projectSalesInvoiceV1').mockResolvedValue({ document: { totals: { totalMinor: '1180' } }, evidence: { classifications: [{ sourceLineId: 'line', declaredGroup: 'B', ruleReference: 'rule', ruleVersion: '1', ruleDigest: 'digest' }] } } as never);
  jest.spyOn(OrganizationFiscalRepository, 'readIssuancePolicy').mockResolvedValue({ environment: 'TEST', connectionId: 'connection' } as never);
  jest.spyOn(SalesPaymentRepository, 'getReceivable').mockResolvedValue({ version: 1 } as never);
});
afterEach(() => { delete process.env.STAGE; });
test('unpaid source retains a recoverable diagnostic and never fabricates CREDIT', async () => {
  jest.spyOn(SalesPaymentRepository, 'list').mockResolvedValue({ items: [] });
  const create = jest.spyOn(SalesV1DurablePreparation, 'create');
  await SalesAutomaticPreparation.resume('org', invoice);
  expect(create).not.toHaveBeenCalled();
  expect(unmarshall(db.commandCalls(PutItemCommand)[0].args[0].input.Item!)).toMatchObject({ status: 'PENDING', diagnostic: 'FISCAL_PAYMENT_DECLARATION_INCOMPLETE' });
});
test('maps real payment amounts and issuer identity and retries interrupted preparation', async () => {
  jest.spyOn(SalesPaymentRepository, 'list').mockResolvedValue({ items: [{ currency: 'XOF', amount: '1180', method: 'CARD' }] } as never);
  const create = jest.spyOn(SalesV1DurablePreparation, 'create').mockRejectedValueOnce(Error('interrupted')).mockResolvedValueOnce({} as never);
  await SalesAutomaticPreparation.resume('org', invoice);
  await SalesAutomaticPreparation.resume('org', invoice);
  expect(create.mock.calls[0][0]).toEqual(create.mock.calls[1][0]);
  expect(create.mock.calls[1][0]).toMatchObject({ userId: 'issuer', preparation: { paymentDeclaration: [{ method: 'CARTEBANCAIRE', amountMinor: '1180' }] } });
  expect(unmarshall(db.commandCalls(PutItemCommand)[1].args[0].input.Item!)).toMatchObject({ status: 'PREPARED' });
});

test('uses only explicit immutable buyer declaration and actual issuer attribution', async () => {
  jest.spyOn(SalesPaymentRepository, 'list').mockResolvedValue({ items: [{ currency: 'XOF', amount: '1180', method: 'CARD' }] } as never);
  const create = jest.spyOn(SalesV1DurablePreparation, 'create').mockResolvedValue({} as never);
  await SalesAutomaticPreparation.resume('org', invoice);
  expect(create.mock.calls[0][0].preparation).toMatchObject({ buyerIdentity: { kind: 'NO_IFU' }, operator: { id: 'issuer', name: 'Synthetic issuer' } });
  await SalesAutomaticPreparation.resume('org', { ...invoice, customerSnapshot: { name: 'Synthetic buyer', taxIdentifier: 'DECLARED-ONLY' } });
  expect(create).toHaveBeenCalledTimes(1);
});

test('maps a customer-declared IFU without manufacturing verification', async () => {
 jest.spyOn(SalesPaymentRepository, 'list').mockResolvedValue({ items: [{ currency: 'XOF', amount: '1180', method: 'CARD' }] } as never);
 const create = jest.spyOn(SalesV1DurablePreparation, 'create').mockResolvedValue({} as never);
 await SalesAutomaticPreparation.resume('org', { ...invoice, customerSnapshot: { name: 'Synthetic buyer', taxIdentifier: '0012345678901' } });
 expect(create.mock.calls[0][0].preparation.buyerIdentity).toEqual({ kind: 'BJ_IFU', ifu: '0012345678901' });
});
test('does not apply Benin preparation to another organization country', async () => {
 jest.spyOn(OrganizationRepository, 'getOrganization').mockResolvedValue({ country: 'TG' } as never);
 const create = jest.spyOn(SalesV1DurablePreparation, 'create');
 await SalesAutomaticPreparation.resume('org', invoice);
 expect(create).not.toHaveBeenCalled();
});
