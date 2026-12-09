# CDK API Nested-Stack Architecture

This document is the authoritative reference for placing Liass-OHADA AWS CDK resources. It complements the product and data rules in [`SPEC.md`](../../../SPEC.md); it does not replace the single-table, tenant-isolation, `KeyFactory`, OHADA, frontend, or validation requirements defined there and in [`AGENTS.md`](../../../AGENTS.md).

The architecture is coordinated by [`lib/stacks/api-domain-stacks.ts`](../lib/stacks/api-domain-stacks.ts). The API core declares the domain nested stacks and passes their shared dependencies. Domain endpoint constructs remain under `lib/constructs/domains/`, while Lambda business logic remains under `lambda/domains/`.

LP-2 reviewed exception: DataStack also owns the dedicated Restaurants business table. Restaurants consumes both tables through typed references and owns its execution role. No other product receives Restaurants access. The shared table remains authoritative for Platform/Accounting/Sales. See [cutover runbook](restaurants-storage-cutover.md).

## Mandatory placement rule

- Future domain-specific stateless AWS resources **MUST NOT** be added directly to the API core by default.
- Every new domain endpoint, Lambda function, API Gateway route or integration, Lambda permission, and domain-specific Log Group **MUST** be created in the appropriate domain nested stack.
- The API core **MUST** remain limited to shared, foundational, or genuinely cross-domain infrastructure. Convenience is not a valid reason to place a resource in the core.
- Existing stateful resources **MUST** remain in their current owning stacks during ordinary feature work. Nested stacks consume typed references to them.
- A new nested stack **MAY** be introduced only for a coherent new business domain that does not fit an existing stack and whose expected resource growth justifies a separate template.
- The application **MUST NOT** be fragmented into one nested stack per endpoint, implementation lot, or small feature. Stack boundaries **SHOULD** preserve stable business-domain cohesion.
- Other application templates retain the **350-resource** internal guard. Restaurants is **NORMAL below 375**, requires an explicit pressure warning and architecture review at **375–399**, and **MUST STOP at 400 or more**. These thresholds must not be silently increased; AWS service quotas are external limits, not operating targets.
- Any CDK resource change **REQUIRES** CDK synthesis followed by the repository resource-count guard.

The purpose of nesting is not necessarily to reduce the application's total number of resources. It is to keep each independently synthesized CloudFormation template safely below its per-template limit while retaining coherent ownership.

## Current composition and ownership

The following counts reflect the RESTO-1A/B local synthesis (2026-10-10); the synthesized templates and the resource-count command are the source of truth after every infrastructure change.

| Owner                                                       | Current template size | Owns                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------- | --------------------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API core                                                    |                   278 | The single shared HTTP API, shared authorizers, Cognito User Pool and related shared identity infrastructure, the currently shared Lambda execution role, shared API configuration and outputs, shared environment references, the existing DynamoDB table reference, nested-stack declarations, and genuinely shared cross-domain resources. It is not the default destination for new domain endpoints. |
| Accounting nested stack (`AccountingApiStack`)              |                    51 | Chart of accounts, journals, accounting entries and movements, general ledger, journal book, third parties, auxiliary ledger, lettering, fiscal years, accounting periods, closing, accounting reports and summaries, and future accounting-domain APIs.                                                                                                                                                  |
| Identity/Cabinet nested stack (`IdentityApiStack`)          |                    81 | Authentication-adjacent application endpoints, workspace discovery, user profiles, onboarding, cabinet dossiers, members, roles, invitations, dossier assignments, pre-tenant invitation acceptance, and future Cabinet administration APIs.                                                                                                                                                              |
| Sales nested stack (`SalesApiStack`)                        |                   161 | Thirty-seven SALES Customer, Catalog, Invoice, Payment, Receivable, Credit Note and private commercial-document Lambdas; future SALES-owned endpoints.                                                                                                                                                                                                                                                    |
| Restaurants nested stack (`RestaurantsApiStack`)            |                   153 | Thirty-eight RESTAURANTS setup/menu configuration Lambdas, JWT routes, integrations and permissions; future restaurant operational APIs. No restaurant stateful infrastructure is duplicated.                                                                                                                                                                                                             |
| Projects nested stack (`ProjectApiStack`)                   |                    12 | Projects, SYCEBNL analytical dimensions, budgets, budget lines, funding sources, donors, project reporting, and future project-domain APIs.                                                                                                                                                                                                                                                               |
| Treasury nested stack (`TreasuryApiStack`)                  |                    11 | Treasury accounts and transactions, bank statement imports and lines, reconciliation and its history, treasury summaries, and future treasury-domain APIs.                                                                                                                                                                                                                                                |
| Fiscal Compliance nested stack (`FiscalComplianceApiStack`) |                    41 | Ten local fiscal profile, connection, readiness and certification-preparation endpoints. Durable growth includes jurisdiction adapters, provider evidence and safe recovery; no provider calls or secret resources in S4B.                                                                                                                                                                                |
| Data stack                                                  |                     4 | Existing stateful data infrastructure: the shared DynamoDB table and the retained private application document bucket with its TLS-only bucket policy.                                                                                                                                                                                                                                                    |
| Root stack                                                  |                    ~1 | Top-level stack composition.                                                                                                                                                                                                                                                                                                                                                                              |

