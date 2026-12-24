export const SIDEBAR_WIDTH_KEY = "praxis:sidebar-width";
export const SIDEBAR_OPEN_KEY = "praxis:sidebar-open";
export const SIDEBAR_DEFAULT_WIDTH = 300;
export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 600;
export const SIDEBAR_RESERVED_WIDTH = 232; // 36px left rail + 36px right rail + 160px min main area

export function clampSidebarWidth(width: number, viewportWidth?: number): number {
  const max =
    viewportWidth === undefined
      ? SIDEBAR_MAX_WIDTH
      : Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, viewportWidth - SIDEBAR_RESERVED_WIDTH));
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(max, width));
}

export function resolveSidebarWidth(savedWidth: number): number {
  return Number.isFinite(savedWidth) && savedWidth > 0
    ? clampSidebarWidth(savedWidth)
    : SIDEBAR_DEFAULT_WIDTH;
}

export function sidebarWidthFromKey(
  key: string,
  currentWidth: number,
  viewportWidth: number,
): number | null {
  if (key === "ArrowLeft") return clampSidebarWidth(currentWidth - 16, viewportWidth);
  if (key === "ArrowRight") return clampSidebarWidth(currentWidth + 16, viewportWidth);
  if (key === "Home") return SIDEBAR_DEFAULT_WIDTH;
  return null;
}
