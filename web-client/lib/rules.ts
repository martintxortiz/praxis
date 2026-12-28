export const LEAF_TYPES = {
  Workspaces: ["SCHEMATIC", "GRID", "TABLE"],
  Channels: ["DATA", "COMMAND", "VIRTUAL"],
  Devices: ["DEVICE"],
} as const;

export const DATA_TYPES = ["float", "int", "bool", "str"] as const;

export const PRIORITIES = ["normal", "high", "critical"] as const;

export const LEVELS = ["info", "warning", "critical"] as const;

export const CHANNEL_KEY = /^[A-Za-z0-9_]{1,128}$/;

export const MAX_TEXT_LENGTH = 1024;
