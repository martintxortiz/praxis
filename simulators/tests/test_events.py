import unittest

from simulators.events import config
from simulators.events.__main__ import values_at


class EventSimulatorTests(unittest.TestCase):
    def test_every_event_starts_and_ends_in_each_cycle(self) -> None:
        for event in config.EVENTS:
            seen = [values_at(event.device, tenth / 10)[event.channel] for tenth in range(int(config.CYCLE_SECONDS * 20))]
            starts = sum(now and not before for before, now in zip([False, *seen], seen))
            self.assertEqual(starts, 2, event.channel)
            self.assertFalse(seen[-1], "a cycle ends quiet")

    def test_two_devices_write_to_one_system(self) -> None:
        self.assertEqual({event.device for event in config.EVENTS if event.system == "Propulsion"}, {config.ENGINE, config.STAND})


if __name__ == "__main__":
    unittest.main()
