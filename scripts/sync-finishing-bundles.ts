/**
 * Build / refresh the "pick a design + pick a blank" bundle products.
 *
 *     Ornament Bundle   = <design> Ornament [Yes]  +  Self-Finishing Ornament [colour]
 *     Bag Tag Bundle    = <design> Bag Tag  [Yes]  +  Self-Finishing Luggage Tag [colour]
 *
 * ADDING A FUTURE DESIGN is a one-line edit to the BUNDLES array below, then
 * re-run. Nothing else needs touching.
 *
 * ---------------------------------------------------------------------------
 * Why there is a throwaway "plumbing" product in the middle
 * ---------------------------------------------------------------------------
 * A native Shopify bundle cannot say "pick ONE of these two products". A
 * component is a product, and the option lets the customer pick a VARIANT
 * within it. So the design choice has to live on a single product whose
 * variants are the designs -- which is exactly what the existing Starter
 * Bundle does with its unpublished "Intro Kit" product (9 variants, inventory
 * untracked, never on the storefront).
 *
 * ---------------------------------------------------------------------------
 * The plumbing product's TITLE is load-bearing. Do not rename it.
 * ---------------------------------------------------------------------------
 * Shopify explodes a bundle into component line items, and the component
 * carrying the canvas is titled by the PRODUCT with the option value as its
 * variant -- "Intro Kit" [Horseshoe], not "Horseshoe Intro Kit". `resolveDesign`
 * (src/lib/design-match.ts) rebuilds the design name as
 *
 *     "<variant> <product title>"      "Horseshoe" + "Intro Kit"
 *
 * and matches it EXACTLY against Design.name. So `plumbing.title` must be the
 * suffix that every member design name ends with, and each `value` must be the
 * rest of that design's name. Get this wrong and the canvas line matches
 * NOTHING: no canvas and no kit on the picking list, and nothing deducted on
 * fulfil. That was the Starter Bundle bug of 22 Nov 2026.
 *
 * `--check` verifies every design resolves BEFORE anything is created, which is
 * the guard against repeating it. It is also why "Emotional Baggage" and
 * "Jet Lagged" cannot be bundled under a "Bag Tag" plumbing product as named:
 * "Emotional Baggage Bag Tag" is not a design. Matching the variant token alone
 * was measured and rejected -- it newly resolves 43 historical
 * `Needle Minder [Hydrangea]` lines to a CANVAS design called "Hydrangea".
 * Those two designs have to be renamed to carry the suffix (in the app AND in
 * Shopify) before their bundle can exist.
 *
 * ---------------------------------------------------------------------------
 * Usage
 * ---------------------------------------------------------------------------
 *     npx tsx --tsconfig tsconfig.json scripts/sync-finishing-bundles.ts --check
 *     npx tsx --tsconfig tsconfig.json scripts/sync-finishing-bundles.ts --apply [--only "Ornament Bundle"]
 *
 * An existing bundle's description and images are LEFT ALONE -- the copy in
 * BUNDLES only seeds a new one. Add --rewrite-copy to push it over what is
 * already on the product.
 *
 * Needs SHOPIFY_STORE_DOMAIN + SHOPIFY_ADMIN_TOKEN (.env.local) and the
 * write_products scope. Created products are DRAFT and unpublished; publishing
 * is deliberately left to a person.
 */

import { prisma } from "../src/lib/prisma";
import { designNameIndex, resolveDesign } from "../src/lib/design-match";

// ---------------------------------------------------------------------------
// Configuration -- this is the part you edit
// ---------------------------------------------------------------------------

interface BundleSpec {
  /** Bundle product title, and the key this script matches on to update in place. */
  title: string;
  /** Price of EVERY bundle variant, in store currency. */
  price: number;
  /** Storefront description. Written in the same component-by-component shape as the other bundles. */
  descriptionHtml: string;
  /** The unpublished product that carries the design choice. */
  plumbing: {
    /** MUST be the common suffix of every member design name. See the note above. */
    title: string;
    /** Option name shown to the customer, e.g. "Design". */
    optionName: string;
    /** Price per design variant -- the standalone with-kit price. Display only. */
    unitPrice: number;
  };
  /**
   * One entry per design. `value` + " " + plumbing.title must equal the app's
   * Design.name exactly.
   */
  designs: { value: string }[];
  /** The self-finishing blank: an existing, real, inventory-tracked product. */
  blank: {
    productTitle: string;
    /** Only these option values are offered. Omit to offer all of them. */
    values?: string[];
  };
}

