# Praxis simulators

Simulated test stands that connect to Praxis like real devices, and the fluid library that Genesis uses. They are for local tests. Do not deploy them.

Every simulator connects to `ws://127.0.0.1:8000/api/v1/ws/ingest`. Set `PRAXIS_INGEST_URL` to use another API.

Every simulator needs the key of its device. Create one with `cargo run -- add-key <device ID>` in `api`, and set it as `PRAXIS_DEVICE_KEY`.

After you stop a simulator, Praxis reports its device as not connected. Archive the device in the Devices tree to end the alert.

## Genesis

Genesis simulates a hydrostatic test. A 20 bar water supply fills a 30 liter LOX tank and a 25 liter fuel tank through a shared line.

```bash
cd simulator
uv run python -m genesis
```

To see an alert, open the main fill valve and the fill valve of one tank, and keep the vent closed. The stand has no relief valves. Praxis shows a warning at 10 bar and a critical alert at 15 bar.

Channel names start with `genesis_`. Each valve has a command that ends in `_cmd` and a channel that ends in `_state`. When the connection to Praxis is lost, Genesis closes all fill and drain valves. `DEVICE_ID` changes the device number.

## KEG

KEG simulates the feed system of a small rocket. It has a LOX tank, an ethanol tank and a nitrogen supply.

```bash
cd simulator
uv run python -m keg
```

To see thrust:

1. Send `true` to `lox_supply_valve_cmd` and `etoh_supply_valve_cmd`. Each tank reaches its target of 10 liters after 60 seconds, and its supply valve closes.
2. Open `n2_outlet_valve_cmd`, `lox_press_valve_cmd` and `etoh_press_valve_cmd` to raise the tank pressure.
3. Open `lox_main_valve_cmd` and `etoh_main_valve_cmd`. `chamber_pressure` and `thrust` stay above zero while both tanks deliver liquid.

[`keg/config.py`](keg/config.py) has the device number, tank sizes, flow rates, pressures and sensor noise. Restart KEG after a change. KEG does not model combustion. The chamber pressure and thrust are fixed demo values, not engine predictions.

When the connection to Praxis is lost, KEG closes all valves.

## Write your own

The package in `src/simulator` has these parts:

| Class | What it simulates |
| --- | --- |
| `Fluid` | The properties of a liquid. `WATER` is included. |
| `Valve` | A valve that takes time to open and close. |
| `Line` | A pipe with friction, minor losses and a height difference. |
| `Tank` | A closed tank with liquid and trapped gas. |
| `PressureSource`, `TankBranch`, `ManifoldNetwork` | A supply that fills several tanks through a shared line. |
| `SensorChannel` | Noise on a reading, without a change to the simulated value. |

[`genesis/__main__.py`](genesis/__main__.py) shows how to connect them to a `Device`.

## Tests

The tests run without the API.

```bash
cd simulator
uv run python -m unittest discover -s tests
```
