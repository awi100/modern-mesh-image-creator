/**
 * Load the DFS and Alibaba purchase history.
 *
 * The sibling of import-sanhome.ts, and the same contract: COST ONLY. It
 * creates purchase orders, lines and cost layers, and does NOT touch a single
 * quantity column. These goods were received months ago and are already
 * counted; replaying them as receipts would double every bag and every needle
 * minder in the building.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/import-suppliers.ts             # dry run
 *   npx tsx --tsconfig tsconfig.json scripts/import-suppliers.ts --matches   # + every line's target
 *   npx tsx --tsconfig tsconfig.json scripts/import-suppliers.ts --write
 *   npx tsx --tsconfig tsconfig.json scripts/import-suppliers.ts --reconcile # re-point stored rows
 *   npx tsx --tsconfig tsconfig.json scripts/import-suppliers.ts --undo
 *
 * Re-running is safe: an invoice already loaded (same supplier, number and
 * date) is skipped rather than duplicated.
 *
 * Two things this file does that the Sanhome import does not:
 *
 *   - A kit line can belong to a POOL rather than a design. DFS bills
 *     "Street Sign-Small" — one bag that fits any of three designs — and the
 *     members' own kit columns are held at 0, so the cost belongs on the
 *     KitGroup. Keying it to one member prices stock that member does not
 *     hold; keying it to all three multiplies the purchase by three.
 *
 *   - A supply line can cover SEVERAL Supply rows. One Alibaba line buys 2,400
 *     needle minders across seven designs, which we track one row per design.
 *     splitUnitsEvenly divides it, conserving the quantity exactly, and each
 *     share becomes its own line and layer at the same rate.
 */

import { prisma } from "../src/lib/prisma";
import dfsData from "./data/dfs-invoices.json";
import alibabaData from "./data/alibaba-supply-invoices.json";
import {
  allocateCosts,
  landedUnitCost,
  round2,
  splitUnitsEvenly,
} from "../src/lib/costing";

const WRITE = process.argv.includes("--write");
const UNDO = process.argv.includes("--undo");
const RECONCILE = process.argv.includes("--reconcile");
const MATCHES = process.argv.includes("--matches");

/** Supplier wording vs what we call the design. Each one is a judgement, so
 *  each one is written down rather than left to a looser matcher.
 *
 *  The nine "<X> Intro" entries are the whole 13ct line: DFS drops the "Kit"
 *  that the design names carry, so not one of them matches on its own. These
 *  are the thread bags whose cost the valuation was missing entirely. */
const ALIASES: Record<string, string> = {
  "heart intro": "Heart Intro Kit",
  "whale intro": "Whale Intro Kit",
  "horseshoe intro": "Horseshoe Intro Kit",
  "paw print intro": "Paw Print Intro Kit",
  "lightning intro": "Lightning Intro Kit",
  "pretzel intro": "Pretzel Intro Kit",
  "palm tree intro": "Palm Tree Intro Kit",
  "duck intro": "Duck Intro Kit",
  // Distinct from the 18ct "Shamrock" on invoice 18398. Both are on the books
  // at once, which is why the mesh is carried through to the picker.
  "shamrock intro": "Shamrock Intro Kit",
  // The same five the Sanhome import needs, for the same reasons.
  "jet lagged": "Jet Lagged Bag Tag",
  "goose with flower": "Goose with Sunflower",
  "emotional baggage": "Emotional Baggage Bag Tag",
  "gingerbread house ornament": "Gingerbread Ornament",
  "christmas lights dog": "Holiday Pup",
  "heart match box": "Heart Matchbox",
  // DFS's name for Winter Pup, confirmed by the owner. The alias is not a
  // convenience here, it is the only thing stopping a wrong match: there IS a
  // design called exactly "Winter Weiner Dog" — a 14ct archived draft holding
  // 0 canvases — so without this the exact matcher books an 18ct bill against
  // a retired namesake and reports itself as matched. The "Elephant with
  // Flowers" failure, one more time.
  "winter weiner dog": "Winter Pup",
  // norm() strips the accent, so "Après Ski" becomes "aprsski" while DFS's
  // "APRES SKI" becomes "apresski" — two strings that can never meet. The
  // alias hands the matcher the exact stored name instead.
  "apres ski": "Après Ski",
};

