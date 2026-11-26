"""Generate a seeded barred-spiral civilization layout using the existing sector registry."""

from __future__ import annotations

import argparse
import csv
import json
import math
import random
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Iterator, NamedTuple

from sim_civ_dynamics import SECTOR_MAX_HEIGHT_LY, SECTOR_RADIUS_LY, sector_id_for_coords


LAYOUT_SEED = 191003357
LAYOUT_SIZE = 10_000
LY_PER_KPC = 3261.56
SOLAR_AZIMUTH = 1.80  # The solar-neighborhood analog's azimuth in the game grid.
# Wegg et al. (2015), https://arxiv.org/abs/1504.01401
BAR_ANGLE = SOLAR_AZIMUTH - math.radians(30)
BAR_HALF_LENGTH = 5 * LY_PER_KPC
BAR_HALF_WIDTH = 2500.0
# Major, intermediate and vertical exponential scales from Wegg & Gerhard (2013).
BULGE_SCALES_KPC = (0.70, 0.44, 0.18)


@dataclass(frozen=True)
class ArmSegment:
    beta_min: int
    beta_max: int
    kink_beta: float
    kink_radius_kpc: float
    pitch_before: float
    pitch_after: float
    width_kpc: float

    def radius_kpc(self, beta: float) -> float:
        pitch = self.pitch_before if beta <= self.kink_beta else self.pitch_after
        return self.kink_radius_kpc * math.exp(-math.radians(beta - self.kink_beta) * math.tan(math.radians(pitch)))

    def trace(self) -> Iterator[tuple[float, float]]:
        for step in range(2 * self.beta_min, 2 * self.beta_max + 1):
            beta = step / 2
            radius = self.radius_kpc(beta) * LY_PER_KPC
            theta = SOLAR_AZIMUTH - math.radians(beta)  # Reid's beta runs clockwise from the Sun.
            yield radius * math.cos(theta), radius * math.sin(theta)


# Kink parameters from Reid et al. (2019), Table 2, https://arxiv.org/html/1910.03357#S10.T2
# Azimuth ranges are extended for the schematic. The Norma-to-Outer bridge uses a separate fit between endpoints.
NORMA = ArmSegment(-35, 62, 18, 4.46, -1.0, 19.5, 0.14)
OUTER = ArmSegment(-430, -289, -342, 12.24, 3.0, 9.4, 0.65)
BRIDGE_PITCH = math.degrees(math.atan(
    math.log(OUTER.radius_kpc(-289) / NORMA.radius_kpc(-35)) / math.radians(254)
))
ARM_SEGMENTS = (
    NORMA,
    ArmSegment(-289, -35, -35, NORMA.radius_kpc(-35), BRIDGE_PITCH, BRIDGE_PITCH, 0.43),
    OUTER,
    ArmSegment(-310, 104, 23, 4.91, 14.1, 12.1, 0.23),  # Scutum–Centaurus
    ArmSegment(-172, 97, 24, 6.04, 17.1, 1.0, 0.27),  # Sagittarius–Carina
    ArmSegment(-132, 188, 40, 8.87, 10.3, 8.7, 0.35),  # Perseus
    ArmSegment(-8, 34, 9, 8.26, 11.4, 11.4, 0.31),  # Local arm
)
# Direct maser azimuth coverage in Reid et al. Table 2, in the same unwrapped coordinates.
# The Norma–Outer bridge is an inferred connection.
ARM_OBSERVED_BETA = ((5, 54), None, (-376, -289), (0, 104), (2, 97), (-23, 115), (-8, 34))


class CivilizationPoint(NamedTuple):
    civilization_id: str
    x_ly: float
    y_ly: float
    z_ly: float
    sector_id: str
    component: str


def arm_sampling_intervals() -> tuple[list[tuple[float, float, float, float, float]], list[float]]:
    intervals = []
    cumulative_weights = []
    total = 0.0
    for arm in ARM_SEGMENTS:
        trace = list(arm.trace())
        for (x, y), (next_x, next_y) in zip(trace, trace[1:]):
            dx, dy = next_x - x, next_y - y
            radius = math.hypot(x + dx / 2, y + dy / 2)
            if radius > SECTOR_RADIUS_LY:
                continue
            intervals.append((x, y, dx, dy, max(0.30, arm.width_kpc) * LY_PER_KPC))
            # Sample by arclength with a broad preference for the game's habitable band.
            total += math.hypot(dx, dy) * math.exp(-0.5 * ((radius - 23000) / 12500) ** 2)
            cumulative_weights.append(total)
    return intervals, cumulative_weights