Domain nested stacks primarily contain stateless or safely replaceable resources: Lambda functions, API routes and integrations, Lambda permissions, domain Log Groups, stateless IAM policies, and event rules when replacement is safe.

## Restaurants Guest V1 headroom gate

RESTO-GUEST-INFRA-0B retains Guest infrastructure in `RestaurantsApiStack`.
The accepted GUEST-1A checkpoint synthesizes 336 resources. Reusing its two
integrations, explicitly bounding invocation permissions by API, account, default
stage and route family, and embedding the public read policy in its role reduce
that deployment template to 332 resources. The capability secret keeps its
existing construct path, name and RETAIN policy.

The frozen nine remaining routes add nine Route resources and two further staff
invocation permissions, for a synthesized projection of **343 resources**. This
is the reviewed 341–344 exception: seven resources remain below 350 and two
before the 345 pressure threshold. Reaching 340 would require widening invocation
scope, changing the explicit route contract, or optimizing unrelated resources;
none is justified by this gate. No dedicated Guest stack is required now.

The projection assumes the same two grouped handlers/integrations and existing
IAM policies. Future Guest business permissions can extend those policies but
must not add handlers, integrations, queues, indexes or other resources without
rerunning the headroom gate. Projection-only routes belong in infrastructure
tests, never in the deployment app before their implementation lot.

`HttpLambdaIntegration.completeBind` normally adds a permission per route. The
Guest-specific integration overrides only that hook; it does not use the
API-wide `scopePermissionToRoute: false` permission. Deployed permissions cover
`/public/restaurants/guest/*` on the public handler and
`/restaurants/outlets/*/service-areas/*/tables/*/qr/*` on the staff handler.
Future staff permission families are `/restaurants/outlets/*/guest-*` and
`POST /restaurants/outlets/*/waiter-calls/*/acknowledge`. IAM wildcards match
slashes, so the former covers both outlet guest activity and session guest
requests. Tests must verify those patterns against all existing and frozen
routes. Shared GET/POST families use a method wildcard in the invocation ARN;
HTTP API routes remain explicit, method-restricted, and JWT-protected for staff.
Lambda invocation permission never replaces Cognito, membership, entitlement or
per-command RBAC. No table, GSI, key, persistence access pattern or frontend changes
are part of this optimization.

## Inventory Lite management reuse

RESTO-INV-1B keeps Restaurants at **344 resources** and API core at **278**.
The existing `get-outlet` Lambda and its integration now own the five unchanged
Outlet routes plus six explicit Inventory management routes. The four other
Outlet Lambdas/integrations are removed; no new Lambda, execution role, table or
index is introduced. Restaurants therefore has 77 Lambdas, 77 integrations,
99 routes and 86 invocation permissions.

The grouped entry point selects an exact route before applying that operation's
original authorization. Inventory requires `RESTAURANTS_SETUP_MANAGE`, allowing
only OWNER/MANAGER under the existing product-role projection. All management
routes retain JWT authorization and RESTAURANTS ProductAccess enforcement.
Five exact-method Outlet invocation grants and two Inventory path-family grants
are restricted to the existing API, account and default stage. The Inventory
families are `/restaurants/outlets/*/inventory/items` and
`/restaurants/outlets/*/inventory/items/*`; unsupported methods/paths have no
registered route or handler operation. No API-wide invocation grant is used.
The retained Lambda keeps its logical identity; stateful resources do not move.

