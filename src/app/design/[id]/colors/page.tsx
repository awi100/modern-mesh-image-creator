"use client";

import React, { useEffect, useState, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { getDmcColorByNumber } from "@/lib/dmc-pearl-cotton";
import { adjustColorForPrint, hexToHsl, hslToHex, exportPrintOrderPdf } from "@/lib/pdf-export";
import { recordPrintRun } from "@/lib/print-run";
import { printHexForLightness, isBackToPalette } from "@/lib/print-color-slider";
import { Breadcrumb } from "@/components/Breadcrumb";
import { PrintColorHistory } from "@/components/PrintColorHistory";

interface ColorInfo {
  dmcNumber: string;
  stitchCount: number;
  hex: string;
  name: string;
}

interface DesignData {
  id: string;
  name: string;
  widthInches: number;
  heightInches: number;
  meshCount: number;
  gridWidth: number;
  gridHeight: number;
  printVersionOf: string | null;
  printColorOverrides: string | null;
  grid: (string | null)[][];
}

export default function ColorSwapPage() {
  const params = useParams();
  const router = useRouter();
  const designId = params.id as string;
  const saveTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [design, setDesign] = useState<DesignData | null>(null);
  const [colors, setColors] = useState<ColorInfo[]>([]);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [originalGrid, setOriginalGrid] = useState<(string | null)[][] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const [notPrintVersion, setNotPrintVersion] = useState(false);
  const [saveError, setSaveError] = useState(false);
  // Bumped when something outside the history panel changes a revision, so
  // the panel reloads rather than showing a list that is one run behind.
  const [historyKey, setHistoryKey] = useState(0);

  // Persist print color overrides. Returns true only if the server actually
  // saved — previously the result was ignored, so a failed save (e.g. an
  // expired session returning 401) still showed "Saved" and silently lost the
  // adjustment. Now a failure surfaces clearly and "Saved" is never shown.
  const persistOverrides = useCallback(async (newOverrides: Record<string, string>): Promise<boolean> => {
    setSaving(true);
    setSaveError(false);
    try {
      const res = await fetch(`/api/designs/${designId}/color-swap`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrides: newOverrides }),
      });
      if (!res.ok) throw new Error(`Save failed (${res.status})`);
      setLastSaved(new Date().toLocaleTimeString());
      return true;
    } catch (err) {
      console.error("Error saving print colors:", err);
      setSaveError(true);
      return false;
    } finally {
      setSaving(false);
    }
  }, [designId]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Fetch full design with grid
      const res = await fetch(`/api/designs/${designId}`);
      if (!res.ok) throw new Error("Failed to fetch design");
      const data = await res.json();
      // Print colors live on the print version. The design itself has none to
      // save, and the page used to blame the connection for that.
      if (!data.printVersionOf) {
        setNotPrintVersion(true);
        setLoading(false);
        return;
      }
      setDesign(data);

      // Parse existing overrides or generate defaults
      let currentOverrides: Record<string, string> = {};
      if (data.printColorOverrides) {
        currentOverrides = JSON.parse(data.printColorOverrides);
      }

      // Get colors from grid
      const colorCounts = new Map<string, number>();
      for (const row of data.grid) {
        for (const cell of row) {
          if (cell) colorCounts.set(cell, (colorCounts.get(cell) || 0) + 1);
        }
      }

      const colorList: ColorInfo[] = [];
      for (const [dmcNumber, stitchCount] of colorCounts) {
        const color = getDmcColorByNumber(dmcNumber);
        colorList.push({
          dmcNumber,
          stitchCount,
          hex: color?.hex || "#666666",
          name: color?.name || "Unknown",
        });

        // Generate default override from compensation formula if not set
        if (!currentOverrides[dmcNumber] && color) {
          const adjusted = adjustColorForPrint(color.hex);
          if (adjusted !== color.hex) {
            currentOverrides[dmcNumber] = adjusted;
          }
        }
      }

      colorList.sort((a, b) => b.stitchCount - a.stitchCount);
      setColors(colorList);
      setOverrides(currentOverrides);

      // Save defaults if they were just generated and none existed before
      if (!data.printColorOverrides && Object.keys(currentOverrides).length > 0) {
        await persistOverrides(currentOverrides);
      }

      // Fetch original design grid for comparison preview
      if (data.printVersionOf) {
        const origRes = await fetch(`/api/designs/${data.printVersionOf}`);
        if (origRes.ok) {
          const origData = await origRes.json();
          setOriginalGrid(origData.grid);
        }
      }
    } catch (err) {
      console.error("Error:", err);
      setError("Failed to load. Please try refreshing.");
    }
    setLoading(false);
  }, [designId, persistOverrides]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Auto-save overrides after slider changes (debounced)
  const saveOverrides = useCallback((newOverrides: Record<string, string>) => {
    if (saveTimeout.current) clearTimeout(saveTimeout.current);
    saveTimeout.current = setTimeout(() => {
      persistOverrides(newOverrides);
    }, 500);
  }, [persistOverrides]);

  const handleLightnessChange = (dmcNumber: string, newLightness: number) => {
    const color = colors.find(c => c.dmcNumber === dmcNumber);
    if (!color) return;

    // Rebuilt from the palette hex, NOT from `overrides[dmcNumber]` — the
    // slider only ever changes lightness, so the palette's hue and saturation
    // are the right ones and reading them back out of the previous override
    // would compound the hex -> HSL -> hex rounding once per onChange. See
    // printHexForLightness for the measurements.
    const newHex = printHexForLightness(color.hex, newLightness);

    const newOverrides = { ...overrides, [dmcNumber]: newHex };
    // Compared in lightness rather than against `color.hex`: the slider is
    // whole-numbered and 340 of the 480 palette colours do not survive the
    // hex -> HSL -> round -> hex trip, so an exact hex compare left those
    // unresettable by dragging.
    if (isBackToPalette(newLightness, color.hex)) {
      delete newOverrides[dmcNumber];
    }
    setOverrides(newOverrides);
    saveOverrides(newOverrides);
  };

  const handleResetColor = (dmcNumber: string) => {
    const newOverrides = { ...overrides };
    delete newOverrides[dmcNumber];
    setOverrides(newOverrides);
    saveOverrides(newOverrides);
  };

  const handleResetAll = async () => {
    if (!confirm("Reset all colors to original? This removes all adjustments.")) return;
    setOverrides({});
    await persistOverrides({});
  };

  const handleAutoAdjust = async () => {
    const newOverrides: Record<string, string> = {};
    for (const c of colors) {
      const adjusted = adjustColorForPrint(c.hex);
      if (adjusted !== c.hex) {
        newOverrides[c.dmcNumber] = adjusted;
      }
    }
    setOverrides(newOverrides);
    await persistOverrides(newOverrides);
  };

  const handleExportPrintOrder = async () => {
    if (!design) return;
    setExportingPdf(true);
    try {
      exportPrintOrderPdf({
        grid: design.grid,
        widthInches: design.widthInches,
        heightInches: design.heightInches,
        meshCount: design.meshCount,
        gridWidth: design.gridWidth,
        gridHeight: design.gridHeight,
        designName: design.name.replace(/ \(Print\)$/, ""),
        colorOverrides: Object.keys(overrides).length > 0 ? overrides : null,
      });
      // Exporting the print order IS the print run, so record what went out.
      // Deliberately not awaited before the PDF: a history write failing must
      // not cost someone the file they asked for.
      recordPrintRun(designId).then(() => setHistoryKey((k) => k + 1));
    } catch (err) {
      console.error("Export error:", err);
    }
    setExportingPdf(false);
  };

  // Count adjustments
  const adjustedCount = Object.keys(overrides).length;

  // Render preview canvases from grid data
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);

  // Helper to render a grid to a canvas
  const renderGridToCanvas = useCallback((canvas: HTMLCanvasElement, grid: (string | null)[][], colorMap?: Record<string, string>) => {
    const h = grid.length;
    const w = grid[0]?.length || 0;
    if (w === 0 || h === 0) return;

    const maxSize = 400;
    const cellSize = Math.max(2, Math.min(Math.floor(maxSize / w), Math.floor(maxSize / h)));
    canvas.width = w * cellSize;
    canvas.height = h * cellSize;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dmc = grid[y][x];
        if (!dmc) continue;
        const color = getDmcColorByNumber(dmc);
        if (!color) continue;
        ctx.fillStyle = colorMap?.[dmc] || color.hex;
        ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
      }
    }
  }, []);

  // Render original preview (re-run after loading clears so canvas ref is mounted)
  useEffect(() => {
    if (loading || !originalGrid || !originalCanvasRef.current) return;
    renderGridToCanvas(originalCanvasRef.current, originalGrid);
  }, [originalGrid, loading, renderGridToCanvas]);

  // Render print version preview (re-run after loading clears and on override changes)
  useEffect(() => {
    if (loading || !design?.grid || !previewCanvasRef.current) return;
    renderGridToCanvas(previewCanvasRef.current, design.grid, overrides);
  }, [design?.grid, overrides, loading, renderGridToCanvas]);

  if (loading) {
    return (
      <div className="dark min-h-screen bg-slate-900 flex items-center justify-center">
        <div className="text-slate-400">Loading...</div>
      </div>
    );
  }

  if (notPrintVersion) {
    return (
      <main className="dark min-h-screen bg-slate-900 flex items-center justify-center p-4">
        <div className="text-center max-w-sm">
          <h1 className="text-lg font-semibold text-white mb-2">Print colors are set on the print version</h1>
          <p className="text-slate-400 mb-4">Open or create this design&apos;s print version from its kit page.</p>
          <Link href={`/design/${designId}/kit`} className="inline-flex items-center min-h-10 px-4 py-2 bg-white text-slate-900 rounded-lg text-sm font-medium">
            Go to the kit page
          </Link>
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <div className="dark min-h-screen bg-slate-900 flex items-center justify-center">
        <div className="text-center">
          <p className="text-red-400 mb-4">{error}</p>
          <button onClick={fetchData} className="min-h-10 md:min-h-0 px-4 py-2 bg-slate-700 text-white rounded-lg hover:bg-slate-600">
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="dark min-h-screen bg-slate-900">
      <header className="bg-slate-800 border-b border-slate-700 sticky top-0 z-40 safe-area-top">
        <div className="max-w-5xl mx-auto px-3 md:px-4 py-3 md:py-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex items-center gap-3 min-w-0">
            <Breadcrumb items={[
              { label: "Designs", href: "/" },
              ...(design?.printVersionOf ? [{ label: "Kit", href: `/design/${design.printVersionOf}/kit` }] : []),
              { label: "Print Colors" },
            ]} />
          </div>
          <div className="flex items-center gap-3 ml-auto">
            {saving ? (
              <span className="text-xs text-amber-400">Saving...</span>
            ) : saveError ? (
              <span className="text-xs font-medium text-red-400">Not saved. Check your connection, or sign in again.</span>
            ) : lastSaved ? (
              <span className="text-xs text-slate-500">Saved {lastSaved}</span>
            ) : null}
            <button
              onClick={handleExportPrintOrder}
              disabled={exportingPdf}
              className="min-h-10 md:min-h-0 px-4 py-2 bg-rose-900 hover:bg-rose-800 text-white rounded-lg text-sm font-medium whitespace-nowrap disabled:opacity-50"
            >
              {exportingPdf ? "Exporting..." : "Export Print PDF"}
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-3 md:px-4 py-6 space-y-6">
        {/* Preview comparison — full width, large */}
        <div className="bg-slate-800 rounded-xl border border-slate-700 overflow-hidden">
          <div className="grid grid-cols-2 gap-px bg-slate-700">
            <div className="bg-slate-900">
              <p className="text-xs text-slate-500 text-center py-2 bg-slate-800 font-medium">Original</p>
              <div className="aspect-square flex items-center justify-center p-2">
                <canvas ref={originalCanvasRef} className="w-full h-full object-contain" style={{ imageRendering: "pixelated" }} />
              </div>
            </div>
            <div className="bg-slate-900">
              <p className="text-xs text-emerald-400 text-center py-2 bg-slate-800 font-medium">Print Version</p>
              <div className="aspect-square flex items-center justify-center p-2">
                <canvas ref={previewCanvasRef} className="w-full h-full object-contain" style={{ imageRendering: "pixelated" }} />
              </div>
            </div>
          </div>
          <div className="px-4 py-3 text-sm text-slate-400 flex justify-between border-t border-slate-700">
            <span>{design?.widthInches}&quot; x {design?.heightInches}&quot; @ {design?.meshCount} mesh</span>
            {adjustedCount > 0 && (
              <span className="text-amber-400">{adjustedCount} color{adjustedCount !== 1 ? "s" : ""} adjusted</span>
            )}
          </div>
        </div>

        {/* Color list with sliders */}
        <div>
            <div className="bg-slate-800 rounded-xl border border-slate-700">
              <div className="p-4 border-b border-slate-700 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-white">Print Colors ({colors.length})</h2>
                  <p className="text-sm text-slate-400 mt-1">Adjust lightness for each color. Changes preview in real-time.</p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={handleAutoAdjust}
                    className="min-h-10 md:min-h-0 px-3 py-1.5 bg-slate-700 text-slate-300 rounded-lg text-sm hover:bg-slate-600"
                  >
                    Auto Adjust
                  </button>
                  <button
                    onClick={handleResetAll}
                    className="min-h-10 md:min-h-0 px-3 py-1.5 bg-slate-700 text-slate-300 rounded-lg text-sm hover:bg-slate-600"
                  >
                    Reset All
                  </button>
                </div>
              </div>

              <div className="divide-y divide-slate-700">
                {colors.map((c) => {
                  const originalHsl = hexToHsl(c.hex);
                  const overrideHex = overrides[c.dmcNumber];
                  const currentHsl = overrideHex ? hexToHsl(overrideHex) : originalHsl;
                  const isAdjusted = !!overrideHex;

                  return (
                    <div key={c.dmcNumber} className={`p-4 ${isAdjusted ? "bg-amber-900/10" : ""}`}>
                      <div className="flex items-center gap-3 mb-2">
                        {/* Original → Adjusted swatches */}
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <div
                            className="w-8 h-8 rounded border border-slate-600"
                            style={{ backgroundColor: c.hex }}
                            title="Original"
                          />
                          {isAdjusted && (
                            <>
                              <span className="text-slate-500 text-xs">→</span>
                              <div
                                className="w-8 h-8 rounded border-2 border-amber-500/50"
                                style={{ backgroundColor: overrideHex }}
                                title="Print adjusted"
                              />
                            </>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-white text-sm font-medium">
                            DMC {c.dmcNumber}
                            {isAdjusted && (
                              <span className="ml-2 text-xs text-amber-400 font-normal">
                                L: {originalHsl.l.toFixed(0)} → {currentHsl.l.toFixed(0)}
                              </span>
                            )}
                          </p>
                          <p className="text-slate-400 text-xs truncate">
                            {c.name} — {c.stitchCount.toLocaleString()} stitches
                          </p>
                        </div>
                        {isAdjusted && (
                          <button
                            onClick={() => handleResetColor(c.dmcNumber)}
                            className="min-h-10 md:min-h-0 px-2 py-1 text-xs text-slate-400 hover:text-white bg-slate-700 rounded hover:bg-slate-600"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      {/* Lightness slider */}
                      <div className="flex items-center gap-3 pl-11">
                        <span className="text-[10px] text-slate-500 w-6">Dark</span>
                        <input
                          type="range"
                          min="0"
                          max="100"
                          step="1"
                          value={Math.round(currentHsl.l)}
                          onChange={(e) => handleLightnessChange(c.dmcNumber, parseInt(e.target.value))}
                          className="flex-1 h-1.5 rounded-lg appearance-none cursor-pointer accent-emerald-500"
                          style={{
                            // Built from the palette's hue/saturation, not the
                            // override's: the track is a preview of what this
                            // slider will hand you, and the slider rebuilds
                            // from the palette. Off the override it went grey
                            // whenever the colour sat at either end point,
                            // where hexToHsl reports {h:0, s:0}.
                            background: `linear-gradient(to right, ${hslToHex(originalHsl.h, originalHsl.s, 0)}, ${hslToHex(originalHsl.h, originalHsl.s, 50)}, ${hslToHex(originalHsl.h, originalHsl.s, 100)})`,
                          }}
                        />
                        <span className="text-[10px] text-slate-500 w-6">Light</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

        <PrintColorHistory
          key={historyKey}
          designId={designId}
          currentOverrides={overrides}
          onRestore={(next) => setOverrides(next)}
        />
        </div>
      </div>
  );
}
