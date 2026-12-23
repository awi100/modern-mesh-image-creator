import type { Metadata } from "next";

export const metadata: Metadata = { title: "Stitch" };

export default function DesignIdStitchLayout({ children }: { children: React.ReactNode }) {
  return children;
}
