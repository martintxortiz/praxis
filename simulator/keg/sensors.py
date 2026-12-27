"""Simulate sensor errors without changing the amount of liquid in a tank."""

import math
from random import Random

from . import config
from .simulation import Tank


class Gauge:
    """Keep inactive gauge readings at zero."""

    def __init__(self, noise: float) -> None:
        if not math.isfinite(noise) or noise < 0:
            raise ValueError("Gauge noise must be nonnegative and finite.")
        self._noise = noise
        self._random = Random()
        self._error = 0.0

    def read(self, value: float, seconds: float) -> float:
        decay = math.exp(-seconds / config.NOISE_TIME_SECONDS)
        self._error = decay * self._error + math.sqrt(1.0 - decay * decay) * self._random.gauss(0.0, 0.5)
        return value + min(value, self._noise) * math.tanh(self._error)


class TankSensors:
    """Adds an independent error to each reading of a tank. A seed makes the errors repeatable."""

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
        # Keep nearby samples correlated. Scale each new error by elapsed time
        # so a change in sample rate preserves the size of the fluctuations.
        decay = math.exp(-seconds / config.NOISE_TIME_SECONDS)
        scale = math.sqrt(1.0 - decay * decay)

        def update(previous: float) -> float:
            return decay * previous + scale * self._random.gauss(0.0, 0.5)

        self._fill = update(self._fill)
        self._pressure = update(self._pressure)
        self._temperature = update(self._temperature)
        self._flow = update(self._flow)
        self._supply_pressure = update(self._supply_pressure)
        self._manifold = update(self._manifold)

    # tanh keeps each error within its configured limit without clipping the peaks.
    @property
    def fill_pct(self) -> float:
        level = self.tank.fill_pct
        if level == 0.0:
            return 0.0
        return min(100.0, max(0.0, level + config.FILL_NOISE_PCT * math.tanh(self._fill)))

    @property
    def pressure_bar_abs(self) -> float:
        pressure = self.tank.tank_pressure_bar_abs
        return pressure + min(pressure, config.PRESSURE_NOISE_BAR) * math.tanh(self._pressure)

    @property
    def manifold_pressure_bar(self) -> float:
        pressure = self.tank.manifold_pressure_bar
        return pressure + min(pressure, config.PRESSURE_NOISE_BAR) * math.tanh(self._manifold)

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
