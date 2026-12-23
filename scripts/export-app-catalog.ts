/**
 * Writes the public app's kit catalogue: every canvas on the storefront, matched
 * to the design it was printed from, with its chart and the thread in its kit.
 *
 * READ-ONLY against this app's database. The only thing it writes is the JSON
 * file named by --out, which belongs to the public app
 * (/Users/.../modern-mesh/src/data/kit-catalog.json) and reaches customers when
 * that repo is committed and deployed. The chart is a stitch-perfect copy of
 * the design, so the file must never be written into THIS repo, which is public
 * on GitHub: --out is refused unless it points outside it.
 *
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json \
 *     scripts/export-app-catalog.ts --out=../modern-mesh/src/data/kit-catalog.json
 *
 * A canvas that has left the storefront is KEPT, marked `onSale: false`: its
 * QR code is printed on kits already sold, and a printed code must never stop
 * working. Entries are merged by DESIGN, not by handle: a printed code carries
 * the design id, and a product renamed in Shopify gets a new handle, so every
 * handle a design has had is kept in `aliases` for /k/<code> to resolve.
 * Pass --dry to print the summary without writing.
 *
 * Each entry carries a snapshot of its product (image, prices, in stock), so a
 * kit page still shows them when the storefront is slow or challenges the
 * app's server; the app reads the live catalogue when it answers.
 *
 * The thread figures are this app's kit figures (calculateYarnUsage +
 * fullSkeinsForColor, the same as the kit page), so the key a customer reads
 * matches the bag that was packed. 13ct intro kits are packed by the thread
 * supplier rather than in house (see src/lib/sourcing.ts): their key lists the
 * colours of the chart, which is what the supplier packs from.
 *
 * A design in a shared kit pool (the street signs) is packed from the POOL's
 * bag, not from its own figures: the calculator says 2 skeins of 909 for Comm
 * Ave and the bag holds 1. So its key is read from KitGroup.contents, and the
 * export refuses to run if that text cannot be read or names different colours
 * from the chart, rather than printing a key that disagrees with the bag.
 */
import fs from "node:fs";
import path from "node:path";
import pako from "pako";
import { prisma } from "../src/lib/prisma";
import { designNameIndex, resolveDesign } from "../src/lib/design-match";
import { countStitchesByColor } from "../src/lib/color-utils";
import { calculateYarnUsage, fullSkeinsForColor, type MeshCount } from "../src/lib/yarn-calculator";
import { isSourcedKit } from "../src/lib/sourcing";

const SHOP = "https://modernmeshco.com";
/** A Size 5 pearl cotton skein. */
const SKEIN_YARDS = 27;
const CANVAS_TYPE = "Needlepoint Canvas";

interface ShopProduct {
  handle: string;
  title: string;
  product_type: string;
  tags: string[];
  images?: { src: string }[];
  options?: { name: string }[];
  variants: { title: string; price: string; available?: boolean; option1?: string | null }[];
}

export interface ProductSnapshot {
  image: string | null;
  priceCents: number;
  withKitCents: number | null;
  available: boolean;
}

function snapshot(p: ShopProduct): ProductSnapshot {
  const cents = (price: string) => Math.round(parseFloat(price) * 100);
  const kitFirst = /^add kit/i.test(p.options?.[0]?.name ?? "");
  const withKit = kitFirst ? p.variants.find((v) => (v.option1 ?? v.title).trim().toLowerCase() === "yes") : undefined;
  return {
    image: p.images?.[0]?.src ?? null,
    priceCents: Math.min(...p.variants.map((v) => cents(v.price))),
    withKitCents: withKit ? cents(withKit.price) : null,
    available: p.variants.some((v) => v.available !== false),
  };
}

export interface CatalogThread {
  dmc: string;
  stitches: number;
  /** Yards the kit allows, buffer included, to one decimal. */
  yards: number;
  /** Full skeins in the kit; 0 means the colour comes as a bobbin. */
  skeins: number;
}

