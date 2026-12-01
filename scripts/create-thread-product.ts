/**
 * Create the loose-thread product in Shopify, as a DRAFT.
 *
 * One product with 44 colour variants rather than 44 products: one page to
 * merchandise, one place to add a colour, and one title for `resolveSupply` to
 * match on. The variant titles are "<dmc> — <colour name>" and the Supply rows
 * are named "<variant> <product>", so the EXACT "<variant><product>" branch of
 * `matchSupplyByVariant` wins and the substring fallback is never reached —
 * which matters because DMC codes nest inside each other ("33" is inside 3325,
 * 3348, 336 and 3033). `scripts/seed-thread-supplies.ts` ran the real matcher
 * over all 44 before writing any of them.
 *
 * The token has write_products but NOT write_inventory or read_locations, so
 * this cannot set the opening quantity — a quantity write needs a location id
 * this token may not even read. Variants are therefore created TRACKED with a
 * DENY policy and 0 on hand, which is the safe failure: on publish they read
 * "sold out" until someone sets the number, rather than overselling thread
 * that is sitting in kit inventory.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/create-thread-product.ts          # dry run
 *   npx tsx --tsconfig tsconfig.json scripts/create-thread-product.ts --write
 */
import { prisma } from "../src/lib/prisma";

const DOMAIN = process.env.SHOPIFY_STORE_DOMAIN!;
const TOKEN = process.env.SHOPIFY_ADMIN_TOKEN!;
const API = "2026-01";
const WRITE = process.argv.includes("--write");

const PRODUCT_TITLE = "DMC Pearl Cotton Size 5";
const OPTION_NAME = "Colour";
/** Deliberately 0.00. A plausible-looking placeholder is more dangerous than
 *  an obviously-unset one: $0.00 cannot be published by accident unnoticed. */
const PLACEHOLDER_PRICE = "0.00";

async function gql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`https://${DOMAIN}/admin/api/${API}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": TOKEN },
      body: JSON.stringify({ query, variables }),
    });
    if (r.status === 429 && attempt < 5) {
      await new Promise((res) => setTimeout(res, Number(r.headers.get("retry-after") ?? "2") * 1000));
      continue;
    }
    if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
    const j = (await r.json()) as { errors?: { message: string }[]; data: T };
    if (j.errors?.length) throw new Error(j.errors.map((e) => e.message).join("; "));
    return j.data;
  }
}

function fail(label: string, errs: { field?: string[] | null; message: string }[]) {
  if (errs.length) throw new Error(`${label}: ${errs.map((e) => `${(e.field ?? []).join(".")} ${e.message}`).join("; ")}`);
}

async function main() {
  // The Supply rows are the source of truth for what gets listed and how it is
  // named — built and match-checked by seed-thread-supplies.ts. Reading them
  // back means the two sides cannot drift apart in this script.
  const supplies = await prisma.supply.findMany({
    where: { threadSize: 5, dmcNumber: { not: null } },
    select: { name: true, sku: true, dmcNumber: true, quantity: true, description: true },
    orderBy: { name: "asc" },
  });
  if (supplies.length === 0) throw new Error("No thread supplies — run seed-thread-supplies.ts first");

  const variants = supplies.map((s) => {
    const suffix = ` ${PRODUCT_TITLE}`;
    if (!s.name.endsWith(suffix)) throw new Error(`Supply "${s.name}" does not end with "${suffix}"`);
    return { variantTitle: s.name.slice(0, -suffix.length), sku: s.sku!, dmcNumber: s.dmcNumber!, opening: s.quantity };
  });

  console.log(`${variants.length} variants for "${PRODUCT_TITLE}" (DRAFT, price ${PLACEHOLDER_PRICE}, tracked, 0 on hand)`);
  console.log(`Opening quantities held in the app: ${variants.reduce((a, v) => a + v.opening, 0)} skeins — must be set in Shopify by hand (no write_inventory scope).`);

  const existing = await gql<{ products: { nodes: { id: string; title: string; status: string }[] } }>(
    `query($q: String!) { products(first: 5, query: $q) { nodes { id title status } } }`,
    { q: `title:'${PRODUCT_TITLE}'` },
  );
  const clash = existing.products.nodes.find((p) => p.title === PRODUCT_TITLE);
  if (clash) {
    console.error(`\nA product called "${PRODUCT_TITLE}" already exists (${clash.id}, ${clash.status}). Not creating a second one.`);
    process.exit(1);
  }

  if (!WRITE) {
    for (const v of variants) console.log(`   ${v.sku.padEnd(12)} ${v.variantTitle}`);
    console.log("\nDry run. Re-run with --write to create it.");
    return;
  }

  // 1. Create the product with the first colour, so the option exists.
  const first = variants[0];
  const created = await gql<{ productCreate: { product: { id: string; handle: string; variants: { nodes: { id: string }[] } }; userErrors: { field: string[]; message: string }[] } }>(
    `mutation($product: ProductCreateInput!) {
      productCreate(product: $product) {
        product { id handle variants(first: 1) { nodes { id } } }
        userErrors { field message }
      }
    }`,
    {
      product: {
        title: PRODUCT_TITLE,
        status: "DRAFT",
        vendor: "DMC",
        productType: "Thread",
        tags: ["thread", "needs-price", "needs-inventory"],
        descriptionHtml:
          `<p>DMC Size 5 Pearl Cotton, 27 yard skein. The same thread used in our kits.</p>`,
        productOptions: [{ name: OPTION_NAME, values: [{ name: first.variantTitle }] }],
      },
    },
  );
  fail("productCreate", created.productCreate.userErrors);
  const productId = created.productCreate.product.id;
  const firstVariantId = created.productCreate.product.variants.nodes[0].id;
  console.log(`\nCreated ${productId} (handle ${created.productCreate.product.handle})`);

  const variantPayload = (v: { variantTitle: string; sku: string }) => ({
    optionValues: [{ optionName: OPTION_NAME, name: v.variantTitle }],
    price: PLACEHOLDER_PRICE,
    taxable: true,
    inventoryPolicy: "DENY",
    inventoryItem: { sku: v.sku, tracked: true, requiresShipping: true },
  });

  // 2. The auto-created first variant needs its SKU and tracking.
  const updated = await gql<{ productVariantsBulkUpdate: { userErrors: { field: string[]; message: string }[] } }>(
    `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) {
        userErrors { field message }
      }
    }`,
    { productId, variants: [{ id: firstVariantId, ...variantPayload(first) }] },
  );
  fail("productVariantsBulkUpdate", updated.productVariantsBulkUpdate.userErrors);

  // 3. The remaining 43.
  const rest = variants.slice(1).map(variantPayload);
  const bulk = await gql<{ productVariantsBulkCreate: { productVariants: { id: string }[]; userErrors: { field: string[]; message: string }[] } }>(
    `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkCreate(productId: $productId, variants: $variants) {
        productVariants { id }
        userErrors { field message }
      }
    }`,
    { productId, variants: rest },
  );
  fail("productVariantsBulkCreate", bulk.productVariantsBulkCreate.userErrors);

  console.log(`Added ${bulk.productVariantsBulkCreate.productVariants.length + 1} variants.`);
  console.log(`\nhttps://${DOMAIN}/admin/products/${productId.split("/").pop()}`);
}

main().catch((e) => { console.error("FAILED:", e.message); process.exit(1); }).finally(() => prisma.$disconnect());
