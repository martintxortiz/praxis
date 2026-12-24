import { Suspense } from "react";
import { WorkspaceLoading } from "@/components/workspace/workspace-loading";
import { WorkspaceView } from "@/components/workspace/workspace-view";
import { decodeRouteParam, findLeafNode } from "@/lib/nodes";
import { getNodes } from "@/lib/praxis-api";

async function WorkspaceContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const workspace = findLeafNode(
    await getNodes("Workspaces"),
    decodeRouteParam(id),
  );
  if (!workspace) return null;

  return <WorkspaceView key={workspace.id} workspace={workspace} />;
}

export default function WorkspacePage({
  params,
}: PageProps<"/dashboard/workspace/[id]">) {
  return (
    <Suspense fallback={<WorkspaceLoading />}>
      <WorkspaceContent params={params} />
    </Suspense>
  );
}
