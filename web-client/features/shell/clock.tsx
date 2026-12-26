"use client";

import { useSyncExternalStore } from "react";

const subscribe = (tick: () => void) => {
  const timer = setInterval(tick, 200); // Often enough to never skip a second. It only renders when the text changes.
  return () => clearInterval(timer);
};
const readTime = () => new Date().toISOString().slice(11, 19);
const readNothing = () => "--:--:--"; // The server does not know when the page will be shown.

/** The time in UTC, by the clock of this computer. */
export const Clock = () => <span className="tabular-nums">{useSyncExternalStore(subscribe, readTime, readNothing)}</span>;
