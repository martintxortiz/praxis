import { defineDragData } from "../../lib/drag-data.ts";
import { isRecord, isText } from "../../lib/values.ts";

export interface DraggedChannel {
  readonly key: string;
  readonly name: string;
}

const isDraggedChannel = (value: unknown): value is DraggedChannel => isRecord(value) && isText(value.key) && isText(value.name);

/** Channels dragged out of the channel tree. */
export const channelDrag = defineDragData<readonly DraggedChannel[]>("application/x-praxis-channels", (raw) => {
  const channels = Array.isArray(raw) ? raw.filter(isDraggedChannel) : [];
  return channels.length > 0 ? channels : null;
});
