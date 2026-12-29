from __future__ import annotations

import math
import unittest

from showcase.__main__ import EVENTS
from showcase.model import SIGNALS, SWITCHES, Showcase
from showcase.switches import SwitchBank


class TestShowcase(unittest.TestCase):
    def test_every_manifest_signal_is_produced_with_matching_type(self) -> None:
        sim = Showcase()
        readings = sim.read(0.0, 0.5)
        for name, meta in SIGNALS.items():
            self.assertIn(name, readings, f"missing signal {name}")
            value = readings[name]
            if meta["type"] == "bool":
                self.assertIsInstance(value, bool, name)
            else:
                self.assertIsInstance(value, (int, float), name)
                self.assertFalse(isinstance(value, bool), name)
                self.assertTrue(math.isfinite(float(value)), name)
        for event in EVENTS:
            self.assertIn(event, readings)
            self.assertIsInstance(readings[event], bool)

    def test_full_cycle_produces_transients_within_bounds(self) -> None:
        sim = Showcase()
        max_bp_thrust = 0.0
        max_jet_thrust = 0.0
        max_dyno_boost = 0.0
        for step in range(1, 200):
            r = sim.read(step * 0.5, 0.5)
            max_bp_thrust = max(max_bp_thrust, float(r["bp_thrust"]))
            max_jet_thrust = max(max_jet_thrust, float(r["jet_thrust_n"]))
            max_dyno_boost = max(max_dyno_boost, float(r["dyno_boost_p"]))
            self.assertGreaterEqual(float(r["cryo_fuel_fill"]), 0.0)
            self.assertLessEqual(float(r["cryo_fuel_fill"]), 100.0)
        self.assertGreater(max_bp_thrust, 4.0)
        self.assertGreater(max_jet_thrust, 180.0)
        self.assertGreater(max_dyno_boost, 2.0)

    def test_operator_commands_override_auto_schedule(self) -> None:
        sim = Showcase()
        for sw in SWITCHES:
            self.assertIn(sw, sim.switches)
        sim.read(16.0, 0.5)
        sim.set_switch("bp_abort", True)
        after = sim.read(16.5, 0.5)
        self.assertFalse(after["bp_f_main_state"])
        self.assertFalse(after["bp_o_main_state"])
        self.assertTrue(after["bp_f_vent_state"])
        self.assertEqual(after["bp_thrust"], 0.0)

    def test_switch_bank_overrides_interlocks_and_ignores_unknown_names(self) -> None:
        bank = SwitchBank(["main", "vent", "abort"], {"abort": {"main": False, "vent": True}})
        self.assertTrue(bank.read("main", True))
        bank.set("unknown", True)
        self.assertNotIn("unknown", bank.values)
        bank.set("abort", True)
        self.assertFalse(bank.read("main", True))
        self.assertTrue(bank.read("vent", False))
        self.assertEqual(bank.states(), {"main_state": False, "vent_state": True, "abort_state": True})


if __name__ == "__main__":
    unittest.main()
