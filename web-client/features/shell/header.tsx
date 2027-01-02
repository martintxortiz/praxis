import { Popover } from "@kobalte/core/popover";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, onSettled, Show } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { WikisIcon } from "@/components/ui/icons";
import { Logo } from "@/components/ui/logo";
import { OverflowText } from "@/components/ui/overflow-text";
import { Spinner } from "@/components/ui/spinner";
import { FOCUS_RING, POPUP } from "@/components/ui/styles";
import { AccountMenu } from "@/features/auth/account-menu";
import type { ConnectionState } from "@/features/channels/live";
import { telemetry } from "@/features/channels/telemetry";
import { countActive } from "@/features/events/event";
import { isLeaf, TREE_NAMES, type Node } from "@/features/nodes/node";
import { NODE_TREES, NODE_TYPES } from "@/features/nodes/node-trees";
import { isPending, nodesOf } from "@/features/nodes/nodes";
import { cn } from "@/lib/cn";
import { follow, onSecond } from "@/lib/follow";
import { currentPath } from "@/lib/router";
import { HOME, parseItemPath } from "@/lib/routes";
import { formatBytes } from "@/lib/values";
import { HeaderClock } from "./clock";

const STATES: Record<ConnectionState, { readonly label: string; readonly dot: string; readonly text: string }> = {
  connected: { label: "Connected", dot: "bg-connected", text: "text-connected" },
  connecting: { label: "Connecting", dot: "bg-connecting", text: "text-connecting" },
  disconnected: { label: "Disconnected", dot: "bg-danger", text: "text-danger" },
};

export function Header() {
  return (
    <header class="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-line pr-1">
      <div class="flex min-w-0 items-center">
        <div class="flex w-9 shrink-0 items-center justify-center">
          <a href={HOME} aria-label="Praxis home" class={cn("flex size-7 shrink-0 items-center justify-center rounded-[2px]", FOCUS_RING)}>
            <Logo />
          </a>
        </div>
        <PageTitle />
      </div>

      <div class="flex shrink-0 items-center gap-0.5">
        <HeaderClock />
        <ConnectionStatus />
        <AccountMenu />
      </div>
    </header>
  );
}

function PageTitle() {
  const open = createMemo(() => {
    const path = parseItemPath(currentPath());
    const tree = TREE_NAMES.find((name) => NODE_TREES[name].tab === path?.tab);
    const nodes: readonly Node[] = tree ? nodesOf(tree) : [];
    const node = nodes.find(({ id }) => id === path?.id);
    return tree && node && isLeaf(node) ? { id: node.id, name: node.name, icon: NODE_TYPES[node.type].icon, isMono: NODE_TREES[tree].isMono } : null;
  });
  // The browser tab counts active alerts so they are noticed from another tab.
  const events = follow(telemetry.onEventsChange, telemetry.events);
  const isConnected = follow(telemetry.onStateChange, () => telemetry.state() === "connected");
  const activeCount = createMemo(() => (isConnected() ? countActive(events()).reduce((total, { count }) => total + count, 0) : 0));
  createEffect(
    () => `${activeCount() > 0 ? `(${activeCount()}) ` : ""}${open()?.name ?? "Praxis"}`,
    (title) => void (document.title = title),
  );

  return (
    <div aria-live="polite" class="flex min-w-0 items-center gap-2">
      <Show when={open()} fallback={<h1 class="sr-only">Praxis</h1>}>
        {(item) => (
          <>
            <Show when={isPending(item().id)} fallback={<Icon icon={item().icon} class="ml-[9px] text-neutral-400" />}>
              <Spinner class="ml-[9px] text-neutral-400" />
            </Show>
            <h1 class={cn("min-w-0 text-[13px] text-neutral-200", item().isMono && "font-mono")}>
              <OverflowText>{item().name}</OverflowText>
            </h1>
          </>
        )}
      </Show>
    </div>
  );
}

function ConnectionStatus() {
  const state = follow(telemetry.onStateChange, telemetry.state);
  const url = follow(telemetry.onStateChange, () => telemetry.url);
  const look = () => STATES[state()];
  return (
    <Popover placement="bottom-end" gutter={8}>
      <div class="relative">
        <Popover.Trigger as={IconButton} icon={WikisIcon} label={`Connection: ${look().label}`} class="data-[expanded]:bg-surface-active" />
        <span role="status" class={cn("pointer-events-none absolute top-1 right-1 size-1.5 rounded-full", look().dot)}>
          <span class="sr-only">{look().label}</span>
        </span>
      </div>
      <Popover.Portal>
        <Popover.Content aria-label="Connection" class={cn(POPUP, "z-50 w-72 max-w-[calc(100vw-1rem)]")}>
          <ConnectionDetails url={url()} look={look()} />
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  );
}

function ConnectionDetails(props: { url: string; look: { readonly label: string; readonly text: string } }) {
  const [rates, setRates] = createSignal<{ readonly received: number; readonly sent: number } | null>(null);
  onSettled(() => {
    let beforeReceived = telemetry.bytes("received");
    let beforeSent = telemetry.bytes("sent");
    let before = performance.now();
    return onSecond(() => {
      const received = telemetry.bytes("received");
      const sent = telemetry.bytes("sent");
      // The first call comes before a full second has passed, and the first one after the page was hidden comes later.
      const now = performance.now();
      const seconds = (now - before) / 1000;
      setRates({ received: (received - beforeReceived) / seconds, sent: (sent - beforeSent) / seconds });
      beforeReceived = received;
      beforeSent = sent;
      before = now;
    });
  });
  const formatRate = (rate: number | undefined) => (rate === undefined ? "--" : `${formatBytes(rate)}/s`);
  return (
    <dl class="whitespace-nowrap">
      <DetailRow label={props.url || "Connecting..."}>
        <span class={props.look.text}>{props.look.label}</span>
      </DetailRow>
      <DetailRow label="Download">{formatRate(rates()?.received)}</DetailRow>
      <DetailRow label="Upload">{formatRate(rates()?.sent)}</DetailRow>
    </dl>
  );
}

const DetailRow = (props: { label: string; children: JSX.Element }) => (
  <div class="flex min-h-8 items-center justify-between gap-2 px-2.5">
    <dt class="min-w-0 text-neutral-300">
      <OverflowText>{props.label}</OverflowText>
    </dt>
    <dd class="shrink-0 text-neutral-400 tabular-nums">{props.children}</dd>
  </div>
);
