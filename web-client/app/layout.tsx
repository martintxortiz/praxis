import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/700.css";
import type { Metadata } from "next";
import { SIDEBAR_SCRIPT } from "@/features/shell/sidebar-storage";
import "./globals.css";

const isDev = process.env.NODE_ENV === "development";

export const metadata: Metadata = {
  icons: {
    icon: {
      url: isDev ? "/dev-icon.ico" : "/favicon.ico",
      type: "image/x-icon",
      sizes: "any",
    },
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The script changes <html> before React takes over, which React would otherwise report as a mismatch.
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SIDEBAR_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col font-sans">{children}</body>
    </html>
  );
}
