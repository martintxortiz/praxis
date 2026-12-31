import { isRecord, parseJson } from "../../../lib/values.ts";
import type { SavedSchematic } from "../model/document.ts";

const PREFIX = "praxis0:";
const MAX_BLUEPRINT_BYTES = 10_000_000;

export const isBlueprint = (text: string) => text.startsWith(PREFIX);

const pipe = (bytes: BlobPart, transform: CompressionStream | DecompressionStream) => new Response(new Blob([bytes]).stream().pipeThrough(transform));

export async function encodeBlueprint(content: SavedSchematic): Promise<string> {
  const compressed = await pipe(JSON.stringify(content), new CompressionStream("deflate")).arrayBuffer();
  return PREFIX + btoa(Array.from(new Uint8Array(compressed), (byte) => String.fromCharCode(byte)).join(""));
}

export async function decodeBlueprint(text: string): Promise<Record<string, unknown> | null> {
  try {
    const compressed = Uint8Array.from(atob(text.slice(PREFIX.length)), (char) => char.charCodeAt(0));
    const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BLUEPRINT_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const output = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const content = parseJson(new TextDecoder().decode(output));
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
