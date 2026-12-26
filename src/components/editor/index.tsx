"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEditorStore } from "@/lib/store";
import { takeHistoryRestore } from "@/lib/history-restore";
import { pendingLeaveSave, hurryLeaveSave } from "@/lib/leave-save";
import { SAVE_REQUEST_EVENT } from "@/lib/first-save";
import { useFirstSave } from "@/hooks/useFirstSave";
import Header from "./Header";
import Toolbar from "./Toolbar";
import PixelCanvas from "./PixelCanvas";
import ColorPicker from "./ColorPicker";
import MetricsPanel from "./MetricsPanel";
import LayersPanel from "./LayersPanel";
import ImageImport, { type ImportSource } from "./ImageImport";
import CanvasResize from "./CanvasResize";
import ExportPanel from "./ExportPanel";
import MobileBottomBar from "./MobileBottomBar";
import TextDialog from "./TextDialog";
import ShapeDialog from "./ShapeDialog";
import PatternRepeatDialog from "./PatternRepeatDialog";
import ReplaceColorDialog from "./ReplaceColorDialog";
import DesignPreview from "./DesignPreview";
import SessionExpiredModal, { useSessionMonitor } from "@/components/SessionExpiredModal";
import type { MeshCount } from "@/lib/yarn-calculator";
import Tooltip from "@/components/Tooltip";
import { useToast } from "@/components/Toast";
import { nextLayerName } from "@/lib/layer-import";
import { moveChart, placeChart, stepChart, stepsLeft, type ChartSource, type PlacedChart } from "@/lib/chart-placement";
import {
  applyColorSwaps,
  centredPosition,
  clampPosition,
  fitImageSize,
  renderImageAtSize,
  resizeAboutCentre,
  scaledImageSize,
  stampOnCanvas,
  stepImageScale,
  type ImageLayerSource,
  type Size,
} from "@/lib/image-layer";
import {
  designStartPosition,
  designStartSize,
  renderGridAtSize,
  type DesignLayerSource,
} from "@/lib/placed-design";
import { restoreSavedLayers } from "@/lib/restore-layers";
import { restoreQueuedEdit } from "@/lib/restore-queued-edit";
import { noteServerVersion } from "@/lib/offline/queued-edits";
import { RoundGuideStatus, useRoundGuide } from "./RoundGuide";
import { OutlineDialog } from "./ShapePicker";
import { StrayPanel, useStrayTidy } from "./StrayPanel";
import { useReferenceUnderlay } from "@/hooks/useReferenceUnderlay";
import type { SavedLayers } from "@/lib/layer-persistence";
import { Modal } from "@/components/Modal";

interface EditorProps {
  designId?: string;
  initialData?: {
    name: string;
    folderId?: string | null;
    isDraft?: boolean;
    widthInches: number;
    heightInches: number;
    meshCount: MeshCount;
    gridWidth: number;
    gridHeight: number;
    grid: (string | null)[][];
    stitchType: "continental" | "basketweave";
    bufferPercent: number;
    referenceImageUrl?: string | null;
    referenceImageOpacity?: number;
    /** The layers as last saved, already checked against `grid`. */
    savedLayers?: SavedLayers | null;
    /** The design's version on the server, as loaded. */
    version?: number;
  };
}

// How long opening a design waits for the save sent on leaving it. Hurried,
// that is one request; this only bounds one that hangs.
const LEAVE_SAVE_WAIT_MS = 20_000;

