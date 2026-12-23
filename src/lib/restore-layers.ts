// Client half of keeping a design's layers: putting them back in the editor.
// See layer-persistence.ts for why the flat grid stays the authority.

import { useEditorStore } from "./store";
import type { SavedLayers } from "./layer-persistence";

/**
 * Put a design's saved layers back, after `initializeGrid` has loaded its flat
 * grid as a single layer.
 *
 * Through `setState` rather than a new store action, so the store (shared
 * with the public app, which has no saved layers) is untouched. The undo
 * history restarts from the restored stack: left as `initializeGrid` set it,
 * the first Undo would put back the single flattened layer.
 */
export function restoreSavedLayers(saved: SavedLayers) {
  const stamp = Date.now();
  const layers = saved.layers.map((l, i) => ({
    id: `layer_${stamp}_${i}_${Math.random().toString(36).slice(2, 9)}`,
    name: l.name,
    grid: l.grid.map((row) => [...row]),
    visible: l.visible,
    opacity: l.opacity,
    locked: l.locked,
  }));
  // The size, like every history entry: this one is the undo target of the
  // first edit, and a whole-canvas rotate changes the size.
  const { gridWidth, gridHeight, widthInches, heightInches, meshCount } = useEditorStore.getState();
  useEditorStore.setState({
    layers,
    activeLayerIndex: saved.activeLayerIndex,
    history: [{
      layers: layers.map((l) => ({ ...l, grid: l.grid.map((row) => [...row]) })),
      activeLayerIndex: saved.activeLayerIndex,
      timestamp: stamp,
      gridWidth,
      gridHeight,
      widthInches,
      heightInches,
      meshCount,
    }],
    historyIndex: 0,
    historyTipLayers: layers,
  });
}
