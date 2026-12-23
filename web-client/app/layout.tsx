import type { Metadata } from "next";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import {
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_OPEN_KEY,
  SIDEBAR_WIDTH_KEY,
} from "@/lib/storage-keys";
import "./globals.css";

export const metadata: Metadata = {
  title: "Praxis",
};

const SIDEBAR_PREPAINT_SCRIPT = `(()=>{try{var w=JSON.parse(localStorage.getItem(${JSON.stringify(SIDEBAR_WIDTH_KEY)})||"null");if(typeof w==="number"&&isFinite(w)&&w>0){document.documentElement.style.setProperty("--sidebar-width",Math.max(${SIDEBAR_MIN_WIDTH},Math.min(${SIDEBAR_MAX_WIDTH},w))+"px");}if(localStorage.getItem(${JSON.stringify(SIDEBAR_OPEN_KEY)})==="false"){document.documentElement.dataset.sidebarClosed="true";}}catch{}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{ __html: SIDEBAR_PREPAINT_SCRIPT }}
        />
      </head>
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
