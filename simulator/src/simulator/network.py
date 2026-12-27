"""Coupled manifold network connecting a pressure source to tank branches."""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from simulator.fluid import AMBIENT_PRESSURE_PA, BAR_TO_PA, PA_TO_BAR, Fluid
from simulator.line import Line
from simulator.tank import Tank
from simulator.valve import Valve


@dataclass
class PressureSource:
    """Regulated fluid supply maintaining a target upstream pressure."""

    name: str
    fluid: Fluid
    pressure_bar: float
    temperature_k: float | None = None

    def __post_init__(self) -> None:
        if not self.name:
            raise ValueError("Source name must be non-empty.")
        if not math.isfinite(self.pressure_bar) or self.pressure_bar <= 0.0:
            raise ValueError("Source pressure must be positive and finite.")
        if self.temperature_k is not None and (
            not math.isfinite(self.temperature_k) or self.temperature_k <= 0.0
        ):
            raise ValueError("Source temperature must be positive and finite.")

    @property
    def pressure_pa(self) -> float:
        return self.pressure_bar * BAR_TO_PA

    @property
    def fluid_temperature_k(self) -> float:
        return self.temperature_k if self.temperature_k is not None else self.fluid.temperature_k


@dataclass
class TankBranch:
    """Fill branch from the shared manifold to a single tank."""

    fill_valve: Valve
    fill_line: Line
    tank: Tank
    vent_valve: Valve | None = None
    drain_valve: Valve | None = None
    has_check_valve: bool = False
    vent_flow_kg_s: float = field(default=0.0, init=False)
    drain_flow_kg_s: float = field(default=0.0, init=False)

    def fill_flow_kg_s(self, manifold_pressure_pa: float, fluid: Fluid) -> float:
        """Flow from the manifold into the tank. A check valve blocks flow back into the manifold."""
        flow = _signed_branch_flow(manifold_pressure_pa, self.tank.pressure_pa, self.fill_line, self.fill_valve, fluid)
        return max(0.0, flow) if self.has_check_valve else flow


def _signed_branch_flow(
    upstream_pa: float,
    downstream_pa: float,
    line: Line,
    valve: Valve,
    fluid: Fluid,
) -> float:
    """Solve steady mass flow through a line and valve in series."""
    valve_r = valve.resistance(fluid)
    if not math.isfinite(valve_r):
        return 0.0

    net_delta_p = upstream_pa - downstream_pa - line.hydrostatic_head_pa(fluid)
    if abs(net_delta_p) < 1e-6:
        return 0.0

    sign = 1.0 if net_delta_p > 0.0 else -1.0
    abs_dp = abs(net_delta_p)

    # Fixed-point refinement updates the Reynolds-dependent line friction factor.
    flow = math.sqrt(abs_dp / valve_r)
    for _ in range(3):
        total_r = valve_r + line.resistance(fluid, flow)
        flow = math.sqrt(abs_dp / total_r)
    return sign * flow


