"use client";

import { Popover } from "@base-ui/react/popover";
import { Wikis } from "@carbon/icons-react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { FADE, POPUP } from "@/components/ui/styles";
import type { ConnectionState } from "@/features/channels/live";
import { telemetry } from "@/features/channels/telemetry";
import { cn } from "@/lib/cn";
import { formatBytes } from "@/lib/values";

const STATES: Record<ConnectionState, { readonly label: string; readonly short: string; readonly dot: string; readonly text: string }> = {
  connected: { label: "Connected", short: "OK", dot: "bg-connected", text: "text-connected" },
  connecting: { label: "Connecting", short: "...", dot: "bg-connecting", text: "text-connecting" },
  disconnected: { label: "Disconnected", short: "KO", dot: "bg-disconnected", text: "text-disconnected" },
};

const getTelemetryUrl = () => telemetry.url;
const getEmptyUrl = () => "";

/** Whether the live connection to the API works, and how much goes over it. */
export function ConnectionStatus() {
  const { label, short, dot, text } = STATES[useSyncExternalStore(telemetry.onStateChange, telemetry.state, () => "connecting" as const)];
  const url = useSyncExternalStore(telemetry.onStateChange, getTelemetryUrl, getEmptyUrl);
  return (
    <Popover.Root>
      <div className="relative">
        <Popover.Trigger render={<IconButton icon={Wikis} label={`Connection: ${label}`} className="data-[popup-open]:bg-surface-active" />} />
        <span aria-hidden="true" className={cn("pointer-events-none absolute top-1 right-1 size-1.5 rounded-full", dot)} />
      </div>
      <Popover.Portal>
        <Popover.Positioner align="end" sideOffset={8} className="z-50">
          <Popover.Popup aria-label="Connection" className={cn(POPUP, FADE, "w-72 max-w-[calc(100vw-1rem)]")}>
            <dl className="whitespace-nowrap">
              <Row label={url || "Connecting..."}>
                <span title={label} aria-label={label} className={text}>
                  {short}
                </span>
              </Row>
              <Row label="Download">
                <Traffic direction="received" />
              </Row>
              <Row label="Upload">
                <Traffic direction="sent" />
              </Row>
            </dl>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex min-h-8 items-center justify-between gap-2 px-2.5">
    <dt title={label} className="min-w-0 truncate text-neutral-300">
      {label}
    </dt>
    <dd className="shrink-0 text-neutral-400 tabular-nums">{children}</dd>
  </div>
);

function Traffic({ direction }: { direction: "received" | "sent" }) {
  const [perSecond, setPerSecond] = useState<number | null>(null);
  useEffect(() => {
    let before = telemetry.bytes(direction);
    const timer = setInterval(() => {
      const now = telemetry.bytes(direction);
      setPerSecond(now - before);
      before = now;
    }, 1000);
    return () => clearInterval(timer);
  }, [direction]);
  return perSecond === null ? "--" : `${formatBytes(perSecond)}/s`;
}
