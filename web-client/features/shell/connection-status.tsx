import { Popover } from "@kobalte/core/popover";
import type { JSX } from "@solidjs/web";
import { createSignal, onSettled } from "solid-js";
import { IconButton } from "@/components/ui/icon-button";
import { WikisIcon } from "@/components/ui/icons";
import { OverflowText } from "@/components/ui/overflow-text";
import { POPUP } from "@/components/ui/styles";
import type { ConnectionState } from "@/features/channels/live";
import { telemetry } from "@/features/channels/telemetry";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { formatBytes } from "@/lib/values";

const STATES: Record<ConnectionState, { readonly label: string; readonly dot: string; readonly text: string }> = {
  connected: { label: "Connected", dot: "bg-connected", text: "text-connected" },
  connecting: { label: "Connecting", dot: "bg-connecting", text: "text-connecting" },
  disconnected: { label: "Disconnected", dot: "bg-disconnected", text: "text-disconnected" },
};

export function ConnectionStatus() {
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
    const timer = setInterval(() => {
      if (document.hidden) return;
      const received = telemetry.bytes("received");
      const sent = telemetry.bytes("sent");
      setRates({ received: received - beforeReceived, sent: sent - beforeSent });
      beforeReceived = received;
      beforeSent = sent;
    }, 1000);
    return () => clearInterval(timer);
  });
  const formatRate = (rate: number | undefined) => (rate === undefined ? "--" : `${formatBytes(rate)}/s`);
  return (
    <dl class="whitespace-nowrap">
      <Row label={props.url || "Connecting..."}>
        <span class={props.look.text}>{props.look.label}</span>
      </Row>
      <Row label="Download">{formatRate(rates()?.received)}</Row>
      <Row label="Upload">{formatRate(rates()?.sent)}</Row>
    </dl>
  );
}

const Row = (props: { label: string; children: JSX.Element }) => (
  <div class="flex min-h-8 items-center justify-between gap-2 px-2.5">
    <dt class="min-w-0 text-neutral-300">
      <OverflowText>{props.label}</OverflowText>
    </dt>
    <dd class="shrink-0 text-neutral-400 tabular-nums">{props.children}</dd>
  </div>
);
