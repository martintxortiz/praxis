"use client";

import { useSyncExternalStore } from "react";

/** Calls `tick` often enough to never skip a second. */
export const onTick = (tick: () => void) => {
  const timer = setInterval(tick, 200); // It only renders when the text changes.
  return () => clearInterval(timer);
};
const readTime = () => new Date().toISOString().slice(11, 19);
const readNothing = () => "--:--:--"; // The server does not know when the page will be shown.

/** The time in UTC, by the clock of this computer. */
export const Clock = () => <span className="tabular-nums">{useSyncExternalStore(onTick, readTime, readNothing)}</span>;
