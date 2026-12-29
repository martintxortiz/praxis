from __future__ import annotations

import math

from .switches import SwitchBank

UNITS: dict[str, str] = {
    "bp_n2_bottle_pct": "%",
    "bp_n2_bottle_p": "bar",
    "bp_n2_bottle_t": "°C",
    "bp_fuel_fill": "%",
    "bp_fuel_tank_p": "bar",
    "bp_fuel_tank_t": "°C",
    "bp_lox_fill": "%",
    "bp_lox_tank_p": "bar",
    "bp_lox_tank_t": "°C",
    "bp_n2_reg_p": "bar",
    "bp_purge_p": "bar",
    "bp_fuel_fill_p": "bar",
    "bp_lox_fill_p": "bar",
    "bp_fuel_man_p": "bar",
    "bp_lox_man_p": "bar",
    "bp_lox_chill_t": "°C",
    "bp_chamber_p": "bar",
    "bp_thrust": "kN",
    "bp_nozzle_t": "°C",
    "bp_injector_t": "°C",
    "bp_lox_flow": "kg/s",
    "bp_fuel_flow": "kg/s",
    "bp_torch_p": "bar",
    "jet_fuel_fill": "%",
    "jet_fuel_tank_p": "bar",
    "jet_fuel_tank_t": "°C",
    "jet_rpm_k": "kRPM",
    "jet_egt": "°C",
    "jet_comp_p3": "bar",
    "jet_oil_fill": "%",
    "jet_oil_sump_t": "°C",
    "jet_pump_out_p": "bar",
    "jet_fuel_rail_p": "bar",
    "jet_oil_supply_p": "bar",
    "jet_front_brg_t": "°C",
    "jet_thrust_n": "N",
    "jet_fuel_diff_p": "bar",
    "jet_liner_t": "°C",
    "jet_rear_brg_t": "°C",
    "jet_oil_cooler_t": "°C",
    "jet_air_flow": "g/s",
    "jet_fuel_flow": "g/s",
    "dyno_fuel_fill": "%",
    "dyno_fuel_t": "°C",
    "dyno_rpm": "rpm",
    "dyno_torque": "Nm",
    "dyno_power_kw": "kW",
    "dyno_cool_level": "%",
    "dyno_cool_p": "bar",
    "dyno_cool_in_t": "°C",
    "dyno_fuel_rail_p": "bar",
    "dyno_boost_p": "bar",
    "dyno_iat_t": "°C",
    "dyno_cool_out_t": "°C",
    "dyno_exhaust_t": "°C",
    "dyno_oil_p": "bar",
    "dyno_oil_t": "°C",
    "dyno_rad_out_t": "°C",
    "dyno_back_p": "bar",
    "dyno_fuel_flow": "g/s",
    "dyno_cool_flow": "L/m",
    "cryo_ln2_fill": "%",
    "cryo_ln2_p": "bar",
    "cryo_ln2_t": "°C",
    "cryo_fuel_fill": "%",
    "cryo_fuel_p": "bar",
    "cryo_fuel_t": "°C",
    "cryo_lox_fill": "%",
    "cryo_lox_p": "bar",
    "cryo_lox_t": "°C",
    "cryo_pump_out_p": "bar",
    "cryo_subcool_t": "°C",
    "cryo_fuel_flow": "kg/s",
    "cryo_lox_flow": "kg/s",
    "cryo_recovery_p": "bar",
    "cryo_lox_line_t": "°C",
    "cryo_boiloff_t": "°C",
}

