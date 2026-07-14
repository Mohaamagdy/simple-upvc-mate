# uPVC Workshop Hub — Project Handoff & Status

> Context file for continuing work in a new chat. Last updated: 2026-07-14.
> Phases 0–3 are COMPLETE. The build-out is done; what remains is real data,
> the remaining user accounts, and publishing.
>
> NOTE: Claude now has a Supabase MCP connector — it can run migrations and
> query the DB directly (`Supabase:apply_migration`, `Supabase:execute_sql`,
> project id `olbqfadgnjpbywepzapc`). The old "user pastes SQL by hand" rule
> is obsolete.

## The business & purpose

Three partners own a uPVC workshop in Egypt. Amir (3rd partner) manages and
holds ALL money: cash, his Vodafone wallet, and bank accounts — the other two
partners (incl. Mohamed Magdy, the user) have ZERO visibility. This app fixes
that by documenting the business cycle. A junior accountant will be hired to
operate it (data entry same-day for every money movement).

**Philosophy: "highest efficiency with the simplest methods".** The app
documents, it does not replace tools. Quotations stay in Excel — only the
final quotation file + drawings are attached to an order with a few fields
(item count, total area m², total amount).

## Working agreement with Claude

- Claude writes code LOCALLY on `D:\upvc-workshop-hub` and pushes to GitHub;
  Lovable ingests from GitHub. NEVER use the Lovable AI agent (send_message)
  for code — it costs credits. MCP read-only calls are fine.
- Never rewrite published git history (see AGENTS.md). Normal commits only.
- Discuss/plan together before big changes; commit as we go; push on request.
- User runs SQL by pasting into the Supabase dashboard SQL editor
  (SUPERSEDED: Claude has a Supabase MCP connector and applies migrations
  itself — still commit the .sql file to `supabase/migrations/` so the schema
  history stays in the repo).

## Infrastructure map (critical — was a source of bugs)

