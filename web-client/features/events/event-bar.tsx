import { createMemo, createSignal, For, Show } from "solid-js";
import { Icon, type IconShape } from "@/components/ui/icon";
import { CircleSolidIcon, DiamondSolidIcon, TriangleSolidIcon } from "@/components/ui/icons";
import { OverflowText } from "@/components/ui/overflow-text";
import { ResizablePanel, type PanelSize } from "@/components/ui/resizable-panel";
import { ScrollArea } from "@/components/ui/scroll-area";
import { BUTTON, FOCUS_RING } from "@/components/ui/styles";
import { telemetry } from "@/features/channels/telemetry";
import { nodesOf } from "@/features/nodes/nodes";
import { onTick } from "@/features/shell/clock";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { countActive, formatAgo, formatEventTime, grouped, inOrder, systemsOf, type Level, type LiveEvent } from "./event";

/** Each level has its own shape, so that nobody has to tell them apart by color. */
const LOOKS: Record<Level, { readonly icon: IconShape; readonly active: string }> = {
  critical: { icon: DiamondSolidIcon, active: "bg-danger font-medium text-surface" },
  warning: { icon: TriangleSolidIcon, active: "bg-connecting font-medium text-surface" },
  info: { icon: CircleSolidIcon, active: "text-neutral-100" },
};

const HEIGHT: PanelSize = { storageKey: "praxis:events-height", initial: 200, min: 96, max: 600 };

/** The bar at the bottom of every page: a tab for Praxis and for each system that has events. The open one shows its events below the tabs. */
export function EventBar() {
  const events = follow(telemetry.onEventsChange, telemetry.events);
  const defined = follow(telemetry.onEventsChange, telemetry.systems);
  const isConnected = follow(telemetry.onStateChange, () => telemetry.state() === "connected");
  const [selected, setSelected] = createSignal<string | null>(null);
  const systems = createMemo(() => systemsOf(defined(), events()));
  const openSystem = () => systems().find((system) => system === selected()); // none when its last channel was archived
  const eventsOf = (system: string) => events().filter((event) => event.system === system);

  return (
    <ResizablePanel label="Events" side="bottom" size={HEIGHT} maxSize="calc(100% - 232px)" collapsed={!openSystem()}>
      <nav aria-label="Events and alerts" class="flex h-8.75 shrink-0 items-center gap-0.5 overflow-x-auto overflow-y-hidden px-1">
        <For each={systems()}>
          {(system) => (
            <SystemTab
              name={system}
              // Without a connection nobody knows how many there are, which is not the same as none.
              active={isConnected() ? countActive(eventsOf(system)) : null}
              isOpen={system === openSystem()}
              onClick={() => setSelected(system === openSystem() ? null : system)}
            />
          )}
        </For>
      </nav>
      <Show when={openSystem()} keyed>
        {(system) => (
          // The space for the scrollbar is always there, so that nothing moves when it appears.
          <ScrollArea class="border-t border-line px-1 pb-1 [scrollbar-gutter:stable]">
            <EventTable events={eventsOf(system)} />
          </ScrollArea>
        )}
      </Show>
    </ResizablePanel>
  );
}

function SystemTab(props: { name: string; active: ReturnType<typeof countActive> | null; isOpen: boolean; onClick: () => void }) {
  const active = createMemo(() => props.active);
  const worst = () => active()?.[0]?.level;
  const color = () => {
    const level = worst();
    if (level) return cn(LOOKS[level].active, "hover:brightness-110");
    return props.isOpen ? "bg-surface-active text-neutral-100" : "text-neutral-400 hover:bg-surface-hover hover:text-neutral-100";
  };
  return (
    <button
      type="button"
      aria-expanded={props.isOpen ? "true" : "false"}
      onClick={() => props.onClick()}
      class={cn(
        "relative flex h-7 shrink-0 cursor-pointer items-center gap-2 rounded-[2px] px-2 text-[13px] whitespace-nowrap tabular-nums",
        FOCUS_RING,
        props.isOpen && "after:absolute after:inset-x-0 after:-bottom-0.75 after:h-0.5 after:bg-neutral-200",
        color(),
      )}
    >
      {props.name}
      <For each={active() ?? []} keyed={({ level }) => level}>
        {(entry) => (
          <span class="flex items-center gap-1">
            <LevelIcon level={entry().level} />
            {entry().count}
          </span>
        )}
      </For>
      <Show when={!worst()}>
        <span class="text-neutral-500">{active() ? 0 : "--"}</span>
      </Show>
    </button>
  );
}

