/**
 * Recording that a design actually went to the printer.
 *
 * Exporting the print-order PDF IS the print run, so it is the moment that
 * earns a `source: "print"` revision — the snapshot of the colours the printer
 * received, which is what "edited since print" is later measured against (see
 * `print-version-status.ts`).
 *
 * The colours page recorded one; none of the bulk export paths did, so a
 * design sent to the printer in a folder zip still read "nobody has reviewed
 * these colours" afterwards. The POST is idempotent in the way that matters —
 * `recordRevision` skips a snapshot identical to the newest one — so exporting
 * the same zip twice leaves one entry, not two.
 *
 * The id is the PRINT VERSION's, never the parent design's: the colours live
 * on that row, and a revision filed against the parent would be invisible to
 * every reader.
 */

export const PRINT_RUN_NOTE = "Print order PDF exported";

/** Returns true when a revision was written or was already up to date. */
export async function recordPrintRun(
  printVersionId: string,
  note: string = PRINT_RUN_NOTE,
): Promise<boolean> {
  try {
    const res = await fetch(`/api/designs/${printVersionId}/print-colors`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "print", note }),
    });
    return res.ok;
  } catch {
    // A failed record must never cost someone the PDF they just generated, so
    // the caller is told and carries on rather than seeing an exception.
    return false;
  }
}

/**
 * Record a whole batch, one at a time.
 *
 * Sequential on purpose: a folder export can be seventy designs, and seventy
 * simultaneous POSTs — each a read plus a conditional write — is a burst for
 * no gain when the user already has their zip. Returns how many were recorded.
 */
export async function recordPrintRuns(
  printVersionIds: string[],
  note: string = PRINT_RUN_NOTE,
): Promise<number> {
  let recorded = 0;
  for (const id of printVersionIds) {
    if (await recordPrintRun(id, note)) recorded++;
  }
  return recorded;
}
