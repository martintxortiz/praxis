import { createMemo, createUniqueId } from "solid-js";
import { FieldRow, type Option } from "@/components/ui/form-controls";
import { SelectControl } from "@/components/ui/select-control";
import { channelKey, isLeaf, type Node } from "@/features/nodes/node";
import { NODE_TYPES } from "@/features/nodes/node-trees";
import { commonValue } from "./fields";

/** Row of the properties panel that chooses one of the channels. */
export function ChannelSelect(props: {
  label: string;
  channels: readonly Node<"Channels">[];
  values: readonly string[];
  onChange: (channel: string) => void;
}) {
  const id = createUniqueId();
  const value = createMemo(() => commonValue(props.values));
  const options = createMemo(() => {
    const listed: Option<string>[] = [
      { value: "", label: "None" },
      ...props.channels.filter(isLeaf).map((channel) => ({
        value: channelKey(channel),
        label: channel.type === "COMMAND" && !channel.hasDevice ? `${channel.name} (no device)` : channel.name,
        icon: NODE_TYPES[channel.type].icon,
      })),
    ];
    // The channel may have been archived since.
    const chosen = value();
    if (chosen && !listed.some((option) => option.value === chosen)) listed.push({ value: chosen, label: chosen });
    return listed;
  });

  return (
    <FieldRow label={props.label} id={id}>
      <SelectControl id={id} label={props.label} options={options()} value={value()} hasSearch onChange={props.onChange} />
    </FieldRow>
  );
}
