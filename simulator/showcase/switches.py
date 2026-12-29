from __future__ import annotations

from collections.abc import Mapping, Sequence


class SwitchBank:
    """Stores switch states with operator overrides and optional interlocks."""

    def __init__(
        self,
        names: Sequence[str],
        interlocks: Mapping[str, Mapping[str, bool]] = {},
    ) -> None:
        self.values: dict[str, bool] = {name: False for name in names}
        self._overrides: dict[str, bool] = {}
        self._interlocks = interlocks

    def set(self, name: str, value: bool) -> None:
        if name not in self.values:
            return
        self._overrides[name] = value
        self.values[name] = value
        if value and name in self._interlocks:
            self._overrides.update(self._interlocks[name])

    def read(self, name: str, default: bool) -> bool:
        value = self._overrides.get(name, default)
        self.values[name] = value
        return value

    def states(self) -> dict[str, bool]:
        return {f"{name}_state": value for name, value in self.values.items()}