export interface CatalogCanvas {
  slug: string;
  /** Earlier handles of this design's product, so an old link still resolves. */
  aliases: string[];
  title: string;
  designId: string;
  meshCount: number;
  widthInches: number;
  heightInches: number;
  gridWidth: number;
  gridHeight: number;
  stitchType: string;
  totalStitches: number;
  introKit: boolean;
  onSale: boolean;
  tags: string[];
  threads: CatalogThread[];
  product: ProductSnapshot;
  /** base64 of the pako-deflated JSON grid, exactly as the design stores it. */
  chart: string;
}

export interface CatalogFile {
  generatedAt: string;
  shop: string;
  canvases: CatalogCanvas[];
}

/**
 * "1 x 310 bobbin (4yd), 2 x 909 skeins, 1 x BLANC skein" -> one entry per colour.
 * Returns null when any part does not read, so a typo stops the export.
 */
export function parsePoolContents(text: string): { dmc: string; skeins: number; yards: number }[] | null {
  const parts = text.split(",").map((p) => p.trim()).filter(Boolean);
  const out: { dmc: string; skeins: number; yards: number }[] = [];
  for (const part of parts) {
    const skein = part.match(/^(\d+)\s*x\s*([A-Za-z0-9]+)\s+skeins?$/i);
    const bobbin = part.match(/^(\d+)\s*x\s*([A-Za-z0-9]+)\s+bobbins?\s*\((\d+(?:\.\d+)?)\s*yds?\)$/i);
    if (skein) out.push({ dmc: skein[2].toUpperCase() === "BLANC" ? "BLANC" : skein[2], skeins: +skein[1], yards: +skein[1] * SKEIN_YARDS });
    else if (bobbin) out.push({ dmc: bobbin[2].toUpperCase() === "BLANC" ? "BLANC" : bobbin[2], skeins: 0, yards: +bobbin[1] * +bobbin[3] });
    else return null;
  }
  return out.length ? out : null;
}

async function fetchProducts(): Promise<ShopProduct[]> {
  const all: ShopProduct[] = [];
  for (let page = 1; page < 20; page++) {
    const res = await fetch(`${SHOP}/products.json?limit=250&page=${page}`);
    if (!res.ok) throw new Error(`products.json page ${page}: HTTP ${res.status}`);
    const { products } = (await res.json()) as { products: ShopProduct[] };
    if (!products.length) break;
    all.push(...products);
  }
  return all;
}

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

