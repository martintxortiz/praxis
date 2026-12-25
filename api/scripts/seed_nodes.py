"""Seed the Workspaces and Channels trees with demo nodes through the API.

Usage (with the API running):
    uv run python scripts/seed_nodes.py [base_url]

Safe to re-run: nodes that already exist (same name under the same parent) are skipped.
"""

import sys

import httpx

BASE_URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000"
VIEWS = ["Mission Overview", "Flight Operations", "Telemetry", "Systems Health", "Orbital Tracking"]

# Each entry is (name, type) or (name, type, children).
WORKSPACES_TREE = [
    (
        "Schematics",
        "GROUP",
        [
            ("Operations", "SCHEMATIC"),
            ("Subsystems", "SCHEMATIC"),
            ("Power", "SCHEMATIC"),
            ("Communications", "SCHEMATIC"),
            ("GNC", "SCHEMATIC"),
            ("Propulsion", "SCHEMATIC"),
            (
                "Avionics",
                "GROUP",
                [
                    ("Flight Computer", "SCHEMATIC"),
                    ("Power Distribution", "SCHEMATIC"),
                    (
                        "Sensors",
                        "GROUP",
                        [
                            ("Star Tracker", "SCHEMATIC"),
                            ("IMU", "SCHEMATIC"),
                            (
                                "Thermal",
                                "GROUP",
                                [
                                    ("Radiator Loop", "SCHEMATIC"),
                                    ("Battery Heaters", "SCHEMATIC"),
                                ],
                            ),
                        ],
                    ),
                ],
            ),
            (
                "Ground Segment",
                "GROUP",
                [
                    ("Antenna Array", "SCHEMATIC"),
                    ("RF Chain", "SCHEMATIC"),
                ],
            ),
        ],
    ),
    (
        "Layouts",
        "GROUP",
        [
            *((name, "GRID") for name in VIEWS),
            (
                "Launch",
                "GROUP",
                [
                    ("Countdown", "GRID"),
                    ("Ascent", "GRID"),
                    (
                        "Abort Modes",
                        "GROUP",
                        [
                            ("Pad Abort", "GRID"),
                            ("RTLS", "GRID"),
                        ],
                    ),
                ],
            ),
            (
                "On-Orbit",
                "GROUP",
                [
                    ("Docking", "GRID"),
                    ("Payload Ops", "GRID"),
                ],
            ),
        ],
    ),
    (
        "Tables",
        "GROUP",
        [
            *((name, "TABLE") for name in VIEWS),
            (
                "Diagnostics",
                "GROUP",
                [
                    ("Fault Log", "TABLE"),
                    ("Command History", "TABLE"),
                ],
            ),
        ],
    ),
    (
        "Mission Alpha",
        "GROUP",
        [
            ("Vehicle Diagram", "SCHEMATIC"),
            ("Live Dashboard", "GRID"),
            ("Limits Table", "TABLE"),
            ("Archive", "GROUP", []),
        ],
    ),
    ("Scratchpad", "GRID"),
]

CHANNELS_TREE = [
    (
        "Propulsion",
        "GROUP",
        [
            ("lox_tank_pressure", "DATA"),
            ("ch4_tank_pressure", "DATA"),
            ("raptor_01_chamber_p", "DATA"),
            ("lox_main_valve_cmd", "COMMAND"),
            ("igniter_arm_cmd", "COMMAND"),
            ("mixture_ratio", "VIRTUAL"),
        ],
    ),
    (
        "Power",
        "GROUP",
        [
            ("bus_a_voltage", "DATA"),
            ("battery_01_soc", "DATA"),
            ("bus_a_enable_cmd", "COMMAND"),
            ("total_power_draw", "VIRTUAL"),
        ],
    ),
    (
        "GNC",
        "GROUP",
        [
            ("imu_01_gyro_xyz", "DATA"),
            ("altitude_agl", "DATA"),
            ("guidance_mode_cmd", "COMMAND"),
            ("apogee_estimate", "VIRTUAL"),
        ],
    ),
]

TREES = {
    "Workspaces": WORKSPACES_TREE,
    "Channels": CHANNELS_TREE,
}

client = httpx.Client(base_url=f"{BASE_URL}/api/v1", timeout=10)
nodes = client.get("/nodes").raise_for_status().json()
existing = {(n["parent_id"], n["name"]): n["id"] for n in nodes}
roots = {n["name"]: n["id"] for n in nodes if n["type"] == "ROOT"}


def ensure(name: str, type: str, parent_id: str) -> str:
    if (parent_id, name) in existing:
        return existing[(parent_id, name)]
    node = client.post("/nodes", json={"name": name, "type": type, "parent_id": parent_id}).raise_for_status().json()
    existing[(parent_id, name)] = node["id"]
    print(f"created {type:<10} {name}")
    return node["id"]


def seed(items: list, parent_id: str) -> None:
    for item in items:
        name, node_type, *rest = item
        node_id = ensure(name, node_type, parent_id)
        if rest:
            seed(rest[0], node_id)


for tree_name, items in TREES.items():
    seed(items, roots[tree_name])
