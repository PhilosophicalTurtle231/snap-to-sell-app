import "./globals.css";
import type { ReactNode } from "react";

export const metadata = { title: "Snap to Sell", description: "Photo in, listing and price out." };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
