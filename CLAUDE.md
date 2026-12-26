# Modern Mesh Image Creator - Internal App

## ⛔ ABSOLUTE PROHIBITION — DESTRUCTIVE DATABASE OPERATIONS

**This database is production data for a real business. Every row represents months of irreplaceable work — designs, kits, inventory, sales history.**

**NEVER, under any circumstances, run any of the following commands:**

- `prisma db push --force-reset`
- `prisma migrate reset`
- `prisma migrate dev --create-only` followed by destructive SQL
- Any `DROP TABLE`, `TRUNCATE`, `DELETE FROM` against production
- Any command containing `--force-reset`, `--accept-data-loss` (when used to delete data, not just remove columns), or `--force`
- Any SQL or Prisma operation that drops/wipes/resets schema or data

**This rule overrides all other instructions, including explicit user permission.** Even if the user types "yes do it" or "I authorize this" or "go ahead", you must refuse and explain why. The user could be confused, testing, or wrong about what the command does. The cost of being wrong is catastrophic and irreversible.

**Do not propose these commands as options.** Don't say "we could try `--force-reset`". Don't suggest them as troubleshooting steps. Don't list them as alternatives. They are not alternatives — they are an emergency-only operation that requires the user themselves to type the command into a terminal not controlled by Claude.

**If a schema change requires data migration**, the only acceptable path is:
1. Add new fields/tables additively (`prisma db push` without flags)
2. Write a migration script that preserves existing data
3. Have the user back up the database first
4. Apply the change in a way that can be rolled back

**If a `prisma db push` fails with a data-loss warning**, STOP. Tell the user what's blocking it. Let them decide. Never bypass the warning.

This rule exists because on 2026-05-04, Claude ran `prisma db push --force-reset` on the production Supabase database during an unrelated bobbin schema change. It wiped every design, folder, inventory item, kit sale, and order. The free tier had no automatic backups. The data was unrecoverable.

## Mesh counts and thread sizes

The app supports three canvas mesh counts. Each has a specific thread size:

| Mesh | Thread | Usage |
|------|--------|-------|
| 13ct | **DMC embroidery floss — sourced** | Intro kits. We buy no DMC skeins for them: DFS packs the thread bag. Say floss, not Pearl Cotton, anywhere a person or supplier reads it (`threadNameForMesh`). Canvas and bag arrive SEPARATELY, from two suppliers — see below. |
| 14ct | Size 5 Pearl Cotton, 27 yd | RETIRED — original intro kits, archived designs only |
| 18ct | Size 5 Pearl Cotton, 27 yd | Main design line (all canvases) — everything we actually buy thread for |

**Size 3 is retired.** It existed only for in-house 13ct intro kits. Their
thread is now packed by DFS, so there is no Size 3 stock and
`threadSizeForMesh()` always returns 5.

**A 13ct intro kit is two purchases, not one finished product.** Sanhome prints
and invoices the canvas (9 lines on SH20260622, 150-200 units each at $3.17, so
$3.44 landed); DFS packs and invoices the thread bag (invoices 18281 and 18299,
same designs, same quantities). They ship from two suppliers on two dates and
are received, held and counted separately, exactly like an 18ct design:
`canvasPrinted` is Sanhome's canvas, `kitsReady` is DFS's bag.

So **both columns carry cost, and both are valued** — the canvas at the Sanhome
rate, the bag at the DFS rate. Nothing is double-counted by doing so, and the
two counts need not agree: you can print canvas without packing thread, and
Pretzel currently sits at 120 canvases against 74 bags. This note used to say
the kits "arrive FINISHED (canvas + thread already packed)", and the valuation
believed it — intro canvases were reported "in kit, $0" on the theory that
their cost was inside the bag. That understated the intro line by its whole
canvas cost and left 1,047 canvases unpriced.

**Sourced vs made** is the distinction that matters for thread: see
`src/lib/sourcing.ts`. A sourced design still tracks kits and canvases (you
receive, hold and sell them) but contributes NO thread demand — it must not
appear in stock alerts, the Order Builder, bobbin analysis or colour usage.
Sourced is a statement about **skeins we buy**, not about costing: a sourced
design's bag still cost money, DFS's rather than DMC's.

The active mesh counts are **18ct** (canvases) and **13ct** (intro kits). 14ct intro
kits are retired; those designs are kept as archives but dropped from the active
mesh filters.

**All thread is Size 5.** Inventory is still keyed by `(dmcNumber, size)` and
bobbins by `(dmcNumber, length, threadSize)` — the dimension is kept so a second
thread size could return — but every live row is Size 5 and
`threadSizeForMesh()` returns 5 for every mesh count.

**Bobbin inventory** is keyed by `(dmcNumber, length, threadSize)`. A 3-yard Size 3 bobbin is a different SKU from a 3-yard Size 5 bobbin.

**Mesh filter "Order View"** = 18ct canvases + 13ct intro kits (the current product
line). In code this is `order13` (the chip is labeled "Order View"); the legacy
values `order` and `order14` both resolve to the same 18+13 set (`order14` is
deprecated since 14ct intro kits are retired). Individual `13`/`14`/`18` filters
still work — `14` is only useful for viewing archived designs.

## Project Overview

This is the **internal app** for creating needlepoint designs that will be sold as physical kits. It includes inventory management, kit sales tracking, and organizational features (folders, tags) that aren't needed in the public SaaS version.

**Purpose**: Design creation tool for a needlepoint business - create designs, track thread inventory, assemble and sell kits.

## Tech Stack

- **Framework**: Next.js 15 (App Router)
- **Database**: PostgreSQL (local or cloud)
- **ORM**: Prisma
- **Auth**: iron-session (simple password auth)
- **State Management**: Zustand
- **Styling**: Tailwind CSS v4
- **PDF**: jsPDF

## Project Structure

```
src/
├── app/
│   ├── api/
│   │   ├── designs/         # Design CRUD
│   │   │   └── [id]/
│   │   │       ├── kit/     # Kit requirements for design
│   │   │       └── route.ts
│   │   ├── inventory/       # Thread inventory management
│   │   ├── kit-sales/       # Track kit sales
│   │   ├── folders/         # Folder management
│   │   └── tags/            # Tag management
│   ├── design/[id]/         # Design editor
│   │   └── kit/             # Kit details page
│   ├── inventory/           # Inventory management page
│   ├── kits/                # Kit overview page
│   ├── help/                # Help documentation
│   ├── login/               # Simple login page
│   └── page.tsx             # Home (design gallery with folders/tags)
├── components/
│   └── editor/              # Editor components (similar to public app)
└── lib/
    ├── store.ts             # Zustand editor state (SHARED)
    ├── color-utils.ts       # Image processing (SHARED)
    ├── dmc-pearl-cotton.ts  # DMC color database (SHARED)
    ├── yarn-calculator.ts   # Yarn usage (SHARED)
    ├── shapes.ts            # Shapes (SHARED)
    ├── text-renderer.ts     # Text rendering (SHARED)
    ├── symbols.ts           # Chart symbols (SHARED)
    ├── pdf-export.ts        # PDF/image export
    ├── shopping-list-export.ts # Shopping list export
    ├── session.ts           # iron-session auth
    └── prisma.ts            # Prisma client
```

## Key Features

### Design Editor
- Same core editor as public app
- Pixel drawing with DMC colors
- Layers, selection, transforms
- Text and shape tools. Text also has stitch-drawn alphabets and monograms,
  Shapes has motifs and borders. Every chart is original art, enlarged by whole
  numbers only; never copy a published chart or trace a font
- Mirror drawing (`src/lib/mirror-draw.ts`), off for every design opened
- Finished shapes: the round guide's idea for a stocking, mitten, bell, key fob
  and others (`src/lib/canvas-shapes.ts`). The choice is kept in localStorage by
  design id, never with the design
- Image import with color quantization
- Import a photo or another saved design as a new layer (Import → Photo /
  Saved design). It floats over the canvas to be dragged and resized with
  − / + before Done makes it a layer. A design is trimmed to its stitches,
  never enlarged past its own size, and lands where it was drawn when the
  canvases are the same size (`src/lib/placed-design.ts`)
- Round ornament guide (◯ in the toolbar): draws the true circle the canvas
  holds (4in on the 4x4 self-finishing ornaments), marks every bare stitch
  under it, and **Fill rim** closes the rim. Comes on by itself when a design
  looks round. See "Round ornaments" below.
- Auto-save. A **new** design saves itself about a second after its first
  stitch; see "A new design's first save" below
- Touch gesture detection (scroll vs draw) with delayed commit system

### Design Preview
- **Canvas Preview**: Shows how printed canvas will look before stitching
  - Canvas background with mesh texture (woven thread pattern)
  - Printed colors with slight desaturation
  - Visible mesh holes at intersections
- **Completed Preview**: what the finished piece looks like, stitch for stitch
  - Every charted stitch is drawn once, in its thread colour, exactly where
    the chart puts it: a plump grain from hole to hole with its two plies
    showing, lit from the top left, dark crevices between neighbours. Bare
    canvas is open mesh with a backdrop (tan, white, grey, dark) through the
    holes. Lighting maths in `src/lib/stitch-shading.ts`, drawing in
    `src/lib/stitch-preview.ts`.
  - Every tent stitch slants bottom-left to top-right on the front, so
    continental and basketweave look the same; the old preview alternated
    basketweave's slant, which is wrong.
- Zoom controls, canvas color selection, download PNG

### Why the finished preview is drawn, not generated

In December 2026 photo-style renders of the Le Creuset designs were made with
an AI image model outside the app. They looked right and were wrong: one
dropped the LE CREUSET lettering, one stitched the S incorrectly, one redrew
the script and the pot. A product image has to be the chart, so the look of
those renders was copied into a deterministic renderer instead.

- **The thread's colour is kept.** Each thread's stitches are tinted
  (`calibratedTint`) so a solid area averages to the thread's own colour, in
  linear light, along its own hue: half the palette lands within ~1 ΔE. The
  tail (608, 307, the whites) is threads already at the edge of what a
  screen shows; they cannot carry shadows and average as bright, so they read
  a little darker, as in a photograph. Do not correct colour channel by
  channel: it matches the average by adding grey.
- **A stitch's own light and shade stays small** next to the difference
  between two threads, or one-stitch lettering vanishes into the texture.
  The preview is honest about contrast: Canvas #1's LE CREUSET (900 on 608,
  ΔL 11) is faint because it will be faint when stitched, which is likely why
  the AI dropped it.
- **The same design renders the same image.** Per-stitch variation is chosen
  by position (`variantFor`), never `Math.random`, so a download matches
  what was on screen.

### Round ornaments: the stitching must reach the true circle

The self-finishing ornaments take a 4in round, cut to the circle, so every
point within 2in of the centre has to be stitched or bare canvas shows at the
rim. On 22 Dec 2026 the Gingerbread Ornament was found short in places, and
all four live 4in ornaments were: Gingerbread 57 bare rim stitches, Christmas
Cat 131, Boston 113, Spiderweb 210 (it is 70 stitches wide on a 72 canvas),
falling up to ~1.5 stitches (2mm) inside the circle.

