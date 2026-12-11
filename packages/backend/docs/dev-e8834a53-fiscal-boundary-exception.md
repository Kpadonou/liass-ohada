# DEV release exception: Fiscal Compliance to Sales persistence

**Release:** DEV review of `e8834a53ae2dec461195d9754d0af20679fc61ac`
**Disposition:** Bounded exception for this DEV release decision only. This is not an approval of the dependency for later releases or production.

## Existing dependency

`fiscal-compliance/core/sales-v1-durable-preparation.ts` directly reads the Sales-owned invoice through `SalesInvoiceRepository.get`. In the same fiscal preparation transaction, it can add a `ConditionCheck` against the Sales receivable key produced by `KeyFactory.salesReceivableSK`, checking the receivable version and organization. This is a cross-domain persistence dependency and fails the current ownership boundary contract.

The dependency is historical: commit `85732c2b2f5cc21d2d2b07d0afebcbd414a502df` (2026-12-03, “Resume durable Sales fiscal preparation from issuance intent”) introduced both accesses, before this release's HEAD. It remains in the current source. This release does not add or broaden these accesses.

## Runtime and integrity bounds

- The durable preparation request is restricted to environment `TEST`; its synthetic mode is gated by `SALES_FISCAL_V1_DURABLE_MODE=synthetic-dev-only`. Source comments and code limit this writer to DEV and expose no Fiscal Compliance route or provider action for it.
- The recovery caller runs only when `STAGE=dev`, requires a Benin organization and an issuance policy whose environment is `TEST`, and checks that the payment snapshot version is stable before preparation. The shared Fiscal Compliance transaction persists the preparation, command/idempotency evidence, authorization check, and optional receivable-version condition together.
- The authenticated Sales issuance path supplies organization and user context. The automatic path checks organization access and the transaction condition requires an active `USER_ORG_ACCESS` record scoped to the same organization and user. The synthetic path requires `TenantAccessService.directOwnerAuthority`.
- Command replay is bound to the intent hash, TEST environment, invoice source type, and source ID. The receivable condition additionally checks organization and version.
- At this review, the deployed shared executor has `STAGE=dev`, `FISCAL_EXECUTION_MODE=REAL_TEST`, and the existing Restaurants shared TEST gate enabled, while `SALES_FISCAL_TEST_ENABLED=0`, `SALES_FISCAL_V1_REAL_READ_ENABLED=0`, and no `SALES_FISCAL_AUTO_EXECUTION_ENABLED` value. Thus Sales real TEST execution remains disabled. This exception does not alter Restaurants fiscalization or its safeguards.

These checks bound the reviewed DEV exposure; they do not make direct Sales persistence access an approved integration boundary.

## Architecture test and remediation

`test/unit/fiscal-compliance/fiscal-boundaries.test.ts` remains unchanged and failing. The test “Fiscal owns its keys and may consume only the explicit SALES boundary” rejects the `SalesInvoiceRepository` import and `KeyFactory.salesReceivableSK` use. The focused run reported one failed test and two passed tests in this suite. The failure is recorded as a failure, not waived or reported as passing.

Follow-up work must replace these direct persistence dependencies with an explicit Sales-owned boundary that provides the required immutable invoice facts and receivable version assertion while preserving tenant authorization, transactional consistency, idempotency, and TEST/PRODUCTION isolation. No such owner-controlled boundary is introduced by this release.

## Change-set scope of this exception

This exception applies only to the reviewed, unexecuted DEV change set for the cited commit. The pinned release root template is an ephemeral CloudFormation input; it does not change CDK source or the normal synthesized templates. Any later release must repeat the boundary and change-set review, and this record does not authorize deployment or change-set execution.
