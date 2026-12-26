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
- `type` is `float`, `int`, `bool` or `str`. Pushing another type, or a channel that was not created, raises an error.
- `push` never waits. Without a connection, values are kept in memory (up to 100,000 pushes) and sent later.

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
- The API only accepts commands for the devices in its `COMMAND_DEVICES` setting, which is the simulator (`1000000001`) unless set.