const BUNDLES: BundleSpec[] = [
  {
    title: "Ornament Bundle",
    price: 85, // components are $98 as of 27 Nov 2026 -> saves $13
    plumbing: { title: "Ornament", optionName: "Design", unitPrice: 70 },
    designs: [
      { value: "Boston" },
      { value: "Christmas Cat" },
      { value: "Gingerbread" },
      { value: "Spiderweb" },
    ],
    blank: { productTitle: "Self-Finishing Ornament", values: ["White", "Red", "Green"] },
    descriptionHtml: `
<p><span>Pick your ornament design and the colour you want to finish it in &mdash; stitch it up, press it into the ornament, and hang it on the tree.</span></p>
<p><strong>Ornament Kit</strong>: <span>Your chosen design printed on 18-mesh needlepoint canvas, with everything you need to stitch it.</span></p>
<ul>
<li>Includes canvas, DMC Perle Cotton threads, needles + needle threader</li>
<li>Mesh: 18 ct</li>
<li>Canvas size: 8" &times; 8"</li>
<li>Finished size: 4" &times; 4"</li>
</ul>
<p><strong>Self-Finishing Ornament</strong>: <span>Made from faux leather, this round ornament has a 4-inch adhesive window for your canvas, making finishing quick and easy with no sewing required. Choose white, red, or green.</span></p>
<p>&#128161; <strong>Bundled and {{SAVING}} less</strong> than buying the kit and the ornament separately.</p>
`.trim(),
  },

  {
    title: "Bag Tag Bundle",
    price: 70, // components are $80 as of 27 Nov 2026 -> saves $10
    plumbing: { title: "Bag Tag", optionName: "Design", unitPrice: 56 },
    designs: [{ value: "Emotional Baggage" }, { value: "Jet Lagged" }],
    blank: { productTitle: "Self-Finishing Luggage Tag", values: ["White", "Blue"] },
    descriptionHtml: `
<p><span>Pick your bag tag design and the colour you want to finish it in &mdash; stitch it up, press it into the tag, and clip it to your luggage.</span></p>
<p><strong>Bag Tag Kit</strong>: <span>Your chosen design printed on 18-mesh needlepoint canvas, with everything you need to stitch it.</span></p>
<ul>
<li>Includes canvas, DMC Perle Cotton threads, needles + needle threader</li>
<li>Mesh: 18 ct</li>
<li>Canvas size: 7" &times; 6"</li>
<li>Finished size: 3" &times; 2"</li>
</ul>
<p><strong>Self-Finishing Luggage Tag</strong>: <span>Made from faux leather, this luggage tag has a 3" &times; 2" adhesive window for your canvas, making finishing quick and easy with no sewing required. Choose white or navy blue.</span></p>
<p>&#128161; <strong>Bundled and {{SAVING}} less</strong> than buying the kit and the tag separately.</p>
`.trim(),
  },
];

// ---------------------------------------------------------------------------

const DOMAIN = process.env.SHOPIFY_STORE_DOMAIN;
const TOKEN = process.env.SHOPIFY_ADMIN_TOKEN;
const APPLY = process.argv.includes("--apply");
const REWRITE_COPY = process.argv.includes("--rewrite-copy");
const ONLY = (() => {
  const i = process.argv.indexOf("--only");
  return i >= 0 ? process.argv[i + 1] : null;
})();

