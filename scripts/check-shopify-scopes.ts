/**
 * What can this Shopify token actually do?
 *
 * Twice now a capability has been written off as "missing scope" when the
 * scope was present, and once a missing one was discovered only by watching a
 * write fail. `/admin/oauth/access_scopes.json` answers it directly and needs
 * no scope of its own, so there is no reason to infer it from a failure.
 *
 * Run it before and after changing scopes in the admin — a reinstall issues a
 * NEW token, so a run that still shows the old set usually means .env.local
 * was not updated rather than that the admin change did not take.
 *
 *   npx tsx --tsconfig tsconfig.json scripts/check-shopify-scopes.ts
 */
// `export {}` makes this file a MODULE. Without it TypeScript treats a script
// with no imports as a global script, so these consts land in the global scope
// and collide with the identically-named ones in other scripts/ files —
// `next build` then fails on "Cannot redeclare block-scoped variable 'DOMAIN'"
// even though nothing in the app imports either file. tsconfig includes
// **/*.ts, so scripts/ is type-checked by the production build.
export {};

const DOMAIN = process.env.SHOPIFY_STORE_DOMAIN as string;
const TOKEN = process.env.SHOPIFY_ADMIN_TOKEN as string;

// What the app needs, and what breaks without each.
const WANTED: Record<string, string> = {
  read_orders: "sync orders at all",
  read_all_orders: "orders older than 60 days",
  read_products: "match designs and supplies to products",
  write_products: "create/update thread variants",
  read_draft_orders: "list open drafts, reconcile draft -> order",
  read_customers: "SHOPIFY_READ_CUSTOMERS repeat-customer metric",
  read_locations: "get a location id to target an inventory write",
  read_inventory: "read on-hand quantities",
  write_inventory: "set thread opening quantities from the app",
};

async function main() {
  if (!DOMAIN || !TOKEN) throw new Error("SHOPIFY_STORE_DOMAIN / SHOPIFY_ADMIN_TOKEN not set — run with `set -a && . ./.env.local && set +a`");
  const r = await fetch(`https://${DOMAIN}/admin/oauth/access_scopes.json`, {
    headers: { "X-Shopify-Access-Token": TOKEN },
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${r.statusText} — a 401 means the token is wrong or was rotated out from under .env.local`);
  const { access_scopes } = (await r.json()) as { access_scopes: { handle: string }[] };
  const have = new Set(access_scopes.map((s) => s.handle));

  console.log(`${DOMAIN} — ${have.size} scopes granted\n`);
  for (const [scope, why] of Object.entries(WANTED)) {
    console.log(`  ${have.has(scope) ? "yes" : "NO "}  ${scope.padEnd(20)} ${why}`);
  }
  const extra = [...have].filter((s) => !(s in WANTED));
  if (extra.length) console.log(`\n  also granted, not used by this app: ${extra.join(", ")}`);
  const missing = Object.keys(WANTED).filter((s) => !have.has(s));
  console.log(missing.length ? `\nMissing: ${missing.join(", ")}` : `\nEverything this app wants is granted.`);
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  process.exit(1);
});