/** Supplier wording vs the shared kit pool. A pooled bag's cost belongs to the
 *  KitGroup, never to a member design. */
const POOL_ALIASES: Record<string, string> = {
  "street sign-small": "Street Sign - Small",
  "street sign large": "Street Sign - Large",
};

/** Does this data file assert its supplier charges no payment fee? */
const declaresNoPaymentFee = (file: object) =>
  (file as { noPaymentFee?: boolean }).noPaymentFee === true;

const norm = (s: string) =>
  s.toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9]/g, "").trim();

/** What gets stored as supplierDescription, and the key --reconcile matches a
 *  stored line by. The supplier's own words are kept, but a supply line is
 *  suffixed with the row it landed on, because supply lines are routinely
 *  indistinguishable on the invoice: Kimis bills ten identical "Needle minder
 *  + paper card" lines and Ningbo four identical "Super Snips". Without the
 *  suffix every one of those is an ambiguous match and reconcile skips them
 *  all — which looks like "nothing to correct" rather than "cannot tell". */
const descFor = (l: { kind: string; name: string; targetName: string | null }) =>
  l.kind === "supply" && l.targetName ? `${l.name} — ${l.targetName}` : l.name;

/** One invoice line, after any split, in the shape the writer wants. */
interface PlanLine {
  kind: string;
  name: string;
  mesh: number | null;
  designId: string | null;
  kitGroupId: string | null;
  supplyId: string | null;
  targetName: string | null;
  targetMesh: number | null;
  how: string;
  qty: number;
  unit: number;
  allocated: number;
  landed: number;
  note?: string;
}

interface SrcInvoice {
  supplier: { name: string; contact?: string; currency?: string; notes?: string };
  number: string;
  date: string;
  freight: number;
  duties: number;
  otherCost: number;
  paid: { date: string; amount: number; second?: { amount: number } };
  notes: string[];
  /** False when the money has been paid and the goods are not in the building
   *  yet. Such an invoice gets its purchase order and its lines — the money is
   *  on record — and NO cost layer, because a layer asserts that the stock is
   *  here to be valued. Receive it later with scripts/receive-invoice.ts. */
  received: boolean;
  /** Transcribed line totals, asserted against what the lines actually sum to. */
  expectedGoods?: number;
  expectedTotal?: number;
  /** True when the file asserts this supplier charges no payment fee, so
   *  `paid` must equal `expectedTotal` exactly. DFS invoices in dollars do;
   *  the Alibaba orders carry a real ~2.99% fee, and asserting there would
   *  reject four correct invoices. */
  noPaymentFee?: boolean;
  lines: {
    name: string;
    qty: number;
    unit: number;
    kind: string;
    mesh?: number;
    supply?: string | null;
    splitAcross?: string[];
    note?: string;
  }[];
}

/** Both files into one shape. DFS is single-supplier with the supplier at the
 *  top; the Alibaba file carries a supplier on every invoice, because each of
 *  those orders is from a different factory. */
function sources(): SrcInvoice[] {
  const out: SrcInvoice[] = [];

  for (const inv of dfsData.invoices as any[]) {
    out.push({
      supplier: dfsData.supplier,
      number: inv.number,
      date: inv.date,
      freight: inv.freight ?? 0,
      duties: 0,
      otherCost: 0,
      paid: inv.paid,
      notes: [inv.freightNote, inv.receivedNote, inv.note].filter(Boolean),
      received: inv.received !== false,
      expectedGoods: inv.expectedGoods,
      expectedTotal: inv.expectedTotal,
      noPaymentFee: declaresNoPaymentFee(dfsData),
      lines: inv.lines,
    });
  }

  for (const inv of alibabaData.invoices as any[]) {
    out.push({
      supplier: inv.supplier,
      number: inv.number,
      date: inv.date,
      freight: inv.freight ?? 0,
      duties: inv.duties ?? 0,
      otherCost: inv.otherCost ?? 0,
      paid: inv.paid,
      notes: [inv.freightNote, inv.receivedNote, inv.note].filter(Boolean),
      received: inv.received !== false,
      expectedGoods: inv.expectedGoods,
      expectedTotal: inv.expectedTotal,
      noPaymentFee: declaresNoPaymentFee(alibabaData),
      lines: inv.lines,
    });
  }

  return out;
}