async function gql<T = any>(query: string, variables?: Record<string, unknown>): Promise<T> {
  if (!DOMAIN || !TOKEN) throw new Error("SHOPIFY_STORE_DOMAIN / SHOPIFY_ADMIN_TOKEN not set");
  const res = await fetch(`https://${DOMAIN}/admin/api/2026-01/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": TOKEN },
    body: JSON.stringify({ query, variables }),
  });
  const json: any = await res.json();
  if (json.errors) throw new Error("GraphQL: " + JSON.stringify(json.errors).slice(0, 500));
  return json.data;
}

/** Fail loudly on a mutation's userErrors rather than carrying on half-built. */
function assertNoUserErrors(label: string, payload: any) {
  const errs = payload?.userErrors ?? [];
  if (errs.length) throw new Error(`${label}: ${JSON.stringify(errs)}`);
}

interface ProductInfo {
  id: string;
  title: string;
  status: string;
  options: { id: string; name: string; optionValues: { name: string }[] }[];
}

async function findProduct(title: string): Promise<ProductInfo | null> {
  const d = await gql(
    `query($q: String!) { products(first: 20, query: $q) {
       nodes { id title status options { id name optionValues { name } } } } }`,
    { q: `title:'${title.replace(/'/g, "")}'` },
  );
  // Shopify's title: filter is fuzzy, so insist on an exact, case-insensitive hit.
  const exact = d.products.nodes.filter(
    (p: any) => p.title.toLowerCase().trim() === title.toLowerCase().trim(),
  );
  if (exact.length > 1) {
    const live = exact.filter((p: any) => p.status === "ACTIVE");
    if (live.length === 1) return live[0];
    throw new Error(
      `${exact.length} products titled "${title}" (${exact.map((p: any) => p.status).join(", ")}) ` +
        `-- ambiguous, resolve in Shopify first`,
    );
  }
  return exact[0] ?? null;
}

/** First image URL of a product, or null if it has none. */
async function firstImage(productId: string, all = false): Promise<string[]> {
  const d = await gql(
    `query($id: ID!) { product(id: $id) {
       media(first: 20) { nodes { ... on MediaImage { image { url } } } } } }`,
    { id: productId },
  );
  const urls = (d.product?.media?.nodes ?? [])
    .map((m: any) => m?.image?.url)
    .filter((u: any): u is string => typeof u === "string" && u.length > 0);
  return all ? urls : urls.slice(0, 1);
}

/**
 * Write the storefront description and carry the component products' images
 * across: one per design (in the order the options are listed), then every
 * colourway image from the blank.
 *
 * Shopify does NOT inherit a component's media onto the bundle -- a bundle
 * product starts with an empty gallery, so without this the listing is blank.
 * Media is only added when the bundle has none, so re-running is safe and will
 * not pile up duplicates.
 *
 * THE DESCRIPTION IS THE SAME: written only when the bundle has none. The copy
 * in BUNDLES is a placeholder to get a new bundle off the ground, not the
 * source of truth -- the real copy is written by hand in Shopify, and this
 * script used to overwrite it on every run. It did exactly that on 27 Nov 2026,
 * restoring the generated text over an edit that had deliberately cut it. Pass
 * --rewrite-copy to push the config copy over what is there, which is now an
 * explicit choice rather than a side effect of re-running the builder.
 */
