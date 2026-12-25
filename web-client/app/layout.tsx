import type { Metadata } from "next";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import {
  SIDEBAR_OPEN_KEY,
  SIDEBAR_WIDTH_KEY,
  SIDEBAR_WIDTH_SPEC,
} from "@/lib/preferences";
import "./globals.css";

export const metadata: Metadata = {
  title: "Praxis",
};

const SIDEBAR_PREPAINT_SCRIPT = `(()=>{try{var w=JSON.parse(localStorage.getItem(${JSON.stringify(SIDEBAR_WIDTH_KEY)})||"null");if(typeof w==="number"&&isFinite(w)&&w>0){document.documentElement.style.setProperty("--sidebar-width",Math.max(${SIDEBAR_WIDTH_SPEC.minWidth},Math.min(${SIDEBAR_WIDTH_SPEC.maxWidth},w))+"px");}if(localStorage.getItem(${JSON.stringify(SIDEBAR_OPEN_KEY)})==="false"){document.documentElement.dataset.sidebarClosed="true";}}catch{}})();`;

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
