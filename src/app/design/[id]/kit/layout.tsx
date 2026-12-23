import type { Metadata } from "next";

export const metadata: Metadata = { title: "Kit" };

export default function DesignIdKitLayout({ children }: { children: React.ReactNode }) {
  return children;
}
