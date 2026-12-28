import { isRecord, parseJson } from "../../../lib/values.ts";
import type { SavedSchematic } from "../model/document.ts";

const PREFIX = "praxis0:";

export const isBlueprint = (text: string) => text.startsWith(PREFIX);

const pipe = (bytes: BlobPart, transform: CompressionStream | DecompressionStream) => new Response(new Blob([bytes]).stream().pipeThrough(transform));

export async function encodeBlueprint(content: SavedSchematic): Promise<string> {
  const compressed = await pipe(JSON.stringify(content), new CompressionStream("deflate")).arrayBuffer();
  return PREFIX + btoa(Array.from(new Uint8Array(compressed), (byte) => String.fromCharCode(byte)).join(""));
}

export async function decodeBlueprint(text: string): Promise<Record<string, unknown> | null> {
  try {
    const compressed = Uint8Array.from(atob(text.slice(PREFIX.length)), (char) => char.charCodeAt(0));
    const content = parseJson(await pipe(compressed, new DecompressionStream("deflate")).text());
    return isRecord(content) ? content : null;
  } catch {
    return null;
  }
}

export const readClipboard = async (): Promise<string | null> => (await navigator.clipboard?.readText().catch(() => null)) ?? null;

export async function writeClipboard(text: Promise<string>) {
  const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
  await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
}
