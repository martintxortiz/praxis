import type { FlatNodeRow } from "./nodes";

export const CHANNEL_DRAG_MIME = "application/x-praxis-channels";

export interface DraggedChannel {
  id: string;
  key: string;
  name: string;
}

function isDraggedChannel(value: unknown): value is DraggedChannel {
  if (!value || typeof value !== "object") return false;
  const { id, key, name } = value as Record<string, unknown>;
  return (
    typeof id === "string" && id.length > 0 &&
    typeof key === "string" && key.length > 0 &&
    typeof name === "string" && name.length > 0
  );
}

export function extractDraggedChannels(
  rows: readonly FlatNodeRow[],
  ids: readonly string[],
): DraggedChannel[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const channels: DraggedChannel[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (row && row.type !== "ROOT" && row.type !== "GROUP") {
      channels.push({ id: row.id, key: row.key ?? row.id, name: row.name });
    }
  }
  return channels;
}

export function writeDraggedChannels(
  dataTransfer: Pick<DataTransfer, "setData">,
  channels: readonly DraggedChannel[],
): boolean {
  if (channels.length === 0) return false;
  dataTransfer.setData(CHANNEL_DRAG_MIME, JSON.stringify(channels));
  return true;
}

export function hasDraggedChannels(
  dataTransfer: Pick<DataTransfer, "types"> | null | undefined,
): boolean {
  return Boolean(dataTransfer && Array.from(dataTransfer.types).includes(CHANNEL_DRAG_MIME));
}

export function readDraggedChannels(
  dataTransfer: Pick<DataTransfer, "getData"> | null | undefined,
): DraggedChannel[] {
  const raw = dataTransfer?.getData(CHANNEL_DRAG_MIME);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isDraggedChannel) : [];
  } catch {
    return [];
  }
}
