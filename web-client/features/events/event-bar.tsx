"use client";

import { CircleSolid, DiamondSolid, TriangleSolid, type CarbonIconType } from "@carbon/icons-react";
import { useState, useSyncExternalStore } from "react";
import { ResizablePanel, type PanelSize } from "@/components/ui/resizable-panel";
import { ScrollArea } from "@/components/ui/scroll-area";
import { FOCUS_RING } from "@/components/ui/styles";
import { telemetry } from "@/features/channels/telemetry";
import { cn } from "@/lib/cn";
import { countActive, formatDuration, formatEventTime, inOrder, isActive, systemsOf, type Level, type LiveEvent } from "./event";

/** Each level has its own shape, so that nobody has to tell them apart by color. */
const LOOKS: Record<Level, { readonly icon: CarbonIconType; readonly active: string }> = {
  critical: { icon: DiamondSolid, active: "bg-danger font-medium text-surface" },
  warning: { icon: TriangleSolid, active: "bg-connecting font-medium text-surface" },
  info: { icon: CircleSolid, active: "text-neutral-100" },
};

const HEIGHT: PanelSize = { storageKey: "praxis:events-height", initial: 200, min: 96, max: 600 };
const NONE: readonly never[] = [];

/** The bar at the bottom of every page: a tab for Praxis and for each system that has events, with its active alerts. */
export function EventBar() {
  const events = useSyncExternalStore(telemetry.onEventsChange, telemetry.events, () => NONE);
  const defined = useSyncExternalStore(telemetry.onEventsChange, telemetry.systems, () => NONE);
  const isConnected = useSyncExternalStore(telemetry.onStateChange, telemetry.state, () => "connecting") === "connected";
  const [openSystem, setOpenSystem] = useState<string | null>(null);
  const eventsOf = (system: string) => events.filter((event) => event.system === system);

  return (
    <>
      {openSystem !== null && (
        <ResizablePanel label="Events" side="bottom" size={HEIGHT} maxSize="calc(100% - 232px)">
          <h2 className="flex h-8 shrink-0 items-center px-3 text-[13px] font-medium text-neutral-200">{openSystem}</h2>
          <ScrollArea className="px-1 pb-1">
            <EventList events={eventsOf(openSystem)} />
          </ScrollArea>
        </ResizablePanel>
      )}
      <nav aria-label="Events and alerts" className="flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto border-t border-line px-1">
        {systemsOf(defined, events).map((system) => (
          <SystemTab
            key={system}
            name={system}
            // Without a connection nobody knows how many there are, which is not the same as none.
            active={isConnected ? countActive(eventsOf(system)) : null}
            isOpen={system === openSystem}
            onClick={() => setOpenSystem(system === openSystem ? null : system)}
          />
        ))}
      </nav>
    </>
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
        "flex h-7 shrink-0 cursor-pointer items-center gap-2 rounded-[2px] px-2 text-[13px] whitespace-nowrap tabular-nums",
        FOCUS_RING,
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

function EventList({ events }: { events: readonly LiveEvent[] }) {
  if (events.length === 0) return <p className="px-2 py-1 text-[13px] text-neutral-400">No events</p>;
  return (
    <ul className="flex flex-col gap-px text-[13px]">
      {inOrder(events).map((event) => (
        <li key={event.id} className={cn("flex h-6.5 items-center gap-2 rounded-[2px] px-2", isActive(event) ? LOOKS[event.level].active : "text-neutral-400")}>
          <LevelIcon level={event.level} />
          <time dateTime={new Date(event.start).toISOString()} className="shrink-0 font-mono">
            {formatEventTime(event.start)}
          </time>
          <span title={event.text} className="min-w-0 flex-1 truncate">
            {event.text}
          </span>
          <span className="shrink-0 tabular-nums">
            {event.end === null ? "Active" : event.end > event.start && `Lasted ${formatDuration(event.end - event.start)}`}
          </span>
        </li>
      ))}
    </ul>
  );
}
