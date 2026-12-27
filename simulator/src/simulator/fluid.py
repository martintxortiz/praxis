"""Fluid definitions and physical constants for the Praxis simulator."""

from __future__ import annotations

import math
from dataclasses import dataclass

AMBIENT_PRESSURE_PA = 101_325.0
AMBIENT_TEMPERATURE_K = 293.15
STANDARD_GRAVITY_M_S2 = 9.80665
UNIVERSAL_GAS_CONSTANT = 8.314462618
BAR_TO_PA = 100_000.0
PA_TO_BAR = 1.0 / BAR_TO_PA
KELVIN_OFFSET = 273.15
AIR_MOLAR_MASS_KG_MOL = 0.0289647


@dataclass(frozen=True)
class Fluid:
    """Thermophysical properties of a working fluid in SI units."""

    name: str
    density_kg_m3: float
    bulk_modulus_pa: float
    viscosity_pa_s: float
    temperature_k: float = AMBIENT_TEMPERATURE_K
    molar_mass_kg_mol: float | None = None
    vapor_pressure_pa: float = 0.0

    def __post_init__(self) -> None:
        if not self.name:
            raise ValueError("Fluid name must be non-empty.")
        if not math.isfinite(self.density_kg_m3) or self.density_kg_m3 <= 0.0:
            raise ValueError("Fluid density must be positive and finite.")
        if not math.isfinite(self.bulk_modulus_pa) or self.bulk_modulus_pa <= 0.0:
            raise ValueError("Fluid bulk modulus must be positive and finite.")
        if not math.isfinite(self.viscosity_pa_s) or self.viscosity_pa_s <= 0.0:
            raise ValueError("Fluid viscosity must be positive and finite.")
        if not math.isfinite(self.temperature_k) or self.temperature_k <= 0.0:
            raise ValueError("Fluid temperature must be above absolute zero.")
        if self.molar_mass_kg_mol is not None and (
            not math.isfinite(self.molar_mass_kg_mol) or self.molar_mass_kg_mol <= 0.0
        ):
            raise ValueError("Molar mass must be positive and finite when provided.")
        if not math.isfinite(self.vapor_pressure_pa) or self.vapor_pressure_pa < 0.0:
            raise ValueError("Vapor pressure must be nonnegative and finite.")

    @property
    def is_gas(self) -> bool:
        """Return True when the fluid is modeled as a compressible gas."""
        return self.molar_mass_kg_mol is not None


# Liquid water at 20 degrees Celsius and standard atmospheric pressure.
WATER = Fluid(
    name="water",
    density_kg_m3=998.2,
    bulk_modulus_pa=2.15e9,
    viscosity_pa_s=1.002e-3,
    temperature_k=AMBIENT_TEMPERATURE_K,
    vapor_pressure_pa=2_339.0,
)
