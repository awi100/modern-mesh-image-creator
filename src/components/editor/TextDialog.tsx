"use client";

import React, { useMemo, useState } from "react";
import { useEditorStore } from "@/lib/store";
import { ALPHABETS, type Alphabet } from "@/lib/alphabets";
import { SIZES } from "@/lib/chart-art";
import { sizedSource, type ChartSource } from "@/lib/chart-placement";
import {
  FRAMES,
  MONOGRAM_LAYOUTS,
  MAX_TEXT,
  colorParts,
  getAlphabet,
  letterText,
  monogram,
  monogramSizes,
  type FrameId,
  type MonogramLayout,
  type Unmatched,
} from "@/lib/monogram";
import AddTextDialog from "./AddTextDialog";
import { Choices, ColorButton, FIELD, LABEL, PanelActions, PreviewBox, SizeChoices, Stepper, tooLarge } from "./ChartControls";

// The Text button. Charted letters come first because they are the ones that
// stay readable at the sizes a canvas has room for; computer fonts are the
// shared AddTextDialog, unchanged, as the third tab.

const TABS = [
  { value: "letters", label: "Stitch letters" },
  { value: "monogram", label: "Monogram" },
  { value: "fonts", label: "Computer fonts" },
] as const;

const ALPHABET_OPTIONS = ALPHABETS.map((a) => ({ value: a.id, label: a.name }));

interface PanelProps {
  onClose: () => void;
  onAddChart: (source: ChartSource, step: number) => void;
}

export default function TextDialog({
  onClose,
  onAddText,
  onAddChart,
}: PanelProps & Pick<React.ComponentProps<typeof AddTextDialog>, "onAddText">) {
  const [tab, setTab] = useState<(typeof TABS)[number]["value"]>("letters");
  return (
    <AddTextDialog
      onClose={onClose}
      onAddText={onAddText}
      showForm={tab === "fonts"}
      tabs={
        <>
          <Choices label="Kind of text" options={TABS} value={tab} onChange={setTab} className="grid grid-cols-3 gap-2 mb-4" />
          {/* Hidden, not removed: looking at another tab loses nothing typed. */}
          <div hidden={tab !== "letters"}><LetteringPanel onClose={onClose} onAddChart={onAddChart} /></div>
          <div hidden={tab !== "monogram"}><MonogramPanel onClose={onClose} onAddChart={onAddChart} /></div>
        </>
      }
    />
  );
}

function useCanvas() {
  const width = useEditorStore((s) => s.gridWidth);
  const height = useEditorStore((s) => s.gridHeight);
  return useMemo(() => ({ width, height }), [width, height]);
}

/** The thread in hand when the dialog opened, or black. */
function useStartColor() {
  return useState(() => useEditorStore.getState().currentColor?.dmcNumber ?? "310");
}

function unmatchedNotes({ missing, accents }: Unmatched, alphabet: Alphabet): string[] {
  return [
    ...(missing.length ? [`Left out, not in the ${alphabet.name} alphabet: ${missing.join(" ")}`] : []),
    ...(accents.length ? [`Stitched without the accent: ${accents.join(" ")}`] : []),
  ];
}

function AlphabetChoices({ value, onChange }: { value: Alphabet["id"]; onChange: (id: Alphabet["id"]) => void }) {
  const alphabet = getAlphabet(value);
  return (
    <div className="mb-4">
      <span className={LABEL}>Alphabet</span>
      <Choices label="Alphabet" options={ALPHABET_OPTIONS} value={value} onChange={onChange} className="grid grid-cols-3 gap-2" />
      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
        {alphabet.about}. Capitals are <span className="font-mono">{alphabet.capHeight}</span> stitches tall at{" "}
        <span className="font-mono">1×</span>.
      </p>
    </div>
  );
}

function LetteringPanel({ onClose, onAddChart }: PanelProps) {
  const canvas = useCanvas();
  const [text, setText] = useState("");
  const [alphabetId, setAlphabetId] = useState<Alphabet["id"]>("small");
  const [size, setSize] = useState<number>(1);
  const [extraSpacing, setExtraSpacing] = useState(0);
  const [color, setColor] = useStartColor();

  const alphabet = getAlphabet(alphabetId);
  const { lettering, draw } = useMemo(() => {
    const at = (s: number) => letterText({ text, alphabet, size: s, extraSpacing });
    return {
      lettering: at(size),
      draw: (s: number) => colorParts(at(s).parts, { letters: color, frame: color, accent: color }),
    };
  }, [text, alphabet, size, extraSpacing, color]);
  const grid = useMemo(() => draw(size), [draw, size]);
  const error = tooLarge(grid, canvas);

  return (
    <>
      <div className="mb-4">
        <label htmlFor="stitch-text" className={LABEL}>Text</label>
        <textarea
          id="stitch-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_TEXT}
          rows={2}
          className={`${FIELD} text-lg`}
          autoFocus
        />
      </div>
      <AlphabetChoices value={alphabetId} onChange={setAlphabetId} />
      <div className="mb-4">
        <span className={LABEL}>Size</span>
        <SizeChoices sizes={SIZES} value={size} onChange={setSize} />
      </div>
      <div className="mb-4 flex flex-wrap gap-x-6 gap-y-4">
        <div>
          <span className={LABEL}>Extra space between letters</span>
          <Stepper label="Extra space between letters" value={extraSpacing} min={0} max={10} onChange={setExtraSpacing} />
        </div>
        <div>
          <span className={LABEL}>Color</span>
          <ColorButton label="Letters" dmcNumber={color} onChange={setColor} />
        </div>
      </div>
      <PreviewBox
        grid={grid}
        label={`Preview of ${text.trim()}`}
        empty="Type something to see it stitched."
        notes={unmatchedNotes(lettering, alphabet)}
        error={error}
      />
      <PanelActions
        onClose={onClose}
        disabled={grid.length === 0 || !!error}
        onAdd={() => onAddChart(sizedSource("text", SIZES, draw), SIZES.indexOf(size as (typeof SIZES)[number]))}
      />
    </>
  );
}