def generate_layout(count: int, seed: int) -> Iterator[CivilizationPoint]:
    rng = random.Random(seed)
    intervals, weights = arm_sampling_intervals()
    components = rng.choices(("arm", "bar", "interarm"), (0.80, 0.07, 0.13), k=count)
    arm_intervals = iter(rng.choices(intervals, cum_weights=weights, k=components.count("arm")))
    cos_bar, sin_bar = math.cos(BAR_ANGLE), math.sin(BAR_ANGLE)
    for index, component in enumerate(components, start=1):
        if component == "arm":
            x0, y0, dx, dy, width = next(arm_intervals)
            length = math.hypot(dx, dy)
            while True:
                along = rng.random()
                across = rng.gauss(0, width)
                x = x0 + along * dx - across * dy / length
                y = y0 + along * dy + across * dx / length
                if math.hypot(x, y) < SECTOR_RADIUS_LY - 1:
                    break
        elif component == "bar":
            phase = rng.uniform(0, math.tau)
            fraction = rng.random() ** 0.7
            along = fraction * BAR_HALF_LENGTH * math.cos(phase)
            across = fraction * BAR_HALF_WIDTH * math.sin(phase)
            x = along * cos_bar - across * sin_bar
            y = along * sin_bar + across * cos_bar
        else:
            radius = rng.gammavariate(2.0, 9500.0)
            while radius >= SECTOR_RADIUS_LY - 1:
                radius = rng.gammavariate(2.0, 9500.0)
            theta = rng.uniform(0, math.tau)
            x, y = radius * math.cos(theta), radius * math.sin(theta)

        z = rng.gauss(0, 320 if component == "interarm" else 270)
        while abs(z) > SECTOR_MAX_HEIGHT_LY:
            z = rng.gauss(0, 320 if component == "interarm" else 270)
        x, y, z = round(x, 3), round(y, 3), round(z, 3)
        sector = sector_id_for_coords(math.hypot(x, y), math.atan2(y, x), z)
        yield CivilizationPoint(f"CIV-{index:05d}", x, y, z, sector, component)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Output CSV or, with --website-geometry, JavaScript path")
    parser.add_argument("--count", type=int, default=LAYOUT_SIZE)
    parser.add_argument("--seed", type=int, default=LAYOUT_SEED)
    parser.add_argument("--website-geometry", action="store_true", help="Export normalized galaxy geometry for the homepage")
    args = parser.parse_args()
    if args.website_geometry:
        geometry = {
            "solarAzimuth": SOLAR_AZIMUTH,
            "kpcToRadius": LY_PER_KPC / SECTOR_RADIUS_LY,
            "bar": [BAR_HALF_LENGTH / SECTOR_RADIUS_LY, BAR_HALF_WIDTH / SECTOR_RADIUS_LY, BAR_ANGLE],
            "bulgeScales": [scale * LY_PER_KPC / SECTOR_RADIUS_LY for scale in BULGE_SCALES_KPC],
            "arms": [
                {**asdict(arm), "observedBeta": observed}
                for arm, observed in zip(ARM_SEGMENTS, ARM_OBSERVED_BETA, strict=True)
            ],
        }
        args.output.write_text(
            "// Generated by scripts/calibration/generate_civilization_layout.py --website-geometry\n"
            f"window.StarsGalaxyGeometry = {json.dumps(geometry, separators=(',', ':'))};\n",
            encoding="utf-8",
        )
        return
    if args.count < 1:
        parser.error("--count must be positive")
    with args.output.open("w", newline="", encoding="utf-8") as output:
        writer = csv.writer(output)
        writer.writerow(CivilizationPoint._fields)
        writer.writerows(generate_layout(args.count, args.seed))


if __name__ == "__main__":
    main()
