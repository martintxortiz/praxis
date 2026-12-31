"""Compares two versions of Praxis. PROGRAM.md, "Comparing two versions", has the method.

python3 qual/compare.py --old old-1.json old-2.json ... --new new-1.json new-2.json ... [--noise noise.json]
"""

import argparse
import json
import statistics
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

MIN_CHANGE_PERCENT = 5.0
MIN_RUNS = 3  # Two sets of one or two values are often apart by chance.
HIGHER_IS_BETTER = ("samples_per_second", "records_per_second", "viewers_within_latency_limit")


@dataclass
class Judgement:
    metric: str
    old: float
    new: float
    change_percent: float
    verdict: str


def change_percent(old: float, new: float) -> float:
    if old == new:
        return 0.0
    return 100 * (new - old) / abs(old) if old else float("inf")


def judge(metric: str, old: Sequence[float], new: Sequence[float], noise_percent: float) -> Judgement:
    old_median, new_median = statistics.median(old), statistics.median(new)
    change = change_percent(old_median, new_median)
    is_apart = max(old) < min(new) or max(new) < min(old)
    if min(len(old), len(new)) < MIN_RUNS:
        verdict = "inconclusive"
    elif abs(change) < max(MIN_CHANGE_PERCENT, noise_percent):
        verdict = "same"
    elif is_apart:
        verdict = "better" if (change > 0) == metric.endswith(HIGHER_IS_BETTER) else "worse"
    else:
        verdict = "inconclusive"
    return Judgement(metric, old_median, new_median, change, verdict)


def read_metrics(files: Sequence[Path]) -> dict[str, list[float]]:
    """One value per metric and file: the median of the repetitions in that file."""
    values: dict[str, list[float]] = {}
    for file in files:
        for metric, repetitions in json.loads(file.read_text())["metrics"].items():
            values.setdefault(metric, []).append(statistics.median(repetitions))
    return values


def compare(old_files: Sequence[Path], new_files: Sequence[Path], noise: dict[str, float]) -> list[Judgement]:
    old, new = read_metrics(old_files), read_metrics(new_files)
    return [judge(metric, old[metric], new[metric], noise.get(metric, 0)) for metric in old if metric in new]


def table(judgements: Sequence[Judgement]) -> str:
    lines = ["| Metric | Old median | New median | Change | Verdict |", "|---|---|---|---|---|"]
    lines += [f"| {item.metric} | {item.old:g} | {item.new:g} | {item.change_percent:+.1f}% | {item.verdict} |" for item in judgements]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description="Prints better, same, worse or inconclusive for each metric.")
    parser.add_argument("--old", nargs="+", type=Path, required=True)
    parser.add_argument("--new", nargs="+", type=Path, required=True)
    parser.add_argument("--noise", type=Path, help="noise.json of a comparison of one commit with itself")
    arguments = parser.parse_args()
    noise = json.loads(arguments.noise.read_text()) if arguments.noise else {}
    print(table(compare(arguments.old, arguments.new, noise)))


if __name__ == "__main__":
    main()
