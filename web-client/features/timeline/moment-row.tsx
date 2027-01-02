import { Popover } from "@kobalte/core/popover";
import { createMemo, createSignal, createUniqueId, flush, For, onSettled, Show, untrack } from "solid-js";
import { createDraft } from "@/components/ui/draft";
import { FieldRow } from "@/components/ui/form-controls";
import { Icon } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, TimeIcon } from "@/components/ui/icons";
import { BARE_INPUT, BUTTON, CLEAR_BUTTON, DIALOG_FIELD, FOCUS_RING, INPUT, INPUT_BOX } from "@/components/ui/styles";
import { cn } from "@/lib/cn";
import { formatDay } from "@/lib/values";
import type { Clock } from "./clock";
import { clockParts, monthStart, parseMoment, shiftMonth } from "./labels";
import { DAY } from "./timeline";

const PICKER =
  "z-50 max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-[2px] bg-surface-dialog p-3 ring-1 ring-line-strong text-[13px] text-neutral-200 tabular-nums shadow-xl shadow-shade outline-none [--color-accent-light:var(--color-neutral-50)]";
const SELECTED = "rounded-[2px] text-surface bg-neutral-100";
const WEEK = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const monthName = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" });

function Calendar(props: { date: string; today: string; bounded: boolean; onPick: (date: string) => void }) {
  const selected = Date.parse(untrack(() => props.date));
  const today = Date.parse(untrack(() => props.today));
  const max = untrack(() => props.bounded) ? today : Infinity;
  const [cursor, setCursor] = createSignal(selected);
  const month = createMemo(() => monthStart(cursor()));
  const nextMonth = () => monthStart(month(), 1);
  const days = createMemo(() => Array.from({ length: (nextMonth() - month()) / DAY }, (_, i) => month() + i * DAY));
  let calendar!: HTMLDivElement;
  const focusDay = () => calendar.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
  const move = (day: number) => setCursor(Math.min(day, max));
  const keyDown = (e: KeyboardEvent) => {
    const day = cursor();
    const weekday = new Date(day).getUTCDay();
    const action = {
      ArrowLeft: () => day - DAY,
      ArrowRight: () => day + DAY,
      ArrowUp: () => day - 7 * DAY,
      ArrowDown: () => day + 7 * DAY,
      Home: () => day - weekday * DAY,
      End: () => day + (6 - weekday) * DAY,
      PageUp: () => shiftMonth(day, e.shiftKey ? -12 : -1),
      PageDown: () => shiftMonth(day, e.shiftKey ? 12 : 1),
    }[e.key];
    if (!action) return;
    e.preventDefault();
    move(action());
    flush();
    focusDay();
  };
  return (
    <Popover.Content
      data-time-picker=""
      aria-label="Choose date"
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        focusDay();
      }}
      class={cn(PICKER, "w-72 max-w-[calc(100vw-1rem)]")}
    >
      <div ref={(element) => (calendar = element)} class="relative">
        <IconButton icon={ChevronLeftIcon} label="Previous month" class="absolute left-0" onClick={() => move(shiftMonth(cursor(), -1))} />
        <IconButton
          icon={ChevronRightIcon}
          label="Next month"
          class="absolute right-0"
          disabled={nextMonth() > max}
          onClick={() => move(shiftMonth(cursor(), 1))}
        />
        <h4 aria-live="polite" class="text-center font-medium leading-7 text-neutral-100">{monthName.format(month())}</h4>
        <div class="mt-1 grid grid-cols-7 grid-rows-7 place-items-center gap-y-0.5">
          <For each={WEEK}>{(name) => <span class="text-xs leading-8 text-neutral-400 max-[540px]:leading-7">{name}</span>}</For>
          <For each={days()}>
            {(day) => (
              <button
                type="button"
                aria-label={formatDay(day, "UTC")}
                aria-current={day === today ? "date" : undefined}
                aria-pressed={day === selected ? "true" : "false"}
                disabled={day > max}
                tabindex={cursor() === day ? 0 : -1}
                style={{ "grid-column-start": new Date(day).getUTCDay() + 1 }}
                class={cn(
                  "relative size-8 cursor-pointer rounded-[2px] max-[540px]:size-7 disabled:cursor-default disabled:text-neutral-600",
                  FOCUS_RING,
                  day === selected ? SELECTED : "enabled:hover:bg-surface-raised enabled:hover:text-neutral-50",
                  day === today && "after:absolute after:bottom-1 after:left-1/2 after:size-[3px] after:-translate-x-1/2 after:rounded-full after:bg-current",
                )}
                onKeyDown={keyDown}
                onClick={() => props.onPick(new Date(day).toISOString().slice(0, 10))}
              >
                {new Date(day).getUTCDate()}
              </button>
            )}
          </For>
        </div>
      </div>
    </Popover.Content>
  );
}

const UNITS = ["Hour", "Minute", "Second"];
const numbers = (count: number) => Array.from({ length: count }, (_, i) => String(i).padStart(2, "0"));
const HOURS = numbers(24);
const MINUTES = numbers(60);