async function applyDescriptionAndMedia(
  bundleId: string,
  spec: BundleSpec,
  blankId: string,
  saving: number,
  rewriteCopy: boolean,
) {
  // {{SAVING}} is substituted from the measured component total, for the same
  // reason the compare-at is: the copy used to say "$5 less" as a literal, and
  // on the day the blanks went up it was telling customers $5 while the
  // compare-at beside it said $13. Derived, it cannot disagree with the price.
  const html = spec.descriptionHtml.replace(/\{\{SAVING\}\}/g, `$${saving.toFixed(0)}`);
  if (html.includes("{{")) throw new Error(`unsubstituted placeholder in "${spec.title}" copy`);

  const cur = await gql(`query($id: ID!) { product(id: $id) { descriptionHtml } }`, { id: bundleId });
  const existingCopy = (cur.product?.descriptionHtml ?? "").trim();
  if (existingCopy && !rewriteCopy) {
    console.log(`  description: ${existingCopy.length} chars already there, leaving it alone` +
      ` (--rewrite-copy to overwrite)`);
  } else {
    const upd = await gql(
      `mutation($input: ProductInput!) {
         productUpdate(input: $input) { product { id } userErrors { field message } } }`,
      { input: { id: bundleId, descriptionHtml: html } },
    );
    assertNoUserErrors("productUpdate(description)", upd.productUpdate);
    console.log(`  description ${existingCopy ? "OVERWRITTEN" : "written"}` +
      ` (${html.length} chars, says "$${saving.toFixed(0)} less")`);
  }

  const existing = await firstImage(bundleId, true);
  if (existing.length) {
    console.log(`  images: ${existing.length} already on the bundle, leaving them alone`);
    return;
  }

  const sources: { originalSource: string; alt: string }[] = [];
  for (const d of spec.designs) {
    const productTitle = `${d.value} ${spec.plumbing.title}`;
    const product = await findProduct(productTitle);
    if (!product) {
      console.log(`  WARNING: no product "${productTitle}" to take an image from`);
      continue;
    }
    for (const url of await firstImage(product.id)) {
      sources.push({ originalSource: url, alt: productTitle });
    }
  }
  for (const url of await firstImage(blankId, true)) {
    sources.push({ originalSource: url, alt: spec.blank.productTitle });
  }

  if (!sources.length) {
    console.log("  no component images found to carry over");
    return;
  }
  const media = await gql(
    `mutation($productId: ID!, $media: [CreateMediaInput!]!) {
       productCreateMedia(productId: $productId, media: $media) {
         media { ... on MediaImage { id } }
         mediaUserErrors { field message }
         userErrors { field message } } }`,
    {
      productId: bundleId,
      media: sources.map((s) => ({
        originalSource: s.originalSource,
        alt: s.alt,
        mediaContentType: "IMAGE",
      })),
    },
  );
  const mediaErrs = media.productCreateMedia?.mediaUserErrors ?? [];
  if (mediaErrs.length) {
    // One unusable source (a .heic, say) should not discard the rest.
    console.log(`  WARNING: ${mediaErrs.length} image(s) rejected: ${JSON.stringify(mediaErrs).slice(0, 300)}`);
  }
  assertNoUserErrors("productCreateMedia", media.productCreateMedia);
  console.log(
    `  images carried over: ${media.productCreateMedia.media.length} of ${sources.length}` +
      ` (${spec.designs.length} design + blank colourways)`,
  );
}

/** Check every design name the bundle will depend on actually exists. */
async function checkDesigns(spec: BundleSpec): Promise<string[]> {
  const designs = await prisma.design.findMany({
    where: { deletedAt: null },
    select: { id: true, name: true, canvasPrinted: true, canvasAndover: true, kitsReady: true },
  });
  const index = designNameIndex(designs);
  const problems: string[] = [];
  for (const d of spec.designs) {
    const hit = resolveDesign(spec.plumbing.title, d.value, index);
    const wanted = `${d.value} ${spec.plumbing.title}`;
    if (!hit) {
      problems.push(`  FAIL  "${spec.plumbing.title}" [${d.value}] -> no design named "${wanted}"`);
    } else {
      console.log(
        `  ok    "${spec.plumbing.title}" [${d.value}] -> ${hit.name}` +
          `  (canvas ${hit.canvasPrinted + hit.canvasAndover}, kits ${hit.kitsReady})`,
      );
    }
  }
  return problems;
}

/**
 * Guarantee one real variant per design on the plumbing product.
 *
 * `productCreate` accepts N option values but only ever builds ONE variant (the
 * first combination) -- the rest must be created explicitly. Getting this wrong
 * is silent and expensive: `productBundleCreate` happily offers every option
 * value, so a design with no variant behind it produces a bundle variant with
 * NO canvas component. The first run of this script shipped 9 of 12 variants as
 * an $85 bundle containing only a $24 blank. Hence the hard count check below.
 */
