import { readStored, subscribeStored, writeStored } from "../../../lib/storage.ts";
import { roundTo } from "../../../lib/values.ts";

// The distance between two grid lines. Positions, line corners, and ports snap to it.
export const STEP = 20;
// Half a grid step, used for compact symbol and card heights and dense port fallback.
export const HALF_STEP = STEP / 2;

// Adding 0 turns -0 into 0.
export const toStep = (length: number, step = STEP) => Math.round(roundTo(length, 3) / step) * step + 0;
export const upToStep = (length: number, step = STEP) => Math.ceil(roundTo(length, 3) / step) * step + 0;
export const isOnStep = (position: number, step = STEP) => Math.abs(position - toStep(position, step)) < 0.01;

// "steps" follows the grid, "guides" lines things up with each other, and "off" follows the pointer.
export type Snapping = "steps" | "guides" | "off";

const STORAGE_KEY = "praxis:schematic-snap-to-grid";
const readSnap = () => readStored(STORAGE_KEY) !== false;
let isSnapping = readSnap();
if (typeof window !== "undefined") subscribeStored(STORAGE_KEY, () => (isSnapping = readSnap()));

export const snapToGrid = {
  isOn: () => isSnapping,
  toggle: () => void writeStored(STORAGE_KEY, !snapToGrid.isOn()),
  subscribe: (listener: () => void) => subscribeStored(STORAGE_KEY, listener),
};
