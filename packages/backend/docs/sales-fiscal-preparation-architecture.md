# Sales fiscal preparation architecture decision package

2026-11-30. `SALES-D04-A15-PREP-1`: RECOMMENDED; FORMAL APPROVALS PENDING. This documentation task supplies no architect, security, legal or Product Owner signature.

Authority: [SPEC](../../../SPEC.md), [D04 baseline](sales-fiscalizable-document-v1-m2a.md), [shared V1 / D06](fiscalizable-document-v1-design.md), [DGI source register](fiscal-compliance/dgi-reference/README-COMPLIANCE.md), [scenario matrix](fiscal-compliance/compliance-matrix/dgi-sfe-20-tests-matrix.csv). Existing approval scopes remain unchanged.

## D04 recommendation

Classification ERP_DOMAIN. SALES owns commercial issuance, treatment review, source proof and immutable publication. Fiscal Compliance owns jurisdiction classification, provider projections, preparation and future execution. Platform owns verified organization/member authority. No Sales imports of Restaurants services, repositories or mapper internals. Shared jurisdiction calculations must live in Fiscal Compliance; any extraction from Restaurants requires parity tests.

Select Option A. Adopt SALES-D04-2 / LIASS-SALES-FDV1-2 exactly as D04.2–D04.8 define: proof protocol LIASS-SALES-ISSUED-SOURCE-2 version 2, mapping version 2, initial projectionRevision 1, closed source whitelist, issuance publication binding, full coordinate coverage, immutable treatment evidence, distinct owner/shared fingerprints and independent JCS oracle verification. No alternative digest protocol. Missing evidence denies eligibility. Historical protocol-1 sources stay readable and ineligible; no retrospective enrichment.

Initial producer scope: newly issued domestic XOF FV, positive ITEM lines, explicitly reviewed A/B, invoice AIB NONE/1%/5%, typed buyer and explicit payments. Credits, exports, discounts, free items, specific/stay taxes and other groups reject this path. This restriction requires Product Owner acceptance and does not narrow the shared contract.

## Smallest bounded A15 extension

Use the existing shared table, KeyFactory.orgKey tenant partition and invoice/sequence/command keys. No new AWS resource, index, S3 offload or Scan. The following new SK shapes are proposals requiring KeyFactory review, not current approved helpers.

| Item | Proposed SK | Contents / maximum marshalled size |
| --- | --- | --- |
| Review revision | SALES_FISCAL_REVIEW#REV#{revisionId} | entityType SALES_FISCAL_REVIEW_REVISION; immutable exact draft binding and D04 rule/evidence/approval artifact bundle; 128 KiB |
| Review selection | SALES_FISCAL_REVIEW#INVOICE#{invoiceId} | entityType SALES_FISCAL_REVIEW_SELECTION; version, ACTIVE/DISABLED, revisionId, draftVersion, digest, actor/time; 4 KiB |
| Selection history | SALES_FISCAL_REVIEW#INVOICE#{invoiceId}#SELECTION#{V16} | entityType SALES_FISCAL_REVIEW_SELECTION_HISTORY; immutable previous/new versions, revision/status and actor/time; 4 KiB |

All items include verified orgId. Revision IDs are server-generated UUIDv4. Selection versions are positive safe integers, V16 padded decimal; overflow rejects. Revision/history creates condition key absence. Corrections create new revisions. No TTL or ordinary deletion while referenced; D15 privacy/legal review must define evidence retention and exceptional deletion handling without inventing a statutory duration.

Access patterns: strong direct Get of selection and exact revision; strong issued invoice and receipt reads; optional bounded paginated Query of a known invoice's selection-history prefix. No discovery/index. Bundle at most 100 line entries and exact distinct referenced artifact bytes, each <=64 KiB, under the aggregate 128 KiB cap. No recursive artifact graph. Oversize rejects without splitting or automatic offload.

The SALES-owned versioned resolver takes org/revision/reference/version/digest, verifies exact canonical bytes and applicability to the unchanged draft, and returns evidence through an internal boundary. No mutable URL, latest pointer, customer/catalog hydration or client hash establishes authority. Missing/unavailable/tampered/cross-tenant evidence denies eligibility.

Review selection changes atomically check draft version, condition selection version and append history. Issuance copies lineTreatmentSnapshot/digest into the existing invoice and binds digest/review reference in the existing receipt. Its existing transaction additionally checks the exact ACTIVE review selection version/digest alongside invoice version, sequence and D01–D03 authority checks. Invalidation races fail issuance. Address each physical item only once per transaction. Replay resolves the original receipt/snapshot before current authority, including ambiguous outcomes; changed intent conflicts. Commercial amounts, payments, receivables and Accounting writes remain governed by their existing owners.

Before approving writers, measure actual marshalled invoice, receipt, review and fiscal revision fixtures independently against existing 350 KiB guards and D04 authority/envelope budgets. Measure full transaction count/bytes against current AWS limits; only one review-selection check is added to issuance. No capacity or throughput PASS is claimed. Existing hot sequence contention remains. Fiscal eligibility may reject a commercially valid invoice; ordinary commercial issuance must remain compatible and never claim unsupported fiscal readiness.

## Review authority and customer IFU

