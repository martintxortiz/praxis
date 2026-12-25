# Praxis device client

```python
from device import Device

device = Device("pad_controller")
device.create_channel("tank_fill_pct", unit="%", type=float)
device.create_channel("igniter", type=str)

while True:
    device.push({"tank_fill_pct": read_level(), "igniter": "ARMED"})
    time.sleep(0.05)
```

- A channel has the name you give it everywhere: in the database and on every screen. Its unit comes from here too.
- `type` is `float`, `int`, `bool` or `str`. Pushing another type, or a channel that was not created, raises an error.
- `push` never waits. Without a connection, values are kept in memory (up to 100,000 pushes) and sent later.