RESTO-INV-1D-A retains **344 Restaurants / 278 API core** resources. The six
logical Inventory operations now use two JWT route groups (`ANY` collection and
`ANY` member proxy, both bounded to `/inventory/items`). The dispatcher resolves
an exact method/path allowlist and rejects unsupported operations. Three exact
tracking routes (`GET`, `PUT`, `DELETE` under `/inventory/menu-items/{menuItemId}/tracking`)
reuse the same Lambda/integration with one additional bounded invocation grant.
The route count changes 99 → 98 and invocation permissions 86 → 87; Lambdas and
integrations remain 77 each. Outlet/Guest authorization and stateful resources
remain unchanged. The inventory tracking resource requires the canonical
`categoryId` (query for GET, body for writes) because MenuItem identity is
category-scoped in the existing KeyFactory.

Tracking uses existing `MAP#` stock collection keys with optimistic versions.
Removal retains a versioned tombstone, preserving stale-write detection without
deleting StockItems or history. Existing unversioned mappings read as version 1.
Automatic stock creation, link, MenuItem version check and durable command receipt
commit together (four transaction operations). Linking existing stock substitutes
a target version check; removal needs three operations. Receipts use existing
Restaurants command keys and do not depend on TTL. A MenuItem station assignment
also checks that no live direct link exists in the same configuration transaction.

Inventory CORS correction: the two authenticated `ANY` routes captured anonymous
OPTIONS before managed CORS. Five explicit method groups (`GET`, `POST`, `PATCH`,
`PUT`, `DELETE` at `/restaurants/outlets/{outletId}/inventory/{proxy+}`) replace
the previous two ANY plus three tracking routes. The exact dispatcher allowlist,
JWT authorizer, existing integration and three bounded invocation families remain.
OPTIONS has no matching business route or authenticated `$default` route and is
answered by the shared HTTP API `CorsConfiguration`, without Lambda execution.
No explicit OPTIONS resources or duplicate CORS policy are introduced. Counts stay
344 Restaurants / 278 API core, including 98 domain routes and 87 permissions.

Tracking invocation correction: Lambda invocation permissions are evaluated
against the selected Gateway route template. The logical tracking-family grant
does not match the greedy `PUT/DELETE .../inventory/{proxy+}` template. The two
existing PUT and DELETE route resources therefore use the exact
`/restaurants/outlets/{outletId}/inventory/menu-items/{menuItemId}/tracking` path.
The existing tracking-only SourceArn, integration, JWT authorizer and dispatcher
allowlist are retained without broadening any invoke permission. GET remains on
its existing protected Inventory group and is covered by the existing Outlet GET
grant. Managed anonymous CORS and all resource counts above remain unchanged.

## Exact Inventory routes and current Restaurants budget

RESTO-INV-1D-B-FIX1-INFRA3 supersedes the historical Inventory route groups and
344-resource target above. Nine exact JWT-protected Inventory business routes
are generated from `INVENTORY_BUSINESS_ROUTES`; no Inventory greedy route is
registered. The dispatcher retains exact method/path operation authorization.
One `InventoryInvoke` grant replaces the collection/member/tracking grants,
restricted dynamically to the existing API, account, region and `$default` stage
at `/restaurants/outlets/*/inventory/*`. It is a transport grant: only the nine
registered methods/paths can execute, JWT is required, and membership,
RESTAURANTS ProductAccess, scope and OWNER/MANAGER permission remain enforced.
OPTIONS has no business integration and remains anonymous shared Gateway CORS.
Legacy dispatcher keys exist only to tolerate deployment transitions, not as
registered business routes.

Counts are **346 Restaurants / 278 API core**, with **77 Lambdas, 77 integrations,
102 routes and 85 invoke permissions** (one Inventory-specific permission).
Tests verify every canonical route against the synthesized integration,
authorizer, selected template and Inventory grant, plus exact dispatcher behavior
and CORS. A route change without permission coverage must fail the invariant.

The previous 344 cap encouraged route compression that obscured invocation
semantics. Correct exact routes take priority over that historical internal
target. The resource-count script reports pressure at 375–399 and fails at 400,
including frozen Restaurants release templates; generic threshold overrides
cannot relax this Restaurants policy. Near 400, perform deliberate coherent
nested-stack decomposition review rather than widening grants, restoring greedy
routes or combining unrelated handlers solely to reduce counts. No split or
future domain boundary is selected in this lot.