Recommend an explicit tenant-scoped fiscal-treatment reviewer grant administered through Platform authorization, with attributable grant/revoke audit. SALES validates the actual reviewer identity and conditions the grant version when publishing a review. SALES_WRITE, OWNER membership and approval booleans alone are insufficient. Initially deny self-review; any exception needs explicit Product Owner/security disposition. Revocation blocks new eligibility while retaining historical review evidence. Missing grant/revocation semantics blocks implementation of this review path.

Typed buyer states: NO_IFU, DECLARED_BJ_IFU, VERIFIED_BJ_IFU. Declaration records identifier/name and provenance. Format validation, customer taxIdentifier, seller verification or free-text evidence never promotes declaration to verification. Verified state requires exact tenant/customer/IFU/name binding, accepted verification method, immutable evidence reference/bytes/hash, verifier/time and approved validity/revocation policy. Fiscal Compliance owns Benin verification policy; Sales freezes accepted facts at issuance. No new DGI lookup is implied. Keep identity evidence private and out of logs.

Scenario 08 can use explicit NO_IFU where applicable. Scenario 09 local positive fixtures require a trusted synthetic verification authority with IFU/name, clearly labeled synthetic. Real verified preparation remains blocked without genuine accepted evidence. Commercial declaration remains allowed but cannot satisfy verified fiscal eligibility. Accepted evidence methods and expiry/revocation handling require compliance approval.

## AIB / D06 U01 and TTC

D06 explicitly excludes withholding. Existing provider support for AIB does not establish shared V1 eligibility. Recommend a versioned Benin preparation adjunct owned by Fiscal Compliance, bound to shared snapshotDigest, immutable source and preparation revision. It records explicit NONE/1%/5%, applicability evidence, approved calculation-policy identity, payments and expected AIB/payable totals. It adds no subtractive commercial tax lines or fields to closed V1 and changes no Sales totals or receivable facts.

This recommendation is conditional: Fiscal Compliance architect and D06 approver must explicitly decide whether the adjunct is outside U01's document exclusion. Until approved, scenarios 08/09 remain blocked. If rejected, supporting them requires a separately reviewed versioned shared-contract extension; do not weaken existing validators or label AIB compatible by interpretation alone.

Sales frozen HT/net, commercial tax and TTC remain authoritative. Explicit A/B applicability must reconcile with those amounts; rates never classify. Provider item price is TTC rather than Sales HT unitPrice. Use exact decimal/rational arithmetic and shared jurisdiction rounding; require representable TTC unit price × quantity and reconstructed provider net/tax to reconcile with every frozen line/header. Reject rounding divergence without balancing lines or source changes. Calculate AIB separately against its approved evidenced base; payment sum must equal the policy's payable total, never mutable collections. Historical DGI examples/existing formulas do not prove legal applicability.

## Accountable decisions and implementation gate

No named reviewer is established by evidence consulted. Roles below must be nominated; none is a fabricated signature.

| Decision | Required accountable reviewers | Approval |
| --- | --- | --- |
| D04 proof/mapping and Option A | Sales domain owner; Fiscal Compliance architect | PENDING |
| Initial coverage | Product Owner | PENDING |
| Bounded A15 layout/budgets/atomicity | Sales persistence owner; Platform architect | PENDING; D01–D03 approval is insufficient |
| Reviewer grant/self-review/revocation | Platform authorization owner; security reviewer | PENDING |
| D15 evidence access/retention | Security, privacy and legal owners | PENDING |
| AIB adjunct versus U01 and applicability/calculation | Fiscal Compliance architect; D06 Platform Architect/Product Owner; Benin compliance owner | PENDING; blocks 08/09 |
| IFU verification and fiscal XOF/A05 authority | Benin compliance owner; applicable compliance approver | PENDING |
| Actual producer B01 artifacts | Sales owner; Fiscal Compliance architect | PENDING runtime evidence |

Next implementable milestone after scoped approvals: bounded review authority/resolver, issuance snapshot/receipt extension, then local-only shared preparation and Benin adjunct for fresh 08/09 fixtures. Review D09 legacy obligation binding before connecting a new durable Fiscal Compliance writer; reuse existing preparation revisions/commands only after payload/layout/cutover approval, never a parallel certification aggregate. No fiscal UI, provider execution, deployment, historical backfill or unrelated infrastructure.

Acceptance evidence: 08 A2/B3 with explicit 5%; 09 A2/B3 with synthetic verified buyer and explicit 1%; NONE compatibility; full proof/preimage/JCS oracle equality; HT/TTC/AIB/payment reconciliation; artifact missing/tamper/overflow denial; declared IFU denial; tenant/reviewer revocation denial; draft/review/authority races; issuance replay/ambiguous-outcome recovery; legacy invoice/credit/payment/receivable regression; focused tests and shared/backend builds. Technical results, runtime evidence, Product Owner acceptance and real DGI evidence stay separate. Local tests cannot close official scenario approval.

References consulted include repository platform/fiscal/accounting/DynamoDB skills, OHADA domain mapping and accounting proof/justification provisions, current KeyFactory and Sales/Fiscal Compliance source boundaries. This package changes no legal rule, monetary calculation, runtime contract or approved status.
