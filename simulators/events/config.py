"""What the event simulator raises, and when. Edit this and restart it."""

from typing import NamedTuple

INGEST_URL: str = "ws://127.0.0.1:8000/api/v1/ws/ingest"
SAMPLE_INTERVAL_SECONDS: float = 0.1
CYCLE_SECONDS: float = 40.0

ENGINE: int = 1000000003
STAND: int = 1000000004


class SimulatedEvent(NamedTuple):
    device: int
    channel: str
    system: str
    level: str
    text: str
    start: float  # Seconds since the start of a cycle.
    stop: float

    def is_active(self, seconds: float) -> bool:
        return self.start <= seconds % CYCLE_SECONDS < self.stop


# Both devices write to Propulsion. Nothing is active in the last seconds of a cycle.
EVENTS: tuple[SimulatedEvent, ...] = (
    SimulatedEvent(ENGINE, "sim_engine_running", "Propulsion", "info", "Engine is running", 2, 26),
    SimulatedEvent(ENGINE, "sim_chamber_overtemp", "Propulsion", "warning", "Chamber wall is hotter than its limit", 6, 24),
    SimulatedEvent(ENGINE, "sim_combustion_instability", "Propulsion", "critical", "Chamber pressure oscillates above the stability limit", 12, 20),
    SimulatedEvent(STAND, "sim_lox_level_low", "Propulsion", "warning", "LOX tank is below 10 %", 16, 30),
    SimulatedEvent(STAND, "sim_bus_voltage_low", "Avionics", "critical", "Bus voltage is below 24 V", 22, 28),
    # Shorter than a person can react to, to see that it is still listed.
    SimulatedEvent(STAND, "sim_link_packet_loss", "Avionics", "warning", "Radio link loses packets", 32, 32.2),
)