## Stateful-resource safeguards

Ordinary feature work **MUST NOT** move resources whose replacement could destroy data or disconnect production integrations. Protected resources include:

- DynamoDB tables;
- Cognito User Pools and User Pool Clients;
- persistent S3 buckets;
- Route 53 hosted zones and ACM certificates;
- secrets;
- persistent queues or event stores;
- any other resource with durable production state or a stable external identity.

Future changes **MUST** preserve current logical ownership, pass existing resources into nested stacks, and avoid recreating equivalent stateful resources. A domain **MUST NOT** create a second API Gateway, User Pool, authorizer, or DynamoDB table. A new physical GSI also **REQUIRES** explicit approval and review under the DynamoDB modeling rules; it is not an endpoint-placement shortcut.

Before any proposed stateful-resource move, the implementer **MUST** inspect `cdk diff`. If a change may replace, orphan, rename, or disconnect a production resource, work **MUST STOP** and the risk must be reported with an explicit migration plan instead of proceeding.

## Cross-stack dependencies

- Shared constructs **MUST** be passed through typed constructor properties, following `ApiDomainStackProps` in `api-domain-stacks.ts`.
- Domain stacks **MUST** reuse the single shared API, existing DynamoDB table, existing authorizer and identity resources, shared Lambda environment configuration, and shared roles where the current architecture still uses them.
- Direct construct references **SHOULD** be used instead of global lookups when available.
- Circular dependencies are forbidden. One domain nested stack **SHOULD NOT** depend directly on another domain stack; both should depend on shared resources owned by the core unless a reviewed exception is necessary.
- Physical co-location in the shared DynamoDB table does not grant cross-domain ownership. A domain **MUST NOT** import another domain's repository internals, construct its persistence keys, or mutate its aggregates directly.
- When domains exchange data, use explicit APIs or versioned domain/integration events with shared contracts. **MUST NOT** duplicate infrastructure, move unrelated resources merely to eliminate a typed reference, create cross-domain DynamoDB tables, or use shared code as a backdoor for cross-domain persistence writes.
- Logical domain separation comes before physical separation. A new service, API, event bus, queue, or table **MUST NOT** be introduced solely to demonstrate domain separation.

## Replacement-safe nested-stack release preparation

CloudFormation nested change sets can report replacement for unchanged child
resources when a child template receives a parent-owned physical identifier
(such as the shared HTTP API ID or authorizer ID) through a nested-stack
parameter reference. Treat every reported replacement as real until the
resource properties and change metadata explain it. A matching logical ID or
an unchanged synthesized child template alone is not proof that replacement
is harmless.

For a release whose nested change set reports replacement risk:

1. Synthesize the normal CDK release and run the required builds, tests,
   resource-count guard and `cdk diff`. Save the currently deployed root and
   affected nested templates. Compare resource logical IDs and properties in
   the deployed and synthesized templates, and record the physical IDs of
   protected API routes, integrations, authorizers, Lambda permissions and
   stateful resources.
2. Create a fresh root change set with nested change sets included. Do not
   execute it while any replacement, deletion, or out-of-scope change remains
   unexplained. For each reported replacement inspect the full `Details`
   metadata: `Evaluation`, `ChangeSource`, `CausingEntity`, `Target` and
   `RequiresRecreation`. Trace parameter references to the parent resource
   attributes they resolve, and compare those resolved values and the child
   resource properties with the deployed versions. Dynamic evaluation or a
   CDK diff summary is not sufficient evidence by itself.
3. If the resource-level comparison proves that a replacement warning is an
   evaluation artifact caused by an unchanged cross-stack reference, prepare a
   release-only copy of the synthesized **root API template**. Pin only the
   affected nested-stack parameters to the exact current physical values read
   from CloudFormation (and verify any Lambda name or ARN against its owning
   stack). Do not edit the domain child templates, application code, or
   unrelated nested-stack parameters to suppress a warning. Keep the normal
   synthesized template as the source of truth for subsequent development.
4. Upload the release-only template under a unique, traceable key in the CDK
   bootstrap asset bucket. Create a new full nested change set from that
   template and inspect its complete root and child scope. Execute only when
   there are zero `Replacement=True` changes, no deletes or stateful-resource
   changes, and all remaining `Conditional` changes are supported by explicit
   identity and property evidence. Stop if any replacement remains ambiguous
   or any change falls outside the approved release scope.
