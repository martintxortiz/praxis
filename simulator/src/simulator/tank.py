from __future__ import annotations

import math
from dataclasses import dataclass, field

from simulator.fluid import (
    AIR_MOLAR_MASS_KG_MOL,
    AMBIENT_PRESSURE_PA,
    AMBIENT_TEMPERATURE_K,
    BAR_TO_PA,
    KELVIN_OFFSET,
    PA_TO_BAR,
    STANDARD_GRAVITY_M_S2,
    UNIVERSAL_GAS_CONSTANT,
    Fluid,
)
from simulator.valve import Valve

ULLAGE_GAMMA = 1.25
THERMAL_RELAXATION_S = 12.0


@dataclass
class Tank:
    name: str
    volume_m3: float
    fluid: Fluid
    height_m: float = 0.6
    max_working_pressure_bar: float = 10.0
    proof_pressure_bar: float = 15.0
    effective_bulk_modulus_pa: float = 1.2e8
    ambient_pressure_pa: float = AMBIENT_PRESSURE_PA
    ambient_temperature_k: float = AMBIENT_TEMPERATURE_K
    liquid_mass_kg: float = field(default=0.0)
    ullage_gas_moles: float = field(default=0.0, init=False)
    ullage_molar_mass_kg_mol: float = field(default=AIR_MOLAR_MASS_KG_MOL)
    temperature_k: float = field(default=AMBIENT_TEMPERATURE_K, init=False)
    pressure_pa: float = field(default=AMBIENT_PRESSURE_PA, init=False)

    def __post_init__(self) -> None:
        if not self.name:
            raise ValueError("Tank name must be non-empty.")
        if not math.isfinite(self.volume_m3) or self.volume_m3 <= 0.0:
            raise ValueError("Tank volume must be positive and finite.")
        if not math.isfinite(self.height_m) or self.height_m <= 0.0:
            raise ValueError("Tank height must be positive and finite.")
        if not math.isfinite(self.max_working_pressure_bar) or self.max_working_pressure_bar <= 0.0:
            raise ValueError("Max working pressure must be positive and finite.")
        if not math.isfinite(self.proof_pressure_bar) or self.proof_pressure_bar < self.max_working_pressure_bar:
            raise ValueError("Proof pressure must be finite and at least max working pressure.")
        if not math.isfinite(self.effective_bulk_modulus_pa) or self.effective_bulk_modulus_pa <= 0.0:
            raise ValueError("Effective bulk modulus must be positive and finite.")
        if not math.isfinite(self.ambient_pressure_pa) or self.ambient_pressure_pa <= 0.0:
            raise ValueError("Ambient pressure must be positive and finite.")
        if not math.isfinite(self.ambient_temperature_k) or self.ambient_temperature_k <= 0.0:
            raise ValueError("Ambient temperature must be positive and finite.")
        if not math.isfinite(self.liquid_mass_kg) or self.liquid_mass_kg < 0.0:
            raise ValueError("Initial liquid mass must be nonnegative and finite.")

        self.temperature_k = self.ambient_temperature_k
        initial_gas_volume = max(0.0, self.volume_m3 - self.nominal_liquid_volume_m3)
        self.ullage_gas_moles = (
            self.ambient_pressure_pa * initial_gas_volume / (UNIVERSAL_GAS_CONSTANT * self.temperature_k)
        )
        self._recompute_pressure()

    @property
    def nominal_liquid_volume_m3(self) -> float:
        return self.liquid_mass_kg / self.fluid.density_kg_m3

    @property
    def fill_fraction(self) -> float:
        return max(0.0, min(1.0, self.nominal_liquid_volume_m3 / self.volume_m3))

    @property
    def fill_pct(self) -> float:
        return self.fill_fraction * 100.0

    @property
    def ullage_volume_m3(self) -> float:
        return max(0.0, self.volume_m3 - self.nominal_liquid_volume_m3)

    @property
    def pressure_bar(self) -> float:
        return self.pressure_pa * PA_TO_BAR

    @property
    def pressure_gauge_bar(self) -> float:
        return (self.pressure_pa - self.ambient_pressure_pa) * PA_TO_BAR

    @property
    def temperature_c(self) -> float:
        return self.temperature_k - KELVIN_OFFSET

    @property
    def max_working_pressure_pa(self) -> float:
        return self.max_working_pressure_bar * BAR_TO_PA

    @property
    def proof_pressure_pa(self) -> float:
        return self.proof_pressure_bar * BAR_TO_PA

    def pressure_stiffness_pa_per_kg(self) -> float:
        liquid_stiffness = self.effective_bulk_modulus_pa / (self.fluid.density_kg_m3 * self.volume_m3)
        if self.ullage_gas_moles <= 1e-9 or self.ullage_volume_m3 <= 1e-9:
            return liquid_stiffness
        gas_stiffness = self.pressure_pa / (self.fluid.density_kg_m3 * self.ullage_volume_m3)
        return min(gas_stiffness, liquid_stiffness)

    def add_liquid(self, mass_kg: float, inlet_temperature_k: float | None = None) -> float:
        previous_ullage = self.ullage_volume_m3
        new_mass = max(0.0, self.liquid_mass_kg + mass_kg)
        added = new_mass - self.liquid_mass_kg

        if added > 0.0 and inlet_temperature_k is not None:
            total_thermal_mass = new_mass + 0.5
            self.temperature_k = (
                (self.liquid_mass_kg + 0.5) * self.temperature_k + added * inlet_temperature_k
            ) / total_thermal_mass

        self.liquid_mass_kg = new_mass
        new_ullage = self.ullage_volume_m3

        if self.ullage_gas_moles > 1e-6 and previous_ullage > 1e-6 and new_ullage > 1e-6:
            ratio = previous_ullage / new_ullage
            if abs(ratio - 1.0) > 1e-9:
                gas_temp_factor = ratio ** ((ULLAGE_GAMMA - 1.0) * 0.15)
                self.temperature_k = max(150.0, min(450.0, self.temperature_k * gas_temp_factor))

        self._recompute_pressure()
        return added

    def vent(self, vent_valve: Valve, delta_seconds: float) -> float:
        eff_area = vent_valve.effective_area_m2
        if eff_area <= 0.0 or delta_seconds <= 0.0:
            return 0.0

        is_full = self.ullage_gas_moles <= 1e-9 or self.ullage_volume_m3 <= 1e-7
        if self.pressure_pa <= self.ambient_pressure_pa or not is_full:
            return self._exchange_gas(eff_area, delta_seconds)

        self.ullage_gas_moles = 0.0
        return self._release_liquid(eff_area, self.pressure_pa - self.ambient_pressure_pa, delta_seconds)

    def drain(self, drain_valve: Valve, delta_seconds: float) -> float:
        eff_area = drain_valve.effective_area_m2
        if eff_area <= 0.0 or delta_seconds <= 0.0:
            return 0.0
        if self.liquid_mass_kg <= 0.0:
            return self._exchange_gas(eff_area, delta_seconds)

        head = self.fluid.density_kg_m3 * STANDARD_GRAVITY_M_S2 * self.height_m * self.fill_fraction
        return self._release_liquid(eff_area, self.pressure_pa + head - self.ambient_pressure_pa, delta_seconds)

    def _release_liquid(self, eff_area: float, delta_p: float, delta_seconds: float) -> float:
        if delta_p <= 0.0:
            return 0.0
        mass_to_release = eff_area * math.sqrt(2.0 * self.fluid.density_kg_m3 * delta_p) * delta_seconds
        mass_to_release = min(mass_to_release, delta_p / self.pressure_stiffness_pa_per_kg())
        if self.liquid_mass_kg - mass_to_release < 1e-3:
            mass_to_release = self.liquid_mass_kg
        return -self.add_liquid(-mass_to_release) / delta_seconds

    def _exchange_gas(self, eff_area: float, delta_seconds: float) -> float:
        rt = UNIVERSAL_GAS_CONSTANT * self.temperature_k
        gas_density = max(self.pressure_pa, self.ambient_pressure_pa) * self.ullage_molar_mass_kg_mol / rt
        gas_mass_flow = eff_area * math.sqrt(2.0 * gas_density * abs(self.pressure_pa - self.ambient_pressure_pa))
        max_moles = gas_mass_flow * delta_seconds / self.ullage_molar_mass_kg_mol

        excess_moles = self.ullage_gas_moles - self.ambient_pressure_pa * self.ullage_volume_m3 / rt
        moles_out = max(-max_moles, min(max_moles, excess_moles))
        self.ullage_gas_moles -= moles_out
        self._recompute_pressure()
        return moles_out * self.ullage_molar_mass_kg_mol / delta_seconds

    def relax_temperature(self, delta_seconds: float) -> None:
        alpha = 1.0 - math.exp(-delta_seconds / THERMAL_RELAXATION_S)
        self.temperature_k += (self.ambient_temperature_k - self.temperature_k) * alpha
        self._recompute_pressure()

    def _recompute_pressure(self) -> None:
        v_liquid = self.nominal_liquid_volume_m3
        v_tank = self.volume_m3

        if self.ullage_gas_moles <= 1e-9:
            strain = (v_liquid - v_tank) / v_tank
            pressure = self.ambient_pressure_pa + self.effective_bulk_modulus_pa * strain
            self.pressure_pa = max(1.0, self.fluid.vapor_pressure_pa, pressure)
            return

        nrt = self.ullage_gas_moles * UNIVERSAL_GAS_CONSTANT * self.temperature_k
        if v_liquid <= 1e-12:
            self.pressure_pa = max(1.0, nrt / v_tank)
            return

        a = v_liquid / self.effective_bulk_modulus_pa
        b = v_tank - v_liquid * (1.0 + self.ambient_pressure_pa / self.effective_bulk_modulus_pa)
        discriminant = b * b + 4.0 * a * nrt
        self.pressure_pa = max(1.0, (-b + math.sqrt(discriminant)) / (2.0 * a))
