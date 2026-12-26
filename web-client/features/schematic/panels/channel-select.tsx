"use client";

import { useId } from "react";
import { FieldRow, SearchSelectControl, type Option } from "@/components/ui/form-controls";
import { channelKey, isLeaf, type Node } from "@/features/nodes/node";
import { NODE_TYPES } from "@/features/nodes/node-trees";
import { commonValue } from "./fields";

/** Row of the properties panel that chooses one of the channels. */
export function ChannelSelect({
  label,
  channels,
  values,
  onChange,
}: {
  label: string;
  channels: readonly Node<"Channels">[];
  values: readonly string[];
  onChange: (channel: string) => void;
}) {
  const id = useId();
  const value = commonValue(values);
  const options: Option<string>[] = [
    { value: "", label: "None" },
    ...channels.filter(isLeaf).map((channel) => ({
      value: channelKey(channel),
      label: channel.type === "COMMAND" && !channel.hasDevice ? `${channel.name} (no device)` : channel.name,
      icon: NODE_TYPES[channel.type].icon,
    })),
  ];
  // The channel may have been archived since.
  if (value && !options.some((option) => option.value === value)) options.push({ value, label: value });

  return (
    <FieldRow label={label} id={id}>
      <SearchSelectControl id={id} label={label} options={options} value={value} onChange={onChange} />
    </FieldRow>
  );
}
