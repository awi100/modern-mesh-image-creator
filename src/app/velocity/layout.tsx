import type { Metadata } from "next";

export const metadata: Metadata = { title: "Velocity" };

export default function VelocityLayout({ children }: { children: React.ReactNode }) {
  return children;
}