const LevelIcon = (props: { level: Level }) => (
  <>
    <Icon icon={LOOKS[props.level].icon} size={10} />
    <span class="sr-only">{props.level}</span>
  </>
);

const CELL = "truncate px-2 text-left";

/** Rows have the height of those in the trees. Only alerts that are still active have a background. */
function EventTable(props: { events: readonly LiveEvent[] }) {
  const now = follow(onTick, () => Math.floor(Date.now() / 1000) * 1000);
  const rows = createMemo(() => inOrder(grouped(props.events)));
  return (
    <Show when={rows().length > 0} fallback={<p class="px-2 py-1 text-[13px] text-neutral-400">No events</p>}>
      {/* The table also has a gap above the header, which would move the header by a pixel when it sticks. */}
      <table class="-mt-px w-full table-fixed border-separate border-spacing-x-0 border-spacing-y-px text-[13px] tabular-nums">
        <thead class="sticky top-0 z-1 bg-surface text-neutral-400">
          <tr class="h-6.5 *:font-normal">
            <th class={cn(CELL, "w-[11%]")}>Time</th>
            <th class={CELL}>Event</th>
            <th class={cn(CELL, "w-[15%]")}>Device</th>
            <th class={cn(CELL, "w-[18%]")}>First fired (UTC)</th>
            <th class={cn(CELL, "w-[18%]")}>Last fired (UTC)</th>
            <td class="w-28" />
          </tr>
        </thead>
        <tbody>
          <For each={rows()} keyed={(event) => event.id}>
            {(event) => {
              const isActive = () => event().end === null;
              return (
                <tr class={cn("h-6.5", isActive() ? LOOKS[event().level].active : "text-neutral-400")}>
                  <td class={cn(CELL, "rounded-l-[2px]")}>
                    <div class="flex items-center gap-2">
                      <LevelIcon level={event().level} />
                      <span class="truncate">{isActive() ? "Active" : formatAgo(now() - (event().end ?? 0))}</span>
                    </div>
                  </td>
                  <td class="overflow-hidden px-2 text-left">
                    <OverflowText>{event().text}</OverflowText>
                  </td>
                  <td class="overflow-hidden px-2 text-left">
                    <OverflowText>{deviceName(event().device)}</OverflowText>
                  </td>
                  <td class={CELL}>
                    <Moment at={event().firstStart} />
                  </td>
                  <td class={cn(CELL, "rounded-r-[2px]")}>
                    <Moment at={event().start} />
                  </td>
                  <td class="bg-surface pl-px">
                    <Show when={isActive() && event().level !== "info"}>
                      {/* It does nothing yet, so it is disabled: nobody should think that an alert was acknowledged. */}
                      <button type="button" disabled title="Not available yet" class={cn(BUTTON, "flex! h-6.5! w-full font-normal")}>
                        Acknowledge
                      </button>
                    </Show>
                  </td>
                </tr>
              );
            }}
          </For>
        </tbody>
      </table>
    </Show>
  );
}

const Moment = (props: { at: number }) => (
  <>
    <span class="font-medium">{formatEventTime(props.at).time}</span> <span class="ml-1 font-normal">{formatEventTime(props.at).date}</span>
  </>
);

/** Its ID while the names load, and when it is archived, because then it is not in the tree. */
const deviceName = (id: string) => (id && nodesOf("Devices").find((node) => node.key === id)?.name) || id;
