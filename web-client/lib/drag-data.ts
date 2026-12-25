import { parseJson } from "./values.ts";

/**
 * A kind of data that can be dragged between parts of the app.
 * `read` checks the dropped data, which could come from anywhere, and returns null when it is not valid.
 */
export function defineDragData<T>(mimeType: string, read: (raw: unknown) => T | null) {
  return {
    write: (transfer: DataTransfer, data: T) => transfer.setData(mimeType, JSON.stringify(data)),
    isIn: (transfer: DataTransfer) => transfer.types.includes(mimeType),
    read: (transfer: DataTransfer) => read(parseJson(transfer.getData(mimeType))),
  };
}
