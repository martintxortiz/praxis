"use client";

import dynamic from "next/dynamic";
import { notFound } from "next/navigation";
import { PageFrame } from "@/components/page-frame";
import { Loading } from "@/components/ui/loading";

/** Only in the browser, because it uses the schematic editor. */
const Gallery = dynamic(() => import("./gallery").then((m) => m.Gallery), { ssr: false, loading: () => <Loading label="Loading test page" /> });

/** Shows every toast and error on demand, to try them out during development. */
export default function ToastTestPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <PageFrame>
      <Gallery />
    </PageFrame>
  );
}
