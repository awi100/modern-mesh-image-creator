import { v4 as uuidv4 } from "uuid";
import type { Layer } from "./store";

/** Dispatched on window to save the design, as the Save button does. */
export const SAVE_REQUEST_EVENT = "modernmesh:save-request";

/** A new design worth saving: not an empty canvas somebody opened and left. */
export function needsFirstSave(s: { designId: string | null; isDirty: boolean; layers: Pick<Layer, "grid">[] }): boolean {
  return !s.designId && s.isDirty && s.layers.some((l) => l.grid.some((row) => row.some((cell) => cell !== null)));
}

// The id a new design will have on the server, chosen here and sent with its
// first save. That save is retried, and an offline one is replayed from the
// queue, and either can follow a save that landed but whose answer was lost.
// With the id sent, the server says it already has that design; without it,
// each of those made a second copy.
let nextId: string | null = null;

/** New Design was pressed: what is drawn next is a design of its own. */
export function startNewDesign(): void {
  nextId = uuidv4();
}

/** The id for the new design in the editor. The same one until it is saved. */
export function newDesignId(): string {
  return (nextId ??= uuidv4());
}

/** The editor's new design is saved: the store holds its id from here on. */
export function newDesignSaved(): void {
  nextId = null;
}
