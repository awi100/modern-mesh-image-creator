import { useEffect, useMemo, useState } from "react";
import { useEditorStore } from "@/lib/store";

/** A design's stored reference photo, stretched over the canvas under the stitches. */
export function useReferenceUnderlay() {
  const url = useEditorStore((s) => s.referenceImageUrl);
  const opacity = useEditorStore((s) => s.referenceImageOpacity);
  const width = useEditorStore((s) => s.gridWidth);
  const height = useEditorStore((s) => s.gridHeight);
  const [loaded, setLoaded] = useState<{ url: string; image: HTMLImageElement } | null>(null);

  useEffect(() => {
    if (!url) return;
    let wanted = true;
    const image = new Image();
    image.onload = () => {
      if (wanted) setLoaded({ url, image });
    };
    image.src = url;
    return () => {
      wanted = false;
    };
  }, [url]);

  return useMemo(
    () => (url && loaded?.url === url ? { image: loaded.image, x: 0, y: 0, width, height, opacity } : null),
    [url, loaded, width, height, opacity]
  );
}
