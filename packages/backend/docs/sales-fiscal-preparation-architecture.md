# Sales fiscal preparation architecture decision package

2026-11-30. `SALES-D04-A15-PREP-1`: PRODUCT SCOPE ACCEPTED; INDEPENDENT FORMAL APPROVALS PENDING. Architectural, security, legal and compliance recommendations remain unapproved.

Authority: [SPEC](../../../SPEC.md), [D04 baseline](sales-fiscalizable-document-v1-m2a.md), [shared V1 / D06](fiscalizable-document-v1-design.md), [DGI source register](fiscal-compliance/dgi-reference/README-COMPLIANCE.md), [scenario matrix](fiscal-compliance/compliance-matrix/dgi-sfe-20-tests-matrix.csv). Existing approval scopes remain unchanged.

## D04 recommendation

Classification ERP_DOMAIN. SALES owns commercial issuance, treatment review, source proof and immutable publication. Fiscal Compliance owns jurisdiction classification, provider projections, preparation and future execution. Platform owns verified organization/member authority. No Sales imports of Restaurants services, repositories or mapper internals. Shared jurisdiction calculations must live in Fiscal Compliance; any extraction from Restaurants requires parity tests.

Select Option A. Adopt SALES-D04-2 / LIASS-SALES-FDV1-2 exactly as D04.2–D04.8 define: proof protocol LIASS-SALES-ISSUED-SOURCE-2 version 2, mapping version 2, initial projectionRevision 1, closed source whitelist, issuance publication binding, full coordinate coverage, immutable treatment evidence, distinct owner/shared fingerprints and independent JCS oracle verification. No alternative digest protocol. Missing evidence denies eligibility. Historical protocol-1 sources stay readable and ineligible; no retrospective enrichment.

Initial producer scope: newly issued domestic XOF FV, positive ITEM lines, explicitly reviewed A/B, invoice AIB NONE/1%/5%, typed buyer and explicit payments. Credits, exports, discounts, free items, specific/stay taxes and other groups reject this path. The product subset accepted below does not narrow the shared contract. Additional positive-ITEM, discount/free-item and evidence restrictions remain technical recommendations; this scope decision does not separately approve them.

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
| Initial product coverage | Product Owner | ACCEPTED 2026-11-30, limited to the attributable decision below |
| Bounded A15 layout/budgets/atomicity | Sales persistence owner; Platform architect | PENDING; D01–D03 approval is insufficient |
| Reviewer grant/self-review/revocation | Platform authorization owner; security reviewer | PENDING |
| D15 evidence access/retention | Security, privacy and legal owners | PENDING |
| AIB adjunct versus U01 and applicability/calculation | Fiscal Compliance architect; D06 Platform Architect/Product Owner; Benin compliance owner | PENDING; blocks 08/09 |
| IFU verification and fiscal XOF/A05 authority | Benin compliance owner; applicable compliance approver | PENDING |
| Actual producer B01 artifacts | Sales owner; Fiscal Compliance architect | PENDING runtime evidence |

Next implementable milestone after scoped approvals: bounded review authority/resolver, issuance snapshot/receipt extension, then local-only shared preparation and Benin adjunct for fresh 08/09 fixtures. Review D09 legacy obligation binding before connecting a new durable Fiscal Compliance writer; reuse existing preparation revisions/commands only after payload/layout/cutover approval, never a parallel certification aggregate. No fiscal UI, provider execution, deployment, historical backfill or unrelated infrastructure.

Acceptance evidence: 08 A2/B3 with explicit 5%; 09 A2/B3 with synthetic verified buyer and explicit 1%; NONE compatibility; full proof/preimage/JCS oracle equality; HT/TTC/AIB/payment reconciliation; artifact missing/tamper/overflow denial; declared IFU denial; tenant/reviewer revocation denial; draft/review/authority races; issuance replay/ambiguous-outcome recovery; legacy invoice/credit/payment/receivable regression; focused tests and shared/backend builds. Technical results, runtime evidence, Product Owner acceptance and real DGI evidence stay separate. Local tests cannot close official scenario approval.

References consulted include repository platform/fiscal/accounting/DynamoDB skills, OHADA domain mapping and accounting proof/justification provisions, current KeyFactory and Sales/Fiscal Compliance source boundaries. This package changes no legal rule, monetary calculation or runtime contract. Only the product-scope acceptance below changes approval status.

## Formal Product Owner scope acceptance — 2026-11-30

Decision: **ACCEPTED — INITIAL PRODUCT SCOPE ONLY**, package `SALES-D04-A15-PREP-1`. Authority: the Product Owner's explicit instruction in the Codex chat, dated November 30, 2026, beginning “Record the Product Owner's formal acceptance of the initial Liass-Sales fiscalization scope in SALES-D04-A15-PREP-1.” Attribution is to that instruction and role; no personal name or independent reviewer signature is inferred.