async function main() {
  const dry = process.argv.includes("--dry");
  const outArg = arg("out");
  if (!outArg) throw new Error("--out=<path to the public app's src/data/kit-catalog.json> is required");
  const out = path.resolve(outArg);
  const here = path.resolve(__dirname, "..");
  if (out === here || out.startsWith(here + path.sep)) {
    throw new Error(`Refusing to write charts into this repo (${here}); it is public on GitHub.`);
  }

  const products = (await fetchProducts()).filter((p) => p.product_type === CANVAS_TYPE);
  const designs = await prisma.design.findMany({
    where: { deletedAt: null, archivedAt: null, printVersionOf: null },
    select: {
      id: true, name: true, meshCount: true, widthInches: true, heightInches: true,
      gridWidth: true, gridHeight: true, stitchType: true, bufferPercent: true, pixelData: true,
      kitGroup: { select: { name: true, contents: true } },
    },
  });
  const index = designNameIndex(designs);

  const fresh: CatalogCanvas[] = [];
  const unmatched: string[] = [];
  for (const p of products) {
    const d = resolveDesign(p.title, p.variants[0]?.title ?? null, index);
    if (!d) { unmatched.push(p.title); continue; }

    const grid = JSON.parse(pako.inflate(Buffer.from(d.pixelData), { to: "string" })) as (string | null)[][];
    if (grid.length !== d.gridHeight || grid.some((row) => row.length !== d.gridWidth)) {
      throw new Error(`${p.title}: chart is not ${d.gridWidth}x${d.gridHeight}`);
    }
    const counts = countStitchesByColor(grid);
    const mesh = d.meshCount as MeshCount;
    const stitchType = d.stitchType === "basketweave" ? "basketweave" : "continental";
    let threads: CatalogThread[] = calculateYarnUsage(counts, mesh, stitchType, d.bufferPercent)
      .map((u) => {
        const yards = Math.round(u.withBuffer * 10) / 10;
        return { dmc: u.dmcNumber, stitches: counts.get(u.dmcNumber) ?? 0, yards, skeins: fullSkeinsForColor(yards, mesh) };
      });
    if (d.kitGroup) {
      const bag = parsePoolContents(d.kitGroup.contents ?? "");
      const chartColours = [...counts.keys()].sort().join(",");
      if (!bag || bag.map((b) => b.dmc).sort().join(",") !== chartColours) {
        throw new Error(`${p.title}: pool "${d.kitGroup.name}" bag "${d.kitGroup.contents}" does not read as the chart's colours (${chartColours})`);
      }
      threads = bag.map((b) => ({ ...b, stitches: counts.get(b.dmc) ?? 0 }));
    }
    threads.sort((a, b) => b.stitches - a.stitches);
    const totalStitches = threads.reduce((n, t) => n + t.stitches, 0);

    fresh.push({
      slug: p.handle,
      aliases: [],
      title: p.title,
      designId: d.id,
      meshCount: d.meshCount,
      widthInches: d.widthInches,
      heightInches: d.heightInches,
      gridWidth: d.gridWidth,
      gridHeight: d.gridHeight,
      stitchType,
      totalStitches,
      introKit: isSourcedKit(d.meshCount),
      onSale: true,
      tags: p.tags,
      threads,
      product: snapshot(p),
      chart: Buffer.from(d.pixelData).toString("base64"),
    });
  }

  // Two products for one design would make /k/<design id> ambiguous.
  const seen = new Map<string, string>();
  for (const c of fresh) {
    const other = seen.get(c.designId);
    if (other) throw new Error(`Two storefront products resolve to one design: ${other} and ${c.slug}`);
    seen.set(c.designId, c.slug);
  }

  // Merge with the last export BY DESIGN. Keep what has left the storefront
  // (its code is printed on kits already sold), and remember old handles.
  const previous: CatalogFile | null = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")) : null;
  const before = new Map((previous?.canvases ?? []).map((c) => [c.designId, c]));
  for (const c of fresh) {
    const old = before.get(c.designId);
    if (!old) continue;
    c.aliases = [...new Set([...(old.aliases ?? []), old.slug])].filter((a) => a !== c.slug);
  }
  const freshDesigns = new Set(fresh.map((c) => c.designId));
  const retired = (previous?.canvases ?? [])
    .filter((c) => !freshDesigns.has(c.designId))
    .map((c) => ({ ...c, aliases: c.aliases ?? [], onSale: false, product: { ...c.product, available: false } }));

  // A handle may belong to one entry only, current or old.
  const owner = new Map<string, string>();
  for (const c of [...fresh, ...retired]) {
    for (const h of [c.slug, ...c.aliases]) {
      const prev = owner.get(h);
      if (prev && prev !== c.designId) throw new Error(`Handle "${h}" belongs to two designs`);
      owner.set(h, c.designId);
    }
  }

  const canvases = [...fresh, ...retired].sort((a, b) => a.title.localeCompare(b.title));
  const file: CatalogFile = { generatedAt: new Date().toISOString(), shop: SHOP, canvases };

  const changed = previous
    ? canvases.filter((c) => {
        const old = previous.canvases.find((o) => o.slug === c.slug);
        return !old || old.chart !== c.chart || old.title !== c.title || old.onSale !== c.onSale || old.designId !== c.designId;
      }).map((c) => c.slug)
    : canvases.map((c) => c.slug);

  console.log(`storefront canvases ${products.length}; matched ${fresh.length}; kept off-sale ${retired.length}`);
  console.log(`by mesh: ${[13, 18].map((m) => `${m}ct ${fresh.filter((c) => c.meshCount === m).length}`).join(", ")}; other ${fresh.filter((c) => c.meshCount !== 13 && c.meshCount !== 18).length}`);
  if (unmatched.length) console.log(`no design for: ${unmatched.join(" | ")}`);
  console.log(`new or changed: ${changed.length}${changed.length && changed.length <= 12 ? ` (${changed.join(", ")})` : ""}`);
  if (dry) { console.log("dry run: nothing written"); return; }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(file, null, 1) + "\n");
  console.log(`wrote ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
}

main().finally(() => prisma.$disconnect());