async function main() {
  // Print versions are excluded outright: a rendering artefact of a real
  // design, never something a supplier ships, and the paren-stripping matcher
  // collides "Anchor (18ct) (Print)" with "Anchor".
  const designs = await prisma.design.findMany({
    where: { deletedAt: null, printVersionOf: null },
    select: { id: true, name: true, meshCount: true, archivedAt: true },
  });
  const byExact = new Map<string, typeof designs>();
  const byNorm = new Map<string, typeof designs>();
  for (const d of designs) {
    const e = d.name.toLowerCase().trim();
    byExact.set(e, [...(byExact.get(e) ?? []), d]);
    const n = norm(d.name);
    byNorm.set(n, [...(byNorm.get(n) ?? []), d]);
  }

  /** Prefer a live design of the right mesh over an archived or wrong-mesh
   *  namesake. Several designs exist in both 13ct and 18ct, and the 14ct
   *  archives hold nothing. */
  const pick = (cands: typeof designs, mesh?: number | null) => {
    if (cands.length === 1) return cands[0];
    const live = cands.filter((c) => !c.archivedAt);
    const pool = live.length ? live : cands;
    return pool.find((c) => c.meshCount === mesh) ?? pool[0];
  };

  const resolveDesign = (name: string, mesh?: number | null) => {
    const alias = ALIASES[name.toLowerCase().trim()];
    if (alias) {
      const e = byExact.get(alias.toLowerCase().trim());
      if (e) return { design: pick(e, mesh), how: "alias" };
      const c = byNorm.get(norm(alias));
      if (c) return { design: pick(c, mesh), how: "alias~" };
    }
    const e = byExact.get(name.toLowerCase().trim());
    if (e) return { design: pick(e, mesh), how: "exact" };
    const c = byNorm.get(norm(name));
    if (c) return { design: pick(c, mesh), how: "loose" };
    return { design: null, how: "none" };
  };

  const groups = await prisma.kitGroup.findMany({ select: { id: true, name: true } });
  const groupByNorm = new Map(groups.map((g) => [norm(g.name), g]));
  const resolvePool = (name: string) => {
    const alias = POOL_ALIASES[name.toLowerCase().trim()];
    return groupByNorm.get(norm(alias ?? name)) ?? null;
  };

  const supplies = await prisma.supply.findMany({ select: { id: true, name: true } });
  const supplyByNorm = new Map(supplies.map((s) => [norm(s.name), s]));
  const resolveSupply = (name: string) => supplyByNorm.get(norm(name)) ?? null;

  const unresolved: { invoice: string; name: string; qty: number; value: number }[] = [];
  const flags: string[] = [];
  const ambiguous: string[] = [];
  // A transcribed total that disagrees with its own lines means a typed
  // quantity or rate is wrong, and every figure downstream of it — the
  // allocation, the landed cost, the layer — is wrong with it. Collected and
  // refused rather than warned about, because nothing later would notice.
  const arithmetic: string[] = [];
  const plans: {
    src: SrcInvoice;
    goods: number;
    carried: number;
    invoiced: number;
    paidTotal: number;
    fee: number;
    toAllocate: number;
    lines: PlanLine[];
  }[] = [];

  for (const src of sources()) {
    // Every line expanded to its real targets BEFORE the allocation runs, so
    // freight lands on the rows that will hold it and the rounding remainder
    // is settled once over the final set rather than twice.
    type Expanded = {
      src: SrcInvoice["lines"][number];
      qty: number;
      targetSupply: string | null | undefined;
    };
    const expanded: Expanded[] = [];
    for (const l of src.lines) {
      if (l.splitAcross?.length) {
        const shares = splitUnitsEvenly(l.qty, l.splitAcross);
        for (const s of shares) {
          expanded.push({ src: l, qty: s.quantity, targetSupply: s.id });
        }
      } else {
        expanded.push({ src: l, qty: l.qty, targetSupply: l.supply });
      }
    }

    const goods = round2(expanded.reduce((s, e) => s + e.qty * e.src.unit, 0));
    const carried = round2(src.freight + src.duties + src.otherCost);
    const invoiced = round2(goods + carried);
    const paidTotal = round2(src.paid.amount + (src.paid.second?.amount ?? 0));
    // Derived from what was actually paid, never an assumed rate: Alibaba's
    // 2.99% is a published number but the charge is what landed on the card.
    const fee = round2(paidTotal - invoiced);
    const toAllocate = round2(carried + fee);

    // The file's own arithmetic, checked against the lines it was derived
    // from. `expectedGoods` is what the lines must sum to and `expectedTotal`
    // is that plus freight — so this catches a mistyped quantity or rate,
    // which the paid/invoiced comparison alone does not: `fee` silently
    // absorbs any difference and would book a transcription error as an
    // Alibaba payment fee.
    const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
    if (src.expectedGoods != null && !near(goods, src.expectedGoods))
      arithmetic.push(
        `  ${src.number}: lines sum to $${goods.toFixed(2)}, file says expectedGoods $${src.expectedGoods.toFixed(2)}`,
      );
    if (src.expectedTotal != null && !near(invoiced, src.expectedTotal))
      arithmetic.push(
        `  ${src.number}: goods + carried = $${invoiced.toFixed(2)}, file says expectedTotal $${src.expectedTotal.toFixed(2)}`,
      );
    // Only where the file states there is no payment fee. Asserting it
    // everywhere would reject the four Alibaba invoices, whose ~2.99% fee is
    // real and is exactly what `fee` exists to carry.
    if (src.noPaymentFee && src.expectedTotal != null && !near(paidTotal, src.expectedTotal))
      arithmetic.push(
        `  ${src.number}: paid $${paidTotal.toFixed(2)} vs expectedTotal $${src.expectedTotal.toFixed(2)}` +
          ` — this file declares noPaymentFee, so those two must agree`,
      );

    const alloc = allocateCosts(
      expanded.map((e, i) => ({ id: String(i), quantity: e.qty, unitCost: e.src.unit })),
      toAllocate,
      "value",
    );

    const lines: PlanLine[] = expanded.map((e, i) => {
      const l = e.src;
      const allocated = alloc.get(String(i)) ?? 0;

      let designId: string | null = null;
      let kitGroupId: string | null = null;
      let supplyId: string | null = null;
      let targetName: string | null = null;
      let targetMesh: number | null = null;
      let how = "none";

      if (l.kind === "supply") {
        // A split share names its own Supply row; an unsplit line names one or
        // explicitly names none.
        if (e.targetSupply) {
          const hit = resolveSupply(e.targetSupply);
          if (hit) {
            supplyId = hit.id;
            targetName = hit.name;
            how = l.splitAcross ? "split" : "supply";
          } else {
            how = "supply!";
          }
        }
      } else {
        const pool = resolvePool(l.name);
        if (pool) {
          kitGroupId = pool.id;
          targetName = pool.name;
          how = "pool";
        } else {
          const r = resolveDesign(l.name, l.mesh);
          if (r.design) {
            designId = r.design.id;
            targetName = r.design.name;
            targetMesh = r.design.meshCount;
          }
          how = r.how;
        }
      }

      if (!designId && !kitGroupId && !supplyId) {
        unresolved.push({
          invoice: src.number,
          name: e.targetSupply ?? l.name,
          qty: e.qty,
          value: round2(e.qty * l.unit),
        });
      }
      // Keyed on the INVOICE line, not the split share: one note about a
      // 2,400-unit order should be read once, not seven times.
      if (l.note) {
        const tag = `  ${src.number} ${l.name}:`;
        if (!flags.some((f) => f.startsWith(tag))) flags.push(`${tag}\n      ${l.note}`);
      }

      return {
        kind: l.kind,
        name: l.name,
        mesh: l.mesh ?? null,
        designId,
        kitGroupId,
        supplyId,
        targetName,
        targetMesh,
        how,
        qty: e.qty,
        unit: l.unit,
        allocated,
        landed: landedUnitCost(e.qty, l.unit, allocated),
        note: l.note,
      };
    });

    // Two lines of one invoice sharing a description are invisible to
    // --reconcile, which skips an ambiguous match. Catching it here means a
    // future invoice shape fails loudly instead of quietly losing the ability
    // to be corrected.
    const seen = new Map<string, number>();
    for (const l of lines) seen.set(descFor(l), (seen.get(descFor(l)) ?? 0) + 1);
    for (const [d, n] of seen)
      if (n > 1) ambiguous.push(`  ${src.number}  "${d}" appears on ${n} lines`);

    plans.push({ src, goods, carried, invoiced, paidTotal, fee, toAllocate, lines });
  }

  // ---- report -------------------------------------------------------------
  const allLines = plans.flatMap((p) => p.lines);
  const resolvedCount = allLines.filter(
    (l) => l.designId || l.kitGroupId || l.supplyId,
  ).length;

  console.log(
    `${plans.length} invoices, ${allLines.length} lines after splitting ` +
    `(${sources().reduce((s, i) => s + i.lines.length, 0)} on the invoices)`,
  );
  console.log(`resolved to a target: ${resolvedCount}`);
  console.log(`UNRESOLVED (no cost layer will be written): ${unresolved.length}\n`);

  for (const p of plans) {
    console.log(
      `${p.src.number.padEnd(22)} ${p.src.date}  ${p.src.supplier.name.slice(0, 34).padEnd(34)} ` +
      `goods $${p.goods.toFixed(2).padStart(9)}  carried $${p.carried.toFixed(2).padStart(7)}  ` +
      `fee $${p.fee.toFixed(2).padStart(6)}  -> allocating $${p.toAllocate.toFixed(2)}` +
      (p.src.received ? "" : `  [NOT RECEIVED — order + lines only, no cost layers]`),
    );
  }

  const grand = plans.reduce((s, p) => s + p.paidTotal, 0);
  console.log(`\ntotal paid across all ${plans.length} invoices: $${grand.toFixed(2)}`);

  // Every target, not just the failures. A line that resolved to the WRONG
  // design is the expensive mistake and it is invisible in a pass/fail count.
  if (MATCHES) {
    console.log(`\nEVERY LINE -> TARGET:`);
    for (const p of plans) {
      console.log(`\n  ${p.src.number}  ${p.src.date}  ${p.src.supplier.name}`);
      for (const l of p.lines)
        console.log(
          `    ${l.name.slice(0, 34).padEnd(34)} x${String(l.qty).padStart(4)} @ $${l.unit.toFixed(4).padStart(7)} ` +
          `${l.kind.padEnd(6)} -> ${(l.targetName ?? "(UNRESOLVED)").padEnd(38)} ` +
          `${l.targetMesh ? `${l.targetMesh}ct` : "    "} [${l.how}]` +
          `${l.mesh && l.targetMesh && l.mesh !== l.targetMesh ? "  <-- MESH MISMATCH" : ""}` +
          `  $${l.landed.toFixed(4)}/unit`,
        );
    }
  }

  if (unresolved.length) {
    console.log(`\nUNRESOLVED — line recorded, NO cost layer:`);
    for (const u of unresolved)
      console.log(`  ${u.invoice.padEnd(22)} ${u.name.padEnd(34)} x${u.qty}  $${u.value.toFixed(2)}`);
  }

  if (flags.length) {
    console.log(`\nFLAGGED LINES — read these before trusting the numbers:`);
    for (const f of flags) console.log(f);
  }

  if (ambiguous.length) {
    console.log(`\nAMBIGUOUS DESCRIPTIONS — --reconcile cannot correct these lines:`);
    for (const a of ambiguous) console.log(a);
  }

  if (arithmetic.length) {
    console.log(`\nARITHMETIC — the file disagrees with itself. NOTHING will be written:`);
    for (const a of arithmetic) console.log(a);
    process.exitCode = 1;
    return;
  }

  if (RECONCILE) {
    await reconcile(plans);
    return;
  }
  if (UNDO) {
    await undo();
    return;
  }
  if (!WRITE) {
    console.log(`\nDRY RUN — nothing written. Re-run with --write.`);
    return;
  }

  // ---- write --------------------------------------------------------------
  let created = 0;
  let skipped = 0;
  let layers = 0;

  for (const p of plans) {
    const supplier = await prisma.supplier.upsert({
      where: { name: p.src.supplier.name },
      update: {},
      create: {
        name: p.src.supplier.name,
        contact: p.src.supplier.contact ?? null,
        currency: p.src.supplier.currency ?? "USD",
        notes: p.src.supplier.notes ?? null,
      },
    });

    // Identity is supplier + number + DATE. Sanhome has reused a number, so
    // the date is part of it here too rather than only where it bit.
    const existing = await prisma.purchaseOrder.findFirst({
      where: {
        supplierId: supplier.id,
        invoiceNumber: p.src.number,
        orderDate: new Date(p.src.date),
      },
    });
    if (existing) {
      skipped++;
      continue;
    }

    await prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.create({
        data: {
          supplierId: supplier.id,
          invoiceNumber: p.src.number,
          // "ordered" is the honest status for goods that are paid for and
          // still at the supplier. It is also what scripts/receive-invoice.ts
          // looks for.
          status: p.src.received ? "received" : "ordered",
          orderDate: new Date(p.src.date),
          paidDate: new Date(p.src.paid.date),
          shippingCost: p.src.freight,
          dutiesCost: p.src.duties,
          otherCost: p.src.otherCost,
          paymentFee: p.fee,
          feeInLandedCost: true,
          allocationMethod: "value",
          // Freight was invoiced for the whole shipment, so every per-unit
          // cost here is an allocation, not a supplier number.
          costsEstimated: true,
          notes: [
            ...p.src.notes,
            `Paid $${p.paidTotal.toFixed(2)} vs $${p.invoiced.toFixed(2)} invoiced` +
              (p.fee > 0 ? ` (fee $${p.fee.toFixed(2)}).` : "."),
          ].join(" "),
        },
      });

      for (const l of p.lines) {
        const target = {
          kind: l.kind,
          designId: l.designId,
          kitGroupId: l.kitGroupId,
          supplyId: l.supplyId,
        };

        const line = await tx.purchaseOrderLine.create({
          data: {
            ...target,
            purchaseOrderId: po.id,
            supplierDescription: descFor(l),
            quantity: l.qty,
            unitCost: l.unit,
            allocatedCost: l.allocated,
            landedUnitCost: l.landed,
            notes: l.note ?? null,
          },
        });

        // Goods still at the supplier get the line and nothing else. A cost
        // layer asserts the stock is here to be valued, and these boxes have
        // not been picked up. scripts/receive-invoice.ts writes the layer,
        // against what actually ARRIVED, on the day it arrives.
        if (!p.src.received) continue;

        // An unresolved line gets NO layer. A layer with every target column
        // null prices nothing, values nothing, and reads as covered stock —
        // which is how five Sanhome supply lines left 336 units uncovered
        // while looking imported.
        if (!l.designId && !l.kitGroupId && !l.supplyId) continue;

        // Cost layer WITHOUT a receipt: these goods arrived months ago and are
        // already in the quantity columns.
        await tx.costLayer.create({
          data: {
            ...target,
            lineId: line.id,
            quantity: l.qty,
            remaining: l.qty,
            landedUnitCost: l.landed,
            receivedAt: new Date(p.src.date),
            source: "purchase",
            estimated: true,
            notes: "Historical import: freight, duty and payment fee allocated by value.",
          },
        });
        layers++;
      }
    }, { timeout: 30000 });
    created++;
  }

  console.log(
    `\nwrote ${created} purchase orders and ${layers} cost layers, ` +
    `skipped ${skipped} already present`,
  );
}