@dataclass
class ManifoldNetwork:
    """Shared supply line splitting at a manifold junction into tank branches.

    Solves the mass-conserving manifold junction pressure every substep so
    opening multiple tank fill valves produces realistic pressure sag and
    flow sharing, and opening two tank valves with the main valve closed
    allows cross-flow equalization unless the branches have check valves.
    """

    source: PressureSource
    main_valve: Valve
    main_line: Line
    branches: list[TankBranch]
    max_substep_s: float = 0.005
    manifold_pressure_pa: float = field(default=AMBIENT_PRESSURE_PA, init=False)

    def __post_init__(self) -> None:
        if not self.branches:
            raise ValueError("ManifoldNetwork requires at least one TankBranch.")
        if not math.isfinite(self.max_substep_s) or self.max_substep_s <= 0.0:
            raise ValueError("max_substep_s must be positive and finite.")
        self.manifold_pressure_pa = self.branches[0].tank.ambient_pressure_pa

    @property
    def manifold_pressure_bar(self) -> float:
        return self.manifold_pressure_pa * PA_TO_BAR

    def step(self, delta_seconds: float) -> None:
        """Advance valve travel and fluid states over delta_seconds."""
        if not math.isfinite(delta_seconds) or delta_seconds <= 0.0:
            return

        substeps = max(1, math.ceil(delta_seconds / self.max_substep_s))
        dt = delta_seconds / substeps

        for _ in range(substeps):
            self._step_once(dt)

    def _step_once(self, dt: float) -> None:
        self.main_valve.step(dt)
        for branch in self.branches:
            branch.fill_valve.step(dt)
            if branch.vent_valve is not None:
                branch.vent_valve.step(dt)
            if branch.drain_valve is not None:
                branch.drain_valve.step(dt)

        p_manifold, main_flow, branch_flows = self._solve_manifold()
        self.manifold_pressure_pa = p_manifold
        self.main_line.record_state(self.source.pressure_pa, p_manifold, main_flow)

        # Apply liquid transfer with stiffness-aware clamping to prevent numeric overshoot.
        for branch, raw_flow in zip(self.branches, branch_flows, strict=True):
            actual_flow = self._apply_branch_flow(branch, p_manifold, raw_flow, dt)
            branch.fill_line.record_state(p_manifold, branch.tank.pressure_pa, actual_flow)

            if branch.vent_valve is not None:
                branch.vent_flow_kg_s = branch.tank.vent(branch.vent_valve, dt)
            else:
                branch.vent_flow_kg_s = 0.0
            if branch.drain_valve is not None:
                branch.drain_flow_kg_s = branch.tank.drain(branch.drain_valve, dt)

            branch.tank.relax_temperature(dt)

    def _solve_manifold(self) -> tuple[float, float, list[float]]:
        """Find junction pressure where inflow from source equals sum of branch outflows."""
        fluid = self.source.fluid
        main_open = self.main_valve.effective_area_m2 > 0.0
        open_branches = [b for b in self.branches if b.fill_valve.effective_area_m2 > 0.0]

        if not main_open and not open_branches:
            # All valves closed: hold current manifold pressure with zero flow.
            return self.manifold_pressure_pa, 0.0, [0.0 for _ in self.branches]

        if main_open and not open_branches:
            # Main valve open into dead-ended manifold: pressurize to source minus elevation head.
            p_deadhead = max(1.0, self.source.pressure_pa - self.main_line.hydrostatic_head_pa(fluid))
            return p_deadhead, 0.0, [0.0 for _ in self.branches]

        if not main_open and all(b.has_check_valve for b in open_branches):
            # Nothing feeds the manifold. Its pressure drops to the lowest tank, and check valves stop any flow back.
            tank_pressures = [b.tank.pressure_pa + b.fill_line.hydrostatic_head_pa(fluid) for b in open_branches]
            return max(1.0, min(self.manifold_pressure_pa, *tank_pressures)), 0.0, [0.0 for _ in self.branches]

        if not main_open and len(open_branches) == 1:
            # Single branch open with main closed: manifold equalizes with that tank.
            only = open_branches[0]
            p_eq = max(1.0, only.tank.pressure_pa + only.fill_line.hydrostatic_head_pa(fluid))
            return p_eq, 0.0, [0.0 for _ in self.branches]

        # Bracket manifold pressure across all connected node pressures.
        pressures = [b.tank.pressure_pa + b.fill_line.hydrostatic_head_pa(fluid) for b in open_branches]
        if main_open:
            pressures.append(self.source.pressure_pa - self.main_line.hydrostatic_head_pa(fluid))
        p_low = max(1.0, min(pressures))
        p_high = max(p_low + 1.0, max(pressures))

        def residual(p_mid: float) -> float:
            m_in = _signed_branch_flow(self.source.pressure_pa, p_mid, self.main_line, self.main_valve, fluid)
            m_out = sum(b.fill_flow_kg_s(p_mid, fluid) for b in self.branches)
            return m_in - m_out

        # Residual decreases monotonically with p_mid; bisection converges to under 1 Pa.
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

        inlet_temp = self.source.fluid_temperature_k if delta_mass > 0.0 else None
        actual_mass = branch.tank.add_liquid(delta_mass, inlet_temperature_k=inlet_temp)
        return actual_mass / dt
