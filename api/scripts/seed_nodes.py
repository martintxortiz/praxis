"""Seed the Workspaces and Channels trees with demo nodes through the API.

Usage (in api, with the API running):
    uv run --project tests scripts/seed_nodes.py [base_url]

Asks for the name and password of a user.
Safe to re-run: nodes that already exist (same name under the same parent) are skipped.
"""

import sys
from getpass import getpass

import httpx

BASE_URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8000"
VIEWS = ["Mission Overview", "Flight Operations", "Telemetry", "Systems Health", "Orbital Tracking"]

# A folder maps each name inside it to a type, or to another folder.
TREES = {
    "Workspaces": {
        "Schematics": {
            **dict.fromkeys(["Operations", "Subsystems", "Power", "Communications", "GNC", "Propulsion"], "SCHEMATIC"),
            "Avionics": {
                "Flight Computer": "SCHEMATIC",
                "Power Distribution": "SCHEMATIC",
                "Sensors": {
                    "Star Tracker": "SCHEMATIC",
                    "IMU": "SCHEMATIC",
                    "Thermal": {"Radiator Loop": "SCHEMATIC", "Battery Heaters": "SCHEMATIC"},
                },
            },
            "Ground Segment": {"Antenna Array": "SCHEMATIC", "RF Chain": "SCHEMATIC"},
        },
        "Layouts": {
            **dict.fromkeys(VIEWS, "GRID"),
            "Launch": {"Countdown": "GRID", "Ascent": "GRID", "Abort Modes": {"Pad Abort": "GRID", "RTLS": "GRID"}},
            "On-Orbit": {"Docking": "GRID", "Payload Ops": "GRID"},
        },
        "Tables": {
            **dict.fromkeys(VIEWS, "TABLE"),
            "Diagnostics": {"Fault Log": "TABLE", "Command History": "TABLE"},
        },
        "Mission Alpha": {
            "Vehicle Diagram": "SCHEMATIC",
            "Live Dashboard": "GRID",
            "Limits Table": "TABLE",
            "Archive": {},
        },
        "Scratchpad": "GRID",
    },
    "Channels": {
        "Propulsion": {
            "lox_tank_pressure": "DATA",
            "ch4_tank_pressure": "DATA",
            "raptor_01_chamber_p": "DATA",
            "lox_main_valve_cmd": "COMMAND",
            "igniter_arm_cmd": "COMMAND",
            "mixture_ratio": "VIRTUAL",
        },
        "Power": {
            "bus_a_voltage": "DATA",
            "battery_01_soc": "DATA",
            "bus_a_enable_cmd": "COMMAND",
            "total_power_draw": "VIRTUAL",
        },
        "GNC": {
            "imu_01_gyro_xyz": "DATA",
            "altitude_agl": "DATA",
            "guidance_mode_cmd": "COMMAND",
            "apogee_estimate": "VIRTUAL",
        },
    },
}

client = httpx.Client(base_url=f"{BASE_URL}/api/v1", timeout=10)
# Like a browser. Without the header, the client would not send the cookie to an address without https.
client.post("/login", json={"name": input("Name: "), "password": getpass()}, headers={"Origin": BASE_URL}).raise_for_status()
nodes = client.get("/nodes").raise_for_status().json()
existing = {(n["parent_id"], n["name"]): n["id"] for n in nodes}
roots = {n["name"]: n["id"] for n in nodes if n["type"] == "ROOT"}


def ensure(name: str, type: str, parent_id: str) -> str:
    if (parent_id, name) in existing:
        return existing[(parent_id, name)]
    content = {}
    if type in ("DATA", "COMMAND", "VIRTUAL"):
        content["type"] = "bool" if type == "COMMAND" else "float"
    body = {"name": name, "type": type, "parent_id": parent_id, "content": content}
    node = client.post("/nodes", json=body).raise_for_status().json()
    existing[(parent_id, name)] = node["id"]
    print(f"created {type:<10} {name}")
    return node["id"]


def seed(folder: dict, parent_id: str) -> None:
    for name, item in folder.items():
        if isinstance(item, dict):
            seed(item, ensure(name, "GROUP", parent_id))
        else:
            ensure(name, item, parent_id)


for tree_name, folder in TREES.items():
    seed(folder, roots[tree_name])
