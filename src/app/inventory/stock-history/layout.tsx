import type { Metadata } from "next";

export const metadata: Metadata = { title: "Stock history" };

export default function InventoryStockHistoryLayout({ children }: { children: React.ReactNode }) {
  return children;
}
