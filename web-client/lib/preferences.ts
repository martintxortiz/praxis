export const SIDEBAR_WIDTH_KEY = "praxis:sidebar-width";
export const SIDEBAR_OPEN_KEY = "praxis:sidebar-open";
export const ASSETS_PANEL_WIDTH_KEY = "praxis:assets-panel-width";
export const SIDEBAR_RESERVED_WIDTH = 232; // 36px left rail + 36px right rail + 160px min main area

export type PanelWidthSpec = {
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  side: "left" | "right";
};

export const SIDEBAR_WIDTH_SPEC: PanelWidthSpec = {
  defaultWidth: 300,
  minWidth: 180,
  maxWidth: 600,
  side: "left",
};

export const ASSETS_PANEL_WIDTH_SPEC: PanelWidthSpec = {
  defaultWidth: 400,
  minWidth: 220,
  maxWidth: 720,
  side: "right",
};

export function clampPanelWidth(
  width: number,
  spec: Pick<PanelWidthSpec, "minWidth" | "maxWidth">,
  viewportWidth?: number,
): number {
  const max =
    viewportWidth === undefined
      ? spec.maxWidth
      : Math.max(spec.minWidth, Math.min(spec.maxWidth, viewportWidth - SIDEBAR_RESERVED_WIDTH));
  return Math.max(spec.minWidth, Math.min(max, width));
}

export function resolvePanelWidth(savedWidth: number, spec: PanelWidthSpec): number {
  return Number.isFinite(savedWidth) && savedWidth > 0
    ? clampPanelWidth(savedWidth, spec)
    : spec.defaultWidth;
}

export function panelWidthFromKey(
  key: string,
  currentWidth: number,
  viewportWidth: number,
  spec: PanelWidthSpec,
): number | null {
  const dir = spec.side === "right" ? -1 : 1;
  if (key === "ArrowLeft") return clampPanelWidth(currentWidth - 16 * dir, spec, viewportWidth);
  if (key === "ArrowRight") return clampPanelWidth(currentWidth + 16 * dir, spec, viewportWidth);
  if (key === "Home") return clampPanelWidth(spec.defaultWidth, spec, viewportWidth);
  return null;
}
