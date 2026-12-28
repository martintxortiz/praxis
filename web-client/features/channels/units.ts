let units: ReadonlyMap<string, string> = new Map();

export const channelUnits = {
  get: (channel: string) => units.get(channel) ?? "",
  set: (next: ReadonlyMap<string, string>) => void (units = next),
};
