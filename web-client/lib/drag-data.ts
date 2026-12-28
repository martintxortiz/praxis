import { parseJson } from "./values.ts";

export function defineDragData<T>(mimeType: string, read: (raw: unknown) => T | null) {
  return {
    write: (transfer: DataTransfer, data: T) => transfer.setData(mimeType, JSON.stringify(data)),
    isIn: (transfer: DataTransfer) => transfer.types.includes(mimeType),
    read: (transfer: DataTransfer) => read(parseJson(transfer.getData(mimeType))),
  };
}
