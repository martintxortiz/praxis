import { parseJson } from "./values.ts";

export function defineDragData<T>(mimeType: string, read: (raw: unknown) => T | null) {
  const isIn = (transfer: DataTransfer) => transfer.types.includes(mimeType);
  let dragged: T | null = null;
  const forget = () => (dragged = null);
  return {
    write(transfer: DataTransfer, data: T) {
      transfer.setData(mimeType, JSON.stringify(data));
      dragged = data;
      if (typeof window !== "undefined") window.addEventListener("dragend", forget, { once: true });
    },
    isIn,
    // Until the drop, the browser hides what is dragged. Only the window that started the drag knows it.
    peek: (transfer: DataTransfer) => (isIn(transfer) ? dragged : null),
    read(transfer: DataTransfer) {
      forget();
      return read(parseJson(transfer.getData(mimeType)));
    },
  };
}
