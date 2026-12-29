from __future__ import annotations

import math
import random
from dataclasses import dataclass, field

from simulator._validate import require_nonnegative, require_positive


@dataclass
class SensorChannel:
    amplitude: float
    correlation_time_s: float = 0.4
    min_value: float | None = None
    max_value: float | None = None
    _offset: float = field(default=0.0, init=False)

    def __post_init__(self) -> None:
        require_nonnegative(self.amplitude, "Noise amplitude")
        require_positive(self.correlation_time_s, "Correlation time")

    def sample(self, true_value: float, delta_seconds: float, rng: random.Random) -> float:
        if self.amplitude > 0.0 and delta_seconds > 0.0:
            decay = math.exp(-delta_seconds / self.correlation_time_s)
            sigma = self.amplitude * 0.4 * math.sqrt(max(0.0, 1.0 - decay * decay))
            self._offset = self._offset * decay + rng.gauss(0.0, sigma)
            self._offset = max(-self.amplitude, min(self.amplitude, self._offset))

        reading = true_value + self._offset
        if self.min_value is not None:
            reading = max(self.min_value, reading)
        if self.max_value is not None:
            reading = min(self.max_value, reading)
        return reading
