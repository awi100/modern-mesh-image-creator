import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import pako from "pako";
import Editor from "@/components/editor";
import type { MeshCount } from "@/lib/yarn-calculator";
import { loadDesignLayers } from "@/lib/design-layers";

// Force dynamic rendering - never cache this page
export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface Props {
  params: Promise<{ id: string }>;
}

export default async function DesignPage({ params }: Props) {
  const { id } = await params;

  const design = await prisma.design.findUnique({
    where: { id },
    include: {
      folder: true,
      tags: {
        include: {
          tag: true,
        },
      },
    },
  });

  if (!design) {
    notFound();
  }

  // Decompress pixel data
  let grid: (string | null)[][] = [];
  if (design.pixelData) {
    try {
      const decompressed = pako.inflate(design.pixelData);
      const jsonStr = new TextDecoder().decode(decompressed);
      grid = JSON.parse(jsonStr);
    } catch {
      // If decompression fails, try parsing as plain JSON
      try {
        const jsonStr = design.pixelData.toString();
        grid = JSON.parse(jsonStr);
      } catch {
        // Fall back to empty grid
        grid = Array.from({ length: design.gridHeight }, () =>
          Array(design.gridWidth).fill(null)
        );
      }
    }
  }

  // The layers as they were left, if they still composite to this grid.
  // Otherwise null, and the editor opens the flat grid as one layer.
  const savedLayers = await loadDesignLayers(id, grid, design.gridWidth, design.gridHeight);

  const initialData = {
    name: design.name,
    folderId: design.folderId,
    isDraft: design.isDraft,
    widthInches: design.widthInches,
    heightInches: design.heightInches,
    meshCount: (design.meshCount || 14) as MeshCount,
    gridWidth: design.gridWidth,
    gridHeight: design.gridHeight,
    grid,
    stitchType: design.stitchType as "continental" | "basketweave",
    bufferPercent: design.bufferPercent,
    referenceImageUrl: design.referenceImageUrl,
    referenceImageOpacity: design.referenceImageOpacity,
    savedLayers,
    version: design.version,
  };

  return <Editor designId={id} initialData={initialData} />;
}
