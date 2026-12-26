import { connection } from "next/server";
import { Suspense } from "react";
import { PageFrame } from "@/components/page-frame";
import { fetchNode } from "@/features/nodes/api";
import { decodeSegment } from "@/lib/routes";
import { LoadingWorkspace, WorkspaceView } from "./workspace-view";

export default function WorkspacePage({ params }: PageProps<"/dashboard/workspace/[id]">) {
  return (
    <Suspense fallback={<LoadingWorkspace />}>
      <Workspace params={params} />
    </Suspense>
  );
}

async function Workspace({ params }: Pick<PageProps<"/dashboard/workspace/[id]">, "params">) {
  await connection();
  const node = await fetchNode(decodeSegment((await params).id));
  if (!node.ok) {
    return (
      <PageFrame>
        <p role="alert" className="m-auto text-[13px] text-neutral-400">
          {node.error}
        </p>
      </PageFrame>
    );
  }
  return node.value.isArchived ? <PageFrame /> : <WorkspaceView key={node.value.id} node={node.value} />;
}
