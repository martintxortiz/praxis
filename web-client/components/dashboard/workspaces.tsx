import { Suspense } from "react";
import { getWorkspaceNodes } from "@/lib/praxis-api";
import { WorkspaceLoading, WorkspaceTree } from "./workspace-tree";

async function WorkspaceData() {
  return <WorkspaceTree nodes={await getWorkspaceNodes()} />;
}

export function Workspaces() {
  return (
    <Suspense fallback={<WorkspaceLoading />}>
      <WorkspaceData />
    </Suspense>
  );
}
