import unittest
from unittest.mock import PropertyMock, patch

from praxis_api.telemetry import watch
from praxis_api.telemetry.events import MAX_RECENT, EventLog
from praxis_api.telemetry.models import Level
from praxis_api.telemetry.recorder import Recorder


class EventTests(unittest.TestCase):
    def test_a_database_that_stops_storing_is_one_alert(self) -> None:
        with patch.object(watch, "events", EventLog()) as events, patch.object(watch.hub, "connections", {}):
            for is_storing in (True, False, False, True):
                with patch.object(Recorder, "is_storing", PropertyMock(return_value=is_storing)):
                    watch._check()
                active = [event["level"] for event in events.messages() if event["end"] is None]
                self.assertEqual(active, [] if is_storing else ["critical"])
            self.assertEqual(len(events.messages()), 1)

    def test_an_active_alert_is_never_pushed_out(self) -> None:
        events = EventLog()
        events.set_active("a", True, Level.CRITICAL, "Old")
        for number in range(MAX_RECENT * 2):
            events.add(Level.INFO, str(number))
        texts = [event["text"] for event in events.messages()]
        self.assertEqual((len(texts), texts[0], texts[-1]), (MAX_RECENT, "Old", str(MAX_RECENT * 2 - 1)))


if __name__ == "__main__":
    unittest.main()
