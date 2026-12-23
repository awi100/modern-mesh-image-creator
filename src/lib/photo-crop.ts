// The crop box on "From Photo". A crop is kept in fractions of the PHOTO (0-1
// each way), so it means the same thing at whatever size the photo is shown.
//
// Fractions of width and of height are different lengths unless the photo is
// square, so a box shaped like the canvas has a width/height of
// canvasAspect / imageAspect in fractions. That number is `ratio` below.

export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Corner = "nw" | "ne" | "sw" | "se";
export type CropDrag = "move" | Corner;

export const FULL_CROP: Crop = { x: 0, y: 0, width: 1, height: 1 };
/** Neither side can be dragged smaller than this share of the photo. */
export const MIN_CROP = 0.1;

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** Width over height, in fractions of the photo, of a box shaped like the canvas. */
export function cropRatio(imageAspect: number, canvasAspect: number): number {
  return canvasAspect / imageAspect;
}

/** The largest box of that shape, in the middle of the photo. */
export function fitCrop(ratio: number): Crop {
  const width = Math.min(1, ratio);
  const height = Math.min(1, 1 / ratio);
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
}

export function hasRatio(crop: Crop, ratio: number): boolean {
  return Math.abs(crop.width / crop.height / ratio - 1) < 0.005;
}

/**
 * The crop after dragging by (dx, dy), measured from where the drag started.
 * A corner drag holds the opposite corner still; with a `ratio` the box keeps
 * its shape and stops growing at the first edge of the photo it meets.
 */
export function dragCrop(start: Crop, drag: CropDrag, dx: number, dy: number, ratio: number | null): Crop {
  if (drag === "move") {
    return {
      ...start,
      x: clamp(start.x + dx, 0, 1 - start.width),
      y: clamp(start.y + dy, 0, 1 - start.height),
    };
  }

  const west = drag === "nw" || drag === "sw";
  const north = drag === "nw" || drag === "ne";
  const anchorX = west ? start.x + start.width : start.x;
  const anchorY = north ? start.y + start.height : start.y;
  const maxWidth = west ? anchorX : 1 - anchorX;
  const maxHeight = north ? anchorY : 1 - anchorY;

  let width = start.width + (west ? -dx : dx);
  let height = start.height + (north ? -dy : dy);
  if (ratio) {
    const most = Math.min(maxWidth, maxHeight * ratio);
    const least = Math.min(most, Math.max(MIN_CROP, MIN_CROP * ratio));
    width = clamp((width + height * ratio) / 2, least, most);
    height = width / ratio;
  } else {
    width = clamp(width, Math.min(MIN_CROP, maxWidth), maxWidth);
    height = clamp(height, Math.min(MIN_CROP, maxHeight), maxHeight);
  }

  return { x: west ? anchorX - width : anchorX, y: north ? anchorY - height : anchorY, width, height };
}