/** Re-point ALREADY-IMPORTED lines and layers at what the plan now says, in
 *  place. The obvious route — --undo then --write — deletes rows to recreate
 *  them, when the thing being corrected (a wrong designId, a supplyId that was
 *  never set) is a COLUMN. Updating the column keeps every layer id and cannot
 *  fail halfway into a state holding less than it started with.
 *
 *  It deliberately does NOT touch quantity, remaining, receivedAt or
 *  landedUnitCost: a correction to WHICH item a cost belongs to must not
 *  quietly become a correction to how much it was. */
async function reconcile(plans: any[]) {
  const changes: string[] = [];
  const ops: any[] = [];

  for (const p of plans) {
    const sup = await prisma.supplier.findUnique({ where: { name: p.src.supplier.name } });
    if (!sup) {
      changes.push(`  ${p.src.number}: supplier not imported yet — --write would add it`);
      continue;
    }
    const po = await prisma.purchaseOrder.findFirst({
      where: { supplierId: sup.id, invoiceNumber: p.src.number, orderDate: new Date(p.src.date) },
      include: { lines: { include: { costLayers: true } } },
    });
    if (!po) {
      changes.push(`  ${p.src.number} ${p.src.date}: NOT IMPORTED — --write would add it`);
      continue;
    }

    for (const l of p.lines) {
      const desc = descFor(l);
      const hits = po.lines.filter((x: any) => x.supplierDescription === desc);
      if (hits.length !== 1) {
        changes.push(`  ${p.src.number} ${desc}: ${hits.length} stored lines match — SKIPPED`);
        continue;
      }
      const line = hits[0];
      const want = {
        kind: l.kind,
        designId: l.designId,
        kitGroupId: l.kitGroupId,
        supplyId: l.supplyId,
      };
      const diff = (Object.keys(want) as (keyof typeof want)[]).filter(
        (k) => (line as any)[k] !== want[k],
      );
      if (!diff.length) continue;

      const was = diff
        .map((k) => `${k} ${JSON.stringify((line as any)[k])} -> ${JSON.stringify(want[k])}`)
        .join(", ");
      changes.push(`  ${p.src.number.padEnd(22)} ${desc.padEnd(40)} ${was}`);
      ops.push(prisma.purchaseOrderLine.update({ where: { id: line.id }, data: want }));
      for (const cl of line.costLayers)
        ops.push(prisma.costLayer.update({ where: { id: cl.id }, data: want }));
    }
  }

  console.log(`\nRECONCILE — ${changes.length} line(s) to correct, ${ops.length} row update(s):`);
  for (const c of changes) console.log(c);
  if (!changes.length) console.log("  (nothing to correct — stored data already matches the plan)");

  if (!WRITE) {
    console.log(`\nDRY RUN — nothing written. Re-run with --reconcile --write.`);
    return;
  }
  if (ops.length) await prisma.$transaction(ops);
  console.log(`\nupdated ${ops.length} rows in place. No row was created or deleted.`);
}

