import { Suspense } from "react";
import { WorkspaceLoading } from "@/components/workspace/workspace-loading";
import { WorkspaceView } from "@/components/workspace/workspace-view";
import { decodeRouteParam, findLeafNode } from "@/lib/nodes";
import { getNodeContent, getNodes } from "@/lib/praxis-api";
import { parseSchematicConnections, parseSchematicWidgets } from "@/lib/schematic";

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

  if (workspace.type === "SCHEMATIC") {
    const content = await getNodeContent(workspace.id);
    if (!content) return null;
    const initialWidgets = parseSchematicWidgets(content.components);
    const initialConnections = parseSchematicConnections(content.connections, initialWidgets);
    return (
      <WorkspaceView
        key={workspace.id}
        workspace={workspace}
        initialWidgets={initialWidgets}
        initialConnections={initialConnections}
      />
    );
  }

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