export default function Editor({ designId, initialData }: EditorProps) {
  const router = useRouter();
  const {
    setDesignInfo,
    initializeGrid,
    setStitchType,
    setBufferPercent,
    setReferenceImage,
    setTool,
    reset,
  } = useEditorStore();

  // The import dialog opens on the photo tab from the header, and on the saved
  // design tab from the Layers panel's "Add design as layer".
  const [imageImportSource, setImageImportSource] = useState<ImportSource | null>(null);
  const [showCanvasResize, setShowCanvasResize] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [showMetrics, setShowMetrics] = useState(false);
  const [showLayers, setShowLayers] = useState(false);
  const [showTextDialog, setShowTextDialog] = useState(false);
  const [showShapeDialog, setShowShapeDialog] = useState(false);
  const [showPatternRepeat, setShowPatternRepeat] = useState(false);
  const [showReplaceColor, setShowReplaceColor] = useState(false);
  const [showDesignPreview, setShowDesignPreview] = useState(false);
  const [colorPanelCollapsed, setColorPanelCollapsed] = useState(false);
  const [layersPanelCollapsed, setLayersPanelCollapsed] = useState(false);
  const [rightPanelCollapsed, setRightPanelCollapsed] = useState(false);

  // Session expiration monitoring
  const { isSessionExpired, handleSessionRestored, setIsSessionExpired } = useSessionMonitor();
  const { showToast } = useToast();
  // For the load effect, which must not re-run when this changes.
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  // Waiting for the latest copy of the design (the load effect): the editor
  // is covered and its shortcuts are off, because until it arrives the store
  // still holds whatever was open before. A stroke there went onto that
  // design, and was saved to it if the wait ran past auto-save's 3 seconds.
  const [holding, setHolding] = useState<null | "loading" | "saving">(null);
  const holdingRef = useRef(false);
  const hold = useCallback((kind: null | "loading" | "saving") => {
    holdingRef.current = kind !== null;
    setHolding(kind);
  }, []);
  useFirstSave(!initialData && !holding);
  // The design whose leave-save this editor has already waited for once.
  const waitedForRef = useRef<string | null>(null);
  // The wait the load effect is in, for the copy it was given. React runs
  // effects twice in development, and the second run found both signals
  // used up by the first, whose wait its cleanup had cancelled: it loaded
  // the old copy. It carries on with this wait instead. `ready` null: the
  // copy is not to be loaded (kept the editor as it was, or loaded already).
  const holdRef = useRef<{ data: unknown; ready: Promise<void> | null } | null>(null);
  const roundGuide = useRoundGuide();
  const [showShapes, setShowShapes] = useState(false);
  const tidy = useStrayTidy();
  const underlay = useReferenceUnderlay();
  const [pendingText, setPendingText] = useState<{
    pixels: (string | null)[][];
    width: number;
    height: number;
    // For resizable shapes. The shape is held by ID, not as a bitmap: resizing
    // re-rasterises the geometry at the new size, so scaling up stays smooth.
    isShape?: boolean;
    shapeId?: string;
    shapeFill?: "filled" | "outline";
    baseWidth?: number;
    baseHeight?: number;
    dmcNumber?: string;
    scale?: number;
    // Position when shape has been placed but not committed
    placedPosition?: { x: number; y: number };
    // For resizable text
    isText?: boolean;
    textOptions?: {
      text: string;
      fontFamily: string;
      heightInStitches: number;
      bold: boolean;
      italic: boolean;
      letterSpacing: number;
      borderEnabled: boolean;
      borderWidth: number;
      borderPadding: number;
    };
    // For paste with positioning
    isPaste?: boolean;
    // An imported photo being placed as a new layer. Like a shape it is held as
    // its source, not as stitches: resizing converts the photo again at the new
    // size (see src/lib/image-layer.ts). `scale` is relative to `imageFit`.
    isImage?: boolean;
    imageSource?: ImageLayerSource;
    imageFit?: Size;
    // Another saved design being placed as a new layer. It is placed exactly
    // like a photo (`isImage` is set too), but resized from its saved stitches
    // rather than converted from pixels (see src/lib/placed-design.ts).
    isDesign?: boolean;
    designSource?: DesignLayerSource;
    // Lettering, a monogram, a motif or a border: drawn from its chart at each
    // press of − or +, never scaled (see src/lib/chart-placement.ts).
    chart?: PlacedChart;
    stepsLeft?: { smaller: boolean; larger: boolean };
  } | null>(null);

  // Enter paste placement mode - called from toolbar or keyboard shortcut
  const enterPastePlacementMode = useCallback(() => {
    const clipboard = useEditorStore.getState().clipboard;
    if (!clipboard) return;

    setPendingText({
      pixels: clipboard.data,
      width: clipboard.width,
      height: clipboard.height,
      isPaste: true,
    });
  }, []);

  // Flip pending paste horizontally
  const flipPendingHorizontal = useCallback(() => {
    if (!pendingText?.isPaste) return;
    const flippedPixels = pendingText.pixels.map(row => [...row].reverse());
    setPendingText({
      ...pendingText,
      pixels: flippedPixels,
    });
  }, [pendingText]);

  // Flip pending paste vertically
  const flipPendingVertical = useCallback(() => {
    if (!pendingText?.isPaste) return;
    const flippedPixels = [...pendingText.pixels].reverse();
    setPendingText({
      ...pendingText,
      pixels: flippedPixels,
    });
  }, [pendingText]);

  // Initialize editor with design data
  useEffect(() => {
    if (initialData) {
      // Two reasons not to load the copy this page was given, and to ask the
      // server for the design again instead (the refresh brings new
      // initialData and this runs again):
      // - Back/Forward restores this page from the router's cache, with the
      //   design as it was when the page was first opened; its first stroke
      //   then saved that over newer work.
      // - The save sent on leaving this design may not have landed yet. The
      //   copy is from before it: loaded, it hid those edits, and the first
      //   stroke saved over them, or a retry later wrote them over this
      //   visit's work. Wait for it (sending a retry now rather than on its
      //   timer), up to a limit.
      let ready: Promise<void> | null = null;
      const held = holdRef.current;
      if (held && held.data === initialData) {
        if (!held.ready) return;
        ready = held.ready;
      } else {
        holdRef.current = null;
        let leaving = designId ? pendingLeaveSave(designId) : null;
        if (leaving && waitedForRef.current === designId) leaving = null;
        const fromHistory = takeHistoryRestore();
        if (leaving || fromHistory) {
          const online = typeof navigator === "undefined" || navigator.onLine;
          const store = useEditorStore.getState();
          if (!online && !leaving && store.designId === designId) {
            // Offline, back to the design already in the editor: it holds the
            // newest copy there is. Next turns a refresh that cannot reach the
            // server into the browser's offline page, out of the app.
            holdRef.current = { data: initialData, ready: null };
            setTool("pan");
            return;
          }
          if (online || leaving) {
            // Nothing of what is on screen may save meanwhile.
            store.markClean();
            hold(leaving ? "saving" : "loading");
            ready = leaving
              ? Promise.race([leaving, new Promise<void>((r) => setTimeout(r, LEAVE_SAVE_WAIT_MS))])
              : Promise.resolve();
            if (leaving && designId) {
              waitedForRef.current = designId;
              hurryLeaveSave(designId);
            }
            holdRef.current = { data: initialData, ready };
          }
          // Offline with another design in the editor: this copy is all there is.
        }
      }
      if (ready) {
        let waiting = true;
        void ready.then(() => {
          if (!waiting) return;
          if (navigator.onLine) {
            router.refresh();
          } else {
            // Offline: the copy this page has is all there is. The edits
            // saved on leaving are in the offline queue, and open below
            // when they were made on this version.
            holdRef.current = { data: initialData, ready: null };
            loadInitialData(() => waiting);
          }
        });
        return () => {
          waiting = false;
        };
      }
      let current = true;
      loadInitialData(() => current);
      return () => {
        current = false;
      };
    } else {
      // A new design's first save gives the page its /design/<id> address
      // with history.replaceState (Header). Back or Forward to that entry
      // brings THIS page back from the router's cache, not the saved
      // design's, while the store still holds the saved design's id: the
      // canvas would open blank and its first stroke would auto-save over
      // the saved design. Load the saved design instead.
      if (/^\/design\/(?!new\/?$)[^/]+\/?$/.test(window.location.pathname)) {
        takeHistoryRestore();
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          // Offline: keep what the editor holds (see above).
          return;
        }
        useEditorStore.getState().markClean();
        hold("loading");
        router.refresh();
        return;
      }

      // New design - check if store already has values set by NewDesignDialog
      const currentState = useEditorStore.getState();

      // Only initialize with defaults if the store hasn't been set up
      // (i.e., if it still has initial values or was reset)
      if (currentState.gridWidth === 112 && currentState.gridHeight === 112 &&
          currentState.designName === "Untitled Design") {
        // Store wasn't configured by NewDesignDialog, use defaults
        initializeGrid(112, 112);
      }
      // Don't reset - preserve any name/dimensions set by NewDesignDialog
    }

    function loadInitialData(isCurrent: () => boolean) {
      if (!initialData) return;
      hold(null);
      // Use skipDirty=true to prevent auto-save from triggering with stale data during initialization
      setDesignInfo({
        designId: designId || null,
        designName: initialData.name,
        folderId: initialData.folderId || null,
        isDraft: initialData.isDraft || false,
        widthInches: initialData.widthInches,
        heightInches: initialData.heightInches,
        meshCount: initialData.meshCount,
      }, true); // skipDirty = true
      initializeGrid(initialData.gridWidth, initialData.gridHeight, initialData.grid);
      if (initialData.savedLayers) restoreSavedLayers(initialData.savedLayers);
      setStitchType(initialData.stitchType);
      setBufferPercent(initialData.bufferPercent);
      // Open an EXISTING design in pan, never in a drawing tool. Opening a
      // finished design to look at it and putting a stitch in it by accident is
      // a silent edit — the editor auto-saves, so there is no "did you mean to
      // save?" between the stray tap and the design being changed on disk.
      //
      // The store is global and is NOT reset between designs, so without this
      // the tool simply carries over: draw on one design, open another, and the
      // pencil is still live over work you only meant to view.
      //
      // Deliberately only here, in the `initialData` branch. A NEW design opens
      // in pencil as before, because there is nothing to damage and drawing is
      // the whole reason you just created it.
      setTool("pan");
      if (initialData.referenceImageUrl) {
        setReferenceImage(initialData.referenceImageUrl, initialData.referenceImageOpacity);
      }
      // Loading is not an edit. setDesignInfo above skips the dirty flag, but
      // setStitchType and setBufferPercent set it, so every design was
      // re-saved 3 seconds after being opened: version bumped, print version
      // re-synced, with nobody having touched it.
      useEditorStore.getState().markClean();
      // A save of this design sent after it was last left may have set this
      // ("Saving…", Save disabled) and then ended without a word.
      useEditorStore.getState().setAutoSaveStatus("idle");

      // Edits made offline in an earlier visit, still waiting to be sent, are
      // not in the copy just loaded. Opened as it was, its first save deleted
      // them or wrote over them. Open them instead (queued-edits.ts).
      if (designId && typeof initialData.version === "number") {
        noteServerVersion(designId, initialData.version);
        restoreQueuedEdit(designId, initialData.version, isCurrent)
          .then((restored) => {
            if (restored) {
              showToastRef.current("Opened the changes made offline. They save now.", "success");
            }
          })
          .catch((error) => console.error("[Editor] Could not check for offline edits:", error));
      }
    }
  }, [designId, initialData, setDesignInfo, initializeGrid, setStitchType, setBufferPercent, setReferenceImage, setTool, router, hold]);

  // Handle text added from dialog
  const handleTextAdded = useCallback((
    pixels: (string | null)[][],
    width: number,
    height: number,
    textOptions?: {
      text: string;
      fontFamily: string;
      heightInStitches: number;
      bold: boolean;
      italic: boolean;
      letterSpacing: number;
      borderEnabled: boolean;
      borderWidth: number;
      borderPadding: number;
    },
    dmcNumber?: string
  ) => {
    setPendingText({
      pixels,
      width,
      height,
      isText: !!textOptions,
      textOptions,
      dmcNumber,
      scale: 1,
    });
    setShowTextDialog(false);
  }, []);

  // Handle shape added from dialog (reuse the same pending text mechanism)
  const handleShapeAdded = useCallback((
    pixels: (string | null)[][],
    width: number,
    height: number,
    shapeId?: string,
    dmcNumber?: string,
    fill?: "filled" | "outline"
  ) => {
    setPendingText({
      pixels,
      width,
      height,
      isShape: !!shapeId,
      shapeId,
      shapeFill: fill ?? "filled",
      // Scale is relative to the size it was added at, so 1.0 is always what
      // the dialog previewed.
      baseWidth: width,
      baseHeight: height,
      dmcNumber,
      scale: 1,
    });
    setShowShapeDialog(false);
  }, []);

  // It starts in the middle, so Done works straight away.
  const showChart = useCallback((chart: PlacedChart) => {
    const { gridWidth, gridHeight } = useEditorStore.getState();
    setPendingText({
      pixels: chart.pixels,
      width: chart.width,
      height: chart.height,
      placedPosition: chart.placedPosition,
      isText: chart.source.kind === "text",
      isShape: chart.source.kind === "shape",
      stepsLeft: stepsLeft(chart, { width: gridWidth, height: gridHeight }),
      chart,
    });
  }, []);

  const handleChartAdded = useCallback((source: ChartSource, step: number) => {
    const { gridWidth, gridHeight } = useEditorStore.getState();
    const placed = placeChart(source, step, { width: gridWidth, height: gridHeight });
    if (!placed) return;
    showChart(placed);
    setShowTextDialog(false);
    setShowShapeDialog(false);
  }, [showChart]);

  // Handle a photo the import dialog wants placed as a new layer. It starts at
  // the size that fits the canvas, centred, which is exactly what importing used
  // to produce — so pressing Done straight away changes nothing for anyone who
  // never wanted it smaller.
  const handleImagePlaced = useCallback((source: ImageLayerSource) => {
    const { gridWidth, gridHeight } = useEditorStore.getState();
    const fit = fitImageSize(source.image.width, source.image.height, gridWidth, gridHeight);
    if (fit.width === 0 || fit.height === 0) return;
    const pixels = applyColorSwaps(
      renderImageAtSize(source.image, fit.width, fit.height, source.palette, source.treatWhiteAsEmpty),
      source.swaps
    );
    setPendingText({
      pixels,
      width: fit.width,
      height: fit.height,
      isImage: true,
      imageSource: source,
      imageFit: fit,
      scale: 1,
      placedPosition: centredPosition(fit, gridWidth, gridHeight),
    });
  }, []);

  // Handle another saved design the import dialog wants placed as a new layer.
  // It starts at its own size (shrunk only if that does not fit), and on a
  // canvas the size of the one it came from, exactly where it was drawn.
  const handleDesignPlaced = useCallback((source: DesignLayerSource) => {
    const { gridWidth, gridHeight } = useEditorStore.getState();
    const start = designStartSize(source, gridWidth, gridHeight);
    if (start.width === 0 || start.height === 0) return;
    setPendingText({
      pixels: renderGridAtSize(source.grid, start.width, start.height),
      width: start.width,
      height: start.height,
      isImage: true,
      isDesign: true,
      designSource: source,
      imageFit: start,
      scale: 1,
      placedPosition: clampPosition(
        designStartPosition(source, start, gridWidth, gridHeight),
        start,
        gridWidth,
        gridHeight
      ),
    });
  }, []);

  // Resize pending shape or text
  const handleResizePendingShape = useCallback((delta: number) => {
    if (!pendingText) return;

    if (pendingText.chart) {
      const { gridWidth, gridHeight } = useEditorStore.getState();
      showChart(stepChart(pendingText.chart, delta, { width: gridWidth, height: gridHeight }));
      return;
    }

    // Handle image resize: convert the photo again at the new size, from the
    // palette the preview picked, and keep it centred where it was put. A
    // saved design is redrawn from its saved stitches the same way.
    if (pendingText.isImage && pendingText.imageFit && (pendingText.imageSource || pendingText.designSource)) {
      const { gridWidth, gridHeight } = useEditorStore.getState();
      const from = pendingText.scale ?? 1;
      const newScale = stepImageScale(from, delta);
      if (newScale === from) return;
      const size = scaledImageSize(pendingText.imageFit, newScale);
      const source = pendingText.imageSource;
      const design = pendingText.designSource;
      const pixels = design
        ? renderGridAtSize(design.grid, size.width, size.height)
        : applyColorSwaps(
            renderImageAtSize(source!.image, size.width, size.height, source!.palette, source!.treatWhiteAsEmpty),
            source!.swaps
          );
      const at = pendingText.placedPosition
        ? resizeAboutCentre(pendingText.placedPosition, pendingText, size, gridWidth, gridHeight)
        : centredPosition(size, gridWidth, gridHeight);
      setPendingText({
        ...pendingText,
        pixels,
        width: size.width,
        height: size.height,
        scale: newScale,
        placedPosition: at,
      });
      return;
    }

    // Handle shape resize
    if (pendingText.isShape && pendingText.shapeId && pendingText.dmcNumber) {
      const newScale = Math.max(0.25, Math.min(4, (pendingText.scale || 1) + delta));
      const baseWidth = pendingText.baseWidth || pendingText.width;
      const baseHeight = pendingText.baseHeight || pendingText.height;

      const newWidth = Math.max(3, Math.round(baseWidth * newScale));
      const newHeight = Math.max(3, Math.round(baseHeight * newScale));

      import("@/lib/shapes").then(({ getShapeById, renderShape, shapeToGrid }) => {
        const shape = getShapeById(pendingText.shapeId!);
        if (!shape) return;
        // Re-rendered from the geometry, not resampled from the current raster:
        // scaling up a bitmap cannot add detail that was never there.
        const scaledPixels = renderShape(
          shape,
          newWidth,
          newHeight,
          pendingText.shapeFill ?? "filled"
        );
        const newPixels = shapeToGrid(scaledPixels, pendingText.dmcNumber!);
        setPendingText({
          ...pendingText,
          pixels: newPixels,
          width: newWidth,
          height: newHeight,
          scale: newScale,
        });
      });
      return;
    }

    // Handle text resize
    if (pendingText.isText && pendingText.textOptions && pendingText.dmcNumber) {
      const currentHeight = pendingText.textOptions.heightInStitches;
      const heightDelta = delta > 0 ? 2 : -2; // Change by 2 stitches at a time
      const newHeight = Math.max(6, Math.min(100, currentHeight + heightDelta));

      if (newHeight === currentHeight) return;

      import("@/lib/text-renderer").then(({ renderTextToPixels, addBorder }) => {
        const result = renderTextToPixels(
          {
            text: pendingText.textOptions!.text,
            fontFamily: pendingText.textOptions!.fontFamily,
            heightInStitches: newHeight,
            bold: pendingText.textOptions!.bold,
            italic: pendingText.textOptions!.italic,
            letterSpacing: pendingText.textOptions!.letterSpacing,
          },
          pendingText.dmcNumber!
        );

        const withBorder = addBorder(
          result,
          {
            enabled: pendingText.textOptions!.borderEnabled,
            width: pendingText.textOptions!.borderWidth,
            padding: pendingText.textOptions!.borderPadding,
          },
          pendingText.dmcNumber!
        );

        setPendingText({
          ...pendingText,
          pixels: withBorder.pixels,
          width: withBorder.width,
          height: withBorder.height,
          textOptions: {
            ...pendingText.textOptions!,
            heightInStitches: newHeight,
          },
        });
      });
    }
  }, [pendingText, showChart]);

  // Handle text/shape placement on canvas
  const handleTextPlaced = useCallback((x: number, y: number) => {
    if (!pendingText) return;

    if (pendingText.chart) {
      const { gridWidth, gridHeight } = useEditorStore.getState();
      showChart(moveChart(pendingText.chart, { x, y }, { width: gridWidth, height: gridHeight }));
      return;
    }

    // An image is placed from the start, so a click or drag only moves it —
    // kept whole on the canvas, since it usually fills most of it and a stray
    // click would otherwise push half the photo off the edge.
    if (pendingText.isImage) {
      const { gridWidth, gridHeight } = useEditorStore.getState();
      setPendingText({
        ...pendingText,
        placedPosition: clampPosition({ x, y }, pendingText, gridWidth, gridHeight),
      });
      return;
    }

    // For shapes and text: first click places, second click (or confirm button) commits
    if ((pendingText.isShape || pendingText.isText) && !pendingText.placedPosition) {
      // First click - place the shape/text but don't commit yet
      setPendingText({
        ...pendingText,
        placedPosition: { x, y },
      });
      return;
    }

    // Second click on a placed shape/text: update position
    if ((pendingText.isShape || pendingText.isText) && pendingText.placedPosition) {
      setPendingText({
        ...pendingText,
        placedPosition: { x, y },
      });
      return;
    }

    // For paste: commit immediately
    useEditorStore.getState().applyPixelOverlay(pendingText.pixels, x, y);
    setPendingText(null);
  }, [pendingText, showChart]);

  // Confirm shape/text placement
  const handleConfirmPlacement = useCallback(() => {
    // An image becomes its OWN layer, never stitches on the active one: the
    // point of importing it as a layer is that nothing already there is touched.
    if (pendingText?.isImage && pendingText.placedPosition) {
      const { layers, gridWidth, gridHeight, addLayerWithGrid } = useEditorStore.getState();
      const grid = stampOnCanvas(
        pendingText.pixels,
        pendingText.placedPosition.x,
        pendingText.placedPosition.y,
        gridWidth,
        gridHeight
      );
      const name = nextLayerName(
        layers.map((l) => l.name),
        pendingText.designSource?.name ?? "Imported image"
      );
      if (!addLayerWithGrid(name, grid)) {
        // Layers can still be added while placing; keep the image so it is not lost.
        showToast("There are already 10 layers. Merge or delete one, then press Done again.", "error");
        return;
      }
      setPendingText(null);
      return;
    }
    if ((pendingText?.isShape || pendingText?.isText) && pendingText.placedPosition) {
      const { layers, activeLayerIndex } = useEditorStore.getState();
      if (layers[activeLayerIndex]?.locked) {
        // Nothing can be stitched on it, so keep what is being placed.
        showToast("This layer is locked. Unlock it or pick another, then press Done again.", "error");
        return;
      }
      useEditorStore.getState().applyPixelOverlay(
        pendingText.pixels,
        pendingText.placedPosition.x,
        pendingText.placedPosition.y
      );
      setPendingText(null);
    }
  }, [pendingText, showToast]);

  // Cancel text placement
  const handleCancelTextPlacement = useCallback(() => {
    setPendingText(null);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Waiting for the design: the store holds what was open before.
      if (holdingRef.current) return;
      // Don't intercept shortcuts when user is typing in an input or textarea
      const activeElement = document.activeElement;
      const isInputFocused = activeElement instanceof HTMLInputElement ||
                             activeElement instanceof HTMLTextAreaElement ||
                             activeElement?.getAttribute("contenteditable") === "true";

      if (isInputFocused) {
        // Only allow undo/redo to work globally
        if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) {
          // Let undo/redo work, but don't prevent default for inputs
          return;
        }
        // Let all other shortcuts be handled by the input
        return;
      }

      const { undo, redo, canUndo, canRedo, copySelectionToClipboard, cutSelectionToClipboard, selectAll, deleteSelection, selection, clipboard } = useEditorStore.getState();

      if (e.metaKey || e.ctrlKey) {
        switch (e.key.toLowerCase()) {
          case "z":
            e.preventDefault();
            if (e.shiftKey) {
              if (canRedo()) redo();
            } else {
              if (canUndo()) undo();
            }
            break;
          case "y":
            e.preventDefault();
            if (canRedo()) redo();
            break;
          case "c":
            if (selection) {
              e.preventDefault();
              copySelectionToClipboard();
            }
            break;
          case "x":
            if (selection) {
              e.preventDefault();
              cutSelectionToClipboard();
            }
            break;
          case "v":
            if (clipboard) {
              e.preventDefault();
              enterPastePlacementMode();
            }
            break;
          case "a":
            e.preventDefault();
            selectAll();
            break;
          case "s":
            e.preventDefault();
            window.dispatchEvent(new Event(SAVE_REQUEST_EVENT));
            break;
        }
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        if (selection) {
          e.preventDefault();
          deleteSelection();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enterPastePlacementMode]);

  // Several designs open in tabs are told apart by name.
  const designName = useEditorStore((s) => s.designName);
  useEffect(() => {
    if (!holding) document.title = `${designName || "Untitled Design"} | Modern Mesh`;
  }, [designName, holding]);

  return (
    <main className="h-screen flex flex-col bg-slate-100 dark:bg-slate-900 overflow-hidden" style={{ overscrollBehavior: 'none' }}>
      {holding && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-100/95 dark:bg-slate-900/95"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
            {holding === "saving" ? "Saving your last changes…" : "Loading the latest version…"}
          </div>
        </div>
      )}
      <Header
        onShowImageImport={() => setImageImportSource("photo")}
        onShowCanvasResize={() => setShowCanvasResize(true)}
        onShowExport={() => setShowExport(true)}
        onShowTextDialog={() => setShowTextDialog(true)}
        onShowShapeDialog={() => setShowShapeDialog(true)}
        onShowDesignPreview={() => setShowDesignPreview(true)}
      />
      <Toolbar
        onEnterPasteMode={enterPastePlacementMode}
        onShowPatternRepeat={() => setShowPatternRepeat(true)}
        onShowReplaceColor={() => setShowReplaceColor(true)}
        onTidyStrays={tidy.toggle}
        roundGuideOn={roundGuide.on}
        onToggleRoundGuide={roundGuide.toggle}
        shapeOn={!!roundGuide.shape}
        onChooseShape={() => setShowShapes(true)}
      />
      {showShapes && (
        <OutlineDialog chosen={roundGuide.shape?.id ?? null} onChoose={roundGuide.chooseShape} onClose={() => setShowShapes(false)} />
      )}

      <div className="flex-1 flex overflow-hidden">
        {/* Color picker — inline at lg+ (desktop / iPad landscape); at < lg
            the user opens it from the bottom drawer. iPad portrait at md: is
            too narrow to fit three side panels around the canvas. */}
        <div className="hidden lg:flex lg:h-full">
          {colorPanelCollapsed ? (
            <div className="bg-white dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700 flex flex-col items-center py-2">
              <button
                onClick={() => setColorPanelCollapsed(false)}
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg"
                title="Show colors panel"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
              <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 writing-mode-vertical rotate-180" style={{ writingMode: 'vertical-rl' }}>
                Colors
              </div>
            </div>
          ) : (
            <div className="relative">
              <button
                onClick={() => setColorPanelCollapsed(true)}
                className="absolute top-2 right-2 z-10 p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg"
                title="Collapse colors panel"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              <ColorPicker />
            </div>
          )}
        </div>

        <PixelCanvas
          pendingText={pendingText}
          onTextPlaced={handleTextPlaced}
          onCancelTextPlacement={handleCancelTextPlacement}
          onResizePendingShape={handleResizePendingShape}
          onFlipPendingHorizontal={flipPendingHorizontal}
          onFlipPendingVertical={flipPendingVertical}
          onConfirmPlacement={handleConfirmPlacement}
          onShowColors={() => setShowColorPicker(true)}
          roundGuide={roundGuide.check}
          shapeGuide={roundGuide.shape}
          underlay={underlay}
          marks={tidy.strays}
          overlay={tidy.open ? <StrayPanel tidy={tidy} /> : <RoundGuideStatus guide={roundGuide} />}
        />

        {/* Right side panels — show on lg+ (desktop / iPad landscape). At
            < lg the layers/metrics are reachable from the bottom drawer. */}
        <div className="hidden lg:flex lg:flex-row">
          {rightPanelCollapsed ? (
            <div className="bg-white dark:bg-slate-800 border-l border-slate-200 dark:border-slate-700 flex flex-col items-center py-2">
              <button
                onClick={() => setRightPanelCollapsed(false)}
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg"
                title="Show panels"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 writing-mode-vertical rotate-180" style={{ writingMode: 'vertical-rl' }}>
                Panels
              </div>
            </div>
          ) : (
            <>
              {/* Layers panel */}
              {layersPanelCollapsed ? (
                <div className="bg-white dark:bg-slate-800 border-l border-slate-200 dark:border-slate-700 flex flex-col items-center py-2">
                  <button
                    onClick={() => setLayersPanelCollapsed(false)}
                    className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg"
                    title="Show layers panel"
                  >
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                    </svg>
                  </button>
                  <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 writing-mode-vertical rotate-180" style={{ writingMode: 'vertical-rl' }}>
                    Layers
                  </div>
                </div>
              ) : (
                <div className="relative">
                  <button
                    onClick={() => setLayersPanelCollapsed(true)}
                    className="absolute top-2 right-2 z-10 p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg"
                    title="Collapse layers panel"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                  <LayersPanel onAddDesign={() => setImageImportSource("design")} />
                </div>
              )}

              {/* Metrics panel with collapse button */}
              <div className="relative">
                <button
                  onClick={() => setRightPanelCollapsed(true)}
                  className="absolute top-2 right-2 z-10 p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg"
                  title="Collapse all right panels"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </button>
                <MetricsPanel />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Mobile bottom bar with panel toggles */}
      <MobileBottomBar
        onShowColors={() => setShowColorPicker(true)}
        onShowMetrics={() => setShowMetrics(true)}
        onShowLayers={() => setShowLayers(true)}
      />

      {/* Mobile Color Picker Drawer */}
      {showColorPicker && (
        <Modal className="lg:hidden fixed inset-0 z-50" onClose={() => setShowColorPicker(false)}>
          <div
            className="absolute inset-0 bg-black/50"
            onClick={() => setShowColorPicker(false)}
          />
          <div className="absolute bottom-0 left-0 right-0 bg-white dark:bg-slate-800 rounded-t-2xl max-h-[70vh] overflow-hidden animate-slide-up">
            <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <h2 className="text-slate-900 dark:text-white font-semibold">Colors</h2>
              <button
                onClick={() => setShowColorPicker(false)}
                className="flex h-10 w-10 shrink-0 items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-5 h-5" aria-label="Close" />
              </button>
            </div>
            <div className="overflow-auto max-h-[calc(70vh-60px)]">
              <ColorPicker />
            </div>
          </div>
        </Modal>
      )}

      {/* Mobile Metrics Drawer */}
      {showMetrics && (
        <Modal className="lg:hidden fixed inset-0 z-50" onClose={() => setShowMetrics(false)}>
          <div
            className="absolute inset-0 bg-black/50"
            onClick={() => setShowMetrics(false)}
          />
          <div className="absolute bottom-0 left-0 right-0 bg-white dark:bg-slate-800 rounded-t-2xl max-h-[70vh] overflow-hidden animate-slide-up">
            <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <h2 className="text-slate-900 dark:text-white font-semibold">Design Info</h2>
              <button
                onClick={() => setShowMetrics(false)}
                className="flex h-10 w-10 shrink-0 items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-5 h-5" aria-label="Close" />
              </button>
            </div>
            <div className="overflow-auto max-h-[calc(70vh-60px)]">
              <MetricsPanel />
            </div>
          </div>
        </Modal>
      )}

      {/* Mobile Layers Drawer */}
      {showLayers && (
        <Modal className="lg:hidden fixed inset-0 z-50" onClose={() => setShowLayers(false)}>
          <div
            className="absolute inset-0 bg-black/50"
            onClick={() => setShowLayers(false)}
          />
          <div className="absolute bottom-0 left-0 right-0 bg-white dark:bg-slate-800 rounded-t-2xl max-h-[70vh] overflow-hidden animate-slide-up">
            <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <h2 className="text-slate-900 dark:text-white font-semibold">Layers</h2>
              <button
                onClick={() => setShowLayers(false)}
                className="flex h-10 w-10 shrink-0 items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="w-5 h-5" aria-label="Close" />
              </button>
            </div>
            <div className="overflow-auto max-h-[calc(70vh-60px)]">
              <LayersPanel
                onAddDesign={() => {
                  setShowLayers(false);
                  setImageImportSource("design");
                }}
              />
            </div>
          </div>
        </Modal>
      )}

      {/* Modals */}
      {imageImportSource && (
        <ImageImport
          onClose={() => setImageImportSource(null)}
          onPlaceImage={handleImagePlaced}
          onPlaceDesign={handleDesignPlaced}
          initialSource={imageImportSource}
        />
      )}
      {showCanvasResize && (
        <CanvasResize onClose={() => setShowCanvasResize(false)} />
      )}
      {showExport && (
        <ExportPanel onClose={() => setShowExport(false)} />
      )}
      {showTextDialog && (
        <TextDialog
          onClose={() => setShowTextDialog(false)}
          onAddText={handleTextAdded}
          onAddChart={handleChartAdded}
        />
      )}
      {showShapeDialog && (
        <ShapeDialog
          onClose={() => setShowShapeDialog(false)}
          onAddShape={handleShapeAdded}
          onAddChart={handleChartAdded}
        />
      )}
      {showPatternRepeat && (
        <PatternRepeatDialog onClose={() => setShowPatternRepeat(false)} />
      )}
      {showReplaceColor && (
        <ReplaceColorDialog onClose={() => setShowReplaceColor(false)} />
      )}
      {showDesignPreview && (
        <Modal className="relative z-50" onClose={() => setShowDesignPreview(false)}>
          <DesignPreview onClose={() => setShowDesignPreview(false)} />
        </Modal>
      )}
      {/* Session expired modal - highest z-index to ensure visibility */}
      <SessionExpiredModal
        isOpen={isSessionExpired}
        onSessionRestored={handleSessionRestored}
        onClose={() => setIsSessionExpired(false)}
      />
    </main>
  );
}
