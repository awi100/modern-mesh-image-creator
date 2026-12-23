import type { Metadata } from "next";

export const metadata: Metadata = { title: "Design from a photo" };

export default function CustomDesignLayout({ children }: { children: React.ReactNode }) {
  return children;
}
