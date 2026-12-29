from __future__ import annotations

import math


def require_name(value: str, label: str) -> None:
    if not value:
        raise ValueError(f"{label} must be non-empty.")


def require_positive(value: float, label: str) -> None:
    if not math.isfinite(value) or value <= 0.0:
        raise ValueError(f"{label} must be positive and finite.")


def require_nonnegative(value: float, label: str) -> None:
    if not math.isfinite(value) or value < 0.0:
        raise ValueError(f"{label} must be nonnegative and finite.")


def require_finite(value: float, label: str) -> None:
    if not math.isfinite(value):
        raise ValueError(f"{label} must be finite.")
