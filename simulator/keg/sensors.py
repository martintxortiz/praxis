import math
from random import Random

from . import config
from .simulation import Tank


def _ou_step(previous: float, seconds: float, rng: Random) -> float:
    decay = math.exp(-seconds / config.NOISE_TIME_SECONDS)
    scale = math.sqrt(max(0.0, 1.0 - decay * decay))
    return decay * previous + scale * rng.gauss(0.0, 0.5)


def _soft_jitter(value: float, limit: float, error: float) -> float:
    return value + min(value, limit) * math.tanh(error)


class Gauge:
    def __init__(self, noise: float) -> None:
        if not math.isfinite(noise) or noise < 0:
            raise ValueError("Gauge noise must be nonnegative and finite.")
        self._noise = noise
        self._random = Random()
        self._error = 0.0

    def read(self, value: float, seconds: float) -> float:
        self._error = _ou_step(self._error, seconds, self._random)
        return _soft_jitter(value, self._noise, self._error)


class TankSensors:
    def __init__(self, tank: Tank, *, seed: int | None = None) -> None:
        self.tank = tank
        self._random = Random(seed)
        self._fill = self._pressure = self._temperature = self._flow = self._supply_pressure = 0.0
        self._manifold = 0.0
        if not math.isfinite(config.NOISE_TIME_SECONDS) or config.NOISE_TIME_SECONDS <= 0:
            raise ValueError("The sensor noise time must be positive and finite.")
        limits = (config.PRESSURE_NOISE_BAR, config.TEMPERATURE_NOISE_C, config.FLOW_NOISE_FRACTION, config.FILL_NOISE_PCT)
        if any(not math.isfinite(limit) or limit < 0 for limit in limits):
            raise ValueError("Sensor noise limits must be nonnegative and finite.")

    def advance(self, seconds: float) -> None:
        self._fill = _ou_step(self._fill, seconds, self._random)
        self._pressure = _ou_step(self._pressure, seconds, self._random)
        self._temperature = _ou_step(self._temperature, seconds, self._random)
        self._flow = _ou_step(self._flow, seconds, self._random)
        self._supply_pressure = _ou_step(self._supply_pressure, seconds, self._random)
        self._manifold = _ou_step(self._manifold, seconds, self._random)

    @property
    def fill_pct(self) -> float:
        level = self.tank.fill_pct
        if level == 0.0:
            return 0.0
        return min(100.0, max(0.0, level + config.FILL_NOISE_PCT * math.tanh(self._fill)))

    @property
    def pressure_bar_abs(self) -> float:
        return _soft_jitter(self.tank.tank_pressure_bar_abs, config.PRESSURE_NOISE_BAR, self._pressure)

    @property
    def manifold_pressure_bar(self) -> float:
        return _soft_jitter(self.tank.manifold_pressure_bar, config.PRESSURE_NOISE_BAR, self._manifold)

    @property
    def temperature_c(self) -> float:
        return max(-273.15, self.tank.fluid.temperature_c + config.TEMPERATURE_NOISE_C * math.tanh(self._temperature))

    @property
    def supply_rate_g_s(self) -> float:
        factor = 1.0 + config.FLOW_NOISE_FRACTION * math.tanh(self._flow)
        return self.tank.supply_rate_kg_s * 1000.0 * max(0.0, factor)

    @property
    def supply_pressure_bar(self) -> float:
        if not self.tank.valve_open:
            return 0.0
        return max(0.0, self.tank.supply_pressure_bar + config.PRESSURE_NOISE_BAR * math.tanh(self._supply_pressure))