/** Reverse this import, and ONLY this import. Scoped to the suppliers named in
 *  these two files, so it can never reach Sanhome's orders. The import creates
 *  no receipts, so no quantity can be affected either way. */
async function undo() {
  const names = [
    dfsData.supplier.name,
    ...(alibabaData.invoices as any[]).map((i) => i.supplier.name),
  ];
  const sups = await prisma.supplier.findMany({
    where: { name: { in: [...new Set(names)] } },
    select: { id: true, name: true },
  });
  if (!sups.length) {
    console.log("nothing to undo");
    return;
  }
  const ids = sups.map((s) => s.id);
  const lineIds = (
    await prisma.purchaseOrderLine.findMany({
      where: { purchaseOrder: { supplierId: { in: ids } } },
      select: { id: true },
    })
  ).map((l) => l.id);
  // Deleted explicitly rather than trusting the cascade, so this also clears
  // layers orphaned by a rollback run before the cascade existed.
  const layers = await prisma.costLayer.deleteMany({ where: { lineId: { in: lineIds } } });
  const gone = await prisma.purchaseOrder.deleteMany({ where: { supplierId: { in: ids } } });
  console.log(
    `rolled back ${gone.count} purchase orders and ${layers.count} cost layers ` +
    `across ${sups.length} suppliers (${sups.map((s) => s.name).join(", ")}).`,
  );
  console.log("Supplier rows left in place — they hold no cost on their own.");
}

main().finally(() => prisma.$disconnect());