function TimePicker(props: { value: string; valid: (text: string) => boolean; onPick: (text: string) => void }) {
  const id = createUniqueId();
  const [parts, setParts] = createSignal(untrack(() => props.value.split(":")));
  const text = () => parts().join(":");
  const valid = createMemo(() => props.valid(text()));
  let columns!: HTMLDivElement;
  onSettled(() => {
    for (const input of columns.querySelectorAll("input:checked")) input.parentElement?.scrollIntoView({ block: "center" });
  });
  return (
    <Popover.Content data-time-picker="" aria-label="Choose time" class={cn(PICKER, "w-56")}>
      <div ref={(element) => (columns = element)} class="grid grid-cols-3 gap-1">
        <For each={UNITS}>
          {(unit, index) => (
            <div role="radiogroup" aria-label={unit} class="text-center">
              <div class="mb-1 text-xs text-neutral-400">{unit}</div>
              <div class="h-35 overflow-y-auto overscroll-contain">
                <For each={index() === 0 ? HOURS : MINUTES}>
                  {(value) => (
                    <label
                      class={cn(
                        "relative flex h-7 cursor-pointer items-center justify-center rounded-[2px] has-focus-visible:outline-1 has-focus-visible:-outline-offset-1",
                        parts()[index()] === value ? SELECTED : "hover:bg-surface-raised",
                      )}
                    >
                      <input
                        class="sr-only"
                        type="radio"
                        name={`${id}-${unit}`}
                        checked={parts()[index()] === value}
                        onChange={() => setParts((current) => current.with(index(), value))}
                      />
                      {value}
                    </label>
                  )}
                </For>
              </div>
            </div>
          )}
        </For>
      </div>
      <div class="mt-3 flex items-center justify-between pl-2">
        <span class={cn("font-mono", !valid() && "text-danger")}>{text()}</span>
        <button type="button" class={BUTTON} disabled={!valid()} onClick={() => props.onPick(text())}>Apply</button>
      </div>
    </Popover.Content>
  );
}

// A popup with this row stays open while its calendar or time picker is in use.
export function keepOpenForPickers(e: CustomEvent<{ originalEvent: Event }>) {
  const { target } = e.detail.originalEvent;
  if (target instanceof Element && target.closest("[data-time-picker]")) e.preventDefault();
}

// A date and a time of day. A mission clock counts from T0, so it has one field without a date.
export function MomentRow(props: {
  label: string;
  times: readonly number[];
  clock: Clock;
  max?: number;
  surface?: string;
  onChange: (time: number) => void;
}) {
  const id = createUniqueId();
  const [dateOpen, setDateOpen] = createSignal(false);
  const [timeOpen, setTimeOpen] = createSignal(false);
  const isMixed = createMemo(() => props.times.some((time) => time !== props.times[0]));
  const isMission = () => props.clock.mode === "mission";
  const surface = () => props.surface ?? DIALOG_FIELD;
  const parts = createMemo(() => clockParts(props.times[0], 500, props.clock));
  const parse = (value: string, date?: string) => parseMoment(date ? `${date} ${value}` : value, props.clock, props.times[0]);
  const readTime = (value: string) => {
    const time = parse(value);
    return time !== null && time <= (props.max ?? Infinity) ? time : null;
  };
  const valid = (value: string) => readTime(value) !== null;
  const commit = (value: string) => {
    const time = readTime(value);
    if (time !== null && (isMixed() || value !== parts().value)) props.onChange(time);
  };
  const { draft, handlers } = createDraft(commit);
  return (
    <FieldRow label={props.label} id={id}>
      {/* The time goes below the date where there is no room beside it. */}
      <div class="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-1.5">
        <Show when={!isMission()}>
          <Popover open={dateOpen()} onOpenChange={setDateOpen} placement="bottom-start" gutter={6} overflowPadding={8} overlap>
            <Popover.Trigger
              aria-label={`${props.label} date, ${isMixed() ? "Mixed" : parts().date}`}
              class={cn(surface(), INPUT, "flex h-7 cursor-pointer items-center justify-between gap-1 data-[expanded]:bg-surface-raised")}
            >
              <span class="truncate">{isMixed() ? "Mixed" : formatDay(parts().date, "UTC")}</span>
              <Icon icon={ChevronDownIcon} class="text-neutral-400" />
            </Popover.Trigger>
            <Popover.Portal>
              <Calendar
                date={parts().date}
                today={clockParts(props.max ?? Date.now(), 500, props.clock).date}
                bounded={props.max !== undefined}
                onPick={(date) => {
                  const time = parse(parts().value, date);
                  if (time !== null && (isMixed() || date !== parts().date)) props.onChange(Math.min(time, props.max ?? Infinity));
                  setDateOpen(false);
                }}
              />
            </Popover.Portal>
          </Popover>
        </Show>
        <Popover open={timeOpen()} onOpenChange={setTimeOpen} placement="bottom-start" gutter={6} overflowPadding={8} overlap>
          <div class={cn(surface(), INPUT_BOX, "gap-0.5 has-data-[expanded]:bg-surface-raised", isMission() ? "px-2" : "pr-2")}>
            <Show when={!isMission()}>
              <Popover.Trigger aria-label={`Pick ${props.label.toLowerCase()}`} class={CLEAR_BUTTON}>
                <Icon icon={TimeIcon} size={14} />
              </Popover.Trigger>
            </Show>
            <input
              id={id}
              type="text"
              aria-label={props.label}
              aria-invalid={draft() !== null && !valid(draft() ?? "") ? "true" : undefined}
              autocomplete="off"
              spellcheck="false"
              placeholder="Mixed"
              class={cn(BARE_INPUT, "font-mono placeholder:font-sans aria-invalid:text-danger")}
              value={draft() ?? (isMixed() ? "" : parts().value)}
              {...handlers}
            />
          </div>
          <Popover.Portal>
            <TimePicker
              value={parts().value}
              valid={valid}
              onPick={(text) => {
                commit(text);
                setTimeOpen(false);
              }}
            />
          </Popover.Portal>
        </Popover>
      </div>
    </FieldRow>
  );
}
