# Written by api/scripts/write_rules.py. Do not edit: change the API and run that again.

CHANNEL_KEY = r"^[A-Za-z0-9_]{1,128}$"
DEVICE_ID = r"^[1-9][0-9]{9}$"
PRIORITIES = ["critical", "high", "normal"]  # the most urgent first
MAX_TEXT_LENGTH = 1024
MAX_UNIT_LENGTH = 32
MAX_FRAME_CHARS = 1_000_000
