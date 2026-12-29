from __future__ import annotations

from dataclasses import dataclass

from simulator._validate import require_name, require_nonnegative, require_positive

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
    name: str
    density_kg_m3: float
    viscosity_pa_s: float
    temperature_k: float = AMBIENT_TEMPERATURE_K
    vapor_pressure_pa: float = 0.0

    def __post_init__(self) -> None:
        require_name(self.name, "Fluid name")
        require_positive(self.density_kg_m3, "Fluid density")
        require_positive(self.viscosity_pa_s, "Fluid viscosity")
        require_positive(self.temperature_k, "Fluid temperature")
        require_nonnegative(self.vapor_pressure_pa, "Vapor pressure")


WATER = Fluid(
    name="water",
    density_kg_m3=998.2,
    viscosity_pa_s=1.002e-3,
    temperature_k=AMBIENT_TEMPERATURE_K,
    vapor_pressure_pa=2_339.0,
)
