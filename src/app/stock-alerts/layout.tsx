import type { Metadata } from "next";

export const metadata: Metadata = { title: "Stock alerts" };

export default function StockAlertsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
