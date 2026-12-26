// Written by the API. Do not edit: change api/src/rules.rs, then run `cargo test write_rules -- --ignored` in api.

/** The types a node can have in each tree, besides ROOT and GROUP. */
export const LEAF_TYPES = {
  Workspaces: ["SCHEMATIC", "GRID", "TABLE"],
  Channels: ["DATA", "COMMAND", "VIRTUAL"],
  Devices: ["DEVICE"],
} as const;

/** What the values of a channel can be, by the names that devices use. */
export const DATA_TYPES = ["float", "int", "bool", "str"] as const;

/** Which command goes first when several wait for the same device. Critical ones do not wait at all. */
export const PRIORITIES = ["normal", "high", "critical"] as const;

/** How bad an event is, from the least to the most. Everything above "info" is an alert. */
export const LEVELS = ["info", "warning", "critical"] as const;

export const CHANNEL_KEY = /^[A-Za-z0-9_]{1,128}$/;

/** The longest text that a command or a channel can have as its value. */
export const MAX_TEXT_LENGTH = 1024;
