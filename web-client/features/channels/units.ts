import type { DataType } from "../nodes/node.ts";

let units: ReadonlyMap<string, string> = new Map();
let types: ReadonlyMap<string, DataType | null> = new Map();

export const channelUnits = {
  get: (channel: string) => units.get(channel) ?? "",
  set: (next: ReadonlyMap<string, string>) => void (units = next),
};

export const channelTypes = {
  get: (channel: string) => types.get(channel) ?? null,
  set: (next: ReadonlyMap<string, DataType | null>) => void (types = next),
};
