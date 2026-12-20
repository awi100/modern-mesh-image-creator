// Keeping a design's layers between editing sessions.
//
// The editor saves `Design.pixelData` as ONE flattened grid, because that is
// what every other part of the app reads: kit requirements, pricing, stock
// alerts, the print PDF. Before this, that was all it saved, so every layer
// was merged the moment the design was saved, and reopening it gave back a
// single "Layer 1" with nothing separable left.
//
// The layers now live beside the flat grid, in `design_layers`, and the flat
// grid stays exactly what it was. That keeps the change invisible to every
// reader of `pixelData`. The cost is that the two can disagree: anything that
// writes `pixelData` without knowing about layers (a print-version color swap,
// a save from a tab opened before this shipped, the offline conflict dialog,
// a one-off script) leaves the layers describing a picture that is no longer
// the design.
//
// So the flat grid is the authority. `checkSavedLayers` restores layers only
// when they composite to EXACTLY the saved `pixelData`. When they don't, the
// editor opens the flat grid as it always did, and the next save replaces the
// stale layers. Showing layers that no longer match would put stitches on
// screen that are not in the design, and the next save would write them in.
//
// Pure apart from pako, so it runs in the browser, the server and tests.

import pako from "pako";
import { compositeLayers, type PixelGrid } from "./color-utils";

export const SAVED_LAYERS_VERSION = 1;
/** The editor refuses an 11th layer, so more than this is not ours. */
export const MAX_SAVED_LAYERS = 10;

export interface SavedLayer {
  name: string;
  visible: boolean;
  opacity: number;
  locked: boolean;
  grid: PixelGrid;
}

export interface SavedLayers {
  v: typeof SAVED_LAYERS_VERSION;
  activeLayerIndex: number;
  layers: SavedLayer[];
}

/** What the editor holds; ids are per-session and are not saved. */
interface EditorLayerLike {
  name: string;
  visible: boolean;
  opacity: number;
  locked: boolean;
  grid: PixelGrid;
}

export function toSavedLayers(layers: readonly EditorLayerLike[], activeLayerIndex: number): SavedLayers {
  return {
    v: SAVED_LAYERS_VERSION,
    activeLayerIndex,
    layers: layers.map((l) => ({ name: l.name, visible: l.visible, opacity: l.opacity, locked: l.locked, grid: l.grid })),
  };
}

export function encodeSavedLayers(saved: SavedLayers): Uint8Array {
  return pako.deflate(JSON.stringify(saved));
}

/** Parsed JSON, or null when the bytes are not deflated JSON at all. */
export function decodeSavedLayers(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(pako.inflate(bytes, { to: "string" }));
  } catch {
    return null;
  }
}

/**
 * Base64 without spreading the whole array into one call.
 *
 * `btoa(String.fromCharCode(...bytes))`, which the flat-grid save uses, passes
 * every byte as a separate argument. Safari caps arguments at 65,536, and ten
 * layers of an imported photo can compress past that, which would throw a
 * RangeError inside the save.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** The editor's layers as the `layerData` field a design save sends. */
export function layerDataForSave(layers: readonly EditorLayerLike[], activeLayerIndex: number): string {
  return bytesToBase64(encodeSavedLayers(toSavedLayers(layers, activeLayerIndex)));
}

export type LayerCheck =
  | { ok: true; saved: SavedLayers }
  | { ok: false; reason: string };

const isCell = (c: unknown) => c === null || typeof c === "string";

/**
 * Whether saved layers can be restored over this flat grid.
 *
 * Every check is a reason to fall back to the flat grid, never to "repair" the
 * layers: a malformed or stale stack has no trustworthy version to repair to.
 */
export function checkSavedLayers(raw: unknown, flat: PixelGrid, width: number, height: number): LayerCheck {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "not an object" };
  const r = raw as Partial<SavedLayers>;
  if (r.v !== SAVED_LAYERS_VERSION) return { ok: false, reason: `unknown version ${String(r.v)}` };
  if (!Array.isArray(r.layers) || r.layers.length === 0) return { ok: false, reason: "no layers" };
  if (r.layers.length > MAX_SAVED_LAYERS) return { ok: false, reason: `${r.layers.length} layers, more than ${MAX_SAVED_LAYERS}` };

  for (const [i, l] of r.layers.entries()) {
    if (!l || typeof l !== "object") return { ok: false, reason: `layer ${i} is not an object` };
    if (typeof l.name !== "string" || typeof l.visible !== "boolean" || typeof l.locked !== "boolean") {
      return { ok: false, reason: `layer ${i} is missing its name or flags` };
    }
    if (typeof l.opacity !== "number" || !(l.opacity >= 0 && l.opacity <= 1)) return { ok: false, reason: `layer ${i} opacity` };
    if (!Array.isArray(l.grid) || l.grid.length !== height) return { ok: false, reason: `layer ${i} is not ${height} rows` };
    for (const row of l.grid) {
      if (!Array.isArray(row) || row.length !== width || !row.every(isCell)) {
        return { ok: false, reason: `layer ${i} is not ${width} wide` };
      }
    }
  }

  // The flat grid must be exactly this canvas too. A stack saved before a
  // resize that something else then wrote over is the stale case.
  if (flat.length !== height || flat.some((row) => !Array.isArray(row) || row.length !== width)) {
    return { ok: false, reason: "flat grid is a different size" };
  }

  const composite = compositeLayers(r.layers, width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (composite[y][x] !== (flat[y][x] ?? null)) {
        return { ok: false, reason: `layers differ from the saved design at (${x}, ${y})` };
      }
    }
  }

  const active = Number.isInteger(r.activeLayerIndex) ? (r.activeLayerIndex as number) : r.layers.length - 1;
  return {
    ok: true,
    saved: {
      v: SAVED_LAYERS_VERSION,
      activeLayerIndex: Math.min(Math.max(active, 0), r.layers.length - 1),
      layers: r.layers,
    },
  };
}

/** Apply a cell mapping to every layer, e.g. a color swap on the flat grid. */
export function mapSavedLayerCells(saved: SavedLayers, fn: (cell: string | null) => string | null): SavedLayers {
  return { ...saved, layers: saved.layers.map((l) => ({ ...l, grid: l.grid.map((row) => row.map(fn)) })) };
}
