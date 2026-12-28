"""10 Hz realistic test-stand DAQ simulator for Propulsion Stand and Static Fire Telemetry."""

from __future__ import annotations

import logging
import math
import os
import random
import threading
import time
from functools import partial

from device import Device

DEVICE_ID = int(os.getenv("DEVICE_ID", "2295639744"))
INGEST_URL = os.getenv("PRAXIS_INGEST_URL", "ws://localhost:8000/api/v1/ws/ingest")
SAMPLE_INTERVAL_S = 0.1  # 10 Hz for realistic high-frequency sensor texture

UNITS: dict[str, str] = {
    "sf_pt101_n2_a": "bar",
    "sf_pt102_n2_b": "bar",
    "sf_pt103_reg_out": "bar",
    "sf_pt104_purge": "bar",
    "sf_tt101_n2": "°C",
    "sf_pt201_ch4_a": "bar",
    "sf_pt202_ch4_b": "bar",
    "sf_pt203_dome_ref": "bar",
    "sf_pt204_ch4_venturi": "bar",
    "sf_tt201_ch4": "°C",
    "sf_tt202_ch4_venturi": "°C",
    "sf_pt301_lox_a": "bar",
    "sf_pt302_lox_b": "bar",
    "sf_pt303_vent_bp": "bar",
    "sf_pt304_lox_venturi": "bar",
    "sf_tt301_lox_in": "°C",
    "sf_tt302_lox_venturi": "°C",
    "sf_tt303_lox": "°C",
    "sf_tt304_ln2": "°C",
    "sf_pt401_ch4_man": "bar",
    "sf_pt402_lox_man": "bar",
    "sf_pt403_inj_dp": "bar",
    "sf_pt410_feed_hf": "g",
    "sf_pt501_ch_a": "bar",
    "sf_pt502_ch_b": "bar",
    "sf_pt503_acoustic": "bar",
    "sf_tt501_throat_a": "°C",
    "sf_tt502_throat_b": "°C",
    "sf_tt503_wall": "°C",
    "sf_tt504_inj": "°C",
    "sf_acc01_axial": "g",
    "sf_acc02_radial": "g",
    "sf_ch4_level": "%",
    "sf_lox_level": "%",
    "sf_n2_level": "%",
}

SWITCHES: list[str] = [
    "sf_v_n2_main",
    "sf_v_ch4_press",
    "sf_v_lox_press",
    "sf_v_ch4_vent",
    "sf_v_lox_vent",
    "sf_v_ch4_dump",
    "sf_v_lox_dump",
    "sf_v_ch4_main",
    "sf_v_lox_main",
    "sf_v_ch4_purge",
    "sf_v_lox_purge",
    "sf_v_purge_auto",
]


