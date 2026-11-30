"""Illustrative one-way coherent gravitational-wave link. Run with Python 3.

Uses the four-year Robson, Cornish & Liu analytic LISA noise fit
(https://arxiv.org/abs/1803.01944); extrapolations keep this local PSD fixed.
The model uses an adiabatically perturbed circular test-particle orbit.
"""

import math
import random

G = 6.67430e-11
C = 299792458.0
YEAR = 31557600.0
LY = C * YEAR
EARTH = 5.9722e24
SOLAR = 1.98847e30
FREQ = 0.003
BETA = math.pi / 2
TARGET_SNR = 5.0


def lisa_asd(f):
    arm = 2.5e9
    optical = (1.5e-11)**2 * (1 + (0.002 / f)**4)
    acceleration = (3e-15)**2 * (1 + (0.0004 / f)**2) * (1 + (f / 0.008)**4)
    transfer_frequency = C / (2 * math.pi * arm)
    instrument = (10 / 3) / arm**2 * (
        optical + 4 * acceleration / (2 * math.pi * f)**4
    ) * (1 + 0.6 * (f / transfer_frequency)**2)
    foreground = 9e-45 * f**(-7 / 3) * math.exp(
        -f**0.138 - 221 * f * math.sin(521 * f)
    ) * (1 + math.tanh(1680 * (0.00113 - f)))
    return math.sqrt(instrument + foreground)


def link(distance_ly, years):
    duration = years * YEAR
    radius = (G * 10 * SOLAR / (math.pi * FREQ)**2)**(1 / 3)
    speed = math.pi * FREQ * radius
    effective_strain = TARGET_SNR * lisa_asd(FREQ) / math.sqrt(duration)
    # Inclination RMS of the two polarizations, using face-on strain h0.
    mass = effective_strain * C**4 * distance_ly * LY / (
        math.sqrt(4 / 5) * 4 * G * speed**2
    )
    radius_shift = (2 / 3) * radius * BETA / (FREQ * duration)
    force = mass * speed * 2 * math.pi * BETA / (3 * FREQ * duration**2)
    return mass / EARTH, radius_shift, force, force * speed, force * C


def test_decoder(trials=1_000_000):
    # Real inner product of normalized, heterodyned bit waveforms, assuming
    # a preamble supplies carrier phase and timing. PSD is flat across them.
    samples = 8192
    overlap = sum(
        math.cos(BETA * (1 - math.cos(2 * math.pi * k / samples)))
        for k in range(samples)
    ) / samples
    separation = TARGET_SNR * math.sqrt(2 * (1 - overlap))
    predicted = 0.5 * math.erfc(separation / (2 * math.sqrt(2)))
    # White Gaussian noise projected onto the unit template difference is
    # N(0,1). Its sign after adding the data is the optimal binary decision.
    rng = random.Random(431)
    errors = 0
    for _ in range(trials):
        bit = rng.getrandbits(1)
        score = (2 * bit - 1) * separation / 2 + rng.gauss(0, 1)
        errors += int((score > 0) != bit)
    return overlap, predicted, errors, trials


if __name__ == "__main__":
    print(f"Noise ASD = {lisa_asd(FREQ):.4g} Hz^(-1/2)")
    print("ly  yr/bit  Earth_masses  delta_r_m  force_N  mechanical_W  photon_W")
    for distance, years in [(10, 4), (300, 4), (300, 20), (300, 40), (3000, 100)]:
        print(distance, years, *(f"{x:.4g}" for x in link(distance, years)))
    overlap, predicted, errors, trials = test_decoder()
    print(f"Template overlap = {overlap:.3g}, theoretical BER = {predicted:.6g}")
    print(f"Matched-filter Monte Carlo: {errors} errors per {trials} bits")
