# Written by the API. Do not edit: change api/src/rules.rs, then run `cargo test write_rules -- --ignored` in api.

CHANNEL_KEY = r"^[A-Za-z0-9_]{1,128}$"
DEVICE_ID = r"^[1-9][0-9]{9}$"
PRIORITIES = ["critical", "high", "normal"]  # the most urgent first
LEVELS = ["info", "warning", "critical"]  # everything above "info" is an alert
MAX_TEXT_LENGTH = 1024
MAX_UNIT_LENGTH = 32
MAX_SYSTEM_LENGTH = 32
MAX_EVENT_TEXT_LENGTH = 200
MAX_FRAME_CHARS = 1000000
