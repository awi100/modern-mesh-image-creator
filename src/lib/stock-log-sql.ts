/**
 * The trigger that writes stock_changes. Applied by scripts/install-stock-log.ts.
 *
 * Kept as separate statements because a prepared statement holds one command,
 * and the function body is full of semicolons a naive split would cut through.
 *
 * Every statement is CREATE OR REPLACE, so running it again changes nothing and
 * nothing is ever dropped. Prisma does not manage triggers or functions, so
 * `prisma db push` leaves them alone. The TABLE is in schema.prisma; it has to
 * be, or db push would treat it as a stray and want to drop it.
 *
 * Three rules the function keeps:
 *
 *  - Every counter on the row goes into before/after, not just the one that
 *    moved. A run of rows then reads as a running balance, and a gap between
 *    one row's `after` and the next row's `before` is itself evidence.
 *  - Reading pixelData would be ruinous on every update. That is why counters
 *    are picked one by one rather than taken with to_jsonb(NEW), and why the
 *    update triggers fire only on `UPDATE OF` the stock columns. An editor
 *    save never names them.
 *  - A failure to LOG must never fail the WRITE. A sale that cannot deduct is
 *    worse than a missing history row, so the insert is wrapped and downgraded
 *    to a warning.
 */

export const STOCK_LOG_FUNCTION = `
CREATE OR REPLACE FUNCTION mm_log_stock_change() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
  b jsonb;
  a jsonb;
  ent text;
  eid text;
  ename text;
BEGIN
  IF TG_TABLE_NAME = 'designs' THEN
    ent := 'design';
    IF TG_OP <> 'INSERT' THEN
      b := jsonb_build_object(
        'canvasHome', OLD."canvasPrinted", 'canvasTote', OLD."marketCanvasPrinted", 'canvasAndover', OLD."canvasAndover",
        'kitsHome', OLD."kitsReady", 'kitsTote', OLD."marketKitsReady", 'kitsAndover', OLD."kitsAndover");
    END IF;
    IF TG_OP <> 'DELETE' THEN
      a := jsonb_build_object(
        'canvasHome', NEW."canvasPrinted", 'canvasTote', NEW."marketCanvasPrinted", 'canvasAndover', NEW."canvasAndover",
        'kitsHome', NEW."kitsReady", 'kitsTote', NEW."marketKitsReady", 'kitsAndover', NEW."kitsAndover");
    END IF;
  ELSIF TG_TABLE_NAME = 'kit_groups' THEN
    ent := 'kit_group';
    IF TG_OP <> 'INSERT' THEN
      b := jsonb_build_object('kitsHome', OLD."kitsReady", 'kitsTote', OLD."marketKitsReady", 'kitsAndover', OLD."kitsAndover");
    END IF;
    IF TG_OP <> 'DELETE' THEN
      a := jsonb_build_object('kitsHome', NEW."kitsReady", 'kitsTote', NEW."marketKitsReady", 'kitsAndover', NEW."kitsAndover");
    END IF;
  ELSIF TG_TABLE_NAME = 'supplies' THEN
    ent := 'supply';
    IF TG_OP <> 'INSERT' THEN
      b := jsonb_build_object('home', OLD."quantity", 'tote', OLD."marketQuantity", 'andover', OLD."andoverQuantity");
    END IF;
    IF TG_OP <> 'DELETE' THEN
      a := jsonb_build_object('home', NEW."quantity", 'tote', NEW."marketQuantity", 'andover', NEW."andoverQuantity");
    END IF;
  ELSE
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    eid := OLD.id; ename := OLD.name;
  ELSE
    eid := NEW.id; ename := NEW.name;
  END IF;

  -- An UPDATE that named a stock column without changing it.
  IF TG_OP = 'UPDATE' AND b = a THEN
    RETURN NULL;
  END IF;
  -- Creating or deleting a row that holds nothing is not a stock change.
  IF TG_OP <> 'UPDATE' AND NOT EXISTS (
    SELECT 1 FROM jsonb_each_text(COALESCE(a, b)) AS kv WHERE kv.value::int <> 0
  ) THEN
    RETURN NULL;
  END IF;

  BEGIN
    INSERT INTO stock_changes (created_at, entity, entity_id, entity_name, op, before, after, source, note)
    VALUES (
      clock_timestamp() AT TIME ZONE 'UTC', ent, eid, ename, lower(TG_OP), b, a,
      NULLIF(current_setting('mm.stock_source', true), ''),
      NULLIF(current_setting('mm.stock_note', true), '')
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'stock_changes: could not log % on % %: %', TG_OP, TG_TABLE_NAME, eid, SQLERRM;
  END;
  RETURN NULL;
END
$fn$`;

/** [table, the stock columns an UPDATE has to name to be worth logging]. */
export const STOCK_LOG_TABLES: [string, string[]][] = [
  ["designs", ["canvasPrinted", "marketCanvasPrinted", "canvasAndover", "kitsReady", "marketKitsReady", "kitsAndover"]],
  ["kit_groups", ["kitsReady", "marketKitsReady", "kitsAndover"]],
  ["supplies", ["quantity", "marketQuantity", "andoverQuantity"]],
];

export const STOCK_LOG_TRIGGER_NAMES = ["mm_stock_log_update", "mm_stock_log_insert_delete"] as const;

export function stockLogTriggerStatements(): string[] {
  const out: string[] = [];
  for (const [table, cols] of STOCK_LOG_TABLES) {
    const of = cols.map((c) => `"${c}"`).join(", ");
    out.push(
      `CREATE OR REPLACE TRIGGER mm_stock_log_update AFTER UPDATE OF ${of} ON "${table}" ` +
        `FOR EACH ROW EXECUTE FUNCTION mm_log_stock_change()`,
    );
    out.push(
      `CREATE OR REPLACE TRIGGER mm_stock_log_insert_delete AFTER INSERT OR DELETE ON "${table}" ` +
        `FOR EACH ROW EXECUTE FUNCTION mm_log_stock_change()`,
    );
  }
  return out;
}

export function stockLogStatements(): string[] {
  return [STOCK_LOG_FUNCTION, ...stockLogTriggerStatements()];
}
