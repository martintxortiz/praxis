import { isRecord, parseJson } from "../../../lib/values.ts";
import type { SavedSchematic } from "../model/document.ts";

/**
 * Schematic parts as one line of text, so they can be pasted in another window or another installation of Praxis.
 * Like in Factorio: a format version, then the JSON compressed with zlib and written as base64.
 */
const PREFIX = "praxis0:";

export const isBlueprint = (text: string) => text.startsWith(PREFIX);

const pipe = (bytes: BlobPart, transform: CompressionStream | DecompressionStream) => new Response(new Blob([bytes]).stream().pipeThrough(transform));

export async function encodeBlueprint(content: SavedSchematic): Promise<string> {
  const compressed = await pipe(JSON.stringify(content), new CompressionStream("deflate")).arrayBuffer();
  return PREFIX + btoa(Array.from(new Uint8Array(compressed), (byte) => String.fromCharCode(byte)).join(""));
}

/** The content still has to be checked, by `readDocument`. Null when the text is damaged or incomplete. */
export async function decodeBlueprint(text: string): Promise<Record<string, unknown> | null> {
  try {
    const compressed = Uint8Array.from(atob(text.slice(PREFIX.length)), (char) => char.charCodeAt(0));
    const content = parseJson(await pipe(compressed, new DecompressionStream("deflate")).text());
    return isRecord(content) ? content : null;
  } catch {
    return null;
  }
}

/** Null when the browser refused to give it. Asks the user for permission, unlike a paste event. */
export const readClipboard = async (): Promise<string | null> => (await navigator.clipboard?.readText().catch(() => null)) ?? null;

/** Takes a promise, because browsers only allow this while they are still handling the key press or click. */
export async function writeClipboard(text: Promise<string>) {
  const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
  await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
}
