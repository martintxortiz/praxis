"""Tests for the static fire stand: the readings have to agree with the valves."""

import unittest

from showcase.stand import CUTOFF_S, CYCLE_S, IGNITION_S, StaticFireStand


class TestStand(unittest.TestCase):
    def run_until(self, stand: StaticFireStand, clock: float) -> dict[str, float | bool]:
        while stand.clock < clock:
            stand.step(0.1)
        return stand.read()

    def test_burn_has_the_expected_operating_point(self) -> None:
        stand = StaticFireStand(seed=1)
        ready = self.run_until(stand, IGNITION_S - 0.5)
        self.assertAlmostEqual(ready["stand_lox_pressure"], 35.0, delta=0.6)
        self.assertAlmostEqual(ready["stand_lox_level"], 85.0, delta=1.0)
        self.assertLess(ready["stand_thrust"], 0.05)

        firing = self.run_until(stand, IGNITION_S + 12.0)
        self.assertAlmostEqual(firing["stand_chamber_pressure"], 20.0, delta=2.0)
        self.assertAlmostEqual(firing["stand_thrust"], 1.9, delta=0.25)
        for fluid in ("lox", "fuel"):
            # Pressure has to fall all the way to the chamber.
            self.assertGreater(firing[f"stand_{fluid}_pressure"], firing[f"stand_{fluid}_injector_pressure"])
            self.assertGreater(firing[f"stand_{fluid}_injector_pressure"], firing["stand_chamber_pressure"])
            self.assertLess(firing[f"stand_{fluid}_level"], ready[f"stand_{fluid}_level"])

    def test_no_thrust_with_one_main_valve_closed(self) -> None:
        stand = StaticFireStand(seed=1)
        self.run_until(stand, IGNITION_S + 5.0)
        stand.command("fuel", "main", False)
        after = self.run_until(stand, IGNITION_S + 7.0)
        self.assertLess(after["stand_fuel_flow"], 0.01)
        self.assertLess(stand.thrust_n, 5.0)

    def test_whole_cycle_stays_within_limits_and_ends_safe(self) -> None:
        stand = StaticFireStand(seed=1)
        for _ in range(int(CYCLE_S * 10) - 5):
            stand.step(0.1)
            for leg in stand.legs.values():
                self.assertLess(leg.pressure_pa, 43.5e5)
                self.assertGreater(leg.pressure_pa, 0.9e5)
                self.assertTrue(0.0 <= leg.level <= 0.86)
            if stand.clock > CUTOFF_S + 1.0:
                self.assertLess(stand.thrust_n, 5.0)
        self.assertLess(stand.legs["lox"].level, 0.02)
        stand.restart()
        for leg in stand.legs.values():
            self.assertEqual([name for name, valve in leg.valves.items() if valve.commanded_open], ["vent"])


if __name__ == "__main__":
    unittest.main()
