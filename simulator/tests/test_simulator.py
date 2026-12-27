"""Unit tests for the simulator fluid library and two-tank hydrostatic network."""

from __future__ import annotations

import math
import random
import unittest

from simulator import (
    WATER,
    Line,
    ManifoldNetwork,
    PressureSource,
    SensorChannel,
    Tank,
    TankBranch,
    Valve,
)


def build_two_tank_network() -> tuple[ManifoldNetwork, TankBranch, TankBranch]:
    source = PressureSource(name="water_supply", fluid=WATER, pressure_bar=20.0)
    main_valve = Valve(name="main_fill_valve", orifice_diameter_m=0.008, stroke_time_s=0.3)
    main_line = Line(name="main_fill_line", inner_diameter_m=0.014, length_m=4.0, minor_loss_k=1.5)

    lox_branch = TankBranch(
        fill_valve=Valve(name="lox_fill_valve", orifice_diameter_m=0.006, stroke_time_s=0.25),
        fill_line=Line(name="lox_fill_line", inner_diameter_m=0.010, length_m=2.5, minor_loss_k=1.2),
        tank=Tank(name="lox_tank", volume_m3=0.030, fluid=WATER, max_working_pressure_bar=10.0, proof_pressure_bar=15.0),
        vent_valve=Valve(name="lox_vent_valve", orifice_diameter_m=0.004, stroke_time_s=0.2),
    )
    fuel_branch = TankBranch(
        fill_valve=Valve(name="fuel_fill_valve", orifice_diameter_m=0.006, stroke_time_s=0.25),
        fill_line=Line(name="fuel_fill_line", inner_diameter_m=0.010, length_m=2.5, minor_loss_k=1.2),
        tank=Tank(
            name="fuel_tank", volume_m3=0.025, fluid=WATER, max_working_pressure_bar=10.0, proof_pressure_bar=15.0
        ),
        vent_valve=Valve(name="fuel_vent_valve", orifice_diameter_m=0.004, stroke_time_s=0.2),
    )
    network = ManifoldNetwork(
        source=source,
        main_valve=main_valve,
        main_line=main_line,
        branches=[lox_branch, fuel_branch],
    )
    return network, lox_branch, fuel_branch


