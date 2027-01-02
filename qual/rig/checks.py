"""Proofs with SQL and small statistics."""

import math
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import combinations
from typing import Any

import psycopg

from rig.mission import EVENT_SAMPLES, Device

type Database = psycopg.Connection[tuple[Any, ...]]

_EXPECTED = {"number": "n", "state": "mod(n::int8, 2)", "event": f"mod(n::int8 / {EVENT_SAMPLES}, 2)"}


@dataclass
class Integrity:
    expected: int  # Samples that have to be in the database.
    missing: int  # Expected samples without a correct row.
    altered: int  # Rows with a wrong value, with a time between two samples, or that nobody sent.
    reported: int  # Samples that Praxis itself reports as missing.

    @property
    def wrong(self) -> int:
        return self.missing + self.altered

    @property
    def unreported(self) -> int:
        return max(0, self.missing - self.reported)


def reported_losses(database: Database, device: int, samples_per_frame: int) -> int:
    # Older commits record only whole frames. A timestamp conflict can discard part of a frame.
    row = database.execute(
        """SELECT coalesce(sum(coalesce((to_jsonb(gap)->>'conflicting_samples')::bigint, frames * %s)), 0)
           FROM telemetry_gap AS gap WHERE device = %s""",
        (samples_per_frame, str(device)),
    ).fetchone()
    assert row is not None
    return int(row[0])


def check_integrity(database: Database, device: Device, frames_expected: int, frames_sent: int) -> Integrity:
    """Compares each stored row with the row that the device must have sent.

    The primary key (channel, time) allows one row for each time, so a sample cannot be stored twice at its own time.
    A copy at another time counts as altered.
    """
    size = device.samples_per_frame
    total = Integrity(0, 0, 0, 0)
    for column in device.columns:
        # date_part of an interval is exact here: a run is far shorter than the 285 years where a double loses microseconds.
        row = database.execute(
            f"""WITH stored AS (
                    SELECT value, date_part('epoch', time - to_timestamp(%(start)s)) * 1e6 AS offset_us
                    FROM sample WHERE channel = ANY(%(keys)s)
                ), numbered AS (SELECT value, offset_us, round(offset_us / %(period)s) AS n FROM stored),
                checked AS (
                    SELECT n, abs(offset_us - n * %(period)s) < 0.5 AND n >= 0 AND n < %(sent)s
                        AND value IS NOT DISTINCT FROM ({_EXPECTED[column.kind]})::float8 AS is_right FROM numbered
                )
                SELECT count(*) FILTER (WHERE is_right AND n < %(expected)s), count(*) FILTER (WHERE NOT is_right) FROM checked""",
            {
                "start": device.start_us // 1_000_000,
                "keys": column.keys(),
                "period": device.period_us,
                "sent": frames_sent * size,
                "expected": frames_expected * size,
            },
        ).fetchone()
        assert row is not None
        expected = column.channels * frames_expected * size
        total.expected += expected
        total.missing += expected - row[0]
        total.altered += row[1]
    total.reported = reported_losses(database, device.id, size * device.channels)
    return total


def percentile(values: Sequence[float], percent: float) -> float:
    """The smallest value that at least `percent` of the values do not exceed."""
    if not values:
        return math.inf
    ordered = sorted(values)
    return ordered[max(0, math.ceil(len(ordered) * percent / 100) - 1)]


def summary(seconds: Sequence[float]) -> dict[str, float]:
    """The percentiles of latencies in milliseconds. There is no mean on purpose."""
    names = {"p50": 50.0, "p99": 99.0, "p99.9": 99.9, "max": 100.0}
    return {name: round(percentile(seconds, percent) * 1000, 1) for name, percent in names.items()} | {"count": len(seconds)}


@dataclass
class Trend:
    slope_per_second: float  # Sen's slope, the median slope of all pairs.
    p_value: float  # The chance of such an order without a trend, from the Mann-Kendall test.

    @property
    def is_real(self) -> bool:
        return self.p_value < 0.05


def trend(times: Sequence[float], values: Sequence[float]) -> Trend:
    pairs = list(combinations(range(len(values)), 2))
    if len(values) < 8:
        return Trend(0, 1)
    score = sum((values[b] > values[a]) - (values[b] < values[a]) for a, b in pairs)
    count = len(values)
    ties = [values.count(value) for value in set(values)]
    variance = (count * (count - 1) * (2 * count + 5) - sum(tie * (tie - 1) * (2 * tie + 5) for tie in ties)) / 18
    if variance <= 0:
        return Trend(0, 1)
    z = (score - math.copysign(1, score)) / math.sqrt(variance) if score else 0.0
    slopes = sorted((values[b] - values[a]) / (times[b] - times[a]) for a, b in pairs)
    return Trend(slopes[len(slopes) // 2], math.erfc(abs(z) / math.sqrt(2)))