5. Execute the root change set through CloudFormation; do not update child
   stacks or Lambdas directly. After completion, verify root and nested stack
   statuses, the protected physical-ID snapshot, route methods/paths and
   authorizers, deployed Lambda code hashes, activation/security gates, and
   existing domain configuration. Record the release-template object key and
   hash together with the change-set identity and verification results.
6. Before a later deployment, repeat this preflight. Normal CDK synthesis can
   restore the cross-stack references that were pinned in the one-time release
   template, so the replacement metadata must be evaluated again for every
   change set. Never copy old pinned values into CDK source or use them to
   bypass a genuine resource replacement.

This procedure was applied to the DEV Sales e-MECeF release following `06d516f5`:
the full nested change set was inspected after pinning only the affected root
parameters, no replacement or deletion remained, existing Sales and
Restaurants API resource identities were preserved, and the Restaurants
nested stack was not changed. The release artifact was a CloudFormation input
only; no direct Lambda update or fiscal provider activation was used.

## Adding an endpoint or domain resource

Before creating any backend endpoint, the implementer **MUST**:

1. Identify the business domain and owning nested stack.
2. Inspect `lib/stacks/api-domain-stacks.ts` and locate the existing domain endpoint construct under `lib/constructs/domains/`.
3. Add the Lambda function and API route or integration inside that nested stack.
4. Reuse the shared API, table, authorizer, role, and environment configuration through typed properties.
5. Preserve existing route, handler, and stage-aware naming conventions.
6. Run the shared build, backend build, and relevant tests in proportion to the change.
7. Run CDK synthesis.
8. Run the repository resource-count script through the existing npm script.
9. Inspect the affected synthesized nested-stack template and the API core template.
10. Verify that no domain resource was accidentally added to the API core.
11. Verify that no physical table, User Pool, API, authorizer, or GSI was introduced unintentionally.
12. Run `cdk diff` when credentials are available and inspect replacements and cross-stack changes.
13. Run `git diff --check`.

Infrastructure work is incomplete until its final report identifies the owning stack, resources added or replaced, resource count before and after for every affected template, whether any stateful resource changed, synthesis result, resource-count result, diff result when available, and whether a deployment was performed.

The current package scripts are the command source of truth. At the time of this document, the relevant backend commands are:

```bash
npm run build -w @liass-ohada/shared
npm run build -w @liass-ohada/backend
npm test -w @liass-ohada/backend
npm run aws:synth -w @liass-ohada/backend
npm run cdk:resource-count -w @liass-ohada/backend
npm run aws:diff -w @liass-ohada/backend
git diff --check
```

The guard is implemented by [`scripts/count-cdk-resources.cjs`](../scripts/count-cdk-resources.cjs). Commands **MUST** be confirmed against `packages/backend/package.json` before use because script names may evolve.

For Restaurants, report pressure at 375 and review deliberate decomposition before the 400-resource hard stop. Other domain templates retain the 350-resource guard. Audit coherent domain boundaries; do not split arbitrarily by endpoint count or resource count alone.

## New business domains

For Sales, Purchases, Invoicing, Inventory, Fixed Assets, Payroll, Tax, or another new domain:

1. Classify the capability using the Platform V2 rules in `SPEC.md`, then determine whether it belongs to Platform Core, Accounting, Identity/Cabinet, Projects, or Treasury. Genuinely cross-domain documents, notifications, audit, entitlement, or integration infrastructure belongs to Platform Core; domain-specific behavior stays with its business owner.
2. If it does not fit, estimate the number and types of CloudFormation resources and define a coherent, durable domain boundary.
3. Create one domain-oriented nested stack only when its expected growth justifies it.
4. Register it through the existing API domain-stack composition mechanism.
5. Pass shared resources through typed construct properties.
6. Add its ownership and baseline count to this document.

A new business domain **MUST NOT** be placed in the API core. Names **MUST** describe stable domains and follow existing stage-aware conventions. Avoid temporary names such as `LotC32Stack`, `NewEndpointsStack`, `MiscStack`, and `ExtraFunctionsStack`. Names such as `SalesApiNestedStack`, `PurchasesApiNestedStack`, or `FixedAssetsApiNestedStack` are acceptable only when those domains genuinely require their own stack.

