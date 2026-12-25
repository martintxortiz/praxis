"use client";

import { CircularDots } from "loading-dev";

/**
 * Centered loading indicator shared across workspace route streaming,
 * dynamic workspace chunks (Schematic / Dockview), and initial content hydration.
 */
export function WorkspaceLoading() {
  return (
    <div
      role="status"
      aria-label="Loading workspace"
      className="flex min-h-0 flex-1 items-center justify-center bg-surface text-neutral-400"
    >
      <CircularDots size={16} />
    </div>
  );
}
