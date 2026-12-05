# Sales Invoice Composer V2

ERP_DOMAIN, owner Sales. Fiscal Compliance retains fiscal preparation/execution; no provider or infrastructure change.

## First vertical slice

1. Extend existing POST/PATCH invoice commands with bounded complete draft lines, proposed issue date and command identity. Save the entire aggregate once using existing conditional single-item writes. No empty draft on navigation, no multi-request partial save. Stable create identity resolves ambiguous retries; versioned updates reject concurrent edits. Issuance stays explicit and unchanged.
2. Add optional catalog reference selling price: decimal amount, explicit currency and EXCLUSIVE tax basis only. Existing records remain valid; incompatible defaults require explicit price entry, never conversion.
3. Add a typed Reactive Forms editor on /sales/invoices/new and /sales/invoices/:invoiceId/edit. Existing detail/issued routes remain. Reuse customer dialog, searchable selector, headers/cards/buttons/skeletons, exact-money formatter, approved-rate mapper and secure issue dialog.
4. Focused contract/service/repository/editor tests, shared/backend/frontend builds, local browser checks where authentication permits. No deployment, remote data mutation or provider calls.

## Reuse and presentation preflight

MANAGEMENT_EDITOR: a Sales operator composes, saves and explicitly issues one invoice. Accounting journals/create-journal-dialog and Sales detail are canonical header/form references. One work surface; customer/date/currency, inline semantic line sections and totals; primary issue action and secondary save in surface footer. No collection card grid, settings or row overflow needed (one remove action per line). Customer creation is the existing focused dialog; invoice editing stays on the page. Navigation remains Sales.

Reuse LiassPageHeader, Card, Button, Skeleton, SearchableSelect; Material outlined inputs/select/date picker and confirmation dialog; central styles.css/material-theme.scss; Sales exact-money display and active FR/EN language. Lines stack on mobile and use responsive grids on larger screens. No custom palette/density/theme overrides. DOMAIN-LOCAL editor composes existing primitives; no new shared UI abstraction. Planned browser checks: 1440/900/390, validation/errors/loading, keyboard and long descriptions. PO acceptance separate.

## Boundaries and persistence

Verified tenant and SALES_WRITE/product admission remain in existing handlers. Reads use existing paginated catalog/customer queries and authoritative invoice Get; no Scan, index or new key. Existing KeyFactory ORG partition / SALES_INVOICE and SALES_ITEM sort keys unchanged. Catalog snapshots resolve within Sales, no cross-domain repository imports. Frontend preview is provisional; backend calculator and secure issuance remain authoritative. Money uses decimal strings/BigInt. Save checks DRAFT and expectedVersion, persists header/lines/totals atomically; command metadata and proposed date remain optional for old records. Latest save identity resolves retries; a later different save invalidates old-version retries. Immutable issuance, numbering, authority, evidence and audit remain existing mechanisms. No accounting posting, payment, fiscal activation or new legal rule.

Missing approved rules block classified lines with configuration guidance; classification never silently cleared. Explicit unclassified lines remain commercial-only. Supported groups stay A/B; no assumed rates. Reference basis is HT/EXCLUSIVE only; TTC defaults are rejected rather than guessed. Existing DGI source register/matrix remains authoritative; this change makes no DGI approval claim or scenario coverage extension.
