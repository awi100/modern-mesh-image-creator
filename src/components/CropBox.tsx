"use client";

import React, { useRef } from "react";
import { dragCrop, type Corner, type Crop, type CropDrag } from "@/lib/photo-crop";

interface CropBoxProps {
  src: string;
  /** Width over height of the photo. */
  imageAspect: number;
  crop: Crop;
  onChange: (crop: Crop) => void;
  /** Shape to hold, from cropRatio(); null lets each side move freely. */
  ratio: number | null;
  /** While set, a tap reports a point of the photo (0-1 each way) instead of cropping. */
  onPickPoint?: ((x: number, y: number) => void) | null;
}

const MAX_HEIGHT = 500;
const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * A photo with a crop box over it, for a mouse, a finger or the arrow keys.
 *
 * The frame is exactly the size of the photo, never a wider box with the photo
 * letterboxed inside: the crop is measured against the frame, and on a tall
 * photo the two used to disagree, so the part cropped was not the part shown.
 */
export function CropBox({ src, imageAspect, crop, onChange, ratio, onPickPoint }: CropBoxProps) {
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: CropDrag; x: number; y: number; crop: Crop } | null>(null);

  const start = (kind: CropDrag) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { kind, x: e.clientX, y: e.clientY, crop };
  };
  const move = (e: React.PointerEvent) => {
    const from = drag.current;
    const rect = frame.current?.getBoundingClientRect();
    if (!from || !rect) return;
    e.stopPropagation();
    onChange(dragCrop(from.crop, from.kind, (e.clientX - from.x) / rect.width, (e.clientY - from.y) / rect.height, ratio));
  };
  const end = () => {
    drag.current = null;
  };
  const handlers = (kind: CropDrag) => ({
    onPointerDown: start(kind),
    onPointerMove: move,
    onPointerUp: end,
    onPointerCancel: end,
  });

  const onKeyDown = (e: React.KeyboardEvent) => {
    const arrow = ARROWS[e.key];
    if (!arrow) return;
    e.preventDefault();
    const step = 0.02;
    onChange(dragCrop(crop, e.shiftKey ? "se" : "move", arrow[0] * step, arrow[1] * step, ratio));
  };

  const pct = (n: number) => `${n * 100}%`;

  return (
    <div
      ref={frame}
      className={`relative mx-auto select-none ${onPickPoint ? "cursor-crosshair" : ""}`}
      style={{ width: `min(100%, ${Math.round(MAX_HEIGHT * imageAspect)}px)`, aspectRatio: imageAspect }}
      onClick={(e) => {
        if (!onPickPoint) return;
        const rect = e.currentTarget.getBoundingClientRect();
        onPickPoint((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a local file the user just picked */}
      <img src={src} alt="Your photo" className="block h-full w-full" draggable={false} />

      {!onPickPoint && (
        <>
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
            <div
              className="absolute"
              style={{
                left: pct(crop.x),
                top: pct(crop.y),
                width: pct(crop.width),
                height: pct(crop.height),
                boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.6)",
              }}
            />
          </div>
          <div
            role="group"
            tabIndex={0}
            aria-label="Crop area. Arrow keys move it, Shift with an arrow key resizes it."
            className="absolute cursor-move touch-none border-2 border-white outline outline-1 outline-black/60 focus-visible:outline-4"
            style={{ left: pct(crop.x), top: pct(crop.y), width: pct(crop.width), height: pct(crop.height) }}
            onKeyDown={onKeyDown}
            {...handlers("move")}
          >
            {/* Rule of thirds */}
            <div className="pointer-events-none absolute inset-0" aria-hidden>
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/30" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/30" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/30" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/30" />
            </div>
            {CORNERS.map((corner) => (
              // The dot is small; what can be pressed is 40px.
              <div
                key={corner}
                className="absolute flex h-10 w-10 touch-none items-center justify-center"
                style={{
                  [corner.includes("n") ? "top" : "bottom"]: "-21px",
                  [corner.includes("w") ? "left" : "right"]: "-21px",
                  cursor: corner === "nw" || corner === "se" ? "nwse-resize" : "nesw-resize",
                }}
                {...handlers(corner)}
              >
                <span className="h-4 w-4 rounded-full border border-black/60 bg-white" />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