Accepted scope: domestic XOF Sales invoices (FV); fiscal groups A/B; invoice AIB None/1%/5%; reuse shared Fiscal Compliance. Credits, exports, other fiscal groups and specialized taxes are deferred. This is a product scope decision, not evidence of DGI approval, legal applicability, architectural compatibility, runtime correctness or implementation acceptance. D04, A15, D06/U01, security, compliance, retention, A05, D09 and B01 gates retain their independent status. In particular, accepting AIB as a product requirement does not resolve U01.

## Focused approval requests, in priority order

Record each response against this package with reviewer identity, accountable role, date, exact approved scope/version, conditions and evidence reference. Silence or implementation success is not approval. These requests are prepared for review; no external message has been sent.

1. **AIB/U01 — Fiscal Compliance architect and D06 Platform Architect/Product Owner; Benin compliance owner for applicability/calculation:** approve or reject the proposed versioned Benin preparation adjunct outside closed shared V1, bound to snapshotDigest/source/revision, with no change to commercial totals or subtractive tax lines. Explicitly decide whether an AIB-bearing source remains eligible under U01. Specify accepted AIB base, rounding, payable/payment reconciliation and authoritative policy evidence. If incompatible, identify the separately versioned contract decision required. Product scope acceptance alone supplies none of these dispositions.
2. **D04 — Sales domain owner and Fiscal Compliance architect:** approve or reject SALES-D04-2 / LIASS-SALES-FDV1-2 and Option A, including exact proof/publication preimages, treatment evidence authenticity, source whitelist, coordinates, projection revision and oracle acceptance. Confirm initial technical exclusions and immutable historical-source denial; Product Owner must accept any additional product restrictions beyond the recorded subset.
3. **A15 — Sales persistence owner and Platform architect:** approve or condition the three proposed review layouts, keys, 128/4/4 KiB budgets, bounded artifact resolver, strong reads and atomic selection/issuance/receipt conditions. Review representative marshalled fixtures and complete transaction counts/bytes before writer approval. Specify allowable implementation evidence work if measurements are still missing; do not treat the existing D01–D03 layout approval as approval of these writers.
4. **Review security — Platform authorization owner and security reviewer:** approve exact grant administration and authoritative grant-version fencing, tenant/source access, self-review denial, revocation races and reference-only audit. Identify approved role/grant persistence before implementation; the review layout does not implicitly authorize a new Platform grant writer.
5. **Retention/access — security, privacy and legal owners (D15):** approve evidence readers, retention while referenced, exceptional deletion handling and audit policy for immutable review/IFU evidence. Supply applicable policy authority; no duration is inferred here.
6. **Benin compliance — compliance owner and applicable A05 approver:** approve fiscal XOF authority, A/B applicability and HT/TTC reconciliation policy; define accepted IFU verification methods, exact identity binding, validity/revocation and evidence access. Confirm permitted NO_IFU cases and keep synthetic scenario-09 verification distinct from genuine evidence.
7. **Later integration — fiscal persistence owner/Platform architect for D09, security/privacy owners for D15, Sales owner/Fiscal Compliance architect for B01:** disposition legacy obligation binding and new fiscal preparation payload/cutover before any durable shared integration; approve actual producer artifacts only after runtime evidence exists.

## First technical lot after its prerequisites

**Lot 1: SALES-owned immutable treatment review and issuance proof foundation**, local validation only. Required recorded approvals: D04; bounded A15 including layout/measurement evidence; review-grant security; D15 retention/access; and Product Owner disposition of any additional coverage restriction. If these approvals require measurements first, prepare only synthetic serialization/transaction-size evidence for their review; no writer activation is inferred.

Implement the approved bounded resolver/review authority and issuance snapshot/receipt binding, preserving commercial arithmetic, sequence/idempotency and legacy reads. Deliver protocol-2 proof/publication/projection evidence with oracle, missing/tampered artifact, tenant/reviewer, concurrency, overflow and replay tests plus shared/backend builds. No shared fiscal writer, provider mapping execution or fiscal eligibility claim is part of this lot. Local synthetic treatment fixtures do not authorize real tax applicability.

AIB/U01 may be decided in parallel with Lot 1 approval and remains a hard prerequisite to the subsequent scenario-08/09 preparation lot. That subsequent lot also requires Benin calculation/IFU/XOF authority and the applicable D09/D15 persistence disposition. B01 acceptance follows actual complete producer evidence; Product Owner runtime acceptance remains separate. The immediate next implementation action is Lot 1 only after its listed approvals, not automatic implementation from this product decision.
