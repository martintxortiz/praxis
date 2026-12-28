let units: ReadonlyMap<string, string> = new Map();

/** The unit of each channel, by channel key. Filled from the channel tree, for code that draws without components. */
export const channelUnits = {
  get: (channel: string) => units.get(channel) ?? "",
  set: (next: ReadonlyMap<string, string>) => void (units = next),
};
