import { connection } from "next/server";
import { Suspense } from "react";
import { PageFrame } from "@/components/page-frame";
import { ErrorMessage } from "@/components/ui/error-message";
import { LoadError } from "@/components/ui/load-error";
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
    // The API answers 422 when the address does not contain a valid id.
    const isMissing = node.status === 404 || node.status === 422;
    return <PageFrame>{isMissing ? <ErrorMessage text="Workspace not found" /> : <LoadError what="workspace" text={node.error} />}</PageFrame>;
  }
  return node.value.isArchived ? <PageFrame /> : <WorkspaceView key={node.value.id} node={node.value} />;
}
