"""Writes the rules of the API that the web client and the device need too, so that nobody copies them by hand.

Usage, after changing one of them:
    uv run python scripts/write_rules.py

A test fails when the files are out of date.
"""

import json
from pathlib import Path

from praxis_api.nodes.models import ALLOWED_TYPES, DataType, NodeType, Priority
from praxis_api.telemetry.models import (
    CHANNEL_KEY,
    DEVICE_ID,
    MAX_EVENT_TEXT_LENGTH,
    MAX_FRAME_CHARS,
    MAX_SYSTEM_LENGTH,
    MAX_TEXT_LENGTH,
    MAX_UNIT_LENGTH,
    Level,
)

REPOSITORY = Path(__file__).parents[2]
NOTE = "Written by api/scripts/write_rules.py. Do not edit: change the API and run that again."

leaf_types = {
    tree.value: [type.value for type in NodeType if type in allowed and type != NodeType.GROUP] for tree, allowed in ALLOWED_TYPES.items()
}
trees = "".join(f"  {tree}: {json.dumps(types)},\n" for tree, types in leaf_types.items())

FILES = {
    REPOSITORY / "web-client/lib/rules.ts": f"""// {NOTE}

/** The types a node can have in each tree, besides ROOT and GROUP. */
export const LEAF_TYPES = {{
{trees}}} as const;

/** What the values of a channel can be, by the names that devices use. */
export const DATA_TYPES = {json.dumps(list(DataType))} as const;

/** Which command goes first when several wait for the same device. Critical ones do not wait at all. */
export const PRIORITIES = {json.dumps(list(Priority))} as const;

/** How bad an event is, from the least to the most. Everything above "info" is an alert. */
export const LEVELS = {json.dumps(list(Level))} as const;

export const CHANNEL_KEY = /{CHANNEL_KEY}/;

/** The longest text that a command or a channel can have as its value. */
export const MAX_TEXT_LENGTH = {MAX_TEXT_LENGTH};
""",
    REPOSITORY / "device/src/device/rules.py": f"""# {NOTE}

CHANNEL_KEY = r"{CHANNEL_KEY}"
DEVICE_ID = r"{DEVICE_ID}"
PRIORITIES = {json.dumps(list(reversed(Priority)))}  # the most urgent first
LEVELS = {json.dumps(list(Level))}  # everything above "info" is an alert
MAX_TEXT_LENGTH = {MAX_TEXT_LENGTH}
MAX_UNIT_LENGTH = {MAX_UNIT_LENGTH}
MAX_SYSTEM_LENGTH = {MAX_SYSTEM_LENGTH}
MAX_EVENT_TEXT_LENGTH = {MAX_EVENT_TEXT_LENGTH}
MAX_FRAME_CHARS = {MAX_FRAME_CHARS:_}
""",
}

if __name__ == "__main__":
    for path, content in FILES.items():
        path.write_text(content, encoding="utf8", newline="\n")
        print(f"wrote {path}")