| Thing | Value |
|---|---|
| Local repo | `D:\upvc-workshop-hub` |
| **Correct GitHub remote (origin)** | `https://github.com/Mohaamagdy/simple-upvc-mate.git` |
| Old/wrong repo (remote `old-hub`, do not push) | `github.com/Mohaamagdy/upvc-workshop-hub` |
| Lovable project | "uPVC Workshop Hub", id `dac961c3-4581-4d43-8ba9-c4a9ee6c5c20` |
| Lovable workspace | `wEBrb3sMChFUYj53awUK` (plan ktlo_2, low credits — enable_database returns 402) |
| Published site | `simple-upvc-mate.lovable.app` |
| Supabase (user's own external account, NOT Lovable-managed) | `https://olbqfadgnjpbywepzapc.supabase.co` |
| Supabase anon key | committed in `src/lib/supabase.ts` and `.env` (public-safe, RLS protects) |
| SQL editor | `supabase.com/dashboard/project/olbqfadgnjpbywepzapc/sql/new` |
| First user | mohaamohmed@gmail.com = Mohamed Magdy, role `partner` (profile row created) |

## Build system gotchas (hard-won lessons)

1. **The project builds with BUN, not npm.** `bun.lock` + `bunfig.toml` are
   authoritative. If package.json changes, regenerate the lock with
   `bun install --lockfile-only` (bun installed globally on user machine via npm).
2. **bunfig.toml has `minimumReleaseAge = 86400`** — refuses npm packages
   published <24h ago. Check version age before adding deps
   (`npm view <pkg> time`). supabase-js is pinned `^2.110.2` for this reason.
3. **NEVER commit package-lock.json** (now gitignored) — a Windows lockfile
   broke Lovable's Linux build.
4. **User's antivirus quarantines any npm package named `lovable*`** —
   local `npm run build` / dev server is blocked by missing
   `@lovable.dev/vite-tanstack-config`. Workaround that worked once: manual
   tarball extract via curl+tar, but npm re-deletes it on next install.
5. **Full Linux build verification works in Claude's sandbox**: zip repo on
   user machine (exclude node_modules/.git), `copy_file_user_to_claude`,
   unzip, `npm i -g bun`, `bun install`, `bun run build`. This exactly
   reproduces Lovable's pipeline and caught the real errors.

## Architecture (after Phase 0)

- **Stack**: TanStack Start (React, SSR on Cloudflare via nitro), Tailwind v4,
  shadcn/ui, Arabic-first RTL with AR/EN toggle, sonner toasts.
- **Data**: user's Supabase (Postgres + Auth + Storage).
  - `src/lib/supabase.ts` — our client (URL/key + `isSupabaseConfigured`).
  - `src/lib/store.ts` — in-memory state + `useStore` (useSyncExternalStore).
    No localStorage persistence anymore except UI language.
  - `src/lib/db.ts` — THE data layer: `refreshAll()` loads all tables in
    parallel and maps snake_case→camelCase; ~30 typed mutation functions
    (add/update/delete per entity) that write to Supabase then `refreshAll()`.
    `paid` on orders/purchases is COMPUTED from payments tables (never stored).
    Attachments upload to Storage bucket `attachments`; open/download via
    `getAttachmentUrl()` signed URLs (1h).
  - `src/lib/auth.tsx` — AuthProvider + AuthGate + Arabic login page.
    Gate is dormant if `isSupabaseConfigured` is false. On login →
    `refreshAll()`. Profile (name+role) fetched from `profiles`.
  - `src/integrations/supabase/*` — Lovable's auto-generated duplicate client,
    types.ts (generated from OUR schema — useful!), auth middleware.
    Currently unused by our code; harmless. Cleanup candidate.
- **Roles**: `partner` (full, can delete) / `accountant` (add/edit, NO delete —
  enforced by RLS, not just UI). Delete for accountants fails at DB level.
- **Audit**: order_status_history.changed_by, order_attachments.uploaded_by.
- **Payroll**: unique(employee_id, month) — no double salary.

## Database schema (migrations in `supabase/migrations/`)

- `0001_phase0_init.sql` — 15 tables: profiles, customers, suppliers, orders
  (+items jsonb, status check), order_status_history, order_attachments,
  payments, inventory_items, purchases, purchase_items, supplier_payments,
  expenses, employees, payroll_entries, company_settings (single row),
  categories. RLS on all; storage bucket `attachments` + policies. RUN ✔
- `0002_grants.sql` — grants for `authenticated` role (new Supabase projects
  have no default privileges); `anon` gets nothing. RUN ✔
- `0003_seed_categories.sql` — default expense/inventory categories. RUN ✔
  (verified 2026-07-14: 8 expense + 5 inventory rows present).
- `0004_phase1_accounts.sql` — RUN ✔ (verified 2026-07-14: `accounts` resolves,
  `anon` correctly denied). Phase 1 treasury: `accounts`,
  `account_transfers`, `capital_movements`; adds nullable `account_id` to
  payments / supplier_payments / expenses / payroll_entries; RLS + grants +
  indexes; seeds 3 accounts (Cash–Amir, Vodafone wallet–Amir, Bank #1).
- `0005_phase2_cogs.sql` — RUN ✔ (applied via Supabase MCP). Phase 2:
  `orders.material_budget` (expected material cost), `order_materials`
  (materials ISSUED to a job = the real COGS, with a unit-cost snapshot),
  `purchase_attachments` (the breakdown Excel/PDF). RLS + grants + indexes.
- `0006_phase3_production.sql` — RUN ✔ (applied via Supabase MCP). Phase 3:
  `stocktakes` + `stocktake_lines` (counted vs system qty, with unit cost),
  `production_logs` (m² and pieces actually made per job).
- `0007_users_and_roles.sql` — RUN ✔ (applied via Supabase MCP). `profiles.email`
  (backfilled from auth.users) + policies letting PARTNERS update/delete any
  profile (the accountant can still only touch their own row).
- `0008_production_timestamps.sql` — RUN ✔ (applied via Supabase MCP). Adds
  `orders.production_started_at/_ended_at/installation_started_at/installed_at`
  (+ `_by` columns) and **DROPS `production_logs`** — production is stamped by
  button press now, not typed. (Table was empty; nothing lost.)
- `0009_technician_role.sql` — RUN ✔ (applied via Supabase MCP). THE TECHNICIAN
  ROLE. See the section below — read it before touching RLS again.
- `0010_employee_active.sql` — RUN ✔. `employees.active`. An employee with
  payroll history CANNOT be deleted (FK from payroll_entries, correctly), so
  leavers are deactivated instead: they drop out of the payroll dropdown while
  every salary they were paid stays on record. `db.deleteEmployee` translates
  the Postgres FK error (23503) into `EMPLOYEE_HAS_PAYROLL`, which the UI shows
  as real advice rather than a database error.

## Edge functions

- `admin-users` (supabase/functions/admin-users/index.ts) — DEPLOYED ✔,
  `verify_jwt: true`. Creating a login needs the service-role key, which must
  never reach the browser, so it lives here. It re-checks that the caller's
  profile role is `partner` before creating/deleting anyone (an accountant with
  a valid token gets 403). If the profile insert fails it deletes the orphan
  login. Called from `db.createUser()` / `db.deleteUser()` via
  `supabase.functions.invoke`.

## Phase 0 — DONE ✔ (working on Lovable preview, 2026-07-14)

Login gate live; all 9 screens read/write the shared DB; files in cloud
storage (10MB/file); payments are records; sign-out + user name in header;
old browser test data intentionally abandoned (was test data only).
Also fixed on the way: infinite re-render crash on /orders (unstable
`useStore` selector using `.filter` — pattern to avoid; select stable array,
derive with useMemo).

## Phase 1 — Money visibility (shipped 2026-07-14, commit 4b6fcee)

- `supabase/migrations/0004_phase1_accounts.sql` — schema (see above).
- `src/lib/treasury.ts` — PURE maths: `buildLedger()` merges payments,
  supplier payments, expenses, paid salaries, transfers (+fees) and partner
  capital into one ledger; `accountBalances()`, `totalPosition()`, `flow()`,
  `unassigned()`. Reuse these in Phase 2 reports — don't recompute money
  anywhere else.
- `src/components/AccountSelect.tsx` — shared "which pot?" picker.
- `src/routes/treasury.tsx` — new screen: total position + month in/out/net,
  per-account balance cards (add/edit accounts), unified ledger with account
  filter, transfer dialog, partner capital-in / drawings dialog, and a
  bulk "assign unassigned movements to account X" fixer.
- Every money form now asks for the account: order payment (received into),
  purchase payment + expense + salary (paid from). Salary is only a cash
  movement once `paid_at` is set — unpaid rows show a "not paid yet" button.
- Dashboard gained a "total cash position" card; nav gained Treasury.
- Rule enforced in UI: if any account exists, a money movement cannot be saved
  without one.

## Phase 2 — Honest numbers (shipped 2026-07-14)

The two lies that are now fixed: a quotation used to count as revenue the
moment it was typed in, and profit ignored materials entirely.

- `src/lib/finance.ts` — THE accounting module. Nothing may re-implement
  "profit" anywhere else. Exports:
  - `isSold` / `isPipeline` / `isOpen` — revenue starts at `approved`.
    Quotations are pipeline, and owe us nothing (excluded from receivables).
  - `profitAndLoss(state, period)` — revenue, COGS, gross profit + margin,
    expenses, payroll (accrued by month, paid or not), net profit.
  - `equitySnapshot(state)` — assets (cash + inventory + receivables) minus
    liabilities (payables + unpaid salaries); plus capital in / drawings.
  - `cashForecast(state)` — per open job: still-to-collect minus
    still-to-buy materials (= budget − issued). Jobs with no budget are
    counted at zero remaining cost and FLAGGED, never silently guessed.
  - `orderCost(state, orderId)` — one job's material cost and margin.
- **COGS = materials actually issued to a job** (user's decision), not
  purchases in the month. Issuing material decrements stock; deleting an issue
  puts it back. `unit_cost` is snapshotted at issue time so a later price
  change cannot silently rewrite a finished job's profit.
- **Purchases now work like orders**: enter the invoice TOTAL, attach the
  breakdown as Excel/PDF. Warehouse item lines are optional (only for stock we
  actually track) and a mismatch with the header total is shown, not blocked.
  Purchase detail dialog also records later supplier payments (with account).
- Reports rebuilt: P&L, equity snapshot, cash forecast + per-job forecast
  table. Dashboard now quotes finance.ts instead of doing its own maths.

## Phase 3 — Production & warehouse truth (shipped 2026-07-14)

- `src/lib/production.ts` — `openJobsProgress()`, `orderProgress()`,
  `producedInPeriod()`, `summariseStocktake()`. Depends on finance.ts, never
  the other way round (avoids an import cycle).
- **Stocktake** (Inventory → "Stocktake"): count the shelves; the COUNT WINS and
  inventory is corrected to match. A blank row = "not counted" and is left
  untouched. `system_qty` is kept beside `counted_qty` forever, so the
  difference is never absorbed in silence. History table shows variance value.
- **Stock loss is a real cost**: `finance.stocktakeVariance()` /
  `finance.stockLoss()` price the difference, and `profitAndLoss()` subtracts
  it from net profit. Without this, correcting the shelves downward would
  quietly delete value from the business and nobody would see where it went.
- **Production log** (new /production screen + progress bar in the order
  detail): m² and pieces actually made, per job, per day. "m² produced" is now
  measured, not assumed equal to "m² contracted".

## Order confirmation, payments module, users (shipped 2026-07-14)

- **Order confirmation — this was a hole**: nothing in the UI ever called
  `setOrderStatus`, so every job was stuck at `quotation`. Since Phase 2 only
  counts revenue from `approved` onward, the P&L would have read zero forever.
  The order detail now has the status workflow (`NEXT_STATUS` in orders.tsx):
  quotation → approved → in_production → ready_for_installation → installing →
  completed, with cancel available early. Approving asks for confirmation,
  because that is the moment a job becomes revenue + a receivable + part of the
  forecast. The list gained a status column and a status filter; the detail
  shows the status timeline.
- **Payments module** (`/payments`): one screen for the accountant — all
  customer collections and all supplier payments, each tagged to an account,
  with outstanding totals. Only APPROVED jobs can be collected against.
  The per-order and per-purchase dialogs still work; same records, same tables.
- **Users & roles** (Settings → Users, partners only): create a login with a
  name/email/password/role, change roles, delete. Enforced in THREE places, not
  just the UI: the edge function checks the caller is a partner, RLS restricts
  profile updates to partners, and delete-anything is already partner-only.

## Production & installation are STAMPED (2026-07-14, supersedes the 0006 log)

User's decision: the technician presses buttons; nobody types m² or hours.

- `db.advanceOrder(id, status)` is the ONLY way a job changes stage. It writes
  the status, the matching timestamp, who did it, and a status-history row —
  so a job cannot advance without leaving a trace. `setOrderStatus` is now just
  an alias for it. Every screen (Production, Installation, order detail) uses it.
  - in_production → `production_started_at`
  - ready_for_installation → `production_ended_at`
  - installing → `installation_started_at`
  - completed → `installed_at`
- `/production` — shop-floor screen. Approved jobs get a **Start** button;
  running jobs show a live elapsed timer and an **End** button (which marks the
  job ready for installation). Stats: in production now, m² produced this
  week/month, average production time, backlog.
- `/installation` — the accountant's screen. Ready jobs get **Start
  installation**; jobs on site get **Mark as installed** (confirmed), which
  completes the job and stamps the time. Shows money still outstanding per job,
  since that is the number that matters once the crew is on site.
- `src/lib/production.ts` — now derives everything from the stamps:
  `productionTime()`, `installationTime()`, `fmtDuration()`,
  `producedInPeriod()` (= area of jobs whose production actually ENDED in the
  window — a fact, not a typed number), `installedInPeriod()`, `backlogArea()`.
  `summariseStocktake()` still lives here.

## Settings — what actually does something

| Card | Table | Effect |
|---|---|---|
| Company Info | `company_settings` (1 row) | **Currency** feeds `fmtMoney` everywhere. **Name** now shows in the sidebar. Phone/address are still stored but unused — they exist for a future printed quotation/invoice header. |
| Employees | `employees` | Payroll dropdown + base-salary prefill. NOT logins — see Users. |
| Expense categories | `categories` kind=expense | Expense form dropdown. |
| Inventory categories | `categories` kind=inventory | Item category + inventory filter. |

Categories are stored as TEXT on each expense/item, not as a foreign key. That
is deliberate: deleting a category must not rewrite history. Old records keep
the old label; the category simply stops being offered for new entries.



## Roles (three, enforced in the DATABASE — not the UI)

| Role | Can do |
|---|---|
| `partner` | everything, including deletes |
| `accountant` | add & edit everything; NO deletes |
| `technician` | start/end production. **No money at all.** |

The technician lock is real, not cosmetic. Hiding menu items would only be a
suggestion — anyone with a login and a browser console can call the API.

- `is_money_user()` = role in (partner, accountant). Every money/HR/supplier
  table (orders, payments, expenses, payroll, accounts, purchases, suppliers,
  inventory, stocktakes, …) now has `read/insert/update money users` policies
  instead of the old `read all`. A technician querying them gets nothing.
- The technician sees jobs through the **`production_jobs` view**, which simply
  does not contain `total`, `paid`, or any cost column.
- `advance_order_stage(uuid, text)` — SECURITY DEFINER — is now the ONLY way
  any role moves a job between stages. It stamps the time from the DATABASE
  clock, records who pressed it, and refuses a technician anything except
  `in_production` / `ready_for_installation`. Technicians cannot UPDATE `orders`
  directly at all, so they cannot edit a job's price on the way past.
- Client: `db.refreshAll()` checks the role first and calls
  `refreshForTechnician()` — which asks ONLY for what they may read. Asking for
  a forbidden table would fail the whole load. **If you add a new table, add it
  to the money list in 0009 and decide whether the technician path needs it.**
- `AppShell` shows technicians only `/production` and blocks other paths (cosmetic
  layer on top of the real DB enforcement).

## Immediate TODOs (next session start here)

0. **Enter reality**: set the real opening balances on the 3 accounts
   (Treasury → edit each), then add warehouse items with correct quantities and
   purchase prices — COGS and inventory value are only as good as those.
   Also fill "expected material cost" on jobs, or the cash forecast is
   optimistic (it flags how many jobs are missing it).

1. Verify preview test passed fully; then **Publish** to production
   (user clicks Publish, or `Lovable:deploy_project`).
2. Add the other users from Settings → Users (no longer needs the Supabase
   dashboard): 2nd partner + Amir (partner), accountant (accountant).
4. Triage Lovable "Security: 7 issues" banner — user should paste the list.
   Do NOT let user click "Try to fix all" (spends credits, unreviewed changes).
   Most suggestions (email auth, profiles, RLS, protected routes) already done.
5. Nice-to-have cleanups: delete unused Lovable duplicate client OR adopt its
   generated `types.ts` for type-safe queries; order number generation uses
   orders.length+1 (gaps possible after deletes — consider a DB sequence).

## Roadmap (agreed phases)

- **Phase 1 — Money visibility (THE core pain)**: DONE in code, see section
  above. Pending: run migration 0004, deploy, enter real opening balances.
- **Phase 2 — Honest numbers**: DONE, see section above.
- **Phase 3 — Production & warehouse truth**: DONE, see section above.
- **Backlog**: in-app user invite (needs server function w/ service role),
  role-based UI hiding of delete buttons, realtime sync between devices.