SWITCHES: tuple[str, ...] = (
    "bp_abort",
    "bp_auto_purge",
    "bp_f_fill",
    "bp_f_main",
    "bp_f_press",
    "bp_f_purge",
    "bp_f_vent",
    "bp_igniter",
    "bp_n2_main",
    "bp_o_bleed",
    "bp_o_fill",
    "bp_o_main",
    "bp_o_press",
    "bp_o_purge",
    "bp_o_vent",
    "bp_torch_v",
    "cryo_fuel_drain",
    "cryo_fuel_fill",
    "cryo_fuel_vent",
    "cryo_ln2_boil",
    "cryo_ln2_cool",
    "cryo_ln2_feed",
    "cryo_lox_drain",
    "cryo_lox_fill",
    "cryo_lox_vent",
    "cryo_main_iso",
    "cryo_pump_run",
    "cryo_vent_all",
    "dyno_boost_hi",
    "dyno_bypass",
    "dyno_f_lift",
    "dyno_f_ret",
    "dyno_kill_fuel",
    "dyno_rad_fan",
    "dyno_thermo",
    "dyno_throttle",
    "jet_auto_idle",
    "jet_cutoff",
    "jet_f_main",
    "jet_f_shutoff",
    "jet_f_start",
    "jet_f_vent",
    "jet_glow",
    "jet_oil_v",
)

SIGNALS: dict[str, dict[str, str]] = {
    **{name: {"unit": unit, "type": "float"} for name, unit in UNITS.items()},
    **{f"{name}_state": {"unit": "", "type": "bool"} for name in SWITCHES},
}

INTERLOCKS: dict[str, dict[str, bool]] = {
    "bp_abort": {
        "bp_f_main": False,
        "bp_o_main": False,
        "bp_torch_v": False,
        "bp_igniter": False,
        "bp_f_press": False,
        "bp_o_press": False,
        "bp_f_purge": True,
        "bp_o_purge": True,
        "bp_f_vent": True,
        "bp_o_vent": True,
    },
    "jet_cutoff": {
        "jet_f_shutoff": False,
        "jet_f_main": False,
        "jet_f_start": False,
        "jet_glow": False,
    },
    "dyno_kill_fuel": {"dyno_f_lift": False, "dyno_throttle": False},
    "cryo_vent_all": {
        "cryo_pump_run": False,
        "cryo_main_iso": False,
        "cryo_fuel_fill": False,
        "cryo_lox_fill": False,
        "cryo_fuel_vent": True,
        "cryo_lox_vent": True,
    },
}

# Each dyno phase is (end_time, on_throttle, start_time, span_or_fixed_fraction).
DYNO_SCHEDULE: tuple[tuple[float, bool, float, float], ...] = (
    (7.0, True, 0.0, 7.0),
    (8.5, False, 0.0, 0.25),
    (17.0, True, 8.5, 8.5),
    (18.5, False, 0.0, 0.30),
    (29.0, True, 18.5, 10.5),
    (30.5, False, 0.0, 0.35),
    (41.0, True, 30.5, 10.5),
)


def _clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, value))


def _approach(current: float, target: float, dt: float, rate: float) -> float:
    return current + (target - current) * min(1.0, dt * rate)


def _chatter(t: float, amp: float, seed: float = 0.0) -> float:
    return amp * (
        0.50 * math.sin(t * 7.3 + seed)
        + 0.30 * math.cos(t * 13.7 + seed * 1.9)
        + 0.20 * math.sin(t * 23.1 + seed * 3.1)
    )


def _dyno_phase(p: float) -> tuple[bool, float]:
    for end_p, on_throttle, start_p, span_or_frac in DYNO_SCHEDULE:
        if p < end_p:
            return on_throttle, (p - start_p) / span_or_frac if on_throttle else span_or_frac
    return False, 0.10


