import type { Metadata } from "next";

// The template is repeated because a title set here would end the root one
// for the pages below.
export const metadata: Metadata = { title: { default: "Inventory", template: "%s | Modern Mesh" } };

export default function InventoryLayout({ children }: { children: React.ReactNode }) {
  return children;
}