const ROLES = ["first", "middle", "last"] as const;

function MonogramPanel({ onClose, onAddChart }: PanelProps) {
  const canvas = useCanvas();
  const [layoutId, setLayoutId] = useState<MonogramLayout>("traditional");
  const [initials, setInitials] = useState({ first: "", middle: "", last: "" });
  const [alphabetId, setAlphabetId] = useState<Alphabet["id"]>("serif");
  const [chosenSize, setSize] = useState<number>(1);
  const [frame, setFrame] = useState<FrameId>("none");
  const [letters, setLetters] = useStartColor();
  // The frame matches the letters until it is given a color of its own.
  const [ownFrame, setOwnFrame] = useState<string | null>(null);
  const [accent, setAccent] = useState("321");
  const frameColor = ownFrame ?? letters;

  const layout = MONOGRAM_LAYOUTS.find((l) => l.id === layoutId)!;
  const sizes = monogramSizes(layoutId);
  const size = sizes.includes(chosenSize) ? chosenSize : sizes[sizes.length - 1];
  const alphabet = getAlphabet(alphabetId);
  const frameAccent = FRAMES.find((f) => f.id === frame)?.accent;

  const { made, draw } = useMemo(() => {
    const order = MONOGRAM_LAYOUTS.find((l) => l.id === layoutId)!.initials.map((i) => initials[i.role]);
    const at = (s: number) => monogram({ layout: layoutId, letters: order, alphabet, size: s, frame });
    return { made: at(size), draw: (s: number) => colorParts(at(s).parts, { letters, frame: frameColor, accent }) };
  }, [layoutId, initials, alphabet, size, frame, letters, frameColor, accent]);
  const grid = useMemo(() => draw(size), [draw, size]);
  const error = tooLarge(grid, canvas);

  return (
    <>
      <div className="mb-4">
        <span className={LABEL}>Layout</span>
        <Choices
          label="Layout"
          options={MONOGRAM_LAYOUTS.map((l) => ({ value: l.id, label: l.name }))}
          value={layoutId}
          onChange={setLayoutId}
          className="grid grid-cols-2 sm:grid-cols-4 gap-2"
        />
        {layoutId === "traditional" && (
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">The last initial goes in the middle, larger than the others.</p>
        )}
      </div>
      <div className="mb-4 flex gap-3">
        {/* Asked for in the order of a name, whatever order they are stitched in. */}
        {ROLES.map((role) => layout.initials.find((i) => i.role === role)).map((initial) => initial && (
          <div key={initial.role} className="flex-1 max-w-32">
            <label htmlFor={`initial-${initial.role}`} className={LABEL}>{initial.label}</label>
            <input
              id={`initial-${initial.role}`}
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              value={initials[initial.role]}
              onChange={(e) => {
                // The last one typed, so typing over a letter replaces it.
                const typed = [...e.target.value.normalize("NFC").toUpperCase().trim()].pop() ?? "";
                setInitials((now) => ({ ...now, [initial.role]: typed }));
              }}
              className={`${FIELD} text-lg text-center`}
            />
          </div>
        ))}
      </div>
      <AlphabetChoices value={alphabetId} onChange={setAlphabetId} />
      <div className="mb-4">
        <span className={LABEL}>Size</span>
        <SizeChoices sizes={sizes} value={size} onChange={setSize} />
      </div>
      <div className="mb-4">
        <span className={LABEL}>Frame</span>
        <Choices label="Frame" options={FRAMES.map((f) => ({ value: f.id, label: f.name }))} value={frame} onChange={setFrame} />
      </div>
      <div className="mb-4">
        <span className={LABEL}>Colors</span>
        <div className="flex flex-wrap gap-2">
          <ColorButton label="Letters" dmcNumber={letters} onChange={setLetters} />
          {frame !== "none" && <ColorButton label="Frame" dmcNumber={frameColor} onChange={setOwnFrame} />}
          {frameAccent && <ColorButton label={frameAccent} dmcNumber={accent} onChange={setAccent} />}
        </div>
      </div>
      <PreviewBox
        grid={grid}
        label="Preview of the monogram"
        empty="Type the initials to see them stitched."
        notes={unmatchedNotes(made, alphabet)}
        error={error}
      />
      <PanelActions
        onClose={onClose}
        disabled={grid.length === 0 || !!error}
        onAdd={() => onAddChart(sizedSource("text", sizes, draw), sizes.indexOf(size))}
      />
    </>
  );
}
