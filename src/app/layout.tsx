import type { Metadata, Viewport } from "next";
import "./globals.css";
import { InstallWorker } from "@/components/shell";

export const metadata: Metadata = {
  title: "Backplane",
  description: "Your private agent feed",
  manifest: "/manifest.webmanifest",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = {
  themeColor: "#101412",
  width: "device-width",
  initialScale: 1,
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        {children}
        <InstallWorker />
      </body>
    </html>
  );
}
