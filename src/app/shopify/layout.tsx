import type { Metadata } from "next";

export const metadata: Metadata = { title: "Shopify sync" };

export default function ShopifyLayout({ children }: { children: React.ReactNode }) {
  return children;
}