async function ensurePlumbingVariants(productId: string, spec: BundleSpec) {
  const d = await gql(
    `query($id: ID!) { product(id: $id) {
       variants(first: 250) { nodes { id title selectedOptions { name value } } } } }`,
    { id: productId },
  );
  const have = new Map<string, string>();
  for (const v of d.product.variants.nodes) {
    const val = v.selectedOptions.find((o: any) => o.name === spec.plumbing.optionName)?.value;
    if (val) have.set(val, v.id);
  }
  const missing = spec.designs.filter((x) => !have.has(x.value)).map((x) => x.value);

  if (missing.length) {
    console.log(`  creating ${missing.length} missing variant(s): ${missing.join(", ")}`);
    const created = await gql(
      `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
         productVariantsBulkCreate(productId: $productId, variants: $variants) {
           productVariants { id title } userErrors { field message } } }`,
      {
        productId,
        variants: missing.map((name) => ({
          price: spec.plumbing.unitPrice.toFixed(2),
          inventoryItem: { tracked: false },
          optionValues: [{ optionName: spec.plumbing.optionName, name }],
        })),
      },
    );
    assertNoUserErrors("productVariantsBulkCreate", created.productVariantsBulkCreate);
  }

  // Normalise price + tracking across every variant, new and pre-existing.
  const after = await gql(
    `query($id: ID!) { product(id: $id) {
       variants(first: 250) { nodes { id title } } } }`,
    { id: productId },
  );
  const all = after.product.variants.nodes;
  const upd = await gql(
    `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
       productVariantsBulkUpdate(productId: $productId, variants: $variants) {
         userErrors { field message } } }`,
    {
      productId,
      variants: all.map((v: any) => ({
        id: v.id,
        price: spec.plumbing.unitPrice.toFixed(2),
        inventoryItem: { tracked: false },
      })),
    },
  );
  assertNoUserErrors("productVariantsBulkUpdate(plumbing)", upd.productVariantsBulkUpdate);

  if (all.length !== spec.designs.length) {
    throw new Error(
      `plumbing product "${spec.plumbing.title}" has ${all.length} variants for ` +
        `${spec.designs.length} designs. Every design needs exactly one variant or its ` +
        `bundle variants ship without a canvas. Resolve in Shopify and re-run.`,
    );
  }
  console.log(`  plumbing variants: ${all.length} / ${spec.designs.length} @ $${spec.plumbing.unitPrice}`);
}

/** Create the unpublished product that carries the design choice, or reuse it. */
async function ensurePlumbing(spec: BundleSpec): Promise<ProductInfo> {
  const existing = await findProduct(spec.plumbing.title);
  if (existing) {
    const have = new Set(
      (existing.options.find((o) => o.name === spec.plumbing.optionName)?.optionValues ?? []).map(
        (v) => v.name,
      ),
    );
    const missing = spec.designs.filter((d) => !have.has(d.value)).map((d) => d.value);
    console.log(
      `  plumbing product "${spec.plumbing.title}" exists [${existing.status}]` +
        (missing.length ? `  MISSING values: ${missing.join(", ")}` : "  all values present"),
    );
    if (missing.length && APPLY) {
      const d = await gql(
        `mutation($productId: ID!, $option: ID!, $values: [OptionValueCreateInput!]!) {
           productOptionUpdate(productId: $productId, option: {id: $option}, optionValuesToAdd: $values) {
             product { id } userErrors { field message } } }`,
        {
          productId: existing.id,
          option: existing.options.find((o) => o.name === spec.plumbing.optionName)!.id,
          values: missing.map((name) => ({ name })),
        },
      );
      assertNoUserErrors("productOptionUpdate", d.productOptionUpdate);
      console.log(`  added option values: ${missing.join(", ")}`);
    }
    if (APPLY) await ensurePlumbingVariants(existing.id, spec);
    return (await findProduct(spec.plumbing.title))!;
  }

  console.log(
    `  ${APPLY ? "creating" : "would create"} plumbing product "${spec.plumbing.title}"` +
      ` (DRAFT, unpublished, inventory untracked, ${spec.designs.length} variants` +
      ` @ $${spec.plumbing.unitPrice})`,
  );
  if (!APPLY) return { id: "", title: spec.plumbing.title, status: "DRAFT", options: [] };

  const created = await gql(
    `mutation($product: ProductCreateInput!) {
       productCreate(product: $product) {
         product { id title status options { id name optionValues { name } } }
         userErrors { field message } } }`,
    {
      product: {
        title: spec.plumbing.title,
        status: "DRAFT",
        descriptionHtml:
          "<p>Internal component product for the bundle builder. Not for sale on its own.</p>",
        productOptions: [
          { name: spec.plumbing.optionName, values: spec.designs.map((d) => ({ name: d.value })) },
        ],
      },
    },
  );
  assertNoUserErrors("productCreate", created.productCreate);
  const product = created.productCreate.product;
  console.log(`  created ${product.id}`);

  // productCreate builds only the FIRST option combination -- fill in the rest,
  // then price everything and leave inventory untracked, matching "Intro Kit".
  await ensurePlumbingVariants(product.id, spec);
  return (await findProduct(spec.plumbing.title))!;
}