class TestSimulatorLibrary(unittest.TestCase):
    def test_valve_stroke_ramps_linearly(self) -> None:
        valve = Valve(name="test_valve", orifice_diameter_m=0.006, stroke_time_s=0.4)
        self.assertFalse(valve.is_open)
        valve.command(True)
        valve.step(0.1)
        self.assertAlmostEqual(valve.position, 0.25, places=6)
        self.assertFalse(valve.is_open)
        valve.step(0.15)
        self.assertAlmostEqual(valve.position, 0.625, places=6)
        self.assertTrue(valve.is_open)
        valve.step(1.0)
        self.assertAlmostEqual(valve.position, 1.0, places=6)

    def test_sealed_tank_fill_overpressurizes_without_overshoot(self) -> None:
        network, lox, fuel = build_two_tank_network()
        network.main_valve.command(True)
        lox.fill_valve.command(True)

        max_pressure = 0.0
        for _ in range(900):  # 45 seconds at 20 Hz
            network.step(0.05)
            p = lox.tank.pressure_bar
            self.assertTrue(math.isfinite(p))
            max_pressure = max(max_pressure, p)

        # Tank exceeds proof pressure (15 bar) and settles at supply pressure (20 bar) without overshoot.
        self.assertGreater(lox.tank.pressure_bar, 15.0)
        self.assertLessEqual(max_pressure, 20.05)
        self.assertGreater(lox.tank.fill_pct, 90.0)
        # Fuel tank remained isolated.
        self.assertAlmostEqual(fuel.tank.fill_pct, 0.0, places=6)

    def test_vented_fill_reaches_full_then_hydrostatic_pressurizes_and_vents(self) -> None:
        network, lox, _ = build_two_tank_network()
        assert lox.vent_valve is not None

        # Open vent while filling so trapped air bleeds out and tank fills to 100% water.
        network.main_valve.command(True)
        lox.fill_valve.command(True)
        lox.vent_valve.command(True)

        for _ in range(800):  # 40 seconds
            network.step(0.05)
            if lox.tank.fill_pct >= 99.9:
                break

        self.assertGreaterEqual(lox.tank.fill_pct, 99.9)
        self.assertLess(lox.tank.pressure_bar, 3.0)

        # Close vent with fill still open: solid-water hydrostatic pressure climbs rapidly past proof limit.
        lox.vent_valve.command(False)
        for _ in range(120):  # 6 seconds
            network.step(0.05)

        self.assertGreater(lox.tank.pressure_bar, 15.0)
        self.assertLessEqual(lox.tank.pressure_bar, 20.05)

        # Close fill and open vent: pressure drops back near ambient.
        lox.fill_valve.command(False)
        lox.vent_valve.command(True)
        for _ in range(100):  # 5 seconds
            network.step(0.05)

        self.assertLess(lox.tank.pressure_bar, 1.2)

    def test_dual_tank_fill_causes_manifold_pressure_sag_and_conserves_mass(self) -> None:
        network, lox, fuel = build_two_tank_network()
        network.main_valve.command(True)
        lox.fill_valve.command(True)

        for _ in range(20):  # 1 second so valves finish stroking
            network.step(0.05)

        single_manifold_p = network.manifold_pressure_bar
        self.assertAlmostEqual(network.main_line.mass_flow_kg_s, lox.fill_line.mass_flow_kg_s, places=3)

        # Open second tank fill valve: manifold pressure drops as combined flow increases.
        fuel.fill_valve.command(True)
        for _ in range(20):
            network.step(0.05)

        dual_manifold_p = network.manifold_pressure_bar
        self.assertLess(dual_manifold_p, single_manifold_p)
        self.assertAlmostEqual(
            network.main_line.mass_flow_kg_s,
            lox.fill_line.mass_flow_kg_s + fuel.fill_line.mass_flow_kg_s,
            places=3,
        )

    def test_cross_flow_equalizes_tanks_when_main_valve_closed(self) -> None:
        network, lox, fuel = build_two_tank_network()
        network.main_valve.command(True)
        lox.fill_valve.command(True)
        for _ in range(700):
            network.step(0.05)

        self.assertGreater(lox.tank.pressure_bar, 12.0)
        self.assertLess(fuel.tank.pressure_bar, 1.1)

        # Isolate supply and open both tank valves to allow cross-flow equalization.
        network.main_valve.command(False)
        fuel.fill_valve.command(True)
        for _ in range(1600):  # 80 seconds for low-delta-P equalization through two 6 mm valves
            network.step(0.05)

        self.assertAlmostEqual(lox.tank.pressure_bar, fuel.tank.pressure_bar, delta=0.1)
        self.assertGreater(fuel.tank.fill_pct, 40.0)

    def test_full_tank_needs_an_open_vent_to_drain(self) -> None:
        network, lox, _ = build_two_tank_network()
        assert lox.vent_valve is not None
        lox.drain_valve = Valve(name="lox_drain_valve", orifice_diameter_m=0.015, stroke_time_s=0.5)
        lox.tank.add_liquid(0.030 * WATER.density_kg_m3)
        lox.tank.ullage_gas_moles = 0.0

        # Without air coming in, the vacuum above the water holds it up.
        lox.drain_valve.command(True)
        for _ in range(200):  # 10 seconds
            network.step(0.05)
        self.assertGreater(lox.tank.fill_pct, 99.0)
        self.assertLess(lox.tank.pressure_pa, lox.tank.ambient_pressure_pa)

        lox.vent_valve.command(True)
        previous = lox.tank.fill_pct
        for _ in range(6000):  # 5 minutes
            network.step(0.05)
            self.assertLessEqual(lox.tank.fill_pct, previous)
            self.assertGreater(lox.tank.pressure_bar, 0.9)
            previous = lox.tank.fill_pct
        self.assertEqual(lox.tank.liquid_mass_kg, 0.0)
        self.assertAlmostEqual(lox.tank.pressure_pa, lox.tank.ambient_pressure_pa, delta=100.0)

    def test_check_valves_stop_flow_between_tanks(self) -> None:
        network, lox, fuel = build_two_tank_network()
        lox.has_check_valve = fuel.has_check_valve = True
        network.main_valve.command(True)
        lox.fill_valve.command(True)
        for _ in range(700):
            network.step(0.05)
        network.main_valve.command(False)
        for _ in range(20):
            network.step(0.05)
        filled = lox.tank.liquid_mass_kg

        fuel.fill_valve.command(True)
        for _ in range(200):
            network.step(0.05)
        self.assertGreater(lox.tank.pressure_bar, 12.0)
        self.assertEqual(lox.tank.liquid_mass_kg, filled)
        self.assertLess(fuel.tank.fill_pct, 0.1)

    def test_sensor_channel_respects_bounds(self) -> None:
        sensor = SensorChannel(amplitude=0.05, min_value=0.0, max_value=100.0)
        rng = random.Random(42)
        for _ in range(500):
            low = sensor.sample(0.0, 0.05, rng)
            high = sensor.sample(100.0, 0.05, rng)
            self.assertGreaterEqual(low, 0.0)
            self.assertLessEqual(high, 100.0)


if __name__ == "__main__":
    unittest.main()