Nested stacks and resources **MUST** avoid physical-name collisions. Prefer generated physical names unless the project requires an explicit stable name for migration compatibility. Keep endpoint registration grouped by domain, handler source in the existing domain organization, and CDK construct code separate from Lambda business logic.

## Required framing for future infrastructure prompts

Implementation prompts that may add or change CDK resources **MUST** include these sections:

### Architecture

- owning nested stack;
- shared API, table, authorizer, role, identity, and environment resources reused;
- stateful resources preserved.

### Constraints

- no new API Gateway;
- no new DynamoDB table;
- no new Cognito User Pool;
- no new physical GSI unless explicitly approved;
- no domain resource in the API core by default.

### Validation

- shared build;
- backend build;
- relevant tests;
- CDK synthesis;
- resource-count command;
- `cdk diff` when credentials are available;
- `git diff --check`.

### Final report

- stack modified;
- resource count before and after for affected templates;
- stateless resources added or replaced;
- stateful resources affected;
- synthesis and diff results;
- deployment performed or not performed.

Passing a TypeScript build alone does not establish deployment safety.

## RESTO-CASH-1A — Business Day and Cash Session routing

The cash foundation remains owned by `RestaurantsApiStack`. Fourteen exact
GET/POST routes reuse the existing get-outlet management Lambda and Integration.
Two new invocation permissions are restricted to the existing API/account/default
stage and `/restaurants/outlets/*/business-days*` or
`/restaurants/outlets/*/cash-sessions*`. Per-route JWT and original shared managed
CORS remain intact; no proxy/ANY/OPTIONS route or API-wide permission is added.

Local synthesis changes Restaurants **346 → 362** resources (normal, below 375):
Routes **102 → 116**, Lambda permissions **85 → 87**, Lambdas **77 → 77**,
Integrations **77 → 77**. Unit fixtures omit CDK metadata and count 361.
No resource is removed or replaced, no new Lambda/role/log group is created,
and no stateful resource moves. Data remains at 5 resources; API core at 278.
Other template counts remain Identity 103, Accounting 51, Sales 161, Projects 12,
Treasury 11, Fiscal Compliance 41, root 1.

The read-only AWS diff (`--no-change-set`) confirms the 14 Route and two Permission
additions and no stateful change. Central KeyFactory/shared-contract additions
also change bundled Lambda code assets across existing domains: the diff includes
231 Lambda code updates (77 in Restaurants), plus seven nested-template updates.
These are code asset changes with stable logical IDs, not function replacements
or new domain infrastructure. No deployment is performed by this lot.

## DEV Platform fiscal policy API extension

`bin/fiscal-policy-api.ts` owns `LiassOhadaDevFiscalPolicyApi`. This explicitly
approved additive DEV stack imports HTTP API `mk5jf2sco3`, its existing JWT
authorizer, and the existing enrollment role without changing their owners.
The two issuance-policy routes must remain excluded from PlatformFiscalityEndpoints:
adding them there would create duplicate routes and function names. Deploy this
entry point independently; do not reintroduce frozen parent Lambda ARN references.
The existing API default stage auto-deploys route additions. The imported API,
authorizer and role must outlive this stack. Any replacement of those dependencies
requires reviewing and updating these explicit DEV bindings before deployment.
Deleting this stack removes only its routes, integrations, permissions, functions
and managed log groups, never fiscal policies or other DynamoDB records.

## Continuous policy-bound DEV TEST consumption

The legacy mapping in FiscalComplianceApiStack is retired by an isolated
CloudFormation removal. `bin/bound-fiscal-stream.ts` owns the replacement in
LiassOhadaDevBoundFiscalStream. Initial creation must use
`-c boundFiscalStreamEnabled=false` and LATEST after the legacy mapping is
physically deleted. Enable the TEST gate before enabling the new mapping.
The repository context persists both DEV activation settings. Emergency suspension
sets restoFiscalTestEnabled=false and boundFiscalStreamEnabled=false; deploy each
owning stack with those explicit overrides. Never reintroduce the legacy mapping.
Replacing the new mapping or resuming a suspended checkpoint requires review of
missed/backlogged records; no historical recovery is authorized by activation.
The stream/function imports are DEV-specific and cannot route to PRODUCTION.
Rollback first disables mapping and TEST gate. Do not restore an old checkpoint
or enable a rollback mapping without a separate replay assessment.
