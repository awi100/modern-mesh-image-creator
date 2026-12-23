// Opening a design whose offline edits are still waiting to be sent: the
// editor shows those edits, not the server's older copy. Why, and when it
// does not, in src/lib/offline/queued-edits.ts.

import { useEditorStore } from "./store";
import type { MeshCount } from "./yarn-calculator";
import { checkSavedLayers, decodeSavedLayers } from "./layer-persistence";
import { restoreSavedLayers } from "./restore-layers";
import { isIndexedDBAvailable } from "./offline/db";
import {
  claimQueueItem,
  decodeQueuedEdit,
  findQueuedEditToRestore,
} from "./offline/queued-edits";

/**
 * Put the waiting offline edits for `designId` in the editor, unsaved, so
 * auto-save sends them. `serverVersion` is the version the editor just
 * loaded. Returns whether it did. `isCurrent` says whether the editor is
 * still on that load once IndexedDB has answered.
 */
export async function restoreQueuedEdit(
  designId: string,
  serverVersion: number,
  isCurrent: () => boolean
): Promise<boolean> {
  if (!isIndexedDBAvailable()) return false;
  const item = await findQueuedEditToRestore(designId, serverVersion);
  if (!item || !isCurrent()) return false;

  const s = useEditorStore.getState();
  // A stroke made in the moment before IndexedDB answered would be lost
  // under the restored picture. Leave the queued edit to replay instead; the
  // editor's own save moves the server on, so it comes back as a conflict
  // for the dialog rather than vanishing.
  if (s.designId !== designId || s.isDirty) return false;

  const edit = decodeQueuedEdit(item.payload);
  if (!edit) return false;

  s.setDesignInfo({
    designId,
    designName: edit.name ?? s.designName,
    folderId: edit.folderId !== undefined ? edit.folderId : s.folderId,
    isDraft: edit.isDraft ?? s.isDraft,
    widthInches: edit.widthInches,
    heightInches: edit.heightInches,
    meshCount: edit.meshCount as MeshCount,
  }, true);
  s.initializeGrid(edit.gridWidth, edit.gridHeight, edit.grid);
  if (edit.layerBytes) {
    const check = checkSavedLayers(
      decodeSavedLayers(edit.layerBytes),
      edit.grid,
      edit.gridWidth,
      edit.gridHeight
    );
    if (check.ok) restoreSavedLayers(check.saved);
  }
  if (edit.stitchType) s.setStitchType(edit.stitchType);
  if (edit.bufferPercent !== undefined) s.setBufferPercent(edit.bufferPercent);
  if (edit.referenceImageUrl) {
    s.setReferenceImage(edit.referenceImageUrl, edit.referenceImageOpacity);
  }

  // The editor now holds this item's content: its next save carries it, and
  // may discard it or merge into it.
  claimQueueItem(item.id);
  useEditorStore.setState({ isDirty: true });
  return true;
}
