"use client";

import { CircleSolid, DiamondSolid, TriangleSolid, type CarbonIconType } from "@carbon/icons-react";
import { Suspense, useState, useSyncExternalStore } from "react";
import { OverflowText } from "@/components/ui/overflow-text";
import { ResizablePanel, type PanelSize } from "@/components/ui/resizable-panel";
import { ScrollArea } from "@/components/ui/scroll-area";
import { BUTTON, FOCUS_RING } from "@/components/ui/styles";
import { telemetry } from "@/features/channels/telemetry";
import { useNodes } from "@/features/nodes/nodes-context";
import { onTick } from "@/features/shell/clock";
import { cn } from "@/lib/cn";
import { countActive, formatAgo, formatEventTime, grouped, inOrder, systemsOf, type Level, type LiveEvent } from "./event";

/** Each level has its own shape, so that nobody has to tell them apart by color. */
const LOOKS: Record<Level, { readonly icon: CarbonIconType; readonly active: string }> = {
  critical: { icon: DiamondSolid, active: "bg-danger font-medium text-surface" },
  warning: { icon: TriangleSolid, active: "bg-connecting font-medium text-surface" },
  info: { icon: CircleSolid, active: "text-neutral-100" },
};

const HEIGHT: PanelSize = { storageKey: "praxis:events-height", initial: 200, min: 96, max: 600 };
const NONE: readonly never[] = [];

/** The bar at the bottom of every page: a tab for Praxis and for each system that has events. The open one shows its events below the tabs. */
export function EventBar() {
  const events = useSyncExternalStore(telemetry.onEventsChange, telemetry.events, () => NONE);
  const defined = useSyncExternalStore(telemetry.onEventsChange, telemetry.systems, () => NONE);
  const isConnected = useSyncExternalStore(telemetry.onStateChange, telemetry.state, () => "connecting") === "connected";
  const [selected, setSelected] = useState<string | null>(null);
  const systems = systemsOf(defined, events);
  const openSystem = systems.find((system) => system === selected); // none when its last channel was archived
  const eventsOf = (system: string) => events.filter((event) => event.system === system);

  return (
    <ResizablePanel label="Events" side="bottom" size={HEIGHT} maxSize="calc(100% - 232px)" collapsed={!openSystem}>
      <nav aria-label="Events and alerts" className="flex h-8.75 shrink-0 items-center gap-0.5 overflow-x-auto overflow-y-hidden px-1">
        {systems.map((system) => (
          <SystemTab
            key={system}
            name={system}
            // Without a connection nobody knows how many there are, which is not the same as none.
            active={isConnected ? countActive(eventsOf(system)) : null}
            isOpen={system === openSystem}
            onClick={() => setSelected(system === openSystem ? null : system)}
          />
        ))}
      </nav>
      {openSystem && (
        // The space for the scrollbar is always there, so that nothing moves when it appears.
        <ScrollArea key={openSystem} className="border-t border-line px-1 pb-1 [scrollbar-gutter:stable]">
          <EventTable events={eventsOf(openSystem)} />
        </ScrollArea>
      )}
    </ResizablePanel>
  );
}

interface SystemTabProps {
  readonly name: string;
  readonly active: ReturnType<typeof countActive> | null;
  readonly isOpen: boolean;
  readonly onClick: () => void;
}

function SystemTab({ name, active, isOpen, onClick }: SystemTabProps) {
  const worst = active?.[0]?.level;
  return (
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={onClick}
      className={cn(
        "relative flex h-7 shrink-0 cursor-pointer items-center gap-2 rounded-[2px] px-2 text-[13px] whitespace-nowrap tabular-nums",
        FOCUS_RING,
        isOpen && "after:absolute after:inset-x-0 after:-bottom-0.75 after:h-0.5 after:bg-neutral-200",
        worst
          ? cn(LOOKS[worst].active, "hover:brightness-110")
          : isOpen
            ? "bg-surface-active text-neutral-100"
            : "text-neutral-400 hover:bg-surface-hover hover:text-neutral-100",
      )}
    >
      {name}
      {active?.map(({ level, count }) => (
        <span key={level} className="flex items-center gap-1">
          <LevelIcon level={level} />
          {count}
        </span>
      ))}
      {!worst && <span className="text-neutral-500">{active ? 0 : "--"}</span>}
    </button>
  );
}

function LevelIcon({ level }: { level: Level }) {
  const { icon: Icon } = LOOKS[level];
  return (
    <>
      <Icon width={10} height={10} aria-hidden="true" className="shrink-0" />
      <span className="sr-only">{level}</span>
    </>
  );
}

const CELL = "truncate px-2 text-left";

/** Rows have the height of those in the trees. Only alerts that are still active have a background. */
function EventTable({ events }: { events: readonly LiveEvent[] }) {
  const now = useSyncExternalStore(
    onTick,
    () => Math.floor(Date.now() / 1000) * 1000,
    () => 0,
  );
  if (events.length === 0) return <p className="px-2 py-1 text-[13px] text-neutral-400">No events</p>;
  return (
    // The table also has a gap above the header, which would move the header by a pixel when it sticks.
    <table className="-mt-px w-full table-fixed border-separate border-spacing-x-0 border-spacing-y-px text-[13px] tabular-nums">
      <thead className="sticky top-0 z-1 bg-surface text-neutral-400">
        <tr className="h-6.5 *:font-normal">
          <th className={cn(CELL, "w-[11%]")}>Time</th>
          <th className={CELL}>Event</th>
          <th className={cn(CELL, "w-[15%]")}>Device</th>
          <th className={cn(CELL, "w-[18%]")}>First fired (UTC)</th>
          <th className={cn(CELL, "w-[18%]")}>Last fired (UTC)</th>
          <td className="w-28" />
        </tr>
      </thead>
      <tbody>
        {inOrder(grouped(events)).map(({ id, level, text, device, firstStart, start, end }) => (
          <tr key={id} className={cn("h-6.5", end === null ? LOOKS[level].active : "text-neutral-400")}>
            <td className={cn(CELL, "rounded-l-[2px]")}>
              <div className="flex items-center gap-2">
                <LevelIcon level={level} />
                <span className="truncate">{end === null ? "Active" : formatAgo(now - end)}</span>
              </div>
            </td>
            <td className="overflow-hidden px-2 text-left">
              <OverflowText>{text}</OverflowText>
            </td>
            <td className="overflow-hidden px-2 text-left">
              {/* The names come from the database, and an alert never waits for that. */}
              {device && (
                <OverflowText>
                  <Suspense fallback={device}>
                    <DeviceName id={device} />
                  </Suspense>
                </OverflowText>
              )}
            </td>
            <td className={CELL}>
              <Moment at={firstStart} />
            </td>
            <td className={cn(CELL, "rounded-r-[2px]")}>
              <Moment at={start} />
            </td>
            <td className="bg-surface pl-px">
              {end === null && level !== "info" && (
                // It does nothing yet, so it is disabled: nobody should think that an alert was acknowledged.
                <button type="button" disabled title="Not available yet" className={cn(BUTTON, "flex! h-6.5! w-full font-normal")}>
                  Acknowledge
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Moment({ at }: { at: number }) {
  const { time, date } = formatEventTime(at);
  return (
    <>
      <span className="font-medium">{time}</span> <span className="ml-1 font-normal">{date}</span>
    </>
  );
}

/** Its ID when it is archived, because then it is not in the tree. */
const DeviceName = ({ id }: { id: string }) => useNodes("Devices").find((node) => node.key === id)?.name ?? id;
