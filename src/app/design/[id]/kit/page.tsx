"use client";

import React, { useEffect, useState, useCallback, useMemo } from "react";
import { mutApi } from "@/lib/mut-api";
import { useToast } from "@/components/Toast";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ShoppingListItem,
  generateShoppingListCSV,
  generateShoppingListHTML,
  downloadFile,
  openPrintableWindow,
} from "@/lib/shopping-list-export";
import { Breadcrumb } from "@/components/Breadcrumb";
import MeshConvertDialog from "@/components/MeshConvertDialog";
import { searchDmcColors, getDmcColorByNumber } from "@/lib/dmc-pearl-cotton";
import { exportPrintOrderPdf } from "@/lib/pdf-export";
import { recordPrintRun } from "@/lib/print-run";
import { unbuyableAmong } from "@/lib/dmc-availability";
import { needsThreadInventory, threadNameForMesh } from "@/lib/sourcing";
import { threadSizeForMesh, type MeshCount } from "@/lib/yarn-calculator";
import { meshBadgeClassLight } from "@/lib/mesh-badge";
import Tooltip from "@/components/Tooltip";
import CountStepper from "@/components/inventory/CountStepper";
import { skeinsToStock } from "@/lib/kit-stock";
import { Minus, Plus } from "lucide-react";

interface BackupColorInfo {
  dmcNumber: string;
  colorName: string;
  hex: string;
  inventorySkeins: number;
  inStock: boolean;
}

interface KitItem {
  dmcNumber: string;
  colorName: string;
  hex: string;
  stitchCount: number;
  skeinsNeeded: number;
  yardsWithoutBuffer: number;
  yardsWithBuffer: number;
  fullSkeins: number;
  bobbinYards: number;
  inventorySkeins: number;
  inStock: boolean;
  primaryInStock?: boolean;
  backup: BackupColorInfo | null;
}

interface DesignInfo {
  id: string;
  name: string;
  meshCount: number;
  stitchType: string;
  bufferPercent: number;
  widthInches: number;
  heightInches: number;
  kitsReady: number;
  canvasPrinted: number;
  marketKitsReady: number;
  marketCanvasPrinted: number;
  kitsAndover: number;
  canvasAndover: number;
  totalSold: number;
  totalKitsSold: number;
}

interface KitTotals {
  colors: number;
  skeins: number;
  bobbins: number;
  allInStock: boolean;
}

interface ColorDesignUsage {
  id: string;
  name: string;
  previewImageUrl: string | null;
  meshCount: number;
  stitchCount: number;
  skeinsNeeded: number;
  yardsWithBuffer: number;
  fullSkeins: number;
  bobbinYards: number;
}

interface ColorUsage {
  dmcNumber: string;
  designs: ColorDesignUsage[];
}

function getContrastTextColor(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5 ? "#000000" : "#FFFFFF";
}

// Stat card with editable count: − / + steppers, click the number to type an exact value.
function CounterStatCard({
  value,
  label,
  cardClass,
  valueClass,
  onAdjust,
  onSet,
  elsewhere,
}: {
  value: number;
  label: string;
  cardClass: string;
  valueClass: string;
  onAdjust: (delta: number) => void;
  onSet: (value: number) => void;
  /** Counts held at other locations, so a Home-only number never reads as the total. */
  elsewhere?: { market: number; andover: number };
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    if (!editing) setDraft(String(value));
  }, [value, editing]);

  const commit = () => {
    setEditing(false);
    // A cleared / non-numeric box is DISCARDED, never committed as 0 —
    // `parseInt("") || 0` used to zero real counts on a stray select-all+delete.
    // Zeroing has to be typed deliberately as "0".
    const parsed = parseInt(draft, 10);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const next = Math.max(0, parsed);
    if (next !== value) onSet(next);
  };

  return (
    <div className={`rounded-xl p-4 border ${cardClass}`}>
      <div className="flex items-center gap-2">
        {editing ? (
          <input
            autoFocus
            aria-label={label}
            type="number"
            min={0}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") { setDraft(String(value)); setEditing(false); }
            }}
            className={`w-16 text-2xl font-bold bg-slate-900 rounded px-1 outline-none ${valueClass}`}
          />
        ) : (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className={`text-2xl font-bold ${valueClass} hover:opacity-80`}
            title={`Click to edit ${label.toLowerCase()}`}
          >
            {value}
          </button>
        )}
        {/* Side by side and finger-sized: stacked 14px apart, a thumb on one
            pressed the other, and a wrong press here is a wrong stock count. */}
        <div className="ml-auto flex -my-1 -mr-1">
          <button
            type="button"
            onClick={() => { if (value > 0) onAdjust(-1); }}
            disabled={value <= 0}
            className="w-10 h-10 md:w-8 md:h-8 flex items-center justify-center rounded-lg text-slate-300 hover:text-white hover:bg-slate-700 touch-manipulation disabled:opacity-30"
            aria-label={`Decrease ${label.toLowerCase()}`}
          >
            <Minus className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onAdjust(1)}
            className="w-10 h-10 md:w-8 md:h-8 flex items-center justify-center rounded-lg text-slate-300 hover:text-white hover:bg-slate-700 touch-manipulation"
            aria-label={`Increase ${label.toLowerCase()}`}
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      <p className="text-sm text-slate-400">{label}</p>
      {elsewhere && (elsewhere.market > 0 || elsewhere.andover > 0) && (
        <p className="text-[11px] mt-0.5">
          {elsewhere.market > 0 && <span className="text-emerald-400">{elsewhere.market} market</span>}
          {elsewhere.market > 0 && elsewhere.andover > 0 && <span className="text-slate-600"> · </span>}
          {elsewhere.andover > 0 && <span className="text-sky-400">{elsewhere.andover} Andover</span>}
        </p>
      )}
    </div>
  );
}



