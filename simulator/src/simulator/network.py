from __future__ import annotations

import math
from dataclasses import dataclass, field

from simulator._validate import require_name, require_positive
from simulator.fluid import AMBIENT_PRESSURE_PA, BAR_TO_PA, PA_TO_BAR, Fluid
from simulator.line import Line
from simulator.tank import Tank
from simulator.valve import Valve


@dataclass
class PressureSource:
    name: str
    fluid: Fluid
    pressure_bar: float

    def __post_init__(self) -> None:
        require_name(self.name, "Source name")
        require_positive(self.pressure_bar, "Source pressure")

    @property
    def pressure_pa(self) -> float:
        return self.pressure_bar * BAR_TO_PA


@dataclass
class TankBranch:
    fill_valve: Valve
    fill_line: Line
    tank: Tank
    vent_valve: Valve | None = None
    drain_valve: Valve | None = None
    has_check_valve: bool = False

    def fill_flow_kg_s(self, manifold_pressure_pa: float, fluid: Fluid) -> float:
        flow = _signed_branch_flow(manifold_pressure_pa, self.tank.pressure_pa, self.fill_line, self.fill_valve, fluid)
        return max(0.0, flow) if self.has_check_valve else flow


def _signed_branch_flow(
    upstream_pa: float,
    downstream_pa: float,
    line: Line,
    valve: Valve,
    fluid: Fluid,
) -> float:
    valve_r = valve.resistance(fluid)
    if not math.isfinite(valve_r):
        return 0.0

    net_delta_p = upstream_pa - downstream_pa - line.hydrostatic_head_pa(fluid)
    if abs(net_delta_p) < 1e-6:
        return 0.0

    sign = 1.0 if net_delta_p > 0.0 else -1.0
    abs_dp = abs(net_delta_p)

    flow = math.sqrt(abs_dp / valve_r)
    for _ in range(3):
        total_r = valve_r + line.resistance(fluid, flow)
        flow = math.sqrt(abs_dp / total_r)
    return sign * flow


@dataclass
class ManifoldNetwork:
    source: PressureSource
    main_valve: Valve
    main_line: Line
    branches: list[TankBranch]
    max_substep_s: float = 0.005
    manifold_pressure_pa: float = field(default=AMBIENT_PRESSURE_PA, init=False)

    def __post_init__(self) -> None:
        if not self.branches:
            raise ValueError("ManifoldNetwork requires at least one TankBranch.")
        require_positive(self.max_substep_s, "max_substep_s")
        self.manifold_pressure_pa = self.branches[0].tank.ambient_pressure_pa

    @property
    def manifold_pressure_bar(self) -> float:
        return self.manifold_pressure_pa * PA_TO_BAR

    def step(self, delta_seconds: float) -> None:
        if not math.isfinite(delta_seconds) or delta_seconds <= 0.0:
            return

        substeps = max(1, math.ceil(delta_seconds / self.max_substep_s))
        dt = delta_seconds / substeps

        for _ in range(substeps):
            self._step_once(dt)

    def _step_once(self, dt: float) -> None:
        self.main_valve.step(dt)
        for branch in self.branches:
            for valve in (branch.fill_valve, branch.vent_valve, branch.drain_valve):
                if valve is not None:
                    valve.step(dt)

        p_manifold, _main_flow, branch_flows = self._solve_manifold()
        self.manifold_pressure_pa = p_manifold

        total_flow = 0.0
        for branch, raw_flow in zip(self.branches, branch_flows, strict=True):
            applied = self._apply_branch_flow(branch, p_manifold, raw_flow, dt)
            branch.fill_line.mass_flow_kg_s = applied
            total_flow += applied
            if branch.vent_valve is not None:
                branch.tank.vent(branch.vent_valve, dt)
            if branch.drain_valve is not None:
                branch.tank.drain(branch.drain_valve, dt)
            branch.tank.relax_temperature(dt)
        self.main_line.mass_flow_kg_s = total_flow

    def _solve_manifold(self) -> tuple[float, float, list[float]]:
        fluid = self.source.fluid
        main_open = self.main_valve.effective_area_m2 > 0.0
        open_branches = [b for b in self.branches if b.fill_valve.effective_area_m2 > 0.0]
        zeros = [0.0] * len(self.branches)

        if not open_branches:
            p_manifold = max(1.0, self.source.pressure_pa - self.main_line.hydrostatic_head_pa(fluid)) if main_open else self.manifold_pressure_pa
            return p_manifold, 0.0, zeros

        branch_heads = [b.tank.pressure_pa + b.fill_line.hydrostatic_head_pa(fluid) for b in open_branches]
        if not main_open:
            if all(b.has_check_valve for b in open_branches):
                return max(1.0, min(self.manifold_pressure_pa, *branch_heads)), 0.0, zeros
            if len(open_branches) == 1:
                return max(1.0, branch_heads[0]), 0.0, zeros

        pressures = [*branch_heads]
        if main_open:
            pressures.append(self.source.pressure_pa - self.main_line.hydrostatic_head_pa(fluid))
        p_low = max(1.0, min(pressures))
        p_high = max(p_low + 1.0, max(pressures))

        def residual(p_mid: float) -> float:
            m_in = _signed_branch_flow(self.source.pressure_pa, p_mid, self.main_line, self.main_valve, fluid)
            m_out = sum(b.fill_flow_kg_s(p_mid, fluid) for b in self.branches)
            return m_in - m_out

        for _ in range(36):
            p_mid = 0.5 * (p_low + p_high)
            if residual(p_mid) > 0.0:
                p_low = p_mid
            else:
                p_high = p_mid
            if p_high - p_low < 0.5:
                break

        p_solved = 0.5 * (p_low + p_high)
        main_flow = _signed_branch_flow(self.source.pressure_pa, p_solved, self.main_line, self.main_valve, fluid)
        branch_flows = [b.fill_flow_kg_s(p_solved, fluid) for b in self.branches]
        return p_solved, main_flow, branch_flows

    def _apply_branch_flow(self, branch: TankBranch, manifold_pressure_pa: float, raw_flow: float, dt: float) -> float:
        if abs(raw_flow) < 1e-12:
            return 0.0

        delta_mass = raw_flow * dt
        driving_dp = manifold_pressure_pa - branch.tank.pressure_pa - branch.fill_line.hydrostatic_head_pa(
            self.source.fluid
        )
        stiffness = branch.tank.pressure_stiffness_pa_per_kg()
        if stiffness > 0.0 and driving_dp * delta_mass > 0.0:
            max_mass = 0.5 * abs(driving_dp) / stiffness
            if abs(delta_mass) > max_mass:
                delta_mass = math.copysign(max_mass, delta_mass)

        inlet_temp = self.source.fluid.temperature_k if delta_mass > 0.0 else None
        actual_mass = branch.tank.add_liquid(delta_mass, inlet_temperature_k=inlet_temp)
        return actual_mass / dt