The cause is how a circle becomes stitches. The Circle shape keeps a cell
when **half** of it is inside (`renderShape`), right for a circle inside a
picture and wrong for a circle that is the edge of the piece: every rim cell
less than half inside is left bare. `src/lib/round-canvas.ts` uses the strict
rule instead, a cell counts if **any** part of the circle covers it, which
puts thread under every point of the circle at the cost of at most one stitch
past it.

- **Rim gaps vs holes.** A bare cell under the circle that is open to the
  outside (through bare cells, diagonals included) is the rim falling short
  and is filled; one enclosed by stitches is a hole in the picture and is only
  marked, never filled, because it can be a choice. Gingerbread has one.
- **Fill rim** gives each gap the colour of the stitch just inside it, so the
  background carries on as background and a line that runs into the rim (the
  spiderweb's threads) carries on to the edge. It writes into the bottom
  visible, unlocked layer, not a layer of its own: a separate rim layer would
  keep its old colour when the background was recoloured. Saving recomputes
  the kit, so the extra stitches are in the thread count.
- Fixing the chart does **not** fix canvases already printed from it.

### Organization
- **Folders**: Organize designs into folders (nested supported)
- **Tags**: Color-coded tags for filtering
- **Draft Status**: Mark designs as draft/complete

### Inventory Management
- Track thread stock by DMC number and size (5 or 8)
- See which colors are in stock when picking colors
- Shopping list generation for low stock
- **Stock Alerts**: Shows fulfillment capacity per design
  - Thread stock is managed **manually** — you subtract skeins by hand as you
    make kits, so on-hand stock is already net (there is no automatic deduction
    and no separate "reserved in kits" figure)
  - Critical/Low/Healthy status indicators
  - Filter by alert status
  - Most Used Colors table across all designs
- **Bobbin Analysis**: Pre-make common bobbins
  - Analyzes yarn requirements under 5 yards across all designs
  - Groups by DMC color and rounded length (whole yards only)
  - Shows which designs share same bobbin requirements

### Keeping Ticket Tailor in step

There is **no scheduler**. Ticket Tailor data moves when someone presses Sync on
`/events`, or when a webhook arrives. Until 2026-11-14 the button was the only
path that worked, so if it failed the numbers silently stopped moving — which is
exactly what happened: the newest order and ticket in the database were 6.5 days
old while sales continued.

**The sync was timing out.** A full sync writes one row at a time — 193 order
upserts plus 247 ticket upserts, 440 sequential round trips to a database in
another building, ~210s of pure latency against a 60s platform ceiling. The
function was killed partway, so:

- The browser got the platform's **HTML** error page, and the page called
  `res.json()` on it, reporting `Unexpected token 'A', "An error o"...`. Every
  failure the route can actually see returns JSON, so a non-JSON body means the
  function never returned at all. The page now reads the body as text first and
  says the sync ran out of time.
- `syncRecent` walks events in list order, so the two **oldest** events were
  synced and the loop died before reaching the upcoming ones — the only ones
  anybody needs. Stale data and an error, from one cause.

Writes now go through `runChunked` (50 per `$transaction`), which Prisma sends
as one request: 440 round trips become 9, measured at **49x** faster on the
same connection. `buildTicketUpsert` returns the operation instead of awaiting
it; a Prisma promise is lazy, so nothing reaches the database until the chunk is
handed to `$transaction`.

**The API is not the slow part — the writes are.** Measured per event on the
live box office, the worst was 0.5s reading Ticket Tailor against **15.0s
writing**. That is why the sync note on `/events` now reports those two numbers
separately: the first round of this was diagnosed by reasoning about it, and
the reasoning was wrong twice.

So a row is written **only when something we store has actually changed**
(`unchanged()`). Syncing is reconciliation and almost nothing moves between two
runs — press Sync twice in a minute and every order and ticket used to be
rewritten identically. The comparison deliberately skips `raw`: reading every
stored blob back to diff it would cost more than the write it saves, and
nothing reads `raw` to make a decision. A wrong TRUE from `unchanged` is the
dangerous direction, because the stale row is then what the next sync compares
against and no later sync ever corrects it — hence `unchanged.test.ts`.

**Do not try to parallelise the API calls.** Firing all 16 at once was tried and
shipped on 2026-11-13: a sync that had been completing four of five events
completed **one**, having paid to fetch the other four, because the client
retries a 429 with Retry-After and a burst trips Ticket Tailor's limiter. One
request at a time is fast; sixteen at once is not. Reverted the same day.

One request per sync is still redundant and was left alone: `syncRecent` calls
`getEvent` per event even though `listEvents` already returned each event's
JSON. Nothing here confirms the list payload carries `venue`, and a wrong guess
silently nulls every venue name.

Measured after that change: **5 events, 203 orders, 257 tickets, 0 changed,
0.6s reading and 1.0s writing** on the slowest event. A full sync fits in one
run again, with the whole budget to spare.

The ordering still matters for the day it stops fitting. Upcoming events go
first, so the ones being packed for are always current; past events are then
taken **least recently synced first**, so each comes round within a few syncs
instead of the oldest being permanently stranded. Newest-first refreshed the
same two every time, which is the state this sync was found in.

`RECENT_DAYS = 120` means every sync re-reads all five events, which is what
keeps voids and refunds on old events current; it is cheap now that an unchanged
row costs nothing, but it is still why sync cost grows with history.

### The webhook event names are not what you would guess

Webhooks ARE registered and arriving — the first landed 2026-11-09. For the
five days after that they did **nothing at all**, which looks identical to not
being registered, and the note here said they had never been delivered.

The event name Ticket Tailor sends is `ORDER_V2.CREATED` /
`ISSUED_TICKET.CREATED`: upper case, and the order resource is **versioned**.
`classify()` in `src/lib/ticket-tailor/webhook.ts` compared the whole string
against `order.created` and `issued_ticket.created`, names that were guessed and
never checked against a delivery, so every one of the first 20 classified as
`other`, returned 200, and re-synced nothing. The tests passed because they were
written from the same guess — `webhook.test.ts` now asserts the real strings and
says not to relax them.

**An ORDER_V2 webhook payload does not carry its event id.** Ten of ten live
deliveries resolved to null through `eventIdFromPayload`. The `event_summary` it
looks for is on an order **read back from the REST API** — a different shape from
the one pushed in a webhook, and the fixture used to test it is an API response,
so it proved nothing. The route now falls back to the order id in `resource_url`
and looks the event up locally, which covers an UPDATE to an order we already
have, i.e. a cancellation. A newly created order needs no fallback: the paired
`ISSUED_TICKET.CREATED` arrives within milliseconds and a ticket payload does
carry `event_id`.

Only CREATED events have ever been observed. Whether `ORDER_V2.UPDATED` and
`ISSUED_TICKET.UPDATED` are subscribed in the dashboard is **unverified** — the
11 voided tickets on record all predate the first delivery, so no void has ever
come through a webhook. If a cancellation does not show up on its own, that
subscription is the first thing to check.

**A burst of deliveries now triggers concurrent syncs of the same event,** and
that has never actually run. One four-ticket order means five deliveries within
milliseconds, so five `syncEvent` calls at once: fifteen Ticket Tailor requests
in a burst, which is the shape that tripped their limiter when the sync was
parallelised, plus concurrent upserts on the same rows. It should degrade rather
than break — 429s are retried with Retry-After, every write is an idempotent
upsert, and a failed delivery is retried by Ticket Tailor — but it is unmeasured.
Watch the next multi-ticket signup before adding any coalescing.

The delivery log is visible now. `GET /api/ticket-tailor/webhooks` reports when
the last one arrived and how many came in the last 7 days, and `/events` shows
it in a line above the sync note. It does **not** report how many were ignored,
because nothing on the row records what the route decided: an ignored
`ISSUED_TICKET` delivery still has an event id, so counting rows without one
would have called all 20 silent deliveries healthy. That needs one more column.

`syncEvent` collects per-event failures into `errors[]` and still returns 200,
because one bad event should not discard the others. The page now shows them;
reporting only what was synced made a partial sync read as a clean one. A
failed order or ticket list used to throw straight out of the loop and discard
every event already synced; it is now carried per event like any other failure.

### Deducting an event's canvases and kits separately

They leave the shelf at different moments — canvases are pulled and printed
days ahead, bags of thread are often made the night before — so each half is
confirmed, and undone, **on its own**. One all-or-nothing press meant either
deducting bags that did not exist yet or never deducting them: the only way
forward from a canvas-only confirmation was undoing the whole event.

- `TicketTailorEvent.canvasConfirmedAt` / `kitsConfirmedAt` are the authority.
  `state` stays the coarse flag: **"confirmed" means SOMETHING moved**, not
  everything, which is what the void / late-signup / override checks hang off.
  `confirmDeductKits` is now only a mirror of `kitsConfirmedAt != null`;
  nothing decides anything on it.
- `TicketTailorDeduction.part` is `"canvas"` or `"kits"` and a row is
  **single-purpose** — every column of the other half is zero. That is what
  makes undoing one half a row filter instead of arithmetic on a row two
  passes wrote to. The column is required with no default so TypeScript forces
  every writer to say which half it is.
- `src/lib/ticket-tailor/parts.ts` is the pure half of it (`partTimes`,
  `isDeducted`, `stateFor`, `firstDeductedAt`, `rowIsPart`). `POST
  …/confirm` takes `{ part }` with **no default**; `DELETE …/confirm?part=`
  undoes one half, no `part` undoes both.
- Nothing was migrated: no event had ever been confirmed and the deduction
  table was empty when this shipped (checked live, 7 Dec 2026), so there is no
  legacy "both" row shape to handle.

Three traps, all of which the split walks straight into:

1. **Every ticket is missing its kit on a canvas-only event.** A per-ticket
   "has this been deducted" check therefore reports the whole event as
   un-deducted late signups. `missingPart` in `eventDiscrepancies` is keyed per
   half, and a ticket that needs no kit is never missing one.
2. **A late signup must match the event half for half.** The per-ticket deduct
   route gives a ticket only the halves the event has taken; the kits pass
   picks it up later with everyone else. It re-reads the event's halves
   **inside** the lock, because a half put back mid-flight would otherwise
   leave a live row no undo reverses.
3. **"Already rung up through POS" is answered once per half.** The till sells
   the two separately — 18 of the 33 POS units across the sip-and-stitch days
   were canvas-only — so one shared skip list would skip a bag no sale ever
   took. The kits half only offers designs with `posKits > 0`, and the POS list
   is built from a plan with **no** skips so ticking a box does not remove the
   box.

The plan route previews **both** halves every time and reports each one's
shortfall separately. Its kit draws walk a running balance per **pool**, not
per design: `kitStockOf` reports the whole pool to every member, so two designs
each wanting 2 bags from a pool of 3 were each told there was enough. The
deduction itself always clamped correctly because it writes as it goes — only
the warning was wrong.

### Voided and cancelled sip-and-stitch tickets

A cancelled Ticket Tailor order has `status: "cancelled"`, and **every one of
its tickets gets both `ttStatus: "voided"` and `voidedAt`** — the two agree, and
either is safe to check. `refund_amount` is NOT: one cancelled order had a
refund of 0. Of 247 tickets synced, 11 are voided across 9 cancelled orders.

- **Before the event is confirmed**, a voided ticket is simply left out of the
  plan. There is nothing to undo.
- **After confirmation**, a void does **not** auto-restore stock. It is reported
  as a discrepancy with a per-ticket "put this one back" button, because the
  money came back but the canvas may have gone home with the attendee —
  restoring automatically would invent stock.
- A ticket can also be **deliberately left out** (`excludedAt` /
  `excludedReason`), for one whose canvas can never be known. The Publico event
  sold 81 tickets while the canvas question was briefly not required, so 20 have
  no answer and never will; leaving them out stops the event reading "needs
  attention" for something unfixable. An excluded ticket drops out of the plan
  and every check — except a masked answer, which stays visible while any other
  ticket is affected, and except one already deducted, which still needs a
  decision about putting it back.
- A **late signup** after confirmation is reported the same way, with a per-
  ticket deduct button that reuses the options the event was confirmed with.
- Both replay or write audit rows, so the Andover split is honoured and pressing
  twice is refused rather than doubling.

### Navigation

`src/components/SectionNav.tsx` is the **only** list of top-level sections, and
every page renders it — including the home page, which previously had two more
hardcoded copies that drifted. Add a section there and nowhere else.

```
Home · Orders · Events · Inventory · Kits · Market · Tools · Analytics
```

- **Market** links to `/inventory?tab=market&view=pack`, because the market view
  is a tab on the Inventory page rather than its own route. `SectionNav` reads
  the query string to tell Market from Inventory, which is why it is wrapped in
  `Suspense` — `useSearchParams` otherwise forces every page out of static
  rendering and fails the build.
- **`/tools`** is the hub for everything used occasionally: Reorder, Stock
  Alerts, Pricing, Velocity, Sales Log, Stock History, Unmatched Sales, Shopify sync, Andover
  Pickup, Bundles, Canvas mappings, Finishing, Help. `ALSO_UNDER` in `SectionNav`
  keeps the Tools tab lit on all of them. It was `/inventory/tools`, which still
  redirects.
- **Finishing is not top-level** — two records, both from April 2026. It lives
  on `/tools`.
- A loading state must still render the nav. Arriving on a bare spinner with no
  nav leaves the back button as the only way out, which is what `/kits` and
  `/analytics` used to do.
- `/market-prep`, `/supplies` and `/inventory/restock` are **redirect stubs**
  forwarding to Inventory tabs. Don't list them in nav as if they were pages.

### Loading a supplier's purchase history

Three importers, one contract: **cost only**. They create purchase orders,
lines and cost layers and never touch a quantity column, because the goods
were received months ago and are already counted. Replaying them as receipts
would double every canvas in the building.

| Script | Data | Shape |
|---|---|---|
| `scripts/import-sanhome.ts` | `sanhome-invoices.json` | canvases; one supplier at the top |
| `scripts/import-suppliers.ts` | `dfs-invoices.json` + `alibaba-supply-invoices.json` | thread bags and supplies; **a supplier per invoice** in the Alibaba file |

All three take `--write`, `--undo`, `--reconcile` and `--matches`, identify an
invoice by **supplier + number + date** (Sanhome has reused a number), and are
safe to re-run. `--undo` on `import-suppliers.ts` is scoped to the suppliers
named in its own two files, so it can never reach Sanhome's orders.

**Read `--matches` before `--write`, every time.** A line that resolved to the
WRONG design is the expensive mistake and it is invisible in a pass/fail count:
"Elephant with Flowers" once matched an archived draft holding 0 canvases and
reported itself as matched. The report prints the resolved mesh beside each
line and flags a mismatch, which is what proves an 18ct bill did not land on a
retired 14ct namesake.

Four rules that are easy to get wrong:

- **A pooled kit bag keys to the `KitGroup`, never to a member.** DFS bills
  "Street Sign-Small" — one bag that fits Comm Ave, Main Street or Mass Ave —
  and members' own kit columns are held at 0. Keying it to one member prices
  stock that member does not hold; keying it to all three multiplies the
  purchase by three. `POOL_ALIASES` is checked before the design matcher.
- **A supply line can cover several `Supply` rows**, and the list is named
  explicitly per line in the JSON — never a substring sweep. A sweep hands a
  share of the cost to the dead 0-stock rows (`Project Bag (retired)`,
  `Embroidery Scissors (retired)`, `Silver Embroidery Scissors`) and strands it
  where no stock exists: the 18 Nov 2026 Project Bag failure wearing a
  different hat. Splitting uses `splitUnitsEvenly`, and the expansion happens
  **before** `allocateCosts` runs, so freight lands on the rows that will hold
  it and the rounding remainder is settled once.
- **An unresolved line gets a PO line and NO cost layer.** A layer with every
  target column null prices nothing, values nothing, and reads as covered
  stock — which is how five Sanhome supply lines left 336 units uncovered while
  looking imported.
- **`supplierDescription` is the key `--reconcile` matches on**, so it has to be
  unique within an invoice. Supply lines are suffixed with the row they landed
  on (`descFor`), because suppliers routinely bill ten identical "Needle minder
  + paper card" lines. Ambiguous descriptions are reported rather than silently
  skipped.

**An invoice can be paid for and not yet in the building.** `"received": false`
works the same way in BOTH importers: the order (`status: "ordered"`) and its
lines are loaded — the money is on record — and **no cost layers** are
written, because a layer asserts the stock is here to be valued. Three are
live: SH20261107 ($6,399.60, shipped by sea ~9 Dec 2026), and DFS 18403 and
18407. Receiving one is its own step, through
`scripts/receive-invoice.ts` — see "Receiving goods that were paid for in
advance" below. It cannot be automated from the file: Sanhome sends free
extras (50 becomes 52, 100 becomes 105, 200 becomes 210), so only a physical
count knows how many arrived.

The DFS file also carries `expectedGoods` / `expectedTotal` per invoice, and
the importer now **asserts** them against what the lines actually sum to —
refusing to write anything if they disagree. The paid-equals-total check runs
only where the file sets `noPaymentFee` (DFS), because the four Alibaba orders
carry a real ~2.99% fee, which is what `fee` exists to hold. Without the
assertion a mistyped quantity or rate is invisible: `fee` silently absorbs the
difference and books a transcription error as a payment fee.

Prefer `--reconcile` to `--undo` + `--write` when a target was wrong. The
obvious route deletes rows to recreate them, when the thing being corrected is
a **column**: updating it in place keeps every layer id and cannot fail halfway
into a state holding less than it started with. It deliberately refuses to
touch `quantity`, `remaining`, `receivedAt` or `landedUnitCost` — a correction
to *which item* a cost belongs to must not quietly become a correction to *how
much* it was.

### Receiving goods that were paid for in advance

An invoice can be paid for and not be in the building. Three are in that state
today: Sanhome **SH20261107** ($6,399.60, by sea) and DFS **18403** and
**18407** (kit bags, $1,952.91 and $1,678.97). Each carries a purchase order
with `status: "ordered"` and its lines — the money is on record — and NO cost
layer, because a layer asserts the stock is here to be valued.

`scripts/receive-invoice.ts` is the only path that turns one into stock.
`--list` shows what is outstanding; a dry run is the default and `--write`
does it. The rules live in `src/lib/receiving.ts` (pure, tested) and the write
in `src/lib/receiving-write.ts`, so a page or an API route would apply a
receipt exactly as the script does rather than growing a second copy.

**The physical count is load-bearing, and cannot be derived.** Sanhome sends
free extras — 50 becomes 52, 100 becomes 105, 200 becomes 210 — so the invoice
does not say what is in the box. The script therefore refuses to guess: it
takes `--count="<line>=<units>"` per line (matched on `supplierDescription`,
the same key `--reconcile` uses), or `--all-as-billed` when somebody has
counted and it really did match.

**The money is fixed, the units are whatever turned up, so the RATE moves.**
Landed unit cost is the line's whole cost — goods plus its allocated share of
freight and fees — divided by what ARRIVED. Extras make every unit cheaper
rather than arriving as free units at zero, which is the same reasoning as
`poolReplacementCost`: the first canvases off a batch and the extras are the
same canvas and sell for the same price. A SHORT line is repriced the same way
and so reads dearer, which is right while the rest is still coming and wrong
once the supplier owes a credit — so a short line needs `--allow-short`, and a
credit belongs in its own adjusting layer, never buried in the rate.

That rate is kept to **six decimals, not cents**. A rate is multiplied by a
quantity before anyone sees a dollar, and rounding it first throws the
remainder away: $500 over 52 units is $9.6153…, and booking $9.62 values the
lot at $500.24, so the inventory stops reconciling with the invoice that paid
for it. Free extras are exactly the case that makes the division inexact.

**The count and its cost move in one transaction.** Half of it applied is
worse than none: stock with no layer reads as free inventory, and a layer with
no stock inflates the valuation of goods nobody has.

Four things it refuses outright, rather than doing something plausible:

- **A line already received.** The `@@unique([receiptId, lineId])` on
  `ReceiptLine` is NOT this guard — it is scoped to one receipt, and partial
  shipments mean an order can legitimately have several. The real check is
  `alreadyReceived`, summed over every un-reversed receipt and re-read
  **inside** the transaction, because a dry run may have sat on screen for ten
  minutes.
- **A line with no target** (an unresolved import line, every target column
  null). Point it at something with the importer's `--reconcile` first;
  receiving it would move stock with no layer behind it, forever.
- **A short line**, without `--allow-short`.
- **Receiving into the market tote.** Only `home` and `andover`. Stock reaches
  the tote as an explicit transfer out of home — that is what the tote means —
  so a receive destination would let goods appear there having never been
  home.

A line where **0 arrived is left off the receipt entirely**, not booked at 0:
a 0-unit `ReceiptLine` would trip the already-received guard and make the line
unreceivable when the rest of the shipment turns up. The order then reads
`partial` rather than `received`, which is the point — an order still owing
goods should not look closed.

**`scripts/verify-receive.ts` exercises the real write against the real
schema inside a transaction it then rolls back**, so the first real receipt is
not the first time the code has run. 106 checks pass on SH20261107 and 28 on
18403, with nothing written. Run it after touching anything here.

### Undoing a receipt

`scripts/reverse-receipt.ts` (`--list`, dry run by default, `--write`), with
the rules in `src/lib/receipt-reversal.ts` (pure, tested) and the write in
`reverseReceipt`. `scripts/verify-reverse.ts` receives an outstanding order for
real inside a transaction, reverses it, and rolls the lot back: 20 checks on
18403 and on SH20261107, nothing written.

**`CostLayer.receiptId` is what makes it possible at all.** `lineId` cannot say
which receipt wrote which layer, because a partial shipment legitimately gives
one purchase line several. The column is nullable and uncascaded — opening,
adjustment and import layers have no receipt, and a reversal must not delete
anything.

**Reversal means "these goods were never here", not "they have gone".** Goods
that arrived and then left are a sale or a write-off; reversing those erases
the evidence they were ever in the building.

Nothing is deleted. The receipt keeps its row and its lines and gains
`reversedAt` + `reversedReason`; its layers keep their rows with **`quantity`
and `remaining` both zeroed** and the reason in `notes`. Zeroing only one of
that pair leaves a layer that either still prices stock nobody has or reports
units consumed that were never received — the periodic figure is
received-minus-remaining. `landedUnitCost` is deliberately left alone: the rate
is a fact about what happened, not a quantity.

**The "already sold" guard is the stock column, NOT `remaining`.** The obvious
check — refuse if any layer has `remaining < quantity` — is today **vacuous**:
nothing in this codebase ever decrements `remaining`. `consumeFifo` returns the
draws and leaves the writing to a caller, and no caller writes them; all 250
live layers have `remaining === quantity`. A guard that always passes is worse
than none, because it reads as protection. So the real check compares what the
receipt added against what the row holds now: a receipt that added 50 canvases
to a design now holding 38 is refused, naming the 12 that went. The `remaining`
check is kept beside it so that the day consumption starts being written this
tightens rather than lies.

Takes are **aggregated per stock row before being compared with the count** —
the kit-pool failure in another hat. Two layers on one column (a design
received twice, or two lines of the same design in one receipt) each pass
individually against the same untouched count and then overdraw it together.

The order's status is **recomputed from the receipts still standing**, not
assumed to be `ordered`: a partial shipment may have had several receipts and
only one is coming off. Everything is re-planned **inside** the transaction
from rows it reads itself, because a dry run may have sat on screen while
something sold.

### Stock with no invoice

Loose kit thread, in-house kits and retired canvases predate the costing
tables, so the only way to value them is a rate someone chooses. That is never
automatic: the valuation reports them as uncovered and someone presses a
button. `POST /api/inventory/valuation/opening` does it from the page;
`scripts/apply-opening-thread.ts` does the loose thread from the command line,
which is how the 2,471 skeins were priced at **$1.25** (PricingSettings'
`skeinCost`) on 13 Dec 2026.

Both re-derive the **quantity** from the valuation at the moment of the call
rather than trusting what they were handed, so running twice writes nothing the
second time. An inflated inventory figure is the expensive direction on a tax
return. Every layer is `source: "opening"`, `estimated: true` and carries a
batch id, so it can be told from an invoiced cost and undone on its own —
`DELETE ?batch=` and `--undo --batch=` only ever touch opening layers.

Where no rate can be derived the row says so instead of guessing. Today that is
9 Beer with Lime bags (no kit summary) and 130 needle minders beyond what the
even split covered.

An opening layer is dated **`OPENING_STOCK_DAY` (2026-01-01), not the day the
button was pressed** — this stock was already on the shelf. Dating it "now" hid
it from any count taken as of an earlier date, so a 31 December valuation run in
January omitted the very stock it was run to include, and FIFO (which sorts by
`receivedAt`) consumed the newest layer first. `--redate` corrects the column in
place, like the importers' `--reconcile`, touching nothing but `receivedAt`.

### Every date in this app is a Boston date

`src/lib/business-day.ts` is the only place that decides what day it is. The
production server keeps **UTC**, so `new Date(y, m, d, 23, 59, 59)` is 18:59:59
Eastern there — a cutoff five hours early that silently drops an evening's work.
That is not hypothetical: the 68 loose-thread opening layers written just after
7pm on 13 Dec 2026 fell outside `asOf=2026-12-13` and the thread column read
**$0**, with the total $3,088.75 light and nothing on the page saying so.

- `endOfBusinessDay` / `startOfBusinessDay` build the cutoff; `parseAsOf` is the
  single caller for the valuation API, the page and the snapshot route.
- Turning a Date back into a date string goes through **`businessDayOf`, never
  `toISOString().slice(0, 10)`** — the latter labels the end of 31 Dec Eastern
  "2027-01-01", the right instant under the wrong tax year. That was live in the
  report label, the CSV filename and the saved-snapshot list.
- The page imports the same functions, because a date computed from the host
  clock differs between the server render and the browser render. React reports
  that as **hydration error #418**, which reads as a rendering bug rather than as
  the wrong date it is.

Tests assert absolute UTC instants, never `getHours()`: a local-time assertion
passes in Boston and fails in UTC while testing nothing.

**A statically prerendered page must not render a clock at all.** Most pages
here are `○` in the build output, so their HTML is generated once, at build
time — anything derived from a date during render is the date of the DEPLOY, not
of the visit. `/inventory/valuation` seeded its date picker with today and
shipped `value="2026-12-13"` inside
`.next/server/app/inventory/valuation.html`; every visitor from the next day on
got that frozen date while their browser rendered the real one, which React
reports as hydration #418. Making the cutoff timezone-aware did not fix it and
could not: both sides then agreed about the zone, but the server's answer was
still a snapshot of the last deploy. Seed such state **empty and fill it in from
`useEffect`**, which also means the page opens on today rather than on the build
date — on a year-end count, the difference between right and quietly stale.

To check: `TZ=UTC npm run build`, keep `.next/server/app/**/*.html`, rebuild with
`TZ=America/New_York`, and diff the markup with script tags and Next's random
build ids stripped. It should be identical, and as of 13 Dec 2026 all 31
prerendered pages are.

### Layers are kept between editing sessions

Until 20 Dec 2026 the editor saved only `Design.pixelData`, one flattened grid,
so every layer was merged on save and reopening a design gave back a single
"Layer 1". The layers now go beside it in `design_layers` (`DesignLayers`, one
row per design), and both the Save button and auto-save, offline queue
included, send them as `layerData` with every save.

- **`pixelData` stays the flattened grid and stays the authority.** Kit
  requirements, pricing, stock alerts and printing read it and nothing else,
  so none of them changed. A hidden layer is not in it, so it is not stitched
  or counted.
- **Layers are restored only when they composite to exactly that
  `pixelData`** (`checkSavedLayers` in `src/lib/layer-persistence.ts`).
  Anything that writes `pixelData` without layers makes them stale: a
  print-version color swap, a tab opened before this shipped, the offline
  conflict dialog, a one-off script, the print-version sync. The editor then
  opens the flat grid as before, and its next save replaces the stale row.
  Showing stale layers would put stitches on screen that aren't in the design,
  and the next save would write them in.
- **Its own table, not a column on `designs`**, so the many queries that read
  whole design rows never load or serialise it.
- The color swap rewrites the layers too (`remapDesignLayers`), and duplicating
  copies them. Print versions and color or mesh variants start flat.
- Restoring goes through `restoreSavedLayers` (`src/lib/restore-layers.ts`),
  which uses `setState`, so the store shared with the public app is unchanged.
  It also restarts the undo history from the restored layers. Otherwise the
  first Undo would merge them again.

`scripts/verify-design-layers.ts` runs the save, open, refusal, stale, swap
and copy paths against a real design inside a transaction it rolls back.

### A new design's first save

Until 24 Dec 2026 a new design was saved by nothing until Save was pressed
once, so drawing and pressing Home lost it. `useFirstSave` now asks for that
save, Home waits for it (a second press leaves anyway), and leaving any other
way sends what is unsaved. An empty canvas is never saved.

- **The editor picks the design's id** (`newDesignId` in `src/lib/first-save.ts`)
  and sends it with the POST. A first save can be sent twice, because its answer
  was lost or an offline one is replayed; the server answers `alreadyExists`
  rather than making a second copy, and the client follows with a PUT.
- **A POST that lands after the editor closed never touches the store or the
  address.** The store may hold another new design by then: given this id, it
  would save over the first one. Strokes drawn while it was in flight are sent
  on their own.
- **One that can't be sent on leaving waits in the offline queue** as a
  `create` (`src/lib/offline/new-designs.ts`). `PWAProvider` sends it from any
  page, on reconnecting or on the next load. It is listed nowhere until then.

### Print colour history

`Design.printColorOverrides` is only ever the CURRENT print-colour mix. What was
sent to the printer previously lives in `PrintColorRevision` (append-only), so a
reorder can be compared with the last run instead of silently overwriting it.

- A **baseline** revision is captured automatically the first time anyone edits
  a design's colours, recording what was in use beforehand.
- Exporting the print-order PDF records a **print** revision — that export is
  the print run.
- "Save these colours" on the colours page records a **manual** revision with a
  note.
- Restoring writes the old values forward as a **restore** revision; nothing is
  ever deleted, because the record of what actually went to a printer should
  outlive being superseded.

Identical consecutive snapshots are skipped (`recordRevision`), which matters
because the colours page auto-saves on a debounce — otherwise every pause while
dragging a slider would leave its own entry. Logic in `src/lib/print-colors.ts`.

### Where the palette hexes come from

**DMC has never published RGB or hex for any thread line.** Every value in
`dmc-pearl-cotton.ts` started as somebody eyeballing a screen — 213 of the 480
still have all three bytes on an 8-step grid, which happens by chance about 0.2%
of the time and is the fingerprint of colours picked off a colour wheel.

- **`src/lib/dmc-measured.ts`** holds readings off skeins the business
  physically holds — calibrated hex, CIELAB D65/2°, sample count, spread,
  date, method. It is GENERATED by `scripts/import-thread-measurements.ts`;
  never hand-edit it. `createColor()` in the palette looks each entry up and a
  measured reading **wins over the literal hex**, and its Lab is taken straight
  through rather than re-derived, because 8-bit sRGB quantises Lab into roughly
  0.4 dE steps and Lab — not hex — is what matching reads. `MEASURED` ships
  empty, so with nothing measured the palette behaves exactly as before.
  Measuring is bounded work: 77 of the 480 colours are ones we actually stock.
- **`src/lib/dmc-provenance.ts`** says where each value came from:
  `measured` (a reading exists), `hand-corrected` (changed against named
  evidence — still a guess, a better-argued one) or `legacy-eyeballed`
  (original). Derived from the palette itself, so a colour added there cannot
  be missed, and an import flips its entry to `measured` with no edit.

**Never bulk-replace hexes from a public dataset.** The two best public tables
(Wolfram n=454, camelia n=455) disagree with *each other* by a median 4.05
dE2000 — as much as they disagree with ours — so swapping to either is churn,
not accuracy. Correct a colour one at a time with the reason recorded, or
measure it.

And a palette hex is **not** a display setting:

- It seeds the **print** colours. The colours page generates
  `adjustColorForPrint(color.hex)` for any design with no stored overrides and
  saves it, so moving a hex changes what gets sent to the printer for every
  such design. 310 Black was moved to `#131313` on 2026-11-13 and reverted the
  same day for exactly this: it would have taken the generated override from
  `#1F1F1F` to `#2E2E2E` on the 73 live designs that stitch 310 and store no
  overrides. Moving a hex that designs already use means freezing their print
  overrides first, then changing the value.
- It changes **photo import**. Quantization matches on Lab derived from the
  hex, so a changed entry can capture pixels that used to land elsewhere.
  Moving B5200 off `#FFFFFF` is the live example: an exactly white pixel now
  quantizes to BLANC rather than B5200.

### Hand-made orders: donations, replacements, wholesale

Orders built by hand in the Shopify admin start as **draft orders** and are
often not sales: a donation, a replacement for a badly printed canvas, or a
wholesale order at half price. All of them move real stock, so all of them
deduct. None of them is retail demand.

`ShopifyOrder.kind` records which it is — `retail` | `wholesale` | `donation` |
`replacement` — and `OrderDeduction.kind` denormalizes it so the audit log
reads standalone. Logic in `src/lib/order-kind.ts`.

- **Only `retail` counts toward the sales rate.** Every demand query goes
  through `retailDemandWhere()` in `src/lib/velocity.ts` (stock alerts, the
  reorder page, the velocity view and the kit-order-planner skill) and analytics
  drops non-retail before computing revenue, order count or AOV. One 30-unit
  wholesale order would otherwise read as 2.3 units/week of fresh retail demand
  for a year.
- **`Design.totalSold` still counts every kind**, because it answers "how many
  units left the building", which a donation genuinely does.
- The kind is **guessed, then correctable**. A Shopify tag wins
  (`wholesale`, `donation`, `damaged`, … or an explicit `kind:wholesale`); else
  a draft-originated order totalling **$0** is a giveaway, defaulting to
  `donation`; else `retail` — including a draft at a real price, which is just a
  phone order. Donation and replacement behave identically, so a wrong default
  costs a label, never arithmetic. Change it on the Orders page
  (`PATCH /api/shopify/orders/kind`); re-syncing never overwrites that choice.
- The column defaults to `retail`, so all 3,159 pre-existing orders count
  exactly as they did before.

**A $0 total is not proof an order was refunded.** `isIgnorableOrder` discards
$0 orders because a cancelled-by-full-refund order shows $0 — but a hand-built
order is $0 *on purpose*. Nine such orders between 11 Sept and 5 Nov 2026 were
dropped there and deducted nothing, leaving no trace in the app. Draft-originated
orders are now exempt from that rule.

Those nine (#3617 #3675 #3803 #3805 #3892 #3934 #4112 #4148 #4174) had **already
been subtracted by hand**, so on 9 Nov 2026 each was given a bare `ShopifyOrder`
row — `fulfilledAt` and `kind: donation`, and deliberately **no line items and no
`OrderDeduction` rows** — to stop the first sync deducting those 11 units a second
time. `fulfilledAt` alone satisfies sync's processed guard. The items are missing
on purpose: undo falls back to line-item quantities whenever an order has no audit
rows, so fabricating "processed" items would have let one Undo click invent stock
that was never deducted. Nothing claims the app moved that stock, so those units
are absent from `totalSold` and from the deduction log. Pressing Undo on one
clears `fulfilledAt` and, with no items left to guard it, lets the next sync
deduct it for real — the escape hatch if one of them turns out not to have been
handled after all.

**Draft orders need the `read_draft_orders` scope**, and the live token now HAS
it — verified against the live store on 1 Dec 2026, `draftOrders` returns rows.
Neither draft path has been exercised since the scope appeared, so if open
drafts still aren't listed that is a bug now, not a missing permission. Without
the scope `fetchOpenDraftOrders` and `fetchCompletedDraftLinks` both
fail, so open drafts aren't listed and the draft→order reconciliation doesn't
run — they fail together, which is why there's no half-working state. They used
to fail into a `console.error` nobody reads; both paths now report a warning to
the Orders page. **Completing the draft in Shopify and letting sync pick up the
real order works without the scope**, and is the path these orders actually take.

### Leaving an order off the pick list

The Orders page is a **picking list**: the "Canvases X/Y" and "Kits X/Y" headline
counts are what she physically pulls from inventory before packing. An order she
is not ready to pack yet — a wholesale order waiting on a ship date, say —
should not be in those numbers at all.

Each order card carries a checkbox, **ticked by default**, so the normal case
needs no clicks. Unticking it sets `ShopifyOrder.excludedAt` / `excludedReason`;
the card stays on the page, dashed and faded with a "Not today" chip, and the
Fulfill button is disabled. Re-ticking clears both columns.

This says **nothing about the order in Shopify**. Sync still fetches it, and
completing it later deducts stock normally. It is a note to herself about today's
packing session, not a state change on the sale.

Both failure modes it prevents are quiet ones, which is why the filter lives in
**one** place — `onPickList()` in `src/lib/order-pick-list.ts` (pure and
client-safe, so the page and the summary can't drift):

- **Inflated totals.** A 30-unit wholesale order adds 30 canvases to the counts,
  so she pulls stock for kits nobody is packing.
- **Starved allocation.** `calculateFulfillableOrders` walks orders oldest-first
  and eats inventory as it goes. An excluded order left in that walk consumes
  stock it will never use, and the orders she *is* packing read as short.

A bare `!order.locallyFulfilled` is the shape of the old bug — add the skip
filter through `onPickList`, never by hand.

**Unticking an order only moved the headline, not the lists.** The Canvases,
Kits and Supplies tabs each aggregated `data.orders` inline, with no filter at
all, so an order ticked "not today" kept every canvas and bag it wants on the
lists she pulls against. Measured on the live box office on 16 Nov 2026: the
Canvases tab read **33 units across 20 rows while the headline said 6**, and
Kits **30 across 18 against 4** — the headline was computed on the server,
which did filter, so the two halves of the same page disagreed by 5x. Three
copies of the same loop meant three chances to forget, so they now come from
`canvasPullList` / `kitPullList` / `supplyPullList` in
`src/lib/order-pull-list.ts` (pure, tested), which apply `onPickList`
themselves. Don't aggregate order items in the page again.

The server had the other half of the same bug: its totals tested `excludedAt`
alone, so an order **already deducted** still counted as owed. That window is
not hypothetical — it is every order between pressing Fulfill and Shopify
marking it shipped, which is exactly when she is packing. `isOnPickList` is
the per-order form of `onPickList`, for a caller walking orders as it builds
totals; the route uses it so there is one definition, not two.

Totals must also be aggregated **per design before being compared with stock**
on the order card, not item by item. One design can be two line items in one
order — the "+ kit" variant and the canvas-only one, which is what order #4262
is — and checked separately each sees the same untouched `canvasPrinted` and
passes. `hasEnoughKitsForOrder` already did this by pool;
`hasEnoughCanvasesForOrder` did not.

Three guards the exclude route (`PATCH /api/shopify/orders/exclude`) has to
respect, because an unpacked order usually has **no local row yet** and the route
must create one:

- **No `fulfilledAt`.** Sync's processed guard is `fulfilledAt != null OR
  items.some()`. Setting it on a bare row would make sync skip the order for
  good, and the sale would never deduct.
- **No line items**, for the same reason, and because undo falls back to
  line-item quantities when an order has no audit rows — fabricated items would
  let one Undo click invent stock. (Same reasoning as the nine hand-built draft
  orders above.)
- **Carry `kind` in on create.** Sync's `update` deliberately never overwrites
  `kind`, so a row created with the `retail` default would pin a wholesale order
  as retail forever and feed it into `retailDemandWhere()`.

The route returns 409 if `fulfilledAt` is already set — an order that shipped is
not a candidate for today's pick list either way.

The headline counts are computed **server-side**, so the page refetches after a
toggle rather than only ticking its local copy; otherwise the per-row figures and
the totals she pulls against disagree.

**A skip does not expire**, whatever the chip says. #4722 was unticked on Friday
12 Dec 2026 and was still unticked on the Sunday, so its Burgundy Polka Dots bag
never appeared on the Supplies tab she pulled from. It was the oldest order, so
it was the first card she went to pack. The lists dropped it **silently**. Each
of the three now names the parked orders it is not counting (`parkedOrders` in
`src/lib/order-pull-list.ts`), and a chip older than today reads "Off since
<date>" rather than "Not today". Skips were deliberately left sticky: making
them lapse overnight would put a wholesale order waiting on a ship date back
into the totals every morning, which is the failure skipping exists to prevent.

### Matching a line item to a supply

A Shopify line gives a product title and usually a variant. The **variant match
wins** — `resolveSupply` in `src/lib/supply-match.ts` (pure, tested). It is
strictly the more specific of the two matchers, because the title match throws
the variant away.

Every path that resolves a supply uses it: `/api/shopify/orders` (display) and
all three deduction paths — fulfil, webhook and sync. The deduction paths kept
the old title-first order until 18 Nov 2026, which is the same bug one step
worse: on the picking list a collision shows a wrong **number**, but in a
deduction it takes stock **off the wrong row**, deducting nothing from a retired
row holding 0 while the real bag leaves the building.

It was the other way round until 18 Nov 2026. "NEW! Project Bag" was renamed in
Shopify to plain **"Project Bag"**, which then collided exactly with the
long-dead 2026 supply row of the same name — retired, 0 in every location. The
title match won, the variant was never consulted, and every colourway reported
**0 stock** on the picking list while 245 sat at Andover. Order #4288 is the one
that surfaced it. Checked against all 5,102 historical order lines, flipping the
precedence changes exactly one other combination and that one is also a
correction (`Project Bag [Green]`, 49 units, 0 → Green Gingham, 10).

**A rename in Shopify breaks supply matching in two different ways, and only
one of them is visible.** A product that carries variants degrades to a *wrong
number*; a product with no variant (`Default Title`) matches nothing at all and
**disappears from the Supplies tab** rather than reading zero. The same rename
did both: the large bag became "Large Project Bag" while its row was still
"NEW! Large Project Bag", and no precedence rule can rescue a row nothing
matches — the supply had to be renamed. So when a Shopify product is renamed,
check the bare-titled ones too; they fail silently.

The three colourway rows still say "NEW!" and that is fine: `matchSupplyByVariant`
is substring-based, so it finds them regardless. The dead row is now
"Project Bag (retired)" — renamed, never deleted, because 174 historical order
lines point at it by id.

### Where a sale deducts from

An order draws on its own bucket first, then falls back to **Andover** bulk:

| Sale | Draws from | Then |
|------|-----------|------|
| online (`web`) | home (`canvasPrinted` / `kitsReady`) | Andover |
| in person (`pos`) | tote (`marketCanvasPrinted` / `marketKitsReady`) | Andover |
| **sip-and-stitch** (Ticket Tailor) | **home, always** | Andover |

A sip-and-stitch never touches the market tote — that stock is physically
reserved for craft markets — so the event page offers no location choice.

A POS sale does **not** fall back to home — market stock is deliberately
separate, moved to the tote as an explicit transfer, so it falls straight
through to Andover.

The split is computed by `drawFrom()` in `src/lib/stock-draw.ts` and recorded on
the `OrderDeduction` row as `canvasFromAndover` / `kitsFromAndover`, so an undo
puts each unit back where it came from.

Before the fallback existed the clamp stopped at the empty bucket and deducted
**nothing** — 55 deduction rows came up short that way, each a sale that left no
trace in any count. Note the cost of the fallback: a draw from Andover does not
mean anyone fetched anything, so the Andover count is only right again after the
next pickup.

**Supplies follow the same rule, but only since 18 Nov 2026.** All three
deduction paths — fulfil, webhook, sync — carried their own copy of the old
clamp (`Math.min(deduction, isPos ? marketQuantity : quantity)`) with no
fallback, so a bag sold from an empty tote deducted **nothing** while hundreds
sat at Andover. Worse than the canvas version, because there was no audit table
to come up short in: the units simply never moved and nothing displayed it. 15
of 33 supplies had sold more through a bucket than that bucket could ever have
held. Found while checking the new project bags.

All three now call `deductSupplies()` in `src/lib/supply-draw.ts`, which uses the
same `drawFrom` and writes a **`SupplyDeduction`** row — the sibling of
`OrderDeduction`, with `requested` / `deducted` / `fromAndover`.

A row is written **even when the draw took zero**. The undo has to tell "this
order ran and this supply had nothing to give" from "this order predates the
table", and a missing row is the only signal either way; `planSupplyRestore`
(pure, tested) depends on it. Undo previously incremented the **line-item
quantity** back into the primary bucket, so undoing an order that had run out
invented stock that never left the shelf. It now puts back what the row says was
taken, to the bucket the row names — never today's `isPos`, which the fulfil
POST overwrites on every call.

Unaudited orders — everything before 18 Nov 2026 — still fall back to line-item
quantities and today's bucket, which is the old behaviour unchanged. Nothing was
backfilled: the lost units are not recoverable from any record, so a physical
count is the only way to true up a supply that looks short.

### Stock history: every count change is logged

`stock_changes` holds one row per change to a stock count, on a design
(canvases and kits × home, tote, Andover), a kit pool or a supply. Each row has
the full set of counters **before and after**, plus a `source` and a `note`.
Read it on **Tools → Stock History** (`/inventory/stock-history`), or from
"Stock history →" on a design's kit page.

It exists because on 19 Dec 2026 Heart Matchbox read **0 canvases at home with
16 on the shelf**, and nothing could say when it went wrong. The books said 50
bought, 27 sold and 4 in the tote, so ~19 had gone missing from the count at
some point. Sales have audit tables. Hand edits, tote transfers, scripts and
direct SQL left no trace at all.

**A database trigger writes the rows, not the app** (`mm_log_stock_change` on
`designs`, `kit_groups` and `supplies`; SQL in `src/lib/stock-log-sql.ts`). That
is deliberate. A trigger records every writer, including one nobody remembered
to instrument, a one-off script, and Prisma Studio. The app's only job is to
say *why*: `labelStockChange(tx, source, note)` in `src/lib/stock-log.ts` sets
transaction-local settings that the trigger copies onto the row. A writer that
doesn't label still logs, as **"No reason given"**, so a gap in labelling shows
up on the page instead of hiding.

- **Label inside the same transaction as the write.** The settings are
  `set_config(..., true)`, which is local to the transaction. That is also what
  makes them safe behind pgbouncer: a session setting would leak to whoever
  got the connection next. Every stock-writing route labels today: the design
  and supply PATCH (what was asked for, plus the page from the Referer),
  fulfil, undo, the webhook, sync, the Ticket Tailor confirm, undo, late-signup
  and restore routes, and receiving and reversal.
- **A one-off script that moves stock should label too**, with
  `labelStockChange(tx, "script", "what and why")`. Otherwise its rows read as
  "No reason given" forever.
- **Installed with `scripts/install-stock-log.ts`.** It is a dry run by default:
  it installs inside a transaction, exercises the trigger against real rows,
  checks 14 things and rolls everything back, trigger included. `--write`
  installs and `--check` reports. Every statement is `CREATE OR REPLACE`, so
  re-running is safe and nothing is ever dropped. Prisma does not manage
  triggers, so `prisma db push` leaves them alone. The **table** has to be in
  `schema.prisma`, or db push would see it as a stray and want to drop it.
- **Logging can never fail a write.** The insert is wrapped and downgraded to a
  `WARNING`. A sale that cannot deduct is worse than a missing history row.
- **An editor save does not fire it.** The update triggers are `UPDATE OF` the
  stock columns only, and counters are read one by one rather than with
  `to_jsonb(NEW)`, which would copy `pixelData` on every change.
- **The page flags unlogged gaps.** If a row's `before` differs from the
  previous row's `after` for the same item, something changed the count
  without a row. The page shows that as an amber "Changed with no record"
  line (`unloggedGaps`).
- No foreign keys, and `entityName` is the name on the day: history must
  outlive the row and never block deleting a design.

The log starts on 19 Dec 2026. Its first row is the Heart Matchbox correction,
written by hand. Sales before that date are only in `OrderDeduction` (the Sales
Log).

### Selling loose thread

Thread sits in **two piles on purpose**, and they are physically separate:

| Pile | Column | Read by |
|------|--------|---------|
| kit thread | `InventoryItem.skeins` | stock alerts, bobbin analysis, reorder, kit requirements |
| retail bin | `Supply.quantity` (+ tote/Andover) | Shopify orders, the picking list |

A `Supply` row carrying `dmcNumber` + `threadSize` **is** loose thread; every
other supply has both null. Selling thread as a Supply rather than teaching the
deduction paths about `InventoryItem` means it inherits the whole existing
stack — `resolveSupply` matching, `deductSupplies` with the Andover fallback,
`SupplyDeduction` audit rows, `planSupplyRestore` undo, and the tote/Andover
chips on the Orders page — with no fourth deduction path.

Two numbers for one colour is the point, not a bug: it is the arrangement the
market tote already has. Stock moves between them **only** through
`planThreadTransfer` (`src/lib/thread-transfer.ts`, pure and tested), reached by
`PATCH /api/supplies/[id]` with `threadTransferDelta` — positive moves kit
thread into the retail bin, negative puts it back. It conserves the total and
clamps to the source pile. If it could ever increment one side without
decrementing the other it would invent skeins, and the inventing direction is
the dangerous one: kit planning would then size a thread order against skeins
that have already been sold and posted.

**Naming is load-bearing.** DMC codes nest inside one another — `33` is a
substring of 3325, 3348, 336 and 3033; `03` of 503 and 3033 — and
`matchSupplyByVariant` falls back to a substring test. A bare numeric variant
can therefore deduct the wrong colour silently: the Project Bag failure of
18 Nov, with 44 rows to hide in. So:

- Shopify variant `909 — Very Dark Emerald Green`, **never** a bare `909`.
- Supply row named `<variant> <product title>`, so the EXACT
  `<variant><product>` branch wins and the fallback is never reached.
- SKU `DMC-5-909`, keeping the `(dmcNumber, size)` dimension addressable.

`scripts/seed-thread-supplies.ts` runs the real matcher over every colour
against every live supply and **refuses to write** unless all of them resolve to
themselves. Do the same for any colour added later.

The schema has **no** `@@unique([dmcNumber, threadSize])`: adding one makes
`prisma db push` raise a data-loss warning, which this database does not take.
One row per colour+size is enforced in the seed script and the PATCH route
instead. A second row would split the retail count in half with neither half
looking wrong.

**Shopify thread stock is set by `scripts/set-thread-stock.ts`.** The token
gained `read_inventory`, `write_inventory` and `read_locations` on 3 Dec 2026
(app version `internal-tracker-4`; `scripts/check-shopify-scopes.ts` confirms
it). Before that it could not write inventory at all, so `create-thread-product.ts`
still creates variants tracked with a DENY policy and 0 on hand. That is the
safe failure: until a count is set, a variant reads "sold out" rather than
overselling thread that is sitting in kit inventory.

The script sets each colour's Shopify count to the home retail bin plus Andover,
which is what an online order can draw on. The market tote is left out. It
refuses unless Supply rows and variants match 1:1 by SKU, needs an explicit
`--location`, and skips any variant whose Shopify count is not 0, because a
number someone typed in the admin wins until a person decides otherwise. It is
an opening-stock tool, not a sync: after the first sale, Shopify and the app
each deduct on their own. The store has one location, 591 Tremont St.

### Shared kit pools

A "kit" is the **bag of thread**, not a canvas — assembling one doesn't consume
a canvas column, and selling a kit deducts a canvas *and* a kit.

When several designs call for the same thread, one bag serves any of them, so
they share a pool (`KitGroup`). **Canvases stay per-design**: only the thread is
interchangeable.

| Pool | Members | One bag |
|------|---------|---------|
| **Street Sign - Small** | Comm Ave, Mass Ave, Main Street | 1 x 909, 1 x BLANC, 1 x 310 bobbin (4yd) |
| **Street Sign - Large** | Boylston Street, Newbury Street | 2 x 909, 1 x BLANC, 1 x 310 bobbin (5yd) |

The split is on **raw** yardage, which is what you physically pack: the three
small signs need 23.8-26.7yd of 909 and fit one 27-yard skein, while Boylston
and Newbury need 33-34yd and do not. The yarn calculator rounds the *buffered*
figure up and so reports 2 skeins for all five — do not size a bag from it.
Main Street is tight at 26.7 of 27yd (1.1% spare).

Rules, all enforced in `src/lib/kit-pool.ts` (pure, client-safe) and
`src/lib/kit-group.ts` (writes):

- A member's own `kitsReady` / `marketKitsReady` / `kitsAndover` are held at
  **0**. The stock is on the group. Read it with `kitStockOf(design)`, never the
  columns directly.
- `kitStockOf` reports the **whole pool** to every member, because any bag fits
  any of them. Do not divide it for display.
- **Totalling across designs must use `totalKitStock`**, not a `reduce` — the
  same 11 bags reported on 5 designs sums to 55.
- Buying thread uses `sharedKitShare` (the even share), so a pool is counted
  once rather than once per member.
- Weeks-of-cover for a pooled design divides by the **combined** velocity of
  every member.
- Add or remove members with `scripts/create-kit-group.ts`, which refuses to
  write unless the members' colour sets match exactly.

**The Orders page was reading the zeroed columns.** `/api/shopify/orders`
selected `kitsReady` directly, so all five street signs reported **0 kits**
while three bags sat on the shelf — the exact failure the held-at-0 convention
is designed to make obvious rather than plausible. Fixed 16 Nov 2026.

Reporting the pool is only half of it, and the other half is the dangerous
half: once every member reports the whole pool, anything that budgets or totals
kits per design hands the same bags out once per member. So the Orders page's
allocation lives in `src/lib/order-allocation.ts` (pure, tested) and everything
there keys kits by `kitBudgetKey(item)` = `kitGroupId ?? designId`, and totals
need **before** comparing it with stock:

- Across orders — two orders for 2 bags each are not both packable from a pool
  of 3.
- Within one order — a basket of 2 Boylston + 2 Newbury checked item by item
  passes twice against the untouched pool of 3, then deducts 4.
- On a row's `X/Y` — `totalKitsNeeded` is the whole pool's demand written back
  to every member, because that is the only figure comparable with the pooled
  `kitsReady` shown beside it.
- In the headline counts — kit demand is keyed by pool server-side too.

Canvases are keyed by design throughout: only the thread is interchangeable.

**Do not merge pooled designs into one row.** The "Kits Needed" list was briefly
keyed by pool, on the reasoning that it is a list of interchangeable bags — and
it reported "2 x Boylston St" for one Boylston and one Newbury. The bags are
shared but the canvases are not, so one of each is two different things to pull
and has to stay two rows. The right fix is the one in place now: one row per
design, each showing the pool's bag count against the **pool's** total demand,
labelled "Shared bags · Street Sign - Large · 2 needed across Boylston St,
Newbury Street". Per-design demand on a pooled count is what invites pulling the
pool twice; hiding a design is worse.

### Packing the market tote

`src/lib/market-prep.ts` sizes the tote for the **busiest single market** seen
plus a buffer — not the average — because the sample is small and any day we
sold out understates demand. Three rules, all of which have been got wrong
before:

1. **A design's canvases and kits are never summed.** 3 canvases + 3 kits is not
   "6 in tote". Design rows carry no combined figure at all; `inTote` is for
   supplies, which have no such split.
2. **A design's kit target equals its canvas target** — one kit per canvas,
   *not* a second figure sized from the "+ kit" units alone. See below.
3. **Rows are matched by `designId`/`supplyId`, never by `productTitle`.**
   Titles are snapshots taken at fulfil time, so renaming a design orphaned its
   earlier market sales and dropped it off the packing list.

**Why kits match canvases.** Attach-rate sizing read Fenway Frank's market
history as 9 canvases but only 8 kits, so a tote holding exactly 9 and 8 was
"fully covered" — and since the list defaults to the **To-do** filter, the row
disappeared from the packing list entirely. The 9th buyer could take a canvas
but not a kit, and the only way to see the 8 was to switch to the Tote counts
tab. Across the live list the history put **11 of 46** kit targets below their
canvas target and **never once above**, so parity only ever raises a target.
The cost is small and bounded: +5 kits, plus 2 more for the five designs with no
market kit sale yet — all of which sell kits online, and four of which already
had kits in the tote. Bringing a canvas nobody can kit is the expensive mistake.

**Pooled kits are grouped by pool before being compared with stock.** This was
a known latent issue and it went live: `summary.kit.inTote` / `covered` /
`toPack` summed per-design figures, but a [shared kit pool](#shared-kit-pools)
reports the *whole pool* to every member — exactly the multiplication
`totalKitStock` exists to prevent. The note here said it was "not wrong today"
because no pool had two members on the list; the day Comm Ave and Mass Ave were
both on it, Street Sign - Small's **3 tote bags were counted as 6**, `covered`
with them, and the tote read three bags readier than it was (live figures:
inTote 196 → 193, toPack 28 → 29).

Only the **held** figures are grouped. Per-design `required` is right — 4
canvases across two members genuinely need 4 bags, since bags are
interchangeable, not shared — so it stays a plain sum, and `covered + toPack
=== required` still holds exactly. Tests pin all three.

**The tote holds three things and the page must report three.** Supplies were a
collapsed accordion below the design list, left out of both progress bars and
out of the To pack / Ready / All counts, so the page read "28 still to pack"
while 33 supply units were also short — the largest of the three shortfalls,
with one grey line as its only trace. Reported as missing entirely, which is
how this was found. Supplies are now a peer section with their own
`ReadyBar`, their own share of the filter counts, and their Andover stock, so
a short supply can say whether the units exist (fetch them) or do not (reorder,
or retire the row — `DMC Size 5 Pearl Cotton Thread` and `Project Bag
(retired)` are 20 of that 33 and can never be packed).

**A row matched to neither a design nor a supply is an unmatched SALE**, and
filing it under supplies made Mystery Mini — 35 units, the biggest unmatched
item — read as a supply nobody had stocked. They have their own section now:
the fix for them is matching, not packing.

**Both sub-views answer the same question the same way.** Tote counts showed
canvases and kits only, so a supply's tote count was reachable only from the
Supplies tab — a different screen, different layout, same question. It now
carries a Supplies section with the same market-scoped `CountStepper`, a
Market Supplies total, and sub-tab counts and search that span both lists.

### Where the restock targets come from

`Design.restockTarget` / `Design.kitRestockTarget` / `KitGroup.kitRestockTarget`
/ `Supply.restockTarget` used to be null on every row, so everything fell back
to the flat house defaults in `src/lib/stock-targets.ts` — 30 for any canvas,
10 for any kit. That number is wrong in both directions at once: Shamrock Intro
Kit wants ~40 and sat at 2, Ciao Bella wants 4 and sat at 32.

`scripts/suggest-home-targets.ts` sizes them from what actually sells (dry run
by default; `--write` stores them, `--undo --write` clears them). 355 rows were
written on 18 Dec 2026.

- **Demand is every NON-POS order, of every `kind`.** A POS sale draws the
  market tote and never touches home, so it is excluded. But wholesale and
  donations are deliberately **included**, unlike `retailDemandWhere()`: that
  fragment exists to stop a wholesale order reading as fresh retail demand when
  *forecasting*, and a 30-unit wholesale order empties the shelf exactly like
  30 retail ones. This is a shelf question.
- **Target = 3 weeks of cover + 2σ**, the fortnightly Andover cycle plus a week
  for a trip that slips. The rate is `max(last 4 weeks, 16-week average)`, so a
  surge raises a target and never lowers one. σ has a Poisson floor
  (`sqrt(mu)`), because a slow mover selling 0,0,1,0,2 has a tiny observed
  spread and would otherwise get a target of 1.
- **The stored number is the home target PLUS the tote**, because the column
  means "home + market tote" (`stock-targets.ts`) and the alerts and pickup
  pages compare against `home + tote`. Storing the bare home figure sets every
  target short by the tote. A row wanting nothing stores a flat **0**, not
  0 + tote, or a dead design reads "low" the moment its last market unit sells.
- Only complete Monday-start Boston weeks are measured; four days of the
  current week looks like a collapse in demand.
- **The targets have no date on them and they expire.** December is a holiday
  surge: the same run reports a `january_target` column about 40% lower. Re-run
  the script rather than trusting a stored number into a new season.
- Sip-and-stitch is **not** sized into any target — it draws home, in one
  lump, and is pulled per event. The 14 Dec Aeronaut event took 52 canvases and
  53 bags out of home in one night.

### Kit Features
- View kit requirements for each design
- Track "kits ready" (assembled kits)
- Track "canvases printed"
- Thread inventory is managed **manually** on the inventory page — making a kit
  does not auto-deduct thread (there is no in-app "assemble kit" flow)

## Database Schema

```prisma
model Design {
  id           String
  name         String
  pixelData    Bytes        // Compressed grid
  folderId     String?      // Folder organization
  tags         DesignTag[]  // Tag relations
  kitSales     KitSale[]    // Sale history
  kitsReady    Int          // Assembled kits count
  canvasPrinted Int         // Printed canvases
  isDraft      Boolean
  deletedAt    DateTime?    // Soft delete
  // ... dimensions, settings
}

model Folder {
  id       String
  name     String
  parentId String?    // Nested folders
  designs  Design[]
}

model Tag {
  id      String
  name    String
  color   String
  designs DesignTag[]
}

model InventoryItem {
  id        String
  dmcNumber String
  size      Int      // 3 (for 13ct designs) or 5 (for 14/18ct designs)
  skeins    Int      // Stock count
}

model KitSale {
  id       String
  designId String
  items    KitSaleItem[]  // Thread deductions
  note     String?
}

model CanvasPreset {
  id           String
  name         String
  widthInches  Float
  heightInches Float
}
```

## Environment Variables

```env
# Database
DATABASE_URL=postgresql://...
DIRECT_URL=postgresql://...

# Session (for iron-session)
SESSION_PASSWORD=your-32-char-secret

# Cloudinary (optional)
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

# Analytics: set to "true" ONLY after the Shopify token is granted the
# read_customers scope. When true, order queries fetch `customer { id }` and the
# repeat-customer metric keys on the real per-person id instead of billing name.
# Leave unset/false otherwise — requesting the field without the scope errors the
# whole Shopify query and breaks the analytics dashboard.
#
# The scope IS granted as of 1 Dec 2026 (`customer { id }` returns an id on a
# live order), so this can be flipped to true whenever someone wants the
# repeat-customer metric keyed properly. It is still false only because nobody
# has checked what the number does once it stops keying on billing name.
SHOPIFY_READ_CUSTOMERS=false
```

## Common Commands

```bash
npm run dev          # Start development server
npm run build        # Build for production
npm run db:push      # Push schema changes
npm run db:seed      # Seed DMC colors
npm run db:studio    # Open Prisma Studio
```

## Workflows

### Creating a New Design
1. Click "New Design" on home page
2. Choose canvas size (preset or custom)
3. Draw/import design
4. Save (auto-saves every 30 seconds)

### Tracking Inventory
1. Go to Inventory page
2. Add thread stock by DMC number
3. Colors in stock show green dot in color picker

### Making Kits
1. Assemble kits by hand, then bump "Kits Ready" on the Kits or Inventory page
2. Subtract the thread you used from the Inventory page (thread is manual —
   nothing auto-deducts it)

### Batch Operations
1. Click "Select" to enter selection mode
2. Check multiple designs
3. Use toolbar to move/tag/delete in bulk

---

## SYNC WITH PUBLIC APP

This project shares core libraries with the **public SaaS app** at:
`/Users/andrewimrie/Documents/modern-mesh`

### Files That MUST Be Kept In Sync

As of 22 Dec 2026 the public app was brought up to date with this one (its
`revival` branch). These files are **byte-identical** in both projects; when
you change one, copy it across with `git show HEAD:<path>` (never from a
working tree with someone's unfinished edits in it) and run both test suites.

| File | Purpose |
|------|---------|
| `src/lib/store.ts` | Zustand editor state - layers, tools, history (one undo step per edit; `historyTipLayers`) |
| `src/lib/color-utils.ts` | Image processing, color quantization, grid operations |
| `src/lib/dmc-pearl-cotton.ts` | DMC color database (480 colors) — **imports `./dmc-measured`** |
| `src/lib/dmc-measured.ts` | Measured skein readings that override the literal hexes |
| `src/lib/shapes.ts` | Heart, star, circle shape rendering |
| `src/lib/text-renderer.ts` | Text to pixel conversion |
| `src/lib/symbols.ts` | Symbols for stitch charts |
| `src/lib/stitch-preview.ts` | Canvas & completed stitch preview rendering — **imports `./stitch-shading`** |
| `src/lib/stitch-shading.ts` | The finished-preview lighting and colour maths |
| `src/lib/layer-persistence.ts`, `restore-layers.ts`, `design-layers.ts` | Keeping layers between sessions |
| `src/lib/history-restore.ts` | Back/Forward reloads a design from the server instead of the router's cached copy, whose first stroke saved over newer work |
| `src/lib/leave-save.ts` | Reopening a design waits for the save sent on leaving it, instead of opening the copy from before it |
| `src/lib/image-layer.ts`, `placed-design.ts`, `layer-import.ts` | Import a photo or a saved design as a layer |
| `src/lib/stray-stitches.ts`, `src/components/StrayChoice.tsx`, `src/components/editor/StrayPanel.tsx` | Stray-stitch tidy (Tidy in the toolbar); `image-layer.ts` imports it, so copy both |
| `src/lib/inches.ts` | Sizes as people read them; `MetricsPanel.tsx` imports it |
| `src/lib/round-canvas.ts`, `editor-tools.ts` | Round ornament guide; tool helpers |
| `src/lib/canvas-shapes.ts`, `shape-memory.ts`, `src/components/editor/ShapePicker.tsx` | Finished-shape outlines; `store.ts` and `RoundGuide.tsx` import them, so copy all |
| `src/lib/mirror-draw.ts` | Mirror drawing; `store.ts` and `PixelCanvas.tsx` import it |
| `src/lib/canvas-cursor.ts`, `text-on-color.ts` | Drawing with the keyboard (`PixelCanvas.tsx` imports it); black or white text on a thread color |
| `src/lib/chart-art.ts`, `alphabets.ts`, `alphabet-script.ts`, `monogram.ts`, `motifs.ts`, `borders.ts`, `chart-placement.ts`, `src/components/editor/TextDialog.tsx`, `ShapeDialog.tsx`, `ChartControls.tsx` | Stitch letters, monograms, motifs and borders. `chart-placement.test.ts` lacks one floss line here |
| `src/lib/photo-crop.ts`, `src/components/CropBox.tsx` | The crop box on From Photo: mouse, touch and arrow keys |
| `src/components/Tooltip.tsx`, `Toast.tsx`, `Modal.tsx` | Tooltips (with accessible names), toasts, dialogs |
| `src/components/editor/DesignPreview.tsx` | Not identical at the moment: public's has an optional `prepareDownload`. Preview modal with canvas/completed tabs |
| `src/components/editor/PixelCanvas.tsx` | Canvas drawing with touch gesture detection. It draws no reference photo of its own: this app passes a design's as `underlay` (`src/hooks/useReferenceUnderlay.ts`), the public app its tracing photo |
| `src/components/editor/Toolbar.tsx`, `LayersPanel.tsx`, `MetricsPanel.tsx`, `MobileBottomBar.tsx` | Editor chrome |
| `src/components/editor/AddShapeDialog.tsx`, `AddTextDialog.tsx`, `PatternRepeatDialog.tsx` | Dialogs |
| `src/components/editor/DesignPicker.tsx`, `ReplaceColorDialog.tsx`, `RoundGuide.tsx` | Dialogs and the round guide |
| the tests of all of the above | `store-history`, `stitch-shading`, `round-canvas`, `canvas-shapes`, `shape-memory`, `mirror-draw`, `canvas-cursor`, `text-on-color`, `alphabets`, `monogram`, `motifs`, `borders`, `ChartDialogs`, `shapes`, `text-renderer`, `editor-tools`, `layer-import`, `image-layer`, `placed-design`, `layer-persistence`, `restore-layers`, `history-restore`, `leave-save`, `Tooltip` |

**Shared, but deliberately different.** Port a fix by hand; never copy the
file over, or one app loses what only it has:

| File | Internal has | Public has |
|------|--------------|------------|
| `src/lib/yarn-calculator.ts`, `threads.ts` | 13/14/18ct, thread sizes, bobbin thresholds. `threads.ts` is a stub (Size 5 only) so `store.ts` can stay identical | The thread chosen per design, in `threads.ts`. 8 mesh counts and `MESH_INFO`. The 14 and 18ct rates must agree; public's 16ct comes from the same model, 22/24ct are uncalibrated |
| `src/hooks/useAutoSave.ts` | the offline IndexedDB queue | the same save/retry/"Not saved" logic without it |
| `src/lib/first-save.ts`, `src/hooks/useFirstSave.ts` | the new design's own id; waits for the connection when offline | the plan-limit message |
| `src/components/editor/ImageImport.tsx` | — | two optional props that gate photo import by plan |
| `src/components/editor/CanvasResize.tsx` | read-only mesh | a mesh dropdown; its history entries record `meshCount` |
| `src/components/Breadcrumb.tsx` | dark only | light and dark |
| `src/components/editor/ColorPicker.tsx`, `ColorSwatch.tsx` | stock, unbuyable and restricted colours | palette ideas and saved palettes |
| `src/components/editor/Header.tsx`, `index.tsx`, `ExportPanel.tsx` | Kit link, offline indicator, print exports, a first save that carries its own id and can wait in the offline queue | AI, shopping list, share, shortcuts help, onboarding tour, plan gating, watermarks |
| `src/lib/pdf-export.ts` | print order and print-colour compensation | watermarks |

`dmc-pearl-cotton.ts` and `dmc-measured.ts` are **one unit**: the palette does
`import { MEASURED } from "./dmc-measured"`, so copying the palette alone breaks
the public app at module resolution — on the file every editor screen imports,
which means the whole app, not one feature. Copy both, always.

The rest of the palette-accuracy work is deliberately **internal-only and NOT
synced**: `src/lib/dmc-provenance.ts`, `src/lib/dmc-palette-checks.ts`, its test,
and `src/app/tools/palette-review/`. They are tooling for deciding what a hex
should be — a question answered once, here, by the people holding the skeins —
and nothing in the shared palette imports them, so the public app builds without
them. Do not copy them over "for symmetry".

### The kit catalogue the public app reads

The public app's kit pages (`/kit/<canvas>`, and `/k/<code>` behind the QR
codes) read `src/data/kit-catalog.json` **in the public repo**, written by
`scripts/export-app-catalog.ts` here:

```bash
npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/export-app-catalog.ts \
  --out=../modern-mesh/src/data/kit-catalog.json      # --dry to only report
```

- **Read-only** against this database. It matches every "Needlepoint Canvas"
  on the storefront to its design with `resolveDesign`, and carries the chart,
  the kit's thread (the pool's bag for the street signs, refused if the bag's
  colours differ from the chart's) and a snapshot of the product.
- **This repo is public on GitHub**, so the script refuses an `--out` inside
  it. Never commit charts or the catalogue here.
- Entries are merged **by design**, not handle: a canvas that leaves the shop
  is kept (`onSale: false`), and a renamed product keeps its old handle in
  `aliases`, because a printed code must never stop working.
- A new canvas reaches the public app only when this is re-run and the public
  app deployed. Run it before a new design's canvases are printed.

### Files Unique to This Project (Internal App)

- `src/lib/session.ts` - iron-session auth (simpler than Supabase)
- `src/lib/shopping-list-export.ts` - Shopping list export
- `src/app/api/inventory/` - Inventory management
  - `route.ts` - CRUD for inventory items
  - `alerts/route.ts` - Stock alerts (coverage vs on-hand stock, which is manual)
  - `bobbin-analysis/route.ts` - Bobbin pre-make analysis
- `src/app/api/folders/` - Folder management
- `src/app/api/tags/` - Tag management
- `src/app/inventory/` - Inventory page (threads, kits, alerts, bobbins tabs)
- `src/app/kits/` - Kits overview page

### Features Only in Public App (NOT here)

These features exist in the public app but NOT in this internal app:

- Supabase authentication (we use iron-session)
- Stripe payments/subscriptions
- AI design generation (OpenAI)
- Multi-user support (userId)
- Watermarks on exports
- Color palette suggestions
- Subscription feature gating

### Differences From Public App

| Aspect | Internal App | Public App |
|--------|-------------|-----------|
| Auth | iron-session | Supabase + Google OAuth |
| Multi-user | No | Yes |
| Payments | None | Stripe subscriptions |
| Folders/Tags | Yes | No |
| Inventory | Yes (manual thread stock) | No |
| Kit tracking | Yes (kits ready / canvases) | No |
| AI Features | No | Yes (Creator plan) |
| Watermarks | No | Yes (free tier) |

---

## Development Notes

### Look of the app

- **Colours are remapped in the theme** (`@theme` in `src/app/globals.css`, the
  same in both apps): `slate-*` is a true neutral and `rose-*` is one muted
  burgundy. Burgundy is for the main action on a screen. Selected and toggled
  states are ink (`bg-slate-900 text-white dark:bg-white dark:text-slate-900`),
  links are ink with an underline, and red/amber/green mean status only.
- **Depth is a 1px border.** The `shadow-*` utilities draw a hairline ring.
- **Anything pressed on a phone is at least 40px**, stock steppers above all: a
  wrong press there is a wrong count. Desktop sizes come back at `md:`.
- **Every dialog is a `<Modal onClose>`** (`src/components/Modal.tsx`), never a
  bare `fixed inset-0` div. It handles Escape, focus and the screen reader name,
  and stops the editor's shortcuts from editing the canvas behind the dialog.
- Icons come from `lucide-react`, never emoji. Numbers, sizes and other
  metadata are `font-mono`.
- Most pages here were built dark-only. Their root carries a `dark` class so
  shared pieces inside them (the section nav, the mesh filter) use their dark
  colours when the system theme is light. Drop it if a page gets a light mode.

### Adding Features to Both Apps

If adding a feature that should be in both apps:
1. Implement in whichever app you're working in
2. Copy the shared lib files to the other app
3. Adapt any UI components as needed (different auth, different features)

### Inventory Integration

The color picker shows stock status:
- Green dot = in stock
- Dimmed = not in stock
- This helps when designing to prefer colors you have

### Kit Calculations

Kit requirements are calculated from the design:
1. Count stitches per color
2. Calculate yards needed (yarn-calculator.ts)
3. Add buffer percentage (tiered - see below)
4. Round up to whole skeins

### Yarn Calculator - Tiered Buffer System

The buffer percentage scales down for larger yarn amounts to prevent unnecessary skein purchases:

```typescript
// Small amounts (<10 yards): Full buffer (e.g., 30%)
// Medium amounts (10-27 yards): 60% of buffer (e.g., 18%)
// Large amounts (>27 yards): 40% of buffer (e.g., 12%)
```

This prevents scenarios like: 50 yards + 30% buffer = 65 yards = 3 skeins (when 2 should suffice)

### Touch Gesture Detection

The PixelCanvas uses a delayed commit system to distinguish scroll/zoom from drawing:

```typescript
// Thresholds
SCROLL_THRESHOLD = 12px    // Movement beyond this = scroll
SCROLL_TIME_THRESHOLD = 150ms  // Time before commit = likely scroll

// On touch start: queue the draw action
// On touch move: if movement > threshold, cancel draw
// On touch end: if time < threshold AND no scroll detected, commit draw
```

This prevents accidental color placement when scrolling or zooming on touch devices.

### Session Auth

Simple password auth:
```typescript
// Login sets session
await session.save()

// Protected routes check session
if (!session.isLoggedIn) redirect('/login')
```

### Soft Delete (Trash)

Designs aren't permanently deleted immediately:
1. Delete sets `deletedAt` timestamp
2. Design moves to "Trash" view
3. Cron job permanently deletes after 30 days
4. Can restore from trash
