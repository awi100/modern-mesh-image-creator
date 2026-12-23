import type { Metadata } from "next";

// The template is repeated because a title set here would end the root one
// for the pages below.
export const metadata: Metadata = { title: { default: "Editor", template: "%s | Modern Mesh" } };

export default function DesignLayout({ children }: { children: React.ReactNode }) {
  return children;
}
