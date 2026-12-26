# Praxis device client

```python
from device import Device

device = Device(2945858385)
device.create_channel("tank_fill_pct", unit="%", type=float)
device.create_channel("igniter", type=str)

while True:
    device.push({"tank_fill_pct": read_level(), "igniter": "ARMED"})
    time.sleep(0.05)
```

- The number is the ID of the device. Create a device in the Devices tree of Praxis to get one.
- A channel has the name you give it everywhere: in the database and on every screen. Its unit comes from here too.
- `type` is `float`, `int`, `bool` or `str`. Pushing another type, or a channel that was not created, raises an error. So does a text of more than 1024 characters, or an integer of 2^53 or more.
- `push` never waits. Without a connection, values are kept in memory (up to 100,000 pushes) and sent later.
  After that the oldest are lost. The API records which ones in the table `telemetry_gap`.

## Events and alerts

```python
device.create_event("lox_overpressure", system="Propulsion", level="critical", text="LOX tank is above 2.5 bar(a)")
device.push({"lox_overpressure": pressure > 2.5})  # true for as long as it lasts
```

- An event is a `bool` channel. It is stored, sent again after a lost connection, and can be shown like any other channel.
- The web client lists it in the tab of its system. Several devices can write to the same system, each with channels of its own. The name has to be exactly the same.
- `level` is `info`, `warning` or `critical`. The last two are alerts, which the bar counts while they are active.
- A noisy sensor near its limit starts the same event many times. Use a lower limit to end it than to start it.
- `None` means that there is no valid reading. The event stays as it was.

## Losing the connection

```python
def make_safe() -> None:
    close_valves()

device = Device(2945858385, on_connection_lost=make_safe)
```

- `on_connection_lost` is called when the connection to Praxis is lost, because nobody can send an abort anymore. This also happens when the API restarts.
- A connection that breaks without a message is noticed within about 10 seconds. Hardware that needs a faster reaction has to protect itself.
- The device connects again once the function has returned, so no new command arrives in the meantime. A command handler that was already busy keeps running beside it.
- It is not called when there never was a connection. Start the hardware in a safe state.

## Commands

```python
device.create_channel("lamp_on_state", type=bool)
device.register_command("lamp_on_cmd", type=bool, handler=set_lamp)  # calls set_lamp(True)
```

- The command succeeds when the handler returns, and fails when it raises. Push a channel to report what the hardware really does.
- Handlers run one at a time, in their own thread. Protect what they share with the rest of your program.
- Commands with critical priority, which is set in Praxis, run in a second thread **while another handler may still be busy**. They do not stop that
  handler, and commands that are waiting still run afterwards. So let an abort set a flag that the other handlers check.
- A command that cannot start within 3 seconds is refused, and never runs.
- A command that did not start before the connection was lost is dropped, and results are not sent over a later connection.
- Several devices can register the same command, such as an abort. All of them get it. Give each its own state channel.
- The API accepts commands for the original simulator (`1000000001`) and KEG (`1000000002`) by default. The `COMMAND_DEVICES` setting replaces this list.