class FlagshipDAQ:
    """Produces authentic, varied 10 Hz rocket test-stand telemetry across a 95s run."""

    def __init__(self, seed: int = 42) -> None:
        self.rng = random.Random(seed)
        self.switches: dict[str, bool] = {s: False for s in SWITCHES}
        self._overrides: dict[str, bool] = {}

    def set_switch(self, name: str, value: bool) -> None:
        if name in self.switches:
            self._overrides[name] = value
            self.switches[name] = value

    def _sw(self, name: str, default: bool) -> bool:
        val = self._overrides.get(name, default)
        self.switches[name] = val
        return val

    def _gauss(self, sigma: float) -> float:
        return self.rng.gauss(0.0, sigma)

    def read(self, t: float) -> dict[str, float | bool]:
        # Continuous 360-second monotonic countdown so a 1-minute chart never hits a wraparound jump.
        p = t % 360.0
        u = min(1.0, p / 180.0)  # smooth 3-minute monotonic progression (0..1)

        # Valve states during live pressurization & hot-fire sequence
        n2_main = self._sw("sf_v_n2_main", True)
        ch4_press = self._sw("sf_v_ch4_press", (p % 19.0) < 3.5)
        lox_press = self._sw("sf_v_lox_press", True)
        ch4_vent = self._sw("sf_v_ch4_vent", False)
        lox_vent = self._sw("sf_v_lox_vent", False)
        ch4_dump = self._sw("sf_v_ch4_dump", False)
        lox_dump = self._sw("sf_v_lox_dump", False)
        ch4_main = self._sw("sf_v_ch4_main", (p % 72.0) >= 24.0 and (p % 72.0) < 62.0)
        lox_main = self._sw("sf_v_lox_main", (p % 72.0) >= 23.4 and (p % 72.0) < 62.0)
        ch4_purge = self._sw("sf_v_ch4_purge", not ch4_main)
        lox_purge = self._sw("sf_v_lox_purge", not lox_main)
        purge_auto = self._sw("sf_v_purge_auto", True)

        # 1. N2 Pressurant Supply: steady rails with gentle realistic linear drawdown
        n2_a = 186.4 - 9.2 * u + self._gauss(0.06)
        n2_b = n2_a - 0.72 + self._gauss(0.05)
        reg_out = (36.2 - (0.65 if ch4_main else 0.0) + self._gauss(0.05)) if n2_main else 1.2
        purge_p = (14.6 - (1.4 if ch4_purge else 0.0) + self._gauss(0.04)) if n2_main else 1.1

        # 2. CH4 Ullage Regulation: crisp bang-bang sawtooth cycles + smooth reference ramp crossing them
        bb_phase = p % 19.0
        if bb_phase < 1.1:
            bb = 30.8 + 4.9 * (bb_phase / 1.1)
        else:
            bb = 30.8 + 4.9 * math.exp(-(bb_phase - 1.1) / 8.5)
        ch4_a = bb + self._gauss(0.07)
        ch4_b = bb - 0.18 + self._gauss(0.08)
        dome_ref = 31.4 + 3.4 * u + self._gauss(0.02)

        # 3. LOX Ullage Pressurization: monotonic ramp with realistic 10 Hz transducer noise band
        lox_ramp = 23.4 + 13.6 * (u**0.88)
        lox_a = lox_ramp + self._gauss(0.28)
        lox_b = lox_ramp - 1.15 + self._gauss(0.26)
        vent_bp = 1.6 + 1.8 * u + self._gauss(0.04)

        # 4. Main Valve & Manifold: crisp vertical valve-open step + exponential settling plateau
        mv_p = p % 72.0
        if mv_p < 24.0:
            ch4_man = 12.4 + 0.04 * mv_p + self._gauss(0.05)
        elif mv_p < 62.0:
            dt_open = mv_p - 24.0
            ch4_man = 28.6 + 4.4 * math.exp(-dt_open / 3.8) + self._gauss(0.09)
        else:
            dt_close = mv_p - 62.0
            ch4_man = 12.8 + 5.5 * math.exp(-dt_close / 1.1) * math.cos(dt_close * 9.0) + self._gauss(0.08)

        if mv_p < 23.4:
            lox_man = 11.8 + 0.035 * mv_p + self._gauss(0.05)
        elif mv_p < 62.0:
            dt_open = mv_p - 23.4
            lox_man = 27.9 + 3.9 * math.exp(-dt_open / 3.2) + self._gauss(0.10)
        else:
            dt_close = mv_p - 62.0
            lox_man = 12.1 + 4.8 * math.exp(-dt_close / 1.1) * math.cos(dt_close * 8.5) + self._gauss(0.08)

        inj_dp = (6.4 + 1.1 * math.exp(-max(0.0, mv_p - 24.0) / 4.0) + self._gauss(0.08)) if ch4_main else (0.55 + self._gauss(0.03))

        # 5. Cryo Chilldown & Subcool: slow monotonic thermal decay with thick 10 Hz boiling noise envelope
        tt_lox_in = -162.5 - 21.5 * (1.0 - math.exp(-u * 2.4)) + self._gauss(1.15)
        tt_lox_venturi = -167.0 - 15.8 * (1.0 - math.exp(-u * 2.1)) + self._gauss(0.75)
        tt_lox_tank = -182.9 + 0.22 * math.sin(p * 0.06) + self._gauss(0.12)
        tt_ln2 = -195.8 + self._gauss(0.08)

        # 6. Propellant Levels: clean monotonic linear ramps (no wraparound jump)
        ch4_lvl = max(35.0, min(86.0, 52.0 + 30.0 * u))
        lox_lvl = max(35.0, min(84.0, 48.0 + 30.0 * u))
        n2_lvl = max(55.0, 89.0 - 16.0 * u)

        # 7. Chamber & Nozzle Thermal: stratified parallel traces rising cleanly
        th_rise = 92.0 * u
        tt_throat_a = 304.0 + th_rise + self._gauss(0.45)
        tt_throat_b = 288.0 + th_rise * 0.96 + self._gauss(0.45)
        tt_wall = 192.0 + th_rise * 0.62 + self._gauss(0.35)
        tt_inj = 118.0 + th_rise * 0.40 + self._gauss(0.28)

        # 8. Chamber Roughness (HF): dense 10 Hz broadband dynamic trace + occasional resonant bursts
        burst = 2.6 * math.exp(-((p % 23.0 - 11.5) ** 2) / 0.45)
        common_hf = self._gauss(0.55)
        ch_a = 24.8 + common_hf + self._gauss(0.45) + burst
        ch_b = 24.1 + common_hf * 0.85 + self._gauss(0.42) + burst * 0.88
        acoustic = 22.6 + common_hf * 0.65 + self._gauss(0.52) + burst * 0.6

        # 9. Feedline Dynamics & Accel: dense 10 Hz multi-axis vibration + sharp dips/peaks
        dip = -0.78 * math.exp(-((p % 17.0 - 8.0) ** 2) / 0.22)
        spike = 0.65 * math.exp(-((p % 29.0 - 19.0) ** 2) / 0.18)
        acc_ax = 1.44 + self._gauss(0.22) + dip + spike
        acc_rad = 1.12 + self._gauss(0.18) + dip * 0.7 - spike * 0.4
        feed_hf = 1.78 + self._gauss(0.16) + spike * 0.85

        return {
            # Switches
            "sf_v_n2_main_state": n2_main,
            "sf_v_ch4_press_state": ch4_press,
            "sf_v_lox_press_state": lox_press,
            "sf_v_ch4_vent_state": ch4_vent,
            "sf_v_lox_vent_state": lox_vent,
            "sf_v_ch4_dump_state": ch4_dump,
            "sf_v_lox_dump_state": lox_dump,
            "sf_v_ch4_main_state": ch4_main,
            "sf_v_lox_main_state": lox_main,
            "sf_v_ch4_purge_state": ch4_purge,
            "sf_v_lox_purge_state": lox_purge,
            "sf_v_purge_auto_state": purge_auto,
            # Telemetry
            "sf_pt101_n2_a": round(n2_a, 2),
            "sf_pt102_n2_b": round(n2_b, 2),
            "sf_pt103_reg_out": round(reg_out, 2),
            "sf_pt104_purge": round(purge_p, 2),
            "sf_tt101_n2": round(17.8 - 2.4 * u + self._gauss(0.05), 1),
            "sf_pt201_ch4_a": round(ch4_a, 2),
            "sf_pt202_ch4_b": round(ch4_b, 2),
            "sf_pt203_dome_ref": round(dome_ref, 2),
            "sf_pt204_ch4_venturi": round(ch4_man + 1.15 + self._gauss(0.06), 2),
            "sf_tt201_ch4": round(-161.4 + self._gauss(0.12), 1),
            "sf_tt202_ch4_venturi": round(-159.2 + self._gauss(0.22), 1),
            "sf_pt301_lox_a": round(lox_a, 2),
            "sf_pt302_lox_b": round(lox_b, 2),
            "sf_pt303_vent_bp": round(vent_bp, 2),
            "sf_pt304_lox_venturi": round(lox_man + 1.05 + self._gauss(0.07), 2),
            "sf_tt301_lox_in": round(tt_lox_in, 1),
            "sf_tt302_lox_venturi": round(tt_lox_venturi, 1),
            "sf_tt303_lox": round(tt_lox_tank, 1),
            "sf_tt304_ln2": round(tt_ln2, 1),
            "sf_pt401_ch4_man": round(ch4_man, 2),
            "sf_pt402_lox_man": round(lox_man, 2),
            "sf_pt403_inj_dp": round(inj_dp, 2),
            "sf_pt410_feed_hf": round(feed_hf, 3),
            "sf_pt501_ch_a": round(ch_a, 2),
            "sf_pt502_ch_b": round(ch_b, 2),
            "sf_pt503_acoustic": round(acoustic, 2),
            "sf_tt501_throat_a": round(tt_throat_a, 1),
            "sf_tt502_throat_b": round(tt_throat_b, 1),
            "sf_tt503_wall": round(tt_wall, 1),
            "sf_tt504_inj": round(tt_inj, 1),
            "sf_acc01_axial": round(acc_ax, 3),
            "sf_acc02_radial": round(acc_rad, 3),
            "sf_ch4_level": round(ch4_lvl, 1),
            "sf_lox_level": round(lox_lvl, 1),
            "sf_n2_level": round(n2_lvl, 1),
        }


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    daq = FlagshipDAQ()
    lock = threading.Lock()
    device = Device(DEVICE_ID, url=INGEST_URL)

    def handle_cmd(name: str, value: bool) -> None:
        with lock:
            daq.set_switch(name, value)

    initial = daq.read(0.0)
    for name, value in initial.items():
        device.create_channel(name, unit=UNITS.get(name, ""), type=type(value))
    for sw in SWITCHES:
        device.register_command(f"{sw}_cmd", type=bool, handler=partial(handle_cmd, sw))

    start = time.monotonic()
    while True:
        now = time.monotonic()
        with lock:
            readings = daq.read(now - start)
        device.push(readings)
        time.sleep(SAMPLE_INTERVAL_S)


if __name__ == "__main__":
    main()
