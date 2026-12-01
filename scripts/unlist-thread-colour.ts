/**
 * Take a colour off the loose-thread listing and put its skeins back.
 *
 * The rule the listing follows is "don't sell what you cannot stock": a colour
 * we hold fewer of than the opening quantity is not listed at all. DMC 841
 * went up in the first run with 11 skeins because that run capped the opening
 * quantity at whatever was on hand instead of skipping — it emptied the kit
 * pile to zero to put eleven skeins on a page that would have sold out at once.
 *
 * Unwinding is three steps that have to agree: the skeins go back into
 * `InventoryItem.skeins` (all three buckets, so nothing is stranded in a tote),
 * the `Supply` row is deleted, and the Shopify variant is deleted. The row is
 * only deleted when NOTHING references it — an order item, deduction, bundle
 * component, purchase line or cost layer all mean it has history worth keeping,
 * and the right move then is to rename it "(retired)" as the dead Project Bag
 * row was, never to delete it.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/unlist-thread-colour.ts 841
 *   npx tsx --tsconfig tsconfig.json scripts/unlist-thread-colour.ts 841 --write
 */
import { prisma } from "../src/lib/prisma";

const DOMAIN = process.env.SHOPIFY_STORE_DOMAIN as string;
const TOKEN = process.env.SHOPIFY_ADMIN_TOKEN as string;
const API = "2026-01";
const THREAD_SIZE = 5;
const PRODUCT_TITLE = "DMC Pearl Cotton Size 5";

const WRITE = process.argv.includes("--write");
const DMC = process.argv.find((a) => !a.startsWith("--") && !a.endsWith(".ts") && !a.includes("/"));

async function gql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  const r = await fetch(`https://${DOMAIN}/admin/api/${API}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": TOKEN },
    body: JSON.stringify({ query, variables }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText}`);
  const j = (await r.json()) as { errors?: { message: string }[]; data: T };
  if (j.errors?.length) throw new Error(j.errors.map((e) => e.message).join("; "));
  return j.data;
}

async function main() {
  if (!DMC) throw new Error("Pass a DMC number, e.g. `… unlist-thread-colour.ts 841`");

  const supply = await prisma.supply.findFirst({
    where: { dmcNumber: DMC, threadSize: THREAD_SIZE },
    select: { id: true, name: true, sku: true, quantity: true, marketQuantity: true, andoverQuantity: true },
  });
  if (!supply) throw new Error(`No thread supply row for DMC ${DMC}`);

  const [orderItems, deductions, bundles, poLines, costLayers] = await Promise.all([
    prisma.shopifyOrderItem.count({ where: { supplyId: supply.id } }),
    prisma.supplyDeduction.count({ where: { supplyId: supply.id } }),
    prisma.bundleComponent.count({ where: { supplyId: supply.id } }),
    prisma.purchaseOrderLine.count({ where: { supplyId: supply.id } }),
    prisma.costLayer.count({ where: { supplyId: supply.id } }),
  ]);
  const refs = orderItems + deductions + bundles + poLines + costLayers;

  const returning = supply.quantity + supply.marketQuantity + supply.andoverQuantity;
  const item = await prisma.inventoryItem.findUnique({
    where: { dmcNumber_size: { dmcNumber: DMC, size: THREAD_SIZE } },
    select: { id: true, skeins: true },
  });
  if (!item) throw new Error(`No size ${THREAD_SIZE} inventory row for DMC ${DMC}`);

  console.log(`DMC ${DMC}: "${supply.name}"`);
  console.log(`   retail ${supply.quantity} + tote ${supply.marketQuantity} + andover ${supply.andoverQuantity} = ${returning} skeins returning`);
  console.log(`   kit pile ${item.skeins} -> ${item.skeins + returning}`);
  console.log(`   references: orderItems ${orderItems}, deductions ${deductions}, bundles ${bundles}, poLines ${poLines}, costLayers ${costLayers}`);

  if (refs > 0) {
    console.error(`\nREFUSING to delete: ${refs} rows point at this supply. Rename it "(retired)" instead — 174 historical order lines still point at the dead Project Bag row, which is why that one was renamed and never deleted.`);
    process.exit(1);
  }

  const found = await gql<{ products: { nodes: { id: string; variants: { nodes: { id: string; title: string; sku: string }[] } }[] } }>(
    `query($q: String!) { products(first: 5, query: $q) { nodes { id variants(first: 100) { nodes { id title sku } } } } }`,
    { q: `title:'${PRODUCT_TITLE}'` },
  );
  const product = found.products.nodes[0];
  const variant = product?.variants.nodes.find((v) => v.sku === supply.sku);
  console.log(variant ? `   Shopify variant ${variant.id} "${variant.title}"` : "   No matching Shopify variant (nothing to delete there)");

  if (!WRITE) {
    console.log("\nDry run. Re-run with --write to apply.");
    return;
  }

  // Skeins back first: if the Shopify call fails afterwards the thread is at
  // least accounted for, and a stray draft variant is visible and harmless.
  await prisma.$transaction(async (tx) => {
    await tx.inventoryItem.update({
      where: { id: item.id },
      data: { skeins: item.skeins + returning },
    });
    await tx.supply.delete({ where: { id: supply.id } });
  });
  console.log(`\nReturned ${returning} skeins to kit inventory and deleted the supply row.`);

  if (variant) {
    const del = await gql<{ productVariantsBulkDelete: { userErrors: { field: string[]; message: string }[] } }>(
      `mutation($productId: ID!, $variantsIds: [ID!]!) {
        productVariantsBulkDelete(productId: $productId, variantsIds: $variantsIds) {
          userErrors { field message }
        }
      }`,
      { productId: product.id, variantsIds: [variant.id] },
    );
    const errs = del.productVariantsBulkDelete.userErrors;
    if (errs.length) throw new Error(errs.map((e) => `${e.field?.join(".")} ${e.message}`).join("; "));
    console.log("Deleted the Shopify variant.");
  }
}

main()
  .catch((e) => {
    console.error("FAILED:", e.message);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
