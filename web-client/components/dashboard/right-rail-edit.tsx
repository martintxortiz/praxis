"use client";

import { Edit } from "@carbon/icons-react";
import { usePathname } from "next/navigation";
import { use } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { findLeafNode, parseDashboardRoute } from "@/lib/nodes";
import { useDashboard } from "./dashboard-provider";

export function WorkspaceEditButton() {
  const { workspacesPromise, editingWorkspaceId, toggleWorkspaceEdit } = useDashboard();
  const route = parseDashboardRoute(usePathname());
  if (route?.tab !== "explorer") return null;

  const workspace = findLeafNode(use(workspacesPromise), route.id);
  if (workspace?.type !== "SCHEMATIC") return null;

  const isEditing = editingWorkspaceId === workspace.id;
  return (
    <IconButton
      icon={Edit}
      label={isEditing ? "Exit edit mode" : "Edit"}
      active={isEditing}
      activeClassName="bg-surface-active text-accent"
      onClick={() => toggleWorkspaceEdit(workspace.id)}
    />
  );
}
