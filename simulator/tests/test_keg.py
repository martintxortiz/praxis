import unittest
from tempfile import TemporaryDirectory
from unittest.mock import call, create_autospec, patch

from device import Device
from keg import config
from keg.__main__ import KegRunner, claim_device, main
from keg.sensors import TankSensors
from keg.simulation import LOX, Fluid, KegSimulation, Tank, Valve


class KegTests(unittest.TestCase):
    def test_duplicate_publisher_exits_before_connecting(self) -> None:
        with TemporaryDirectory() as directory, patch("tempfile.gettempdir", return_value=directory):
            with claim_device(config.DEVICE_ID), patch("keg.__main__.Device") as device:
                with self.assertRaisesRegex(SystemExit, "already running"):
                    main()
                device.assert_not_called()
            with claim_device(config.DEVICE_ID):
                pass

    def test_valve_states_stay_boolean_while_sensors_fluctuate(self) -> None:
        device = create_autospec(Device, instance=True)
        with patch("keg.__main__.time") as clock:
            clock.monotonic.return_value = 0.0
            runner = KegRunner(KegSimulation())

            def tick(seconds: float) -> None:
                if device.push.call_count == 1:
                    for command in device.register_command.call_args_list:
                        command.kwargs["handler"](True)
                if device.push.call_count == 50:
                    raise KeyboardInterrupt
                clock.monotonic.return_value += seconds

            clock.sleep.side_effect = tick
            with self.assertRaises(KeyboardInterrupt):
                runner.run(device)

        for index, push in enumerate(device.push.call_args_list):
            states = [value for key, value in push.args[0].items() if key.endswith("_valve_state")]
            self.assertEqual(len(states), 10)
            for state in states:
                self.assertIs(state, index > 0)

    def test_engine_display_requires_both_main_paths_and_liquid(self) -> None:
        keg = KegSimulation()
        for tank in (keg.etoh, keg.lox):
            tank.set_valve(True)
        keg.advance(10)
        keg.nitrogen.set_outlet(True)  # liquid only flows out of a tank under pressure
        for tank in (keg.etoh, keg.lox):
            tank.set_valve(False)
            tank.set_valve(True, Valve.PRESS)
        keg.advance(10)
        keg.lox.set_valve(True, Valve.MAIN)
        self.assertFalse(keg.engine_demo_active)
        keg.etoh.set_valve(True, Valve.MAIN)
        self.assertTrue(keg.engine_demo_active)
        keg.advance(60)
        self.assertFalse(keg.engine_demo_active)

    def test_press_vent_main_and_purge_affect_only_their_own_paths(self) -> None:
        keg = KegSimulation()
        keg.lox.set_valve(True)
        keg.lox.set_valve(True, Valve.PRESS)
        keg.advance(1)
        self.assertEqual(keg.lox.tank_pressure_bar_abs, keg.lox.pressure_bar_abs)
        keg.nitrogen.set_outlet(True)
        keg.advance(10)
        keg.lox.set_valve(False)
        keg.lox.set_valve(False, Valve.PRESS)
        pressure = keg.lox.tank_pressure_bar_abs
        self.assertGreater(pressure, keg.lox.pressure_bar_abs)
        self.assertEqual(keg.lox.manifold_pressure_bar, 0)
        self.assertEqual(keg.etoh.tank_pressure_bar_abs, keg.etoh.pressure_bar_abs)
        keg.etoh.set_valve(True, Valve.PURGE)
        keg.advance(1)
        self.assertEqual(keg.etoh.manifold_pressure_bar, config.N2_GAUGE_BAR)
        keg.nitrogen.set_outlet(False)
        self.assertEqual(keg.etoh.manifold_pressure_bar, 0)
        self.assertEqual(keg.lox.tank_pressure_bar_abs, pressure)
        keg.lox.set_valve(True, Valve.VENT)
        keg.advance(1)
        self.assertLess(keg.lox.tank_pressure_bar_abs, pressure)
        keg.lox.set_valve(False, Valve.VENT)
        before = keg.lox.fill_pct
        keg.lox.set_valve(True, Valve.MAIN)
        keg.advance(1)
        self.assertGreater(keg.lox.manifold_pressure_bar, 0)
        self.assertLess(keg.lox.fill_pct, before)
        keg.nitrogen.set_outlet(True)  # keeps the tank under pressure until it is empty
        keg.lox.set_valve(True, Valve.PRESS)
        keg.advance(60)
        self.assertEqual(keg.lox.fill_pct, 0)
        keg.close_valves()
        for tank in (keg.lox, keg.etoh):
            self.assertEqual(tank.manifold_pressure_bar, 0)
            self.assertFalse(any(tank.is_open(valve) for valve in Valve))

    def test_connection_loss_closes_both_valves_and_preserves_the_fill(self) -> None:
        keg = KegSimulation()
        with patch("keg.__main__.time") as clock:
            clock.monotonic.return_value = 10.0
            runner = KegRunner(keg)
            keg.lox.set_valve(True)
            keg.etoh.set_valve(True)
            clock.monotonic.return_value = 40.0
            runner.close_valves()
        keg.advance(60.0)
        for tank in (keg.lox, keg.etoh):
            self.assertFalse(tank.valve_open)
            self.assertAlmostEqual(tank.fill_pct, 100 / 6)
            self.assertEqual(tank.supply_pressure_bar, 0.0)
            self.assertEqual(tank.supply_rate_kg_s, 0.0)

    def test_valves_start_closed_and_pause_each_tank_independently(self) -> None:
        keg = KegSimulation()
        keg.advance(90.0)
        for tank in (keg.lox, keg.etoh):
            self.assertFalse(tank.valve_open)
            self.assertEqual(tank.supply_pressure_bar, 0.0)
            self.assertEqual(tank.supply_rate_kg_s, 0.0)
            self.assertEqual(tank.fill_pct, 0.0)
        keg.lox.set_valve(True)
        keg.advance(15.0)
        keg.lox.set_valve(True)
        self.assertAlmostEqual(keg.lox.fill_pct, 100 / 12)
        self.assertEqual(keg.etoh.fill_pct, 0.0)
        keg.lox.set_valve(False)
        keg.etoh.set_valve(True)
        keg.advance(30.0)
        self.assertAlmostEqual(keg.lox.fill_pct, 100 / 12)
        self.assertAlmostEqual(keg.etoh.fill_pct, 100 / 6)
        keg.lox.set_valve(True)
        keg.advance(30.0)
        self.assertTrue(keg.lox.valve_open)
        self.assertFalse(keg.etoh.valve_open)
        with self.assertRaises(ValueError):
            keg.etoh.set_valve(True)
        keg.advance(15.0)
        self.assertFalse(keg.lox.valve_open)
        self.assertAlmostEqual(keg.lox.fill_pct, 100 / 3)

    def test_sensor_noise_varies_independently_without_changing_the_fill(self) -> None:
        keg = KegSimulation()
        keg.lox.set_valve(True)
        keg.etoh.set_valve(True)
        lox = TankSensors(keg.lox, seed=10)
        etoh = TankSensors(keg.etoh, seed=20)
        pressures = set()
        for _ in range(1200):
            keg.advance(0.05)
            lox.advance(0.05)
            etoh.advance(0.05)
            if keg.lox.valve_open:
                pressures.add(round(lox.supply_pressure_bar, 1))
                self.assertAlmostEqual(lox.supply_pressure_bar, 2.0, delta=0.08)
                self.assertNotEqual(lox.supply_pressure_bar, etoh.supply_pressure_bar)
            self.assertAlmostEqual(lox.pressure_bar_abs, 1.013, delta=0.08)
            self.assertAlmostEqual(lox.temperature_c, -182.96, delta=0.2)
            self.assertAlmostEqual(lox.fill_pct, keg.lox.fill_pct, delta=0.08)
        self.assertEqual(pressures, {1.9, 2.0, 2.1})
        for sensor in (lox, etoh):
            self.assertAlmostEqual(sensor.tank.fill_pct, 100 / 3)
            self.assertEqual(sensor.supply_pressure_bar, 0.0)
            self.assertEqual(sensor.supply_rate_g_s, 0.0)
            self.assertNotEqual(sensor.fill_pct, sensor.tank.fill_pct)
            self.assertNotEqual(sensor.temperature_c, sensor.tank.fluid.temperature_c)
            self.assertNotEqual(sensor.pressure_bar_abs, sensor.tank.pressure_bar_abs)

    def test_noise_limits_can_be_disabled(self) -> None:
        keg = KegSimulation()
        keg.lox.set_valve(True)
        sensor = TankSensors(keg.lox, seed=10)
        keg.advance(10.0)
        sensor.advance(10.0)
        with (
            patch.object(config, "PRESSURE_NOISE_BAR", 0.0),
            patch.object(config, "TEMPERATURE_NOISE_C", 0.0),
            patch.object(config, "FLOW_NOISE_FRACTION", 0.0),
            patch.object(config, "FILL_NOISE_PCT", 0.0),
        ):
            self.assertEqual(sensor.fill_pct, keg.lox.fill_pct)
            self.assertEqual(sensor.pressure_bar_abs, keg.lox.pressure_bar_abs)
            self.assertEqual(sensor.temperature_c, keg.lox.fluid.temperature_c)
            self.assertEqual(sensor.supply_rate_g_s, keg.lox.supply_rate_kg_s * 1000)
            self.assertEqual(sensor.supply_pressure_bar, keg.lox.supply_pressure_bar)

    def test_empty_tank_and_closed_supply_keep_zero_readings(self) -> None:
        keg = KegSimulation()
        sensor = TankSensors(keg.etoh, seed=1)
        keg.advance(10.0)
        sensor.advance(10.0)
        self.assertEqual(sensor.fill_pct, 0.0)
        self.assertEqual(sensor.supply_rate_g_s, 0.0)
        self.assertEqual(sensor.supply_pressure_bar, 0.0)

    def test_default_fill_stops_at_ten_liters_in_one_minute(self) -> None:
        keg = KegSimulation()
        keg.lox.set_valve(True)
        keg.etoh.set_valve(True)
        for seconds, liters in [(30.0, 5.0), (30.0, 10.0), (600.0, 10.0)]:
            keg.advance(seconds)
            for tank in (keg.lox, keg.etoh):
                self.assertEqual(tank.capacity_liters, 30.0)
                self.assertAlmostEqual(tank.fill_pct, liters / 30.0 * 100)
                self.assertEqual(tank.supply_rate_kg_s, tank.flow_kg_s if liters < 10 else 0.0)

    def test_supplies_close_on_the_last_sample_at_twenty_hertz(self) -> None:
        keg = KegSimulation()
        keg.lox.set_valve(True)
        keg.etoh.set_valve(True)
        for _ in range(1199):
            keg.advance(0.05)
        for tank in (keg.lox, keg.etoh):
            self.assertGreater(tank.supply_rate_kg_s, 0)
        keg.advance(0.05)
        for tank in (keg.lox, keg.etoh):
            self.assertEqual(tank.supply_rate_kg_s, 0.0)
            self.assertAlmostEqual(tank.fill_pct, 100 / 3)

    def test_equal_mass_flows_fill_different_volumes(self) -> None:
        keg = KegSimulation(lox_flow_kg_s=0.1, etoh_flow_kg_s=0.1)
        keg.lox.set_valve(True)
        keg.etoh.set_valve(True)
        keg.advance(0.25)
        keg.advance(9.75)
        self.assertAlmostEqual(keg.lox.fill_pct, 1.0 / 34.236 * 100)
        self.assertAlmostEqual(keg.etoh.fill_pct, 1.0 / 23.679 * 100)

    def test_each_supply_stops_independently_at_the_target(self) -> None:
        keg = KegSimulation(lox_flow_kg_s=0.2, etoh_flow_kg_s=0.05)
        keg.lox.set_valve(True)
        keg.etoh.set_valve(True)
        keg.advance(60.0)
        self.assertAlmostEqual(keg.lox.fill_pct, 100 / 3)
        self.assertAlmostEqual(keg.etoh.fill_pct, 3.0 / 23.679 * 100)
        self.assertEqual(keg.lox.supply_rate_kg_s, 0.0)
        self.assertEqual(keg.etoh.supply_rate_kg_s, 0.05)
        keg.advance(1000.0)
        self.assertAlmostEqual(keg.lox.fill_pct, 100 / 3)
        self.assertAlmostEqual(keg.etoh.fill_pct, 100 / 3)

    def test_zero_flow_keeps_one_tank_empty(self) -> None:
        keg = KegSimulation(etoh_flow_kg_s=0.0)
        keg.lox.set_valve(True)
        keg.etoh.set_valve(True)
        keg.advance(30.0)
        self.assertAlmostEqual(keg.lox.fill_pct, 5 / 30 * 100)
        self.assertEqual(keg.etoh.fill_pct, 0.0)
        self.assertEqual(keg.etoh.supply_rate_kg_s, 0.0)
        self.assertEqual(keg.etoh.supply_pressure_bar, 2.0)

    def test_invalid_fill_target(self) -> None:
        for target in (-1.0, 31.0, float("nan")):
            with self.assertRaises(ValueError):
                Tank(LOX, capacity_liters=30.0, target_liters=target, flow_kg_s=0.1, open_pressure_bar=2.0, pressure_bar_abs=1.013)

    def test_invalid_tank_conditions(self) -> None:
        for value in (0.0, -1.0, float("inf"), float("nan")):
            with patch.object(config, "LOX_TANK_PRESSURE_BAR_ABS", value), self.assertRaises(ValueError):
                KegSimulation()
            with self.assertRaises(ValueError):
                Fluid(temperature_c=20.0, density_kg_per_liter=value)
        for value in (-274.0, float("inf"), float("nan")):
            with self.assertRaises(ValueError):
                Fluid(temperature_c=value, density_kg_per_liter=1.0)

    def test_invalid_flow_pressure_and_time(self) -> None:
        keg = KegSimulation()
        for value in (-1.0, float("inf"), float("nan")):
            with self.assertRaises(ValueError):
                KegSimulation(lox_flow_kg_s=value)
            with self.assertRaises(ValueError):
                KegSimulation(etoh_pressure_bar=value)
            with self.assertRaises(ValueError):
                keg.advance(value)
        self.assertEqual(keg.lox.fill_pct, 0.0)
        self.assertEqual(keg.etoh.fill_pct, 0.0)

    def test_device_publishes_tank_and_supply_readings_with_units(self) -> None:
        device = create_autospec(Device, instance=True)
        with patch.object(config, "LOX_TANK_PRESSURE_BAR_ABS", 1.1), patch.object(config, "ETOH_TANK_PRESSURE_BAR_ABS", 1.2):
            keg = KegSimulation(lox_pressure_bar=2.5, etoh_pressure_bar=1.5)
        with patch("keg.__main__.time") as clock:
            clock.monotonic.return_value = 100.0
            runner = KegRunner(keg)

            def tick(seconds: float) -> None:
                if device.push.call_count == 1:
                    clock.monotonic.return_value = 110.0
                    for registration in device.register_command.call_args_list:
                        if registration.args[0].endswith("_supply_valve_cmd"):
                            registration.kwargs["handler"](True)
                    clock.monotonic.return_value = 140.0
                elif device.push.call_count == 2:
                    clock.monotonic.return_value = 170.0
                else:
                    raise KeyboardInterrupt

            clock.sleep.side_effect = tick
            with self.assertRaises(KeyboardInterrupt):
                runner.run(device)

        names = [
            "n2_outlet", "lox_supply", "lox_press", "lox_main", "lox_purge", "lox_vent",
            "etoh_supply", "etoh_press", "etoh_main", "etoh_purge",
        ]
        self.assertCountEqual(
            [(entry.args[0], entry.kwargs["type"]) for entry in device.register_command.call_args_list],
            [(f"{name}_valve_cmd", bool) for name in names],
        )
        self.assertEqual(
            device.create_channel.call_args_list,
            [
                call("tank_lox_fill_pct", unit="%", type=float),
                call("tank_etoh_fill_pct", unit="%", type=float),
                call("tank_lox_pressure", unit="bar(a)", type=float),
                call("tank_etoh_pressure", unit="bar(a)", type=float),
                call("tank_lox_temperature", unit="°C", type=float),
                call("tank_etoh_temperature", unit="°C", type=float),
                call("lox_supply_rate", unit="g/s", type=float),
                call("etoh_supply_rate", unit="g/s", type=float),
                call("lox_supply_pressure", unit="bar", type=float),
                call("etoh_supply_pressure", unit="bar", type=float),
                call("lox_manifold_pressure", unit="bar", type=float),
                call("etoh_manifold_pressure", unit="bar", type=float),
                call("n2_outlet_pressure", unit="bar", type=float),
                call("purge_pressure", unit="bar", type=float),
                call("chamber_pressure", unit="bar", type=float),
                call("thrust", unit="N", type=float),
                *[call(f"{name}_valve_state", type=bool) for name in names],
            ],
        )
        first, second, last = [push.args[0] for push in device.push.call_args_list]
        for name in names:
            self.assertIs(first[f"{name}_valve_state"], False)
            self.assertIs(second[f"{name}_valve_state"], name.endswith("_supply"))
        for sample in (first, second, last):
            self.assertEqual(sample["lox_manifold_pressure"], 0)
            self.assertEqual(sample["etoh_manifold_pressure"], 0)
        self.assertEqual(first["tank_lox_fill_pct"], 0.0)
        self.assertEqual(first["tank_etoh_fill_pct"], 0.0)
        self.assertAlmostEqual(second["tank_lox_fill_pct"], 100 / 6, delta=0.08)
        self.assertAlmostEqual(second["tank_etoh_fill_pct"], 100 / 6, delta=0.08)
        for fluid in ("lox", "etoh"):
            for sample in (first, last):
                self.assertIs(sample[f"{fluid}_supply_valve_state"], False)
                self.assertEqual(sample[f"{fluid}_supply_rate"], 0.0)
                self.assertEqual(sample[f"{fluid}_supply_pressure"], 0.0)
            self.assertIs(second[f"{fluid}_supply_valve_state"], True)
        self.assertAlmostEqual(second["lox_supply_rate"], 190.2, delta=1.902)
        self.assertAlmostEqual(second["etoh_supply_rate"], 131.55, delta=1.3155)
        self.assertAlmostEqual(second["lox_supply_pressure"], 2.5, delta=0.08)
        self.assertAlmostEqual(second["etoh_supply_pressure"], 1.5, delta=0.08)
        for sample in (first, second, last):
            self.assertAlmostEqual(sample["tank_lox_pressure"], 1.1, delta=0.08)
            self.assertAlmostEqual(sample["tank_etoh_pressure"], 1.2, delta=0.08)
            self.assertAlmostEqual(sample["tank_lox_temperature"], -182.96, delta=0.2)
            self.assertAlmostEqual(sample["tank_etoh_temperature"], 20.0, delta=0.2)