class Showcase:
    def __init__(self) -> None:
        self._switches = SwitchBank(SWITCHES, INTERLOCKS)
        self.switches: dict[str, bool] = self._switches.values

        self.bp_fuel_fill: float = 80.0
        self.bp_lox_fill: float = 78.0
        self.bp_n2_pct: float = 86.0
        self.bp_fuel_p: float = 16.0
        self.bp_lox_p: float = 16.0
        self.bp_chamber_p: float = 1.0
        self.bp_nozzle_t: float = 95.0
        self.bp_injector_t: float = 42.0
        self.bp_chill_t: float = -152.0

        self.jet_fuel_fill: float = 82.0
        self.jet_rpm_k: float = 42.0
        self.jet_egt: float = 510.0
        self.jet_liner_t: float = 340.0
        self.jet_rear_brg_t: float = 92.0
        self.jet_front_brg_t: float = 64.0
        self.jet_oil_cooler_t: float = 52.0

        self.dyno_fuel_fill: float = 76.0
        self.dyno_cool_out_t: float = 84.0
        self.dyno_cool_in_t: float = 74.0
        self.dyno_rad_out_t: float = 66.0
        self.dyno_oil_t: float = 98.0
        self.dyno_iat_t: float = 36.0
        self.dyno_exh_t: float = 540.0

        self.cryo_fuel_fill: float = 46.0
        self.cryo_lox_fill: float = 44.0
        self.cryo_ln2_fill: float = 82.0
        self.cryo_fuel_p: float = 2.6
        self.cryo_lox_p: float = 2.9
        self.cryo_subcool_t: float = -176.0
        self.cryo_lox_line_t: float = -169.0
        self.cryo_boiloff_t: float = -132.0

    def set_switch(self, name: str, value: bool) -> None:
        self._switches.set(name, value)

    def read(self, t: float, dt: float) -> dict[str, float | bool]:
        dt = _clamp(dt, 0.0, 2.0)
        out: dict[str, float | bool] = {}
        self._step_biprop(t, dt, out)
        self._step_turbine(t, dt, out)
        self._step_dyno(t, dt, out)
        self._step_cryo(t, dt, out)
        out.update(self._switches.states())
        return out

    def _step_biprop(self, t: float, dt: float, out: dict[str, float | bool]) -> None:
        p = t % 52.0
        press = p < 29.0
        torch_on = 9.5 <= p < 14.5
        burning = 12.5 <= p < 29.0
        purging = 29.0 <= p < 39.0
        venting = 39.0 <= p < 44.0
        refilling = p >= 44.0
        bleeding = p < 10.5
        sw = self._switches.read

        n2_main = sw("bp_n2_main", p < 39.0)
        f_press = sw("bp_f_press", press)
        o_press = sw("bp_o_press", press)
        f_fill = sw("bp_f_fill", refilling)
        o_fill = sw("bp_o_fill", refilling)
        f_vent = sw("bp_f_vent", venting)
        o_vent = sw("bp_o_vent", venting)
        f_main = sw("bp_f_main", burning)
        o_main = sw("bp_o_main", burning)
        o_bleed = sw("bp_o_bleed", bleeding)
        f_purge = sw("bp_f_purge", purging)
        o_purge = sw("bp_o_purge", purging)
        torch_v = sw("bp_torch_v", torch_on)
        igniter = sw("bp_igniter", 9.0 <= p < 29.0)
        sw("bp_auto_purge", True)
        abort = sw("bp_abort", False)

        throttle = 0.74 if (19.0 <= p < 24.0) else 1.0
        reg_set = (35.5 if throttle > 0.9 else 28.5) if n2_main else 1.1
        reg_p = reg_set + _chatter(t, 0.35, 0.2)

        f_t_target = 1.1 if f_vent else (reg_p - 1.3 if (n2_main and f_press) else self.bp_fuel_p * 0.99)
        o_t_target = 1.1 if o_vent else (reg_p - 1.7 if (n2_main and o_press) else self.bp_lox_p * 0.99)
        self.bp_fuel_p = _approach(self.bp_fuel_p, f_t_target, dt, 0.65)
        self.bp_lox_p = _approach(self.bp_lox_p, o_t_target, dt, 0.65)

        if f_main and self.bp_fuel_fill > 16.0:
            self.bp_fuel_fill = _clamp(self.bp_fuel_fill - 1.9 * throttle * dt, 16.0, 90.0)
        elif f_fill:
            self.bp_fuel_fill = _clamp(self.bp_fuel_fill + 4.2 * dt, 16.0, 84.0)

        if o_main and self.bp_lox_fill > 16.0:
            self.bp_lox_fill = _clamp(self.bp_lox_fill - 2.1 * throttle * dt, 16.0, 90.0)
        elif o_fill:
            self.bp_lox_fill = _clamp(self.bp_lox_fill + 4.5 * dt, 16.0, 82.0)

        if n2_main and (f_press or o_press or f_purge or o_purge):
            self.bp_n2_pct = _clamp(self.bp_n2_pct - 0.32 * dt, 42.0, 90.0)
        elif refilling:
            self.bp_n2_pct = _clamp(self.bp_n2_pct + 1.4 * dt, 42.0, 88.0)

        hot = f_main and o_main and igniter and not abort and self.bp_fuel_fill > 16.0 and self.bp_lox_fill > 16.0
        ign_spike = 5.2 * math.exp(-((p - 12.8) ** 2) / 0.25) if (12.3 <= p < 14.2 and hot) else 0.0
        torch_p = (13.8 * (1.0 + 0.18 * math.exp(-((p - 10.0) ** 2) / 0.2)) + _chatter(t, 0.4, 1.1)) if (torch_v and igniter) else 1.0

        ch_target = (0.76 * min(self.bp_fuel_p, self.bp_lox_p) * throttle + ign_spike) if hot else (3.6 if (f_purge or o_purge) else (2.4 if torch_v else 1.0))
        self.bp_chamber_p = _approach(self.bp_chamber_p, ch_target, dt, 2.4)
        chamber_p = max(1.0, self.bp_chamber_p + (_chatter(t, 0.75, 0.9) if hot else 0.0))

        hammer = 7.4 * math.exp(-(p - 29.0) * 1.9) * math.cos((p - 29.0) * 11.0) if (29.0 <= p < 31.5) else 0.0
        f_man_p = (self.bp_fuel_p * (0.87 if throttle > 0.9 else 0.79) if f_main else (11.5 if f_purge else 1.1)) + max(-0.8, hammer) + _chatter(t, 0.28, 0.4)
        o_man_p = (self.bp_lox_p * (0.84 if throttle > 0.9 else 0.76) if o_main else (10.8 if o_purge else 1.1)) + max(-0.8, hammer * 1.15) + _chatter(t, 0.32, 1.7)

        f_flow = (0.72 * throttle + _chatter(t, 0.025, 0.5)) if hot else 0.0
        o_flow = (1.18 * throttle + _chatter(t, 0.035, 1.3)) if hot else (0.14 if o_bleed else 0.0)
        thrust = max(0.0, (chamber_p - 1.0) * 0.195 + (_chatter(t, 0.09, 2.2) if hot else 0.0)) if hot else 0.0

        chill_target = -181.5 if (o_bleed or o_main) else -138.0
        self.bp_chill_t = _approach(self.bp_chill_t, chill_target, dt, 0.35)
        noz_target = 680.0 * throttle if hot else (115.0 if purging else 65.0)
        inj_target = 265.0 if hot else (305.0 if (29.0 <= p < 34.0) else 48.0)
        self.bp_nozzle_t = _approach(self.bp_nozzle_t, noz_target, dt, 0.28 if hot else 0.11)
        self.bp_injector_t = _approach(self.bp_injector_t, inj_target, dt, 0.24 if hot else 0.16)

        out.update(
            {
                "bp_n2_bottle_pct": round(self.bp_n2_pct, 1),
                "bp_n2_bottle_p": round(24.0 + self.bp_n2_pct * 1.9, 1),
                "bp_n2_bottle_t": round(18.5 - (88.0 - self.bp_n2_pct) * 0.15 + _chatter(t, 0.12), 1),
                "bp_n2_reg_p": round(max(1.0, reg_p), 1),
                "bp_purge_p": round(max(1.0, (reg_p * 0.94 if n2_main else 1.1) + _chatter(t, 0.18, 0.6)), 1),
                "bp_fuel_fill_p": round(8.2 if f_fill else 1.2, 1),
                "bp_lox_fill_p": round(7.4 if o_fill else 1.2, 1),
                "bp_fuel_tank_p": round(max(1.0, self.bp_fuel_p + _chatter(t, 0.16, 0.3)), 1),
                "bp_fuel_tank_t": round(19.8 + _chatter(t, 0.15, 0.1), 1),
                "bp_fuel_fill": round(self.bp_fuel_fill, 1),
                "bp_lox_tank_p": round(max(1.0, self.bp_lox_p + _chatter(t, 0.18, 1.4)), 1),
                "bp_lox_tank_t": round(-182.8 + _chatter(t, 0.25, 0.8), 1),
                "bp_lox_fill": round(self.bp_lox_fill, 1),
                "bp_fuel_man_p": round(max(1.0, f_man_p), 1),
                "bp_lox_man_p": round(max(1.0, o_man_p), 1),
                "bp_lox_chill_t": round(self.bp_chill_t + _chatter(t, 1.4 if bleeding else 0.4, 2.1), 1),
                "bp_chamber_p": round(chamber_p, 1),
                "bp_thrust": round(thrust, 2),
                "bp_fuel_flow": round(max(0.0, f_flow), 2),
                "bp_lox_flow": round(max(0.0, o_flow), 2),
                "bp_torch_p": round(max(1.0, torch_p), 1),
                "bp_nozzle_t": round(self.bp_nozzle_t + _chatter(t, 3.0 if hot else 0.6), 0),
                "bp_injector_t": round(self.bp_injector_t + _chatter(t, 1.8 if hot else 0.4, 0.7), 0),
                "bp_nozzle_warn_event": self.bp_nozzle_t > 640.0,
            }
        )

    def _step_turbine(self, t: float, dt: float, out: dict[str, float | bool]) -> None:
        p = t % 48.0
        starting = p < 7.0
        running = p >= 4.0
        sw = self._switches.read

        sw("jet_glow", starting)
        sw("jet_auto_idle", True)
        cutoff = sw("jet_cutoff", False)
        sw("jet_f_vent", False)
        f_shutoff = sw("jet_f_shutoff", not cutoff)
        f_start = sw("jet_f_start", starting and not cutoff)
        f_main = sw("jet_f_main", running and not cutoff)
        oil_v = sw("jet_oil_v", True)

        if cutoff or not f_shutoff:
            rpm_target = 0.0
        elif p < 7.0:
            rpm_target = 36.0
        elif p < 14.0:
            rpm_target = 46.0
        elif p < 24.0:
            rpm_target = 98.0
        elif p < 35.0:
            rpm_target = 124.0
        else:
            rpm_target = 44.0

        self.jet_rpm_k = _approach(self.jet_rpm_k, rpm_target, dt, 0.45)
        rpm_k = max(0.0, self.jet_rpm_k + _chatter(t, 0.55, 0.5))
        frac = rpm_k / 124.0

        start_hump = 215.0 * math.exp(-((p - 4.2) ** 2) / 1.8) if (p < 8.5 and not cutoff) else 0.0
        egt_target = (340.0 + 420.0 * (frac**1.35) + start_hump) if (f_main or f_start) else 85.0
        self.jet_egt = _approach(self.jet_egt, egt_target, dt, 0.55)
        self.jet_liner_t = _approach(self.jet_liner_t, self.jet_egt * 0.66, dt, 0.22)
        self.jet_rear_brg_t = _approach(self.jet_rear_brg_t, 78.0 + 82.0 * frac, dt, 0.18)
        self.jet_front_brg_t = _approach(self.jet_front_brg_t, 54.0 + 48.0 * frac, dt, 0.16)
        self.jet_oil_cooler_t = _approach(self.jet_oil_cooler_t, 46.0 + 28.0 * frac, dt, 0.15)

        comp_p3 = 1.0 + 3.25 * (frac**2.1) + _chatter(t, 0.05, 0.8)
        fuel_rail_p = (1.4 + 4.8 * (frac**1.7) + _chatter(t, 0.08, 1.2)) if f_main else 1.0
        pump_out_p = (fuel_rail_p + 1.35 + _chatter(t, 0.06, 0.3)) if f_shutoff else 1.0
        oil_p = (1.5 + 3.1 * frac + _chatter(t, 0.07, 1.9)) if oil_v else 0.4
        fuel_flow = (1.8 + 8.6 * (frac**2.0) + _chatter(t, 0.12)) if f_main else (0.9 if f_start else 0.0)
        air_flow = 85.0 + 365.0 * (frac**1.6) + _chatter(t, 3.0)
        thrust_n = max(0.0, 252.0 * (frac**2.4) + _chatter(t, 2.2, 2.4))

        self.jet_fuel_fill = _clamp(self.jet_fuel_fill - fuel_flow * 0.015 * dt, 48.0, 88.0)
        if p > 44.0:
            self.jet_fuel_fill = _clamp(self.jet_fuel_fill + 1.6 * dt, 48.0, 86.0)

        out.update(
            {
                "jet_fuel_fill": round(self.jet_fuel_fill, 1),
                "jet_fuel_tank_p": round(1.25 + _chatter(t, 0.03), 1),
                "jet_fuel_tank_t": round(21.4 + _chatter(t, 0.12), 1),
                "jet_oil_fill": 88.0,
                "jet_oil_sump_t": round(self.jet_oil_cooler_t + 14.0, 1),
                "jet_rpm_k": round(rpm_k, 1),
                "jet_egt": round(self.jet_egt + _chatter(t, 4.5, 0.4), 0),
                "jet_liner_t": round(self.jet_liner_t + _chatter(t, 2.5, 1.3), 0),
                "jet_rear_brg_t": round(self.jet_rear_brg_t + _chatter(t, 0.8, 0.7), 1),
                "jet_front_brg_t": round(self.jet_front_brg_t + _chatter(t, 0.6, 1.1), 1),
                "jet_oil_cooler_t": round(self.jet_oil_cooler_t + _chatter(t, 0.5, 2.0), 1),
                "jet_comp_p3": round(comp_p3, 2),
                "jet_fuel_rail_p": round(fuel_rail_p, 2),
                "jet_pump_out_p": round(pump_out_p, 2),
                "jet_oil_supply_p": round(oil_p, 2),
                "jet_fuel_diff_p": round(max(0.0, fuel_rail_p - comp_p3), 2),
                "jet_fuel_flow": round(fuel_flow, 1),
                "jet_air_flow": round(air_flow, 0),
                "jet_thrust_n": round(thrust_n, 1),
            }
        )

    def _step_dyno(self, t: float, dt: float, out: dict[str, float | bool]) -> None:
        p = t % 44.0
        sw = self._switches.read
        rad_fan = sw("dyno_rad_fan", True)
        boost_hi = sw("dyno_boost_hi", True)
        kill_fuel = sw("dyno_kill_fuel", False)
        f_lift = sw("dyno_f_lift", not kill_fuel)
        sw("dyno_f_ret", True)
        thermo = sw("dyno_thermo", self.dyno_cool_out_t > 80.0)
        sw("dyno_bypass", not thermo)

        on_throttle, gear_frac = (False, 0.0) if kill_fuel else _dyno_phase(p)
        throttle = sw("dyno_throttle", on_throttle)
        running = f_lift and not kill_fuel
        rpm = (3200.0 + 4900.0 * gear_frac + _chatter(t, 65.0, 0.3)) if (running and throttle) else (2400.0 if running else 0.0)
        boost_peak = 2.35 if boost_hi else 1.55
        boost_p = (0.65 + boost_peak * (gear_frac**0.65) + _chatter(t, 0.05, 1.1)) if (running and throttle) else (0.38 if running else 0.0)
        torque = (180.0 + 245.0 * math.sin(gear_frac * math.pi * 0.82 + 0.25) * (1.0 if boost_hi else 0.78) + _chatter(t, 4.5, 0.8)) if (running and throttle) else (22.0 if running else 0.0)
        power_kw = torque * rpm / 9549.0

        fuel_rail_p = (4.5 + boost_p + _chatter(t, 0.04, 0.2)) if f_lift else 0.2
        oil_p = (1.8 + (rpm / 8100.0) * 4.1 + _chatter(t, 0.06, 1.5)) if running else 0.0
        cool_p = (1.15 + (rpm / 8100.0) * 0.75 + _chatter(t, 0.03)) if running else 0.1
        back_p = (0.35 + boost_p * 0.92 + _chatter(t, 0.05, 2.2)) if (running and throttle) else 0.12
        fuel_flow = (14.0 + power_kw * 0.19 + _chatter(t, 0.4)) if (running and throttle) else (2.4 if running else 0.0)
        cool_flow = (18.0 + (rpm / 8100.0) * 58.0 + _chatter(t, 0.8)) if running else 0.0

        load = power_kw / 260.0
        self.dyno_cool_out_t = _approach(self.dyno_cool_out_t, 82.0 + 18.0 * load - (4.5 if rad_fan else 0.0), dt, 0.22)
        self.dyno_cool_in_t = _approach(self.dyno_cool_in_t, self.dyno_cool_out_t - (10.5 if rad_fan else 5.5), dt, 0.20)
        self.dyno_rad_out_t = _approach(self.dyno_rad_out_t, self.dyno_cool_in_t - 6.0, dt, 0.18)
        self.dyno_oil_t = _approach(self.dyno_oil_t, 92.0 + 26.0 * load, dt, 0.14)
        self.dyno_iat_t = _approach(self.dyno_iat_t, 29.0 + 24.0 * (boost_p / 2.4), dt, 0.35)
        self.dyno_exh_t = _approach(self.dyno_exh_t, 460.0 + 410.0 * load, dt, 0.42)

        self.dyno_fuel_fill = _clamp(self.dyno_fuel_fill - fuel_flow * 0.008 * dt, 52.0, 84.0)
        if p > 41.0:
            self.dyno_fuel_fill = _clamp(self.dyno_fuel_fill + 1.5 * dt, 52.0, 80.0)

        out.update(
            {
                "dyno_fuel_fill": round(self.dyno_fuel_fill, 1),
                "dyno_fuel_t": round(24.2 + _chatter(t, 0.15), 1),
                "dyno_rpm": round(rpm, 0),
                "dyno_torque": round(torque, 1),
                "dyno_power_kw": round(power_kw, 1),
                "dyno_cool_level": 91.0,
                "dyno_cool_p": round(cool_p, 2),
                "dyno_cool_in_t": round(self.dyno_cool_in_t + _chatter(t, 0.3), 1),
                "dyno_cool_out_t": round(self.dyno_cool_out_t + _chatter(t, 0.35, 0.6), 1),
                "dyno_rad_out_t": round(self.dyno_rad_out_t + _chatter(t, 0.25, 1.4), 1),
                "dyno_oil_t": round(self.dyno_oil_t + _chatter(t, 0.3, 2.0), 1),
                "dyno_iat_t": round(self.dyno_iat_t + _chatter(t, 0.4, 0.9), 1),
                "dyno_exhaust_t": round(self.dyno_exh_t + _chatter(t, 5.5, 0.5), 0),
                "dyno_fuel_rail_p": round(fuel_rail_p, 2),
                "dyno_oil_p": round(oil_p, 2),
                "dyno_boost_p": round(boost_p, 2),
                "dyno_back_p": round(back_p, 2),
                "dyno_fuel_flow": round(fuel_flow, 1),
                "dyno_cool_flow": round(cool_flow, 1),
            }
        )

    def _step_cryo(self, t: float, dt: float, out: dict[str, float | bool]) -> None:
        p = t % 50.0
        ln2_active = p < 34.0
        fast_fill = 8.0 <= p < 26.0
        topping = 26.0 <= p < 31.0
        draining = p >= 33.0
        sw = self._switches.read

        pump = sw("cryo_pump_run", fast_fill or topping)
        ln2_cool = sw("cryo_ln2_cool", ln2_active)
        sw("cryo_vent_all", False)
        main_iso = sw("cryo_main_iso", fast_fill or topping)
        ln2_feed = sw("cryo_ln2_feed", ln2_cool)
        sw("cryo_ln2_boil", ln2_cool)
        f_fill = sw("cryo_fuel_fill", fast_fill or topping)
        o_fill = sw("cryo_lox_fill", fast_fill or topping)
        f_drain = sw("cryo_fuel_drain", draining)
        o_drain = sw("cryo_lox_drain", draining)
        f_vent = sw("cryo_fuel_vent", draining or topping)
        o_vent = sw("cryo_lox_vent", draining or topping)

        supply = pump and main_iso
        rate_scale = 0.45 if topping else 1.0
        f_flow = (0.72 * rate_scale + _chatter(t, 0.03, 0.4)) if (supply and f_fill and self.cryo_fuel_fill < 88.0) else 0.0
        o_flow = (0.94 * rate_scale + _chatter(t, 0.04, 1.3)) if (supply and o_fill and self.cryo_lox_fill < 86.0) else 0.0

        if f_flow > 0:
            self.cryo_fuel_fill = _clamp(self.cryo_fuel_fill + f_flow * 2.9 * dt, 24.0, 88.0)
        elif f_drain:
            self.cryo_fuel_fill = _clamp(self.cryo_fuel_fill - 2.6 * dt, 26.0, 88.0)

        if o_flow > 0:
            self.cryo_lox_fill = _clamp(self.cryo_lox_fill + o_flow * 2.3 * dt, 24.0, 86.0)
        elif o_drain:
            self.cryo_lox_fill = _clamp(self.cryo_lox_fill - 2.6 * dt, 26.0, 86.0)

        if ln2_feed:
            self.cryo_ln2_fill = _clamp(self.cryo_ln2_fill - 0.35 * dt, 58.0, 88.0)
        else:
            self.cryo_ln2_fill = _clamp(self.cryo_ln2_fill + 0.65 * dt, 58.0, 86.0)

        fp_t = 1.15 if f_vent else (5.4 if f_flow > 0 else 2.8)
        op_t = 1.20 if o_vent else (5.9 if o_flow > 0 else 3.2)
        self.cryo_fuel_p = _approach(self.cryo_fuel_p, fp_t, dt, 0.5)
        self.cryo_lox_p = _approach(self.cryo_lox_p, op_t, dt, 0.5)

        surge = 2.8 * math.exp(-((p - 8.5) ** 2) / 0.35) if supply else 0.0
        pump_p = (13.8 * (0.78 if topping else 1.0) + surge + _chatter(t, 0.25, 0.7)) if supply else 2.1
        ln2_p = (3.4 if ln2_feed else 2.6) + _chatter(t, 0.08, 1.8)
        rec_p = (3.8 if (f_drain or o_drain) else 1.05) + _chatter(t, 0.12, 2.5)

        sub_target = -189.4 if (ln2_feed and supply) else (-185.0 if ln2_feed else -168.0)
        line_target = sub_target + (3.2 if supply else 11.5)
        boil_target = -146.0 if (ln2_feed and supply) else -118.0
        self.cryo_subcool_t = _approach(self.cryo_subcool_t, sub_target, dt, 0.35)
        self.cryo_lox_line_t = _approach(self.cryo_lox_line_t, line_target, dt, 0.28)
        self.cryo_boiloff_t = _approach(self.cryo_boiloff_t, boil_target, dt, 0.25)

        out.update(
            {
                "cryo_ln2_fill": round(self.cryo_ln2_fill, 1),
                "cryo_ln2_p": round(ln2_p, 1),
                "cryo_ln2_t": round(-195.8 + _chatter(t, 0.18, 0.2), 1),
                "cryo_fuel_fill": round(self.cryo_fuel_fill, 1),
                "cryo_fuel_p": round(max(1.0, self.cryo_fuel_p + _chatter(t, 0.1)), 1),
                "cryo_fuel_t": round(18.4 + _chatter(t, 0.15), 1),
                "cryo_lox_fill": round(self.cryo_lox_fill, 1),
                "cryo_lox_p": round(max(1.0, self.cryo_lox_p + _chatter(t, 0.12, 0.6)), 1),
                "cryo_lox_t": round(-183.4 + _chatter(t, 0.25, 1.1), 1),
                "cryo_pump_out_p": round(pump_p, 1),
                "cryo_subcool_t": round(self.cryo_subcool_t + _chatter(t, 0.55, 0.9), 1),
                "cryo_lox_line_t": round(self.cryo_lox_line_t + _chatter(t, 0.85, 1.7), 1),
                "cryo_boiloff_t": round(self.cryo_boiloff_t + _chatter(t, 1.2, 2.3), 1),
                "cryo_fuel_flow": round(max(0.0, f_flow), 2),
                "cryo_lox_flow": round(max(0.0, o_flow), 2),
                "cryo_recovery_p": round(rec_p, 1),
            }
        )
