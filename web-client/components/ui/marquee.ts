export const OVERFLOW_DELAY_MS = 200;

const SPEED_PX_PER_SEC = 45;
const MIN_TRAVEL_MS = 450;
const END_PAUSE_MS = 900;
const EDGE_MARGIN_PX = 2;

export interface OverflowAnimation {
  readonly shift: number;
  readonly duration: number;
  readonly keyframes: readonly Keyframe[];
}

export function overflowAnimation(scrollWidth: number, clientWidth: number): OverflowAnimation | null {
  const hidden = Math.ceil(scrollWidth - clientWidth);
  if (hidden <= 1) return null;

  const shift = hidden + EDGE_MARGIN_PX;
  const travel = Math.max(MIN_TRAVEL_MS, Math.round((shift / SPEED_PX_PER_SEC) * 1000));
  const duration = travel * 2 + END_PAUSE_MS * 2;
  const atEnd = travel / duration;
  const leaveEnd = (travel + END_PAUSE_MS) / duration;
  const atStart = (travel * 2 + END_PAUSE_MS) / duration;

  return {
    shift,
    duration,
    keyframes: [
      { transform: "translateX(0)", offset: 0, easing: "ease-in-out" },
      { transform: `translateX(-${shift}px)`, offset: atEnd },
      { transform: `translateX(-${shift}px)`, offset: leaveEnd, easing: "ease-in-out" },
      { transform: "translateX(0)", offset: atStart },
      { transform: "translateX(0)", offset: 1 },
    ],
  };
}
