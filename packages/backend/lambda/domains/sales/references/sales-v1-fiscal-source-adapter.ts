import { SalesFiscalizableDocumentProducer } from "./sales-fiscalizable-document-producer";

/** Sales-owned read boundary for shared Fiscal Compliance preparation.
 * Caller supplies only verified tenant/source coordinates; never a fiscal payload.
 */
export class SalesV1FiscalSourceAdapter {
  static projectIssuedInvoice(input: {
    orgId: string;
    invoiceId: string;
    issuanceCommandId: string;
  }) {
    return SalesFiscalizableDocumentProducer.projectInvoice(input);
  }
}
