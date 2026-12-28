import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/700.css";
import type { Metadata } from "next";
import { SIDEBAR_SCRIPT } from "@/features/shell/sidebar-storage";
import { THEME_SCRIPT } from "@/lib/theme";
import "./globals.css";

// Another icon in development, to tell its tabs apart.
export const metadata: Metadata = { icons: process.env.NODE_ENV === "development" ? "/dev-icon.ico" : "/favicon.ico" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The scripts change <html> before React takes over, which React would otherwise report as a mismatch.
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SIDEBAR_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col font-sans">{children}</body>
    </html>
  );
}