export default function KitPage() {
  // Writes on this page reverted silently on failure.
  const { showToast } = useToast();
  const saveFailed = (what: string) =>
    showToast(`Couldn't save ${what} — the number was put back`, "error");

  const params = useParams();
  const router = useRouter();
  const designId = params.id as string;

  const [design, setDesign] = useState<DesignInfo | null>(null);
  const [kitContents, setKitContents] = useState<KitItem[]>([]);
  const [totals, setTotals] = useState<KitTotals | null>(null);
  const [loading, setLoading] = useState(true);
  const [kitsReady, setKitsReady] = useState(0);
  const [canvasPrinted, setCanvasPrinted] = useState(0);
  const [updatingInventory, setUpdatingInventory] = useState<string | null>(null);
  // (CountStepper owns its own draft state now — no page-level pending map.)
  const [expandedColors, setExpandedColors] = useState<Set<string>>(new Set());
  const [colorUsage, setColorUsage] = useState<Map<string, ColorDesignUsage[]>>(new Map());
  const [backupColors, setBackupColors] = useState<Record<string, string>>({});
  const [editingBackup, setEditingBackup] = useState<string | null>(null);
  const [pendingBackup, setPendingBackup] = useState<string>("");

  // Finishing projects for this design
  const [finishingProjects, setFinishingProjects] = useState<Array<{
    id: string;
    person: string;
    status: string;
    productType: string | null;
    startedAt: string;
    finishedAt: string | null;
    notes: string | null;
  }>>([]);
  const [loadingFinishing, setLoadingFinishing] = useState(false);
  const [showMeshConvert, setShowMeshConvert] = useState(false);
  const [exportingPrintOrder, setExportingPrintOrder] = useState(false);
  const [copiedSupplier, setCopiedSupplier] = useState(false);
  const [printVersion, setPrintVersion] = useState<{ id: string; name: string; updatedAt: string } | null>(null);
  const [creatingPrintVersion, setCreatingPrintVersion] = useState(false);

  // Derived, not stored: stays correct as you edit stock, and gives one
  // definition of "all in stock" instead of a server copy the page had to
  // re-derive optimistically from a stale closure.
  const allInStock = useMemo(
    () => kitContents.length > 0 && kitContents.every((i) => i.inStock),
    [kitContents],
  );

  // Separate from `allInStock` on purpose: out of stock is a reorder, this is
  // a colour DMC never spun as Pearl Cotton Size 5, so the kit cannot be
  // packed as drawn no matter what anyone orders.
  //
  // Silent on a sourced kit (13ct), which arrives from the supplier with its
  // thread already packed — we buy none of it, so what DMC spins is not a
  // constraint on us. The live Lightning Intro Kit uses DMC 19, which is in
  // the catalogue only because sourced kits use it.
  const unbuyableColors = useMemo(
    () =>
      needsThreadInventory(design?.meshCount)
        ? unbuyableAmong(
            // Backups as well as primaries: a backup is what gets packed when
            // the primary runs out, so an unbuyable one is the same dead end
            // discovered later, with the canvas already printed.
            kitContents.flatMap((i) => [i.dmcNumber, i.backup?.dmcNumber]).filter(Boolean) as string[],
          )
        : [],
    [kitContents, design?.meshCount],
  );

  // Search for backup color suggestions
  const backupColorSuggestions = useMemo(() => {
    if (!pendingBackup.trim()) return [];
    return searchDmcColors(pendingBackup.trim()).slice(0, 8);
  }, [pendingBackup]);

  // Get the color info for the current pendingBackup value (if it's an exact match)
  const pendingBackupColor = useMemo(() => {
    if (!pendingBackup.trim()) return null;
    return getDmcColorByNumber(pendingBackup.trim());
  }, [pendingBackup]);

  const fetchKit = async () => {
    try {
      const res = await fetch(`/api/designs/${designId}/kit`);
      if (res.ok) {
        const data = await res.json();
        setDesign(data.design);
        setKitContents(data.kitContents);
        setTotals(data.totals);
        setKitsReady(data.design.kitsReady ?? 0);
        setCanvasPrinted(data.design.canvasPrinted ?? 0);
        setBackupColors(data.backupColors || {});
      }
    } catch (error) {
      console.error("Error fetching kit:", error);
    }
    setLoading(false);
  };

  // Adjust kitsReady / canvasPrinted inventory counters, optimistically.
  // Uses the atomic *Delta PATCH so concurrent edits don't clobber each other.
  const adjustCounter = async (field: "kitsReady" | "canvasPrinted", delta: number) => {
    const setter = field === "kitsReady" ? setKitsReady : setCanvasPrinted;
    setter((prev) => Math.max(0, prev + delta));
    try {
      const res = await mutApi(`/api/designs/${designId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [`${field}Delta`]: delta }),
      });
      if (!res.ok) throw new Error("Failed to update");
    } catch (error) {
      console.error(`Error updating ${field}:`, error);
      saveFailed("the count");
      fetchKit(); // restore server values
    }
  };

  const setCounter = async (field: "kitsReady" | "canvasPrinted", value: number) => {
    const newVal = Math.max(0, value);
    const setter = field === "kitsReady" ? setKitsReady : setCanvasPrinted;
    setter(newVal);
    try {
      const res = await mutApi(`/api/designs/${designId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: newVal }),
      });
      if (!res.ok) throw new Error("Failed to update");
    } catch (error) {
      console.error(`Error updating ${field}:`, error);
      saveFailed("the count");
      fetchKit(); // restore server values
    }
  };

  const handleSetBackupColor = useCallback(async (primaryDmc: string, backupDmc: string) => {
    const newBackupColors = { ...backupColors };
    if (backupDmc.trim()) {
      newBackupColors[primaryDmc] = backupDmc.trim();
    } else {
      delete newBackupColors[primaryDmc];
    }

    try {
      const res = await mutApi(`/api/designs/${designId}/backup-colors`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backupColors: newBackupColors }),
      });

      if (res.ok) {
        setBackupColors(newBackupColors);
        // Refetch kit to get updated backup inventory info
        fetchKit();
      }
    } catch (error) {
      console.error("Error setting backup color:", error);
      saveFailed("the backup color");
    }

    setEditingBackup(null);
    setPendingBackup("");
  }, [backupColors, designId]);

  const fetchColorUsage = async () => {
    try {
      const res = await fetch("/api/colors/usage");
      if (res.ok) {
        const data: ColorUsage[] = await res.json();
        const usageMap = new Map<string, ColorDesignUsage[]>();
        for (const usage of data) {
          usageMap.set(usage.dmcNumber, usage.designs);
        }
        setColorUsage(usageMap);
      }
    } catch (error) {
      console.error("Error fetching color usage:", error);
    }
  };

  const handleExportPrintOrder = async () => {
    if (!designId) return;
    setExportingPrintOrder(true);
    try {
      // Use print version's grid for export
      const pvRes = await fetch(`/api/designs/${designId}/print-version`);
      const pvData = await pvRes.json();
      const printVersionId: string | null = pvData.printVersion?.id ?? null;
      const exportId = printVersionId || designId;

      const res = await fetch(`/api/designs/${exportId}`);
      if (!res.ok) throw new Error("Failed to fetch design");
      const fullDesign = await res.json();

      // Use original design name (without " (Print)" suffix)
      const exportName = design?.name || fullDesign.name.replace(/ \(Print\)$/, "");

      exportPrintOrderPdf({
        grid: fullDesign.grid,
        widthInches: fullDesign.widthInches,
        heightInches: fullDesign.heightInches,
        meshCount: fullDesign.meshCount,
        gridWidth: fullDesign.gridWidth,
        gridHeight: fullDesign.gridHeight,
        designName: exportName,
        colorsUsed: fullDesign.colorsUsed ? JSON.parse(fullDesign.colorsUsed) : null,
        colorOverrides: fullDesign.printColorOverrides ? JSON.parse(fullDesign.printColorOverrides) : null,
      });

      // This export IS the print run, so snapshot the colours that went out —
      // it is what the gallery's "edited since print" is measured against.
      if (printVersionId) await recordPrintRun(printVersionId);
    } catch (error) {
      console.error("Export error:", error);
    } finally {
      setExportingPrintOrder(false);
    }
  };

  const fetchFinishingProjects = async () => {
    setLoadingFinishing(true);
    try {
      const res = await fetch("/api/finishing");
      if (res.ok) {
        const data = await res.json();
        setFinishingProjects(data.filter((p: { designId: string }) => p.designId === designId));
      }
    } catch (error) {
      console.error("Error fetching finishing projects:", error);
    }
    setLoadingFinishing(false);
  };

  const handleUpdateInventory = useCallback(async (dmcNumber: string, delta: number) => {
    if (updatingInventory === dmcNumber || !design) return;

    setUpdatingInventory(dmcNumber);
    // Use the design's thread size (Size 3 for 13ct, Size 5 for others)
    const size = design.meshCount === 13 ? 3 : 5;

    // Optimistic update. A DMC can be BOTH a primary row and another row's
    // backup (the backup map is bidirectional), so update every occurrence.
    // In-stock mirrors the server: the primary covers it OR the backup does.
    setKitContents(prev => prev.map(item => {
      const isPrimary = item.dmcNumber === dmcNumber;
      const isBackup = item.backup?.dmcNumber === dmcNumber;
      if (!isPrimary && !isBackup) return item;
      const need = skeinsToStock(item);
      const nextSkeins = isPrimary ? Math.max(0, item.inventorySkeins + delta) : item.inventorySkeins;
      const nextBackup = isBackup && item.backup
        ? { ...item.backup, inventorySkeins: Math.max(0, item.backup.inventorySkeins + delta) }
        : item.backup;
      const primaryInStock = nextSkeins >= need;
      const backupInStock = nextBackup ? nextBackup.inventorySkeins >= need : false;
      return {
        ...item,
        inventorySkeins: nextSkeins,
        backup: nextBackup ? { ...nextBackup, inStock: backupInStock } : nextBackup,
        primaryInStock,
        inStock: primaryInStock || backupInStock,
      };
    }));

    try {
      const res = await mutApi("/api/inventory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dmcNumber, size, delta }),
      });

      if (!res.ok) {
        throw new Error("Failed to update inventory");
      }
    } catch (error) {
      console.error("Error updating inventory:", error);
      saveFailed("thread stock");
      // Revert by refetching
      fetchKit();
    }
    setUpdatingInventory(null);
  }, [updatingInventory, design, kitContents]);

  // The lookup is safe here (a DMC number appears at most once in one design's
  // kit contents, so this IS the edited row) unlike the same shape on the
  // inventory/kits/orders pages, where it could resolve to a different row.
  const handleSetInventory = useCallback(async (dmcNumber: string, value: number) => {
    const item = kitContents.find((i) => i.dmcNumber === dmcNumber);
    if (!item) return;
    // Guard here as well as in CountStepper: this is the layer that talks to
    // the API, and every sibling absolute setter guards at this level.
    if (!Number.isFinite(value)) return;

    const newVal = Math.max(0, Math.floor(value));
    const delta = newVal - item.inventorySkeins;

    if (delta !== 0) {
      await handleUpdateInventory(dmcNumber, delta);
    }
  }, [kitContents, handleUpdateInventory]);

  // A backup colour is the same inventory SKU as any other colour at this
  // design's thread size, and handleUpdateInventory already updates EVERY
  // occurrence of a DMC (primary rows and backup chips alike) with the correct
  // in-stock recompute. So this is an alias kept for call-site readability —
  // it used to be a near-duplicate that updated the chip but not the row,
  // leaving a row red after you'd stocked its backup.
  const handleUpdateBackupInventory = handleUpdateInventory;

  const fetchPrintVersion = async () => {
    try {
      const res = await fetch(`/api/designs/${designId}/print-version`);
      if (res.ok) {
        const data = await res.json();
        setPrintVersion(data.printVersion);
      }
    } catch (error) {
      console.error("Error fetching print version:", error);
    }
  };

  const handleCreatePrintVersion = async () => {
    setCreatingPrintVersion(true);
    try {
      const res = await mutApi(`/api/designs/${designId}/print-version`, { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        router.push(`/design/${data.id}/colors`);
      }
    } catch (error) {
      console.error("Error creating print version:", error);
    }
    setCreatingPrintVersion(false);
  };

  useEffect(() => {
    fetchKit();
    fetchColorUsage();
    fetchFinishingProjects();
    fetchPrintVersion();
  }, [designId]);

  // Export shopping list as CSV
  const handleExportCSV = useCallback(() => {
    if (!design || kitContents.length === 0) return;

    const items: ShoppingListItem[] = kitContents.map((item) => ({
      dmcNumber: item.dmcNumber,
      colorName: item.colorName,
      // fullSkeins, NOT skeinsNeeded: the page body, the totals bar and the
      // stock colouring all use fullSkeins, while skeinsNeeded is a legacy
      // heuristic that disagrees on roughly half the catalogue. The exported
      // list is what you carry to the shelf, so it has to match the screen you
      // read it off — Beer with Lime showed "0 skeins to buy" and exported 6.
      quantity: item.fullSkeins,
      unit: "skeins",
      hex: item.hex,
      notes: item.bobbinYards > 0 ? `${item.bobbinYards.toFixed(1)} yd on bobbin` : undefined,
    }));

    const csv = generateShoppingListCSV(items, `Kit Shopping List - ${design.name}`);
    const filename = `${design.name.replace(/[^a-z0-9]/gi, "_")}_shopping_list.csv`;
    downloadFile(csv, filename, "text/csv");
  }, [design, kitContents]);

  // Copy a supplier-ready spec to the clipboard: per-color buffered YARDS
  // (not our full-skein rounding), for quoting kits with a fulfillment house.
  const handleCopySupplierList = useCallback(async () => {
    if (!design || kitContents.length === 0) return;

    const threadLabel = threadNameForMesh(design.meshCount);

    const totalYards = kitContents.reduce((sum, item) => sum + item.yardsWithBuffer, 0);

    const header = [
      `${design.name} — needlepoint kit thread spec`,
      `${design.widthInches}" x ${design.heightInches}" @ ${design.meshCount} mesh · ${threadLabel} · ${design.stitchType}`,
      `Yards include a ${design.bufferPercent}% working buffer. ${kitContents.length} colors.`,
      "",
      ["DMC #", "Color", "Yards"].join("\t"),
    ].join("\n");

    const rows = kitContents
      .map((item) => [item.dmcNumber, item.colorName, item.yardsWithBuffer.toFixed(1)].join("\t"))
      .join("\n");

    const footer = `\n\nTotal: ${totalYards.toFixed(1)} yards across ${kitContents.length} colors`;

    const text = header + "\n" + rows + footer;

    try {
      await navigator.clipboard.writeText(text);
      setCopiedSupplier(true);
      setTimeout(() => setCopiedSupplier(false), 2000);
    } catch (error) {
      console.error("Failed to copy supplier list:", error);
    }
  }, [design, kitContents]);

  // Export shopping list as printable
  const handlePrint = useCallback(() => {
    if (!design || kitContents.length === 0) return;

    const items: ShoppingListItem[] = kitContents.map((item) => ({
      dmcNumber: item.dmcNumber,
      colorName: item.colorName,
      // fullSkeins, NOT skeinsNeeded: the page body, the totals bar and the
      // stock colouring all use fullSkeins, while skeinsNeeded is a legacy
      // heuristic that disagrees on roughly half the catalogue. The exported
      // list is what you carry to the shelf, so it has to match the screen you
      // read it off — Beer with Lime showed "0 skeins to buy" and exported 6.
      quantity: item.fullSkeins,
      unit: "skeins",
      hex: item.hex,
      notes: item.bobbinYards > 0 ? `${item.bobbinYards.toFixed(1)} yd bobbin` : undefined,
    }));

    const html = generateShoppingListHTML(
      items,
      design.name,
      `${design.widthInches}" × ${design.heightInches}" @ ${design.meshCount} mesh`
    );
    openPrintableWindow(html);
  }, [design, kitContents]);

  if (loading) {
    return (
      <div className="dark min-h-screen bg-slate-900 flex items-center justify-center">
        <div className="text-white flex items-center gap-3">
          <svg className="animate-spin h-6 w-6" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
          Loading kit...
        </div>
      </div>
    );
  }

  if (!design) {
    return (
      <div className="dark min-h-screen bg-slate-900 flex items-center justify-center">
        <div className="text-center">
          <p className="text-white text-lg mb-4">Design not found</p>
          <Link href="/" className="text-rose-400 hover:text-rose-300">
            Back to designs
          </Link>
        </div>
      </div>
    );
  }

  // Every live thread row is Size 5; Size 3 is retired (see CLAUDE.md), so the
  // old `meshCount === 13 ? 3 : 5` built ?size=3 links to an empty inventory.
  const threadSize = threadSizeForMesh(design.meshCount as MeshCount);

  return (
    <div className="dark min-h-screen bg-slate-900">
      {/* Header */}
      <header className="bg-slate-800 border-b border-slate-700 sticky top-0 z-40 safe-area-top">
        <div className="max-w-5xl mx-auto px-3 md:px-4 py-3 md:py-4 flex flex-col md:flex-row md:items-center justify-between gap-2 md:gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/"
              className="text-slate-400 hover:text-white flex-shrink-0"
              title="Home"
            >
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
              </svg>
            </Link>
            <div className="min-w-0">
              <h1 className="text-lg md:text-xl font-bold text-white truncate flex items-center gap-2">
                Kit: {design.name}
                <span className={`text-xs font-medium px-2 py-0.5 rounded flex-shrink-0 ${meshBadgeClassLight(design.meshCount)}`}>
                  {design.meshCount}ct
                </span>
              </h1>
              <p className="text-xs md:text-sm text-slate-400">
                {design.widthInches}&quot; x {design.heightInches}&quot; @ {design.meshCount} mesh
                &middot; {threadNameForMesh(design.meshCount)}
                &middot; {design.stitchType} + {design.bufferPercent}% buffer
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 flex-wrap md:flex-nowrap md:flex-shrink-0">
            {/* Export buttons */}
            <Tooltip label={copiedSupplier ? "Copied!" : "Copy supplier thread spec (yards w/ buffer)"} position="bottom">
              <button
                onClick={handleCopySupplierList}
                className={`min-h-10 md:min-h-0 min-w-10 md:min-w-0 inline-flex items-center justify-center p-2 rounded-lg transition-colors ${copiedSupplier ? "text-emerald-400 bg-slate-700" : "text-slate-400 hover:text-white hover:bg-slate-700"}`}
              >
                {copiedSupplier ? (
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                ) : (
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                  </svg>
                )}
              </button>
            </Tooltip>
            <Tooltip label="Print shopping list" position="bottom">
              <button
                onClick={handlePrint}
                className="min-h-10 md:min-h-0 min-w-10 md:min-w-0 inline-flex items-center justify-center p-2 text-slate-400 hover:text-white hover:bg-slate-700 rounded-lg transition-colors"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                </svg>
              </button>
            </Tooltip>
            <Tooltip label="Download CSV" position="bottom">
              <button
                onClick={handleExportCSV}
                className="min-h-10 md:min-h-0 min-w-10 md:min-w-0 inline-flex items-center justify-center p-2 text-slate-400 hover:text-white hover:bg-slate-700 rounded-lg transition-colors"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </button>
            </Tooltip>
            <Tooltip label="Print Order PDF" position="bottom">
              <button
                onClick={handleExportPrintOrder}
                disabled={exportingPrintOrder}
                className={`min-h-10 md:min-h-0 min-w-10 md:min-w-0 inline-flex items-center justify-center p-2 text-slate-400 hover:text-emerald-400 hover:bg-slate-700 rounded-lg transition-colors ${exportingPrintOrder ? "animate-pulse" : ""}`}
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                </svg>
              </button>
            </Tooltip>
            <Tooltip label="Convert Mesh" position="bottom">
              <button
                onClick={() => setShowMeshConvert(true)}
                className="min-h-10 md:min-h-0 min-w-10 md:min-w-0 inline-flex items-center justify-center p-2 text-slate-400 hover:text-amber-400 hover:bg-slate-700 rounded-lg transition-colors"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              </button>
            </Tooltip>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-3 md:px-4 py-4 md:py-6 space-y-6">
        {design && (
          <Breadcrumb
            items={[
              { label: design.name, href: `/design/${designId}` },
              { label: "Kit" },
            ]}
            className="mb-2"
          />
        )}

        {/* Totals bar */}
        {totals && (
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3 md:gap-4">
            <div className="bg-slate-800 rounded-xl p-4 border border-slate-700">
              <p className="text-2xl font-bold text-white">{totals.colors}</p>
              <p className="text-sm text-slate-400">Colors</p>
            </div>
            <div className="bg-slate-800 rounded-xl p-4 border border-slate-700">
              <p className="text-2xl font-bold text-white">{totals.skeins}</p>
              <p className="text-sm text-slate-400">
                {totals.skeins === 1 ? "Skein" : "Skeins"} to buy
                {totals.bobbins > 0 && (
                  <span className="text-amber-500"> ({totals.bobbins} w/ bobbin)</span>
                )}
              </p>
            </div>
            <div className={`rounded-xl p-4 border ${allInStock ? "bg-emerald-900/30 border-emerald-700" : "bg-red-900/30 border-red-700"}`}>
              <p className={`text-2xl font-bold ${allInStock ? "text-emerald-400" : "text-red-400"}`}>
                {allInStock ? "Yes" : "No"}
              </p>
              <p className="text-sm text-slate-400">All In Stock</p>
            </div>
            <div className="bg-purple-900/20 rounded-xl p-4 border border-purple-800">
              <p className="text-2xl font-bold text-purple-400">{design.totalSold}</p>
              <p className="text-sm text-slate-400">
                Sold
                {design.totalSold > 0 && (
                  <span className="text-purple-500"> ({design.totalKitsSold} kits)</span>
                )}
              </p>
            </div>
            <CounterStatCard
              value={canvasPrinted}
              label="Canvases at Home"
              cardClass="bg-slate-800 border-slate-700"
              valueClass="text-white"
              onAdjust={(delta) => adjustCounter("canvasPrinted", delta)}
              onSet={(value) => setCounter("canvasPrinted", value)}
              elsewhere={{ market: design.marketCanvasPrinted ?? 0, andover: design.canvasAndover ?? 0 }}
            />
            <CounterStatCard
              value={kitsReady}
              label="Kits at Home"
              cardClass="bg-slate-800 border-slate-700"
              valueClass="text-white"
              onAdjust={(delta) => adjustCounter("kitsReady", delta)}
              onSet={(value) => setCounter("kitsReady", value)}
              elsewhere={{ market: design.marketKitsReady ?? 0, andover: design.kitsAndover ?? 0 }}
            />
            {/* Where a count that looks wrong can be traced: every change, with
                what it was before and what made it. */}
            <Link
              href={`/inventory/stock-history?design=${design.id}`}
              className="col-span-full py-2 text-xs text-slate-400 hover:text-rose-300 hover:underline justify-self-end"
            >
              Stock history →
            </Link>
          </div>
        )}

        {/* Print Version */}
        <div className="bg-slate-800 rounded-xl border border-slate-700 p-4 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">Print Version</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {printVersion
                ? `Last edited ${new Date(printVersion.updatedAt).toLocaleDateString()}`
                : "Color-adjusted copy for sending to the printer"}
            </p>
          </div>
          {printVersion ? (
            <Link
              href={`/design/${printVersion.id}/colors`}
              target="_blank"
              className="inline-flex items-center min-h-10 md:min-h-0 px-4 py-2 border border-slate-600 hover:bg-slate-700 text-white rounded-lg text-sm font-medium"
            >
              Edit Print Version
            </Link>
          ) : (
            <button
              onClick={handleCreatePrintVersion}
              disabled={creatingPrintVersion}
              className="min-h-10 md:min-h-0 px-4 py-2 border border-slate-600 hover:bg-slate-700 text-white rounded-lg text-sm font-medium disabled:opacity-50"
            >
              {creatingPrintVersion ? "Creating..." : "Create Print Version"}
            </button>
          )}
        </div>

        {/* Kit contents table */}
        <div className="bg-slate-800 rounded-xl border border-slate-700 md:overflow-hidden">
          <div className="p-4 border-b border-slate-700">
            <h2 className="text-lg font-semibold text-white">Kit Contents</h2>
          </div>

          {/* A colour DMC does not make in Pearl Cotton Size 5 cannot be
              packed at all, so it belongs on the page that answers "can this
              kit be made" and not only in the editor. */}
          {unbuyableColors.length > 0 && (
            <div className="px-4 py-3 border-b border-amber-700 bg-amber-950/40">
              <p className="text-sm font-semibold text-amber-300">
                {unbuyableColors.length === 1
                  ? "1 color in this kit cannot be bought"
                  : `${unbuyableColors.length} colors in this kit cannot be bought`}
              </p>
              <p className="text-xs text-amber-400 mt-1">
                DMC {unbuyableColors.join(", ")} {unbuyableColors.length === 1 ? "is" : "are"} stranded
                cotton only — not spun as Pearl Cotton Size 5. This kit cannot be packed as drawn;
                swap {unbuyableColors.length === 1 ? "it" : "them"} in the editor for a color we can buy.
              </p>
            </div>
          )}

          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-700 text-left">
                  <th className="px-4 py-3 text-xs font-medium text-slate-400 uppercase tracking-wider">Color</th>
                  <th className="px-4 py-3 text-xs font-medium text-slate-400 uppercase tracking-wider">DMC #</th>
                  <th className="px-4 py-3 text-xs font-medium text-slate-400 uppercase tracking-wider">Name</th>
                  <th className="px-4 py-3 text-xs font-medium text-slate-400 uppercase tracking-wider text-right">Stitches</th>
                  <th className="px-4 py-3 text-xs font-medium text-slate-400 uppercase tracking-wider text-right">Yards</th>
                  <th className="px-4 py-3 text-xs font-medium text-slate-400 uppercase tracking-wider text-right">w/ Buffer</th>
                  <th className="px-4 py-3 text-xs font-medium text-slate-400 uppercase tracking-wider text-right">Amount</th>
                  <th className="px-4 py-3 text-xs font-medium text-slate-400 uppercase tracking-wider text-right">In Stock</th>
                </tr>
              </thead>
              <tbody>
                {kitContents.map((item) => {
                  const colorUsageKey = item.dmcNumber;
                  const isColorExpanded = expandedColors.has(colorUsageKey);
                  const otherDesigns = (colorUsage.get(item.dmcNumber) || []).filter(
                    (d) => d.id !== designId
                  );
                  return (
                  <React.Fragment key={item.dmcNumber}>
                  <tr className="border-b border-slate-700/50 hover:bg-slate-700/30">
                    <td className="px-4 py-3">
                      <Link
                        href={`/inventory/color/${item.dmcNumber}?size=${threadSize}`}
                        className="w-8 h-8 rounded border border-white/20 flex items-center justify-center hover:ring-2 hover:ring-rose-500 transition-all"
                        style={{ backgroundColor: item.hex }}
                        title={`View DMC ${item.dmcNumber} details`}
                      >
                        <span
                          className="text-[7px] font-bold"
                          style={{ color: getContrastTextColor(item.hex) }}
                        >
                          {item.dmcNumber}
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link href={`/inventory/color/${item.dmcNumber}?size=${threadSize}`} className="text-white font-mono text-sm hover:text-rose-400 transition-colors">{item.dmcNumber}</Link>
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-slate-300 text-sm">{item.colorName}</span>
                      {otherDesigns.length > 0 && (
                        <button
                          onClick={() => {
                            setExpandedColors((prev) => {
                              const next = new Set(prev);
                              if (next.has(colorUsageKey)) {
                                next.delete(colorUsageKey);
                              } else {
                                next.add(colorUsageKey);
                              }
                              return next;
                            });
                          }}
                          className="ml-2 text-[10px] text-slate-400 hover:text-slate-200 transition-colors"
                        >
                          (+{otherDesigns.length} design{otherDesigns.length !== 1 ? "s" : ""})
                          <svg
                            className={`inline w-3 h-3 ml-0.5 transition-transform ${isColorExpanded ? "rotate-180" : ""}`}
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                          >
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                          </svg>
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-300 text-sm text-right">{item.stitchCount.toLocaleString()}</td>
                    <td className="px-4 py-3 text-slate-300 text-sm text-right">{item.yardsWithoutBuffer}</td>
                    <td className="px-4 py-3 text-white font-medium text-sm text-right">{item.yardsWithBuffer}</td>
                    <td className="px-4 py-3 text-white font-medium text-sm text-right">
                      {item.fullSkeins > 0 && (
                        <span>{item.fullSkeins} {item.fullSkeins === 1 ? "skein" : "skeins"}</span>
                      )}
                      {item.bobbinYards > 0 && (
                        <span className="text-amber-400">
                          {item.fullSkeins > 0 && " + "}
                          {item.bobbinYards} yds <span className="text-xs text-amber-500">(bobbin)</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex flex-col items-end gap-1">
                        {/* Primary color inventory */}
                        <div className="inline-flex items-center gap-1">
                          <CountStepper
                            value={item.inventorySkeins}
                            onCommit={(next) => handleSetInventory(item.dmcNumber, next)}
                            onDelta={(d) => handleUpdateInventory(item.dmcNumber, d)}
                            busy={updatingInventory === item.dmcNumber}
                            ariaLabel={`Skeins on hand of DMC ${item.dmcNumber} ${item.colorName}`}
                            valueClassName={item.primaryInStock !== false ? "text-emerald-400" : "text-red-400"}
                          />
                          {item.primaryInStock === false && (
                            <span className="text-red-400 text-xs ml-1">/{skeinsToStock(item)}</span>
                          )}
                        </div>
                        {/* Backup color indicator */}
                        {editingBackup === item.dmcNumber ? (
                          <div className="relative mt-1">
                            <div className="flex items-center gap-1">
                              <span className="text-slate-500 text-xs">Backup:</span>
                              {/* Show selected color preview */}
                              {pendingBackupColor && (
                                <span
                                  className="w-6 h-6 rounded flex items-center justify-center border border-white/20"
                                  style={{ backgroundColor: pendingBackupColor.hex }}
                                >
                                  <span
                                    className="text-[7px] font-bold"
                                    style={{ color: getContrastTextColor(pendingBackupColor.hex) }}
                                  >
                                    {pendingBackupColor.dmcNumber}
                                  </span>
                                </span>
                              )}
                              <input
                                type="text"
                                value={pendingBackup}
                                onChange={(e) => setPendingBackup(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    handleSetBackupColor(item.dmcNumber, pendingBackup);
                                  } else if (e.key === "Escape") {
                                    setEditingBackup(null);
                                    setPendingBackup("");
                                  }
                                }}
                                placeholder="Search DMC # or name"
                                className="w-32 px-2 py-0.5 bg-slate-700 border border-slate-600 rounded text-xs text-white focus:outline-none focus:ring-2 focus:ring-amber-600"
                                autoFocus
                              />
                              <button
                                onClick={() => handleSetBackupColor(item.dmcNumber, pendingBackup)}
                                className="min-h-10 md:min-h-0 p-0.5 text-emerald-400 hover:text-emerald-300"
                                title="Save"
                              >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                </svg>
                              </button>
                              <button
                                onClick={() => { setEditingBackup(null); setPendingBackup(""); }}
                                className="min-h-10 md:min-h-0 p-0.5 text-slate-400 hover:text-slate-300"
                                title="Cancel"
                              >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                </svg>
                              </button>
                            </div>
                            {/* Color suggestions dropdown */}
                            {backupColorSuggestions.length > 0 && !pendingBackupColor && (
                              <div className="absolute z-10 mt-1 w-64 bg-slate-800 border border-slate-600 rounded-lg shadow-xl max-h-48 overflow-y-auto">
                                {backupColorSuggestions.map((color) => (
                                  <button
                                    key={color.dmcNumber}
                                    onClick={() => {
                                      setPendingBackup(color.dmcNumber);
                                      handleSetBackupColor(item.dmcNumber, color.dmcNumber);
                                    }}
                                    className="min-h-10 md:min-h-0 w-full flex items-center gap-2 px-2 py-1.5 hover:bg-slate-700 transition-colors"
                                  >
                                    <span
                                      className="w-7 h-7 rounded flex items-center justify-center border border-white/20 flex-shrink-0"
                                      style={{ backgroundColor: color.hex }}
                                    >
                                      <span
                                        className="text-[7px] font-bold"
                                        style={{ color: getContrastTextColor(color.hex) }}
                                      >
                                        {color.dmcNumber}
                                      </span>
                                    </span>
                                    <span className="text-white text-xs truncate">{color.name}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : item.backup ? (
                          <div className="flex items-center gap-1 mt-1">
                            <button
                              onClick={() => {
                                setEditingBackup(item.dmcNumber);
                                setPendingBackup(item.backup?.dmcNumber || "");
                              }}
                              className="min-h-10 md:min-h-0 flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-amber-900/30 border border-amber-800/50 hover:bg-amber-900/50 transition-colors"
                              title={`Backup: ${item.backup.colorName}. Click to change.`}
                            >
                              <span
                                className="w-6 h-6 rounded flex items-center justify-center border border-white/20"
                                style={{ backgroundColor: item.backup.hex }}
                              >
                                <span
                                  className="text-[7px] font-bold"
                                  style={{ color: getContrastTextColor(item.backup.hex) }}
                                >
                                  {item.backup.dmcNumber}
                                </span>
                              </span>
                              <span className={`text-xs font-medium ${item.backup.inStock ? "text-emerald-400" : "text-red-400"}`}>
                                {item.backup.inventorySkeins} sk
                              </span>
                            </button>
                            <CountStepper
                              value={item.backup.inventorySkeins}
                              onCommit={(next) => handleUpdateBackupInventory(item.backup!.dmcNumber, next - item.backup!.inventorySkeins)}
                              onDelta={(d) => handleUpdateBackupInventory(item.backup!.dmcNumber, d)}
                              busy={updatingInventory === item.backup.dmcNumber}
                              ariaLabel={`Skeins on hand of backup DMC ${item.backup.dmcNumber} ${item.backup.colorName}`}
                              decrementTitle={`Remove 1 skein of backup ${item.backup.dmcNumber}`}
                              incrementTitle={`Add 1 skein of backup ${item.backup.dmcNumber}`}
                            />
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              setEditingBackup(item.dmcNumber);
                              setPendingBackup("");
                            }}
                            className={`text-xs mt-1 ${item.inStock ? "text-slate-500 hover:text-slate-400" : "text-amber-500 hover:text-amber-400"}`}
                            title="Set a backup color for when this color is unavailable"
                          >
                            + Backup
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  {/* Expanded color usage row */}
                  {isColorExpanded && otherDesigns.length > 0 && (
                    <tr className="bg-slate-700/20">
                      <td colSpan={8} className="px-4 py-2">
                        <div className="flex flex-wrap gap-2">
                          {otherDesigns.map((d) => (
                            <Link
                              key={d.id}
                              href={`/design/${d.id}/kit`}
                              className="min-h-10 md:min-h-0 min-w-10 md:min-w-0 justify-center flex items-center gap-2 p-2 rounded bg-slate-700/50 hover:bg-slate-700 transition-colors"
                            >
                              {d.previewImageUrl ? (
                                <img
                                  src={d.previewImageUrl}
                                  alt={d.name}
                                  className="w-8 h-8 object-cover rounded"
                                />
                              ) : (
                                <div className="w-8 h-8 bg-slate-600 rounded flex items-center justify-center">
                                  <svg className="w-4 h-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                  </svg>
                                </div>
                              )}
                              <div>
                                <p className="text-xs text-white">{d.name}</p>
                                <p className="text-[10px] text-slate-400">{d.bobbinYards > 0 && d.fullSkeins === 0 ? `${d.bobbinYards} yd` : `${d.fullSkeins} sk`}</p>
                              </div>
                            </Link>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden divide-y divide-slate-700/50">
            {kitContents.map((item) => {
              const colorUsageKey = `mobile-${item.dmcNumber}`;
              const isColorExpanded = expandedColors.has(colorUsageKey);
              const otherDesigns = (colorUsage.get(item.dmcNumber) || []).filter(
                (d) => d.id !== designId
              );
              return (
              <div key={item.dmcNumber}>
                <div className="p-3 flex items-center gap-3">
                  <Link
                    href={`/inventory/color/${item.dmcNumber}?size=${threadSize}`}
                    className="w-10 h-10 rounded-lg border border-white/20 flex items-center justify-center flex-shrink-0 hover:ring-2 hover:ring-rose-500 transition-all"
                    style={{ backgroundColor: item.hex }}
                    title={`View DMC ${item.dmcNumber} details`}
                  >
                    <span
                      className="text-[8px] font-bold"
                      style={{ color: getContrastTextColor(item.hex) }}
                    >
                      {item.dmcNumber}
                    </span>
                  </Link>
                  <div className="flex-1 min-w-0">
                    <Link href={`/inventory/color/${item.dmcNumber}?size=${threadSize}`} className="text-white text-sm font-medium truncate hover:text-rose-400 transition-colors block">
                      DMC {item.dmcNumber} - {item.colorName}
                    </Link>
                    <p className="text-slate-400 text-xs">
                      {item.stitchCount.toLocaleString()} stitches &middot; {item.yardsWithoutBuffer} yds ({item.yardsWithBuffer} w/ buffer)
                    </p>
                  </div>
                <div className="flex flex-col items-end gap-1 flex-shrink-0">
                  <p className="text-white font-medium text-sm">
                    {item.fullSkeins > 0 && <span>{item.fullSkeins} sk</span>}
                    {item.bobbinYards > 0 && (
                      <span className="text-amber-400">
                        {item.fullSkeins > 0 && " + "}
                        {item.bobbinYards} yds
                      </span>
                    )}
                  </p>
                  <div className="flex items-center gap-1">
                    <CountStepper
                      value={item.inventorySkeins}
                      onCommit={(next) => handleSetInventory(item.dmcNumber, next)}
                      onDelta={(d) => handleUpdateInventory(item.dmcNumber, d)}
                      busy={updatingInventory === item.dmcNumber}
                      ariaLabel={`Skeins on hand of DMC ${item.dmcNumber} ${item.colorName}`}
                      valueClassName={item.primaryInStock !== false ? "text-emerald-400" : "text-red-400"}
                    />
                    {item.primaryInStock === false && (
                      <span className="text-red-400 text-xs">/{skeinsToStock(item)}</span>
                    )}
                  </div>
                  {/* Mobile backup color indicator */}
                  {editingBackup === `mobile-${item.dmcNumber}` ? (
                    <div className="relative mt-0.5">
                      <div className="flex items-center gap-1">
                        <span className="text-slate-500 text-[10px]">Backup:</span>
                        {/* Show selected color preview */}
                        {pendingBackupColor && (
                          <span
                            className="w-5 h-5 rounded flex items-center justify-center border border-white/20"
                            style={{ backgroundColor: pendingBackupColor.hex }}
                          >
                            <span
                              className="text-[6px] font-bold"
                              style={{ color: getContrastTextColor(pendingBackupColor.hex) }}
                            >
                              {pendingBackupColor.dmcNumber}
                            </span>
                          </span>
                        )}
                        <input
                          type="text"
                          value={pendingBackup}
                          onChange={(e) => setPendingBackup(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              handleSetBackupColor(item.dmcNumber, pendingBackup);
                            } else if (e.key === "Escape") {
                              setEditingBackup(null);
                              setPendingBackup("");
                            }
                          }}
                          placeholder="Search..."
                          className="w-20 px-1 py-0.5 bg-slate-700 border border-slate-600 rounded text-[10px] text-white focus:outline-none focus:ring-1 focus:ring-amber-600"
                          autoFocus
                        />
                        <button
                          onClick={() => handleSetBackupColor(item.dmcNumber, pendingBackup)}
                          className="text-emerald-400"
                        >
                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                          </svg>
                        </button>
                        <button
                          onClick={() => { setEditingBackup(null); setPendingBackup(""); }}
                          className="text-slate-400"
                        >
                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                      {/* Color suggestions dropdown */}
                      {backupColorSuggestions.length > 0 && !pendingBackupColor && (
                        <div className="absolute z-10 mt-1 left-0 w-56 bg-slate-800 border border-slate-600 rounded-lg shadow-xl max-h-40 overflow-y-auto">
                          {backupColorSuggestions.map((color) => (
                            <button
                              key={color.dmcNumber}
                              onClick={() => {
                                setPendingBackup(color.dmcNumber);
                                handleSetBackupColor(item.dmcNumber, color.dmcNumber);
                              }}
                              className="min-h-10 md:min-h-0 w-full flex items-center gap-2 px-2 py-1.5 hover:bg-slate-700 transition-colors"
                            >
                              <span
                                className="w-6 h-6 rounded flex items-center justify-center border border-white/20 flex-shrink-0"
                                style={{ backgroundColor: color.hex }}
                              >
                                <span
                                  className="text-[6px] font-bold"
                                  style={{ color: getContrastTextColor(color.hex) }}
                                >
                                  {color.dmcNumber}
                                </span>
                              </span>
                              <span className="text-white text-[10px] truncate">{color.name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : item.backup ? (
                    <div className="flex items-center gap-1 mt-0.5">
                      <button
                        onClick={() => {
                          setEditingBackup(`mobile-${item.dmcNumber}`);
                          setPendingBackup(item.backup?.dmcNumber || "");
                        }}
                        className="min-h-10 md:min-h-0 flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-amber-900/30 border border-amber-800/50"
                      >
                        <span
                          className="w-5 h-5 rounded flex items-center justify-center border border-white/20"
                          style={{ backgroundColor: item.backup.hex }}
                        >
                          <span
                            className="text-[6px] font-bold"
                            style={{ color: getContrastTextColor(item.backup.hex) }}
                          >
                            {item.backup.dmcNumber}
                          </span>
                        </span>
                        <span className={`text-[10px] font-medium ${item.backup.inStock ? "text-emerald-400" : "text-red-400"}`}>
                          {item.backup.inventorySkeins} sk
                        </span>
                      </button>
                      <CountStepper
                        value={item.backup.inventorySkeins}
                        onCommit={(next) => handleUpdateBackupInventory(item.backup!.dmcNumber, next - item.backup!.inventorySkeins)}
                        onDelta={(d) => handleUpdateBackupInventory(item.backup!.dmcNumber, d)}
                        busy={updatingInventory === item.backup.dmcNumber}
                        ariaLabel={`Skeins on hand of backup DMC ${item.backup.dmcNumber} ${item.backup.colorName}`}
                        decrementTitle={`Remove 1 skein of backup ${item.backup.dmcNumber}`}
                        incrementTitle={`Add 1 skein of backup ${item.backup.dmcNumber}`}
                      />
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        setEditingBackup(`mobile-${item.dmcNumber}`);
                        setPendingBackup("");
                      }}
                      className={`min-h-10 md:min-h-0 min-w-10 md:min-w-0 inline-flex items-center justify-center text-xs p-2.5 -mr-2.5 -mb-2 touch-manipulation ${item.inStock ? "text-slate-500" : "text-amber-500"}`}
                    >
                      + Backup
                    </button>
                  )}
                </div>
              </div>
              {/* Color usage indicator */}
              {otherDesigns.length > 0 && (
                <>
                  <button
                    onClick={() => {
                      setExpandedColors((prev) => {
                        const next = new Set(prev);
                        if (next.has(colorUsageKey)) {
                          next.delete(colorUsageKey);
                        } else {
                          next.add(colorUsageKey);
                        }
                        return next;
                      });
                    }}
                    className="min-h-10 md:min-h-0 w-full px-3 py-3 text-xs text-slate-400 hover:text-slate-300 hover:bg-slate-700/50 flex items-center justify-center gap-1 border-t border-slate-700/30"
                  >
                    <span>Used in {otherDesigns.length} other design{otherDesigns.length !== 1 ? "s" : ""}</span>
                    <svg
                      className={`w-3 h-3 transition-transform ${isColorExpanded ? "rotate-180" : ""}`}
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                  {isColorExpanded && (
                    <div className="px-3 pb-3 space-y-1 max-h-40 overflow-y-auto bg-slate-700/20">
                      {otherDesigns.map((d) => (
                        <Link
                          key={d.id}
                          href={`/design/${d.id}/kit`}
                          className="min-h-10 md:min-h-0 min-w-10 md:min-w-0 justify-center flex items-center gap-2 p-2 rounded bg-slate-700/50 hover:bg-slate-700 transition-colors"
                        >
                          {d.previewImageUrl ? (
                            <img
                              src={d.previewImageUrl}
                              alt={d.name}
                              className="w-8 h-8 object-cover rounded"
                            />
                          ) : (
                            <div className="w-8 h-8 bg-slate-600 rounded flex items-center justify-center">
                              <svg className="w-4 h-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                              </svg>
                            </div>
                          )}
                          <div>
                            <p className="text-xs text-white">{d.name}</p>
                            <p className="text-[10px] text-slate-400">{d.bobbinYards > 0 && d.fullSkeins === 0 ? `${d.bobbinYards} yd` : `${d.fullSkeins} sk`}</p>
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </>
              )}
              </div>
              );
            })}
          </div>

          {kitContents.length === 0 && (
            <div className="p-8 text-center text-slate-500">
              No colors in this design yet.
            </div>
          )}
        </div>

        {/* Finishing Projects Section */}
      <div className="bg-slate-800 rounded-xl border border-slate-700 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-700 flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Finishing</h2>
          <Link
            href="/finishing"
            className="inline-flex items-center min-h-10 md:min-h-0 min-w-10 md:min-w-0 justify-center p-2 -m-2 text-sm text-slate-300 underline underline-offset-2 hover:text-white"
          >
            View all
          </Link>
        </div>
        {loadingFinishing ? (
          <div className="p-4 text-center text-slate-500 text-sm">Loading...</div>
        ) : finishingProjects.length > 0 ? (
          <div className="divide-y divide-slate-700">
            {finishingProjects.map((project) => (
              <div key={project.id} className="px-4 py-3 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-white">{project.person}</span>
                    {project.status === "finished" ? (
                      <span className="text-xs px-2 py-0.5 rounded font-medium bg-emerald-500/20 text-emerald-400">Finished</span>
                    ) : (
                      <span className="text-xs px-2 py-0.5 rounded font-medium bg-amber-500/20 text-amber-400">WIP</span>
                    )}
                    {project.productType && (
                      <span className="text-xs px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-400">
                        {project.productType}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Started {new Date(project.startedAt).toLocaleDateString()}
                    {project.finishedAt && ` · Finished ${new Date(project.finishedAt).toLocaleDateString()}`}
                  </p>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="p-8 text-center text-slate-400 text-sm">
            No one is stitching this design yet.{" "}
            <Link href="/finishing" className="inline-block py-2 text-slate-300 underline underline-offset-2 hover:text-white">
              Start a project
            </Link>
          </div>
        )}
      </div>
      </div>

      {/* Mesh Convert Dialog */}
      {design && showMeshConvert && (
        <MeshConvertDialog
          designId={design.id}
          designName={design.name}
          currentMeshCount={design.meshCount}
          widthInches={design.widthInches}
          heightInches={design.heightInches}
          open={true}
          onClose={() => setShowMeshConvert(false)}
          onSuccess={() => setShowMeshConvert(false)}
        />
      )}
    </div>
  );
}