async function syncBundle(spec: BundleSpec) {
  console.log("");
  console.log(`=== ${spec.title} ===`);

  const problems = await checkDesigns(spec);
  if (problems.length) {
    console.log(problems.join("\n"));
    throw new Error(
      `${spec.title}: ${problems.length} design(s) would match nothing. ` +
        `Fix the names before creating the bundle -- an unmatched canvas line deducts no stock.`,
    );
  }

  const blank = await findProduct(spec.blank.productTitle);
  if (!blank) throw new Error(`blank product not found: "${spec.blank.productTitle}"`);
  const blankOption = blank.options[0];
  if (!blankOption) throw new Error(`"${blank.title}" has no options to choose from`);
  const blankValues =
    spec.blank.values ?? blankOption.optionValues.map((v) => v.name);
  const unknown = blankValues.filter(
    (v) => !blankOption.optionValues.some((o) => o.name === v),
  );
  if (unknown.length) {
    throw new Error(`"${blank.title}" has no option value(s): ${unknown.join(", ")}`);
  }
  console.log(
    `  blank: "${blank.title}" [${blank.status}] option "${blankOption.name}"` +
      ` -> ${blankValues.join(", ")}`,
  );

  const plumbing = await ensurePlumbing(spec);
  const variantCount = spec.designs.length * blankValues.length;
  console.log(
    `  bundle: ${spec.designs.length} designs x ${blankValues.length} blanks` +
      ` = ${variantCount} variants @ $${spec.price}`,
  );

  const already = await findProduct(spec.title);
  if (!APPLY) {
    console.log(
      already
        ? `  bundle "${spec.title}" exists [${already.status}] -- would rebuild its components`
        : `  would create bundle "${spec.title}" as DRAFT`,
    );
    return;
  }

  const plumbOption = plumbing.options.find((o) => o.name === spec.plumbing.optionName);
  if (!plumbOption) throw new Error(`plumbing product has no "${spec.plumbing.optionName}" option`);

  const components = [
          {
            productId: plumbing.id,
            quantity: 1,
            optionSelections: [
              {
                componentOptionId: plumbOption.id,
                name: spec.plumbing.optionName,
                values: spec.designs.map((d) => d.value),
              },
            ],
          },
          {
            productId: blank.id,
            quantity: 1,
            optionSelections: [
              {
                componentOptionId: blankOption.id,
                name: spec.blank.productTitle.replace(/^Self-Finishing\s*/i, "").trim() || blankOption.name,
                values: blankValues,
              },
            ],
          },
  ];

  const created = already
    ? await gql(
        `mutation($input: ProductBundleUpdateInput!) {
           productBundleUpdate(input: $input) {
             productBundleOperation { id status product { id title status }
                                      userErrors { field message } }
             userErrors { field message } } }`,
        { input: { productId: already.id, title: spec.title, components } },
      ).then((d) => {
        console.log(`  rebuilding components on existing bundle ${already.id}`);
        return { productBundleCreate: d.productBundleUpdate };
      })
    : await gql(
    `mutation($input: ProductBundleCreateInput!) {
       productBundleCreate(input: $input) {
         productBundleOperation { id status product { id title status }
                                  userErrors { field message } }
         userErrors { field message } } }`,
    { input: { title: spec.title, components } },
  );
  assertNoUserErrors("productBundle(create|update)", created.productBundleCreate);
  const operation = created.productBundleCreate.productBundleOperation;
  assertNoUserErrors("productBundleOperation", operation);
  console.log(`  bundle operation ${operation.id} [${operation.status}]`);

  // productBundleCreate is ASYNCHRONOUS: it returns an operation, and the
  // product plus its variant matrix are built behind it. Wait for the operation
  // to complete before pricing anything, or we price an empty product.
  let bundleId: string | null = operation.product?.id ?? null;
  for (let attempt = 0; attempt < 40; attempt++) {
    const d = await gql(
      `query($id: ID!) { node(id: $id) { ... on ProductBundleOperation {
         id status product { id title status } userErrors { field message } } } }`,
      { id: operation.id },
    );
    const op = d.node;
    assertNoUserErrors("productBundleOperation(poll)", op);
    bundleId = op?.product?.id ?? bundleId;
    if (op?.status === "COMPLETE") break;
    if (op?.status === "FAILED") throw new Error("bundle operation FAILED");
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!bundleId) throw new Error("bundle operation finished without a product id");
  const bundle = { id: bundleId };
  console.log(`  created bundle ${bundle.id}`);

  let variants: { id: string; title: string }[] = [];
  for (let attempt = 0; attempt < 20; attempt++) {
    const d = await gql(`query($id: ID!) { product(id: $id) { status variants(first: 250) { nodes { id title } } } }`, {
      id: bundle.id,
    });
    variants = d.product.variants.nodes;
    if (variants.length >= variantCount) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  console.log(`  variants built: ${variants.length} / ${variantCount}`);
  if (variants.length !== variantCount) {
    console.log(`  WARNING: expected ${variantCount}; pricing what exists and leaving the rest`);
  }

  // "Compare at" is the honest separate-purchase total, so it is READ BACK from
  // the components rather than configured: sum of that variant's own component
  // prices. Derived per variant, so a design priced differently from its
  // siblings still shows the right saving, and a later price change on a
  // component is picked up by a re-run instead of going stale.
  const withComponents = await gql(
    `query($id: ID!) { product(id: $id) { variants(first: 250) { nodes { id title
       productVariantComponents(first: 10) { nodes { quantity
         productVariant { price } } } } } } }`,
    { id: bundle.id },
  );
  const sumFor = new Map<string, number>();
  for (const v of withComponents.product.variants.nodes) {
    const sum = (v.productVariantComponents?.nodes ?? []).reduce(
      (a: number, c: any) => a + parseFloat(c.productVariant.price) * (c.quantity ?? 1),
      0,
    );
    sumFor.set(v.id, sum);
  }

  const noCompare: string[] = [];
  const priced = await gql(
    `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
       productVariantsBulkUpdate(productId: $productId, variants: $variants) {
         userErrors { field message } } }`,
    {
      productId: bundle.id,
      variants: variants.map((v) => {
        const sum = sumFor.get(v.id) ?? 0;
        // A compare-at at or below the price renders as a nonsense strikethrough,
        // so leave it off rather than show "was $70, now $70".
        if (sum <= spec.price) {
          noCompare.push(`${v.title} (components $${sum.toFixed(2)})`);
          return { id: v.id, price: spec.price.toFixed(2), compareAtPrice: null };
        }
        return { id: v.id, price: spec.price.toFixed(2), compareAtPrice: sum.toFixed(2) };
      }),
    },
  );
  assertNoUserErrors("productVariantsBulkUpdate(bundle)", priced.productVariantsBulkUpdate);
  const sums = [...new Set(variants.map((v) => (sumFor.get(v.id) ?? 0).toFixed(2)))];
  console.log(
    `  all ${variants.length} variants priced at $${spec.price.toFixed(2)}` +
      `, compare-at $${sums.join(" / $")}` +
      ` (saving $${sums.map((s) => (parseFloat(s) - spec.price).toFixed(2)).join(" / $")})`,
  );
  if (noCompare.length) {
    console.log(`  WARNING: no compare-at on ${noCompare.length} variant(s): ${noCompare.join(", ")}`);
  }

  // The copy quotes one figure, so it needs one saving. Every variant of a
  // bundle has had the same component total so far; if a design is ever priced
  // differently the smallest saving is the only honest one to advertise.
  const savings = variants.map((v) => (sumFor.get(v.id) ?? 0) - spec.price);
  const saving = Math.min(...savings);
  if (Math.max(...savings) !== saving) {
    console.log(`  NOTE: savings vary ($${Math.min(...savings)}-$${Math.max(...savings)}); copy quotes the smallest`);
  }
  await applyDescriptionAndMedia(bundle.id, spec, blank.id, saving, REWRITE_COPY);
  console.log(`  left as DRAFT -- publish it yourself when you're happy with it.`);
}

async function main() {
  console.log(APPLY ? "*** APPLY ***" : "*** CHECK ONLY (pass --apply to write) ***");
  const specs = ONLY ? BUNDLES.filter((b) => b.title === ONLY) : BUNDLES;
  if (!specs.length) {
    throw new Error(`no bundle matches --only "${ONLY}". Known: ${BUNDLES.map((b) => b.title).join(", ")}`);
  }
  for (const spec of specs) await syncBundle(spec);
  console.log("");
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error("FAILED: " + e.message);
  await prisma.$disconnect();
  process.exit(1);
});
