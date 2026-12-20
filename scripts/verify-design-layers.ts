/**
 * Exercise saved design layers against the real database, inside a
 * transaction that is rolled back. Nothing is written.
 *
 *   npx tsx --env-file=.env.local scripts/verify-design-layers.ts [design name]
 *
 * Splits a real design's grid into layers, stores them the way a save does,
 * reads them back the way opening the editor does, and checks the cases that
 * must fall back to the flat grid: a stack that doesn't match, and a design
 * whose pixelData changed underneath its layers.
 */
import { PrismaClient } from "@prisma/client";
import pako from "pako";
import type { PixelGrid } from "../src/lib/color-utils";
import { layerDataForSave } from "../src/lib/layer-persistence";
import { copyDesignLayers, loadDesignLayers, remapDesignLayers, storeDesignLayers } from "../src/lib/design-layers";

const prisma = new PrismaClient();
const NAME = process.argv[2] ?? "Heart Matchbox";
class Rollback extends Error {}

let failures = 0;
function check(label: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
}

async function main() {
  const before = await prisma.designLayers.count();
  try {
    await prisma.$transaction(async (tx) => {
      const d = await tx.design.findFirst({
        where: { name: NAME, deletedAt: null, isDraft: false, printVersionOf: null },
        select: { id: true, name: true, gridWidth: true, gridHeight: true, pixelData: true, printVersion: { select: { id: true } } },
      });
      if (!d) throw new Error(`no design called "${NAME}"`);
      const W = d.gridWidth, H = d.gridHeight;
      const flat: PixelGrid = JSON.parse(pako.inflate(d.pixelData, { to: "string" }));
      const stitched = flat.flat().filter(Boolean).length;
      console.log(`${d.name}: ${W} x ${H}, ${stitched} stitches`);

      // Left half, right half, and a hidden layer with a stitch the design lacks.
      const half = (keepLeft: boolean) => flat.map((row) => row.map((c, x) => ((x < W / 2) === keepLeft ? c : null)));
      const hidden = flat.map((row) => row.map(() => null as string | null));
      const firstEmpty = flat.flatMap((row, y) => row.map((c, x) => (c ? null : { x, y }))).find(Boolean)!;
      hidden[firstEmpty.y][firstEmpty.x] = "BLANC";
      const stack = [
        { name: "Left", grid: half(true), visible: true, opacity: 1, locked: false },
        { name: "Right", grid: half(false), visible: true, opacity: 1, locked: true },
        { name: "Sketch", grid: hidden, visible: false, opacity: 0.5, locked: false },
      ];

      await storeDesignLayers(d.id, layerDataForSave(stack, 1), d.pixelData, W, H, tx);
      const stored = await tx.designLayers.findUnique({ where: { designId: d.id } });
      check("a save stores the layers", !!stored, stored ? `${stored.data.length} bytes for ${stack.length} layers` : "");

      const back = await loadDesignLayers(d.id, flat, W, H, tx);
      check("opening restores 3 layers", back?.layers.length === 3);
      check("names, flags and active layer survive",
        JSON.stringify(back?.layers.map((l) => [l.name, l.visible, l.locked, l.opacity])) ===
          JSON.stringify([["Left", true, false, 1], ["Right", true, true, 1], ["Sketch", false, false, 0.5]]) && back?.activeLayerIndex === 1);
      check("the hidden layer keeps its stitch", back?.layers[2].grid[firstEmpty.y][firstEmpty.x] === "BLANC");
      check("each half holds only its own stitches",
        back?.layers[0].grid.every((row) => row.every((c, x) => x < W / 2 || c === null)) === true);

      // A stack that doesn't match the grid it's saved with is not stored.
      const wrong = stack.map((l, i) => (i === 0 ? { ...l, grid: l.grid.map((row) => row.map(() => null)) } : l));
      await storeDesignLayers(d.id, layerDataForSave(wrong, 0), d.pixelData, W, H, tx);
      const after = await tx.designLayers.findUnique({ where: { designId: d.id } });
      check("a mismatched stack is refused, the good one kept", !!after && Buffer.compare(after.data, stored!.data) === 0);

      // pixelData changed by something that doesn't know about layers.
      const colour = flat.flat().find(Boolean)!;
      const swap = (c: string | null) => (c === colour ? "3371" : c);
      const swappedFlat = flat.map((row) => row.map(swap));
      check("stale layers fall back to the flat grid", (await loadDesignLayers(d.id, swappedFlat, W, H, tx)) === null);

      // A color swap that also rewrites the layers keeps them usable.
      const swappedPixelData = Buffer.from(pako.deflate(JSON.stringify(swappedFlat)));
      await remapDesignLayers(d.id, swappedPixelData, W, H, swap, tx);
      const remapped = await loadDesignLayers(d.id, swappedFlat, W, H, tx);
      check(`a color swap (${colour} -> 3371) keeps the layers`, remapped?.layers.length === 3);

      // Duplicating carries them to the copy.
      const target = d.printVersion?.id;
      if (target) {
        await copyDesignLayers(d.id, target, swappedPixelData, W, H, tx);
        check("copying gives the other design the same layers", (await loadDesignLayers(target, swappedFlat, W, H, tx))?.layers.length === 3);
      } else {
        console.log("skip copy: no print version to copy onto");
      }

      throw new Rollback();
    }, { timeout: 30_000 });
  } catch (e) {
    if (!(e instanceof Rollback)) throw e;
  }
  const afterCount = await prisma.designLayers.count();
  check("rolled back: nothing left in design_layers", afterCount === before, `${before} before, ${afterCount} after`);
  console.log(failures ? `\n${failures} FAILED` : "\nall checks passed, nothing written");
  if (failures) process.exitCode = 1;
}

main().finally(() => prisma.$disconnect());
