"""Reproducible physics checks for Dyson swarm thermodynamics and Nicoll-Dyson beams.

Run from the repository root with Python 3:
    python3 scripts/calibration/dyson_beam_link.py

Covers:
1. Orbital irradiance, passive radiative equilibrium temperatures, and radiator-to-collector
   area ratios under the Stefan-Boltzmann law.
2. Coherent phased-array vs. incoherent element-mirror diffraction limits at lambda = 1 um.
3. Unguided ephemeris lead error (sigma_v * d / c) and resulting fluence against the
   prototype kill threshold (Phi_kill_0 = 2.0e16 J/m^2).
"""

import math

C = 299_792_458.0
YEAR = 31_557_600.0
LY = C * YEAR
AU = 149_597_870_700.0
L_SUN = 3.828e26
SIGMA_SB = 5.670374419e-8

# Prototype §7.3 Nicoll-Dyson beam baseline parameters.
LAMBDA_M = 1.0e-6
KAPPA_LASER_PER_LY = 5.0e-4
P_BEAM_IN_W = 2.0e26
ETA_BEAM = 0.50
P_EFF_W = P_BEAM_IN_W * ETA_BEAM
D_COHERENT_M = 3.0e10  # ~0.20 AU
T_DWELL_S = YEAR
PHI_KILL_0 = 2.0e16


def orbital_thermodynamics(radius_au: float, luminosity_solar: float = 1.0):
    """Return irradiance (W/m^2), spherical blackbody T_bb (K), and 1-sided flat radiator T_flat (K)."""
    r_m = radius_au * AU
    irradiance = (luminosity_solar * L_SUN) / (4.0 * math.pi * r_m**2)
    t_bb = (irradiance / (4.0 * SIGMA_SB)) ** 0.25
    t_flat_1side = (irradiance / SIGMA_SB) ** 0.25
    t_flat_2side = (irradiance / (2.0 * SIGMA_SB)) ** 0.25
    return irradiance, t_bb, t_flat_2side, t_flat_1side


def radiator_area_ratio(irradiance_w_m2: float, t_rad_k: float) -> float:
    """Minimum radiator area per unit absorbing area to reject absorbed flux at T_rad."""
    return irradiance_w_m2 / (SIGMA_SB * t_rad_k**4)


def beam_fluence(
    distance_ly: float,
    aperture_m: float,
    vel_sigma_mps: float,
    p_eff_w: float = P_EFF_W,
    dwell_s: float = T_DWELL_S,
):
    """Compute diffraction radius, ephemeris lead radius, effective spot, irradiance, and fluence."""
    d_m = distance_ly * LY
    r_diff = 1.22 * LAMBDA_M * d_m / aperture_m
    r_lead = vel_sigma_mps * (distance_ly * YEAR)
    r_spot = max(r_diff, r_lead)
    attenuation = math.exp(-KAPPA_LASER_PER_LY * distance_ly)
    irradiance = (p_eff_w * attenuation) / (math.pi * r_spot**2)
    fluence = irradiance * dwell_s
    return r_diff, r_lead, r_spot, irradiance, fluence


def max_velocity_error_for_spot(distance_ly: float, target_spot_m: float) -> float:
    """Maximum unguided transverse velocity uncertainty (m/s) keeping sigma_v * (d/c) <= target_spot."""
    return target_spot_m / (distance_ly * YEAR)


if __name__ == "__main__":
    print("=== 1. Orbital Thermodynamics (1 L_sun) ===")
    print("r_AU   S(W/m^2)    T_bb(K)  T_2side(K)  T_1side(K)  A_rad/A_col(300K)  A_rad/A_col(100K)  A_rad/A_col(40K)")
    for r in [0.25, 0.5, 1.0, 2.0, 4.0, 8.0]:
        s, t_bb, t2, t1 = orbital_thermodynamics(r, 1.0)
        print(
            f"{r:4.2f}  {s:10.1f}  {t_bb:7.1f}  {t2:10.1f}  {t1:10.1f}"
            f"  {radiator_area_ratio(s, 300):17.3g}  {radiator_area_ratio(s, 100):17.3g}  {radiator_area_ratio(s, 40):16.3g}"
        )

    print("\n=== 2. Coherent (0.20 AU) vs Incoherent (10 km / 100 km elements), P_eff = 1e26 W ===")
    print("mode                  d_ly    sigma_v(m/s)  r_diff(m)   r_lead(m)   r_spot(m)   I(W/m^2)    Phi(J/m^2)  Phi/Phi_kill0")
    cases = [
        ("coherent_0.2AU", 4.22, 0.01, D_COHERENT_M),
        ("coherent_0.2AU", 50.0, 0.01, D_COHERENT_M),
        ("coherent_0.2AU", 300.0, 0.01, D_COHERENT_M),
        ("coherent_0.2AU", 3000.0, 0.01, D_COHERENT_M),
        ("coherent_0.2AU", 3000.0, 1.0, D_COHERENT_M),
        ("coherent_0.2AU", 3000.0, 1e-4, D_COHERENT_M),
        ("incoherent_10km", 4.22, 0.0, 1.0e4),
        ("incoherent_10km", 50.0, 0.0, 1.0e4),
        ("incoherent_10km", 300.0, 0.0, 1.0e4),
        ("incoherent_10km", 3000.0, 0.0, 1.0e4),
        ("incoherent_100km", 3000.0, 0.0, 1.0e5),
    ]
    for name, d_ly, sv, ap in cases:
        r_diff, r_lead, r_spot, irr, phi = beam_fluence(d_ly, ap, sv)
        print(
            f"{name:20s}  {d_ly:6.2f}  {sv:12.4g}  {r_diff:10.3g}  {r_lead:10.3g}  {r_spot:10.3g}"
            f"  {irr:10.3g}  {phi:10.3g}  {phi / PHI_KILL_0:13.3g}"
        )

    print("\n=== 3. Ephemeris Velocity Precision Needed for r_spot <= 1e7 m (core kill) / 1e8 m (planetary) ===")
    for d_ly in [4.22, 50.0, 300.0, 1440.0, 3000.0]:
        v_core = max_velocity_error_for_spot(d_ly, 1.0e7)
        v_planet = max_velocity_error_for_spot(d_ly, 1.0e8)
        print(f"d = {d_ly:6.2f} ly: sigma_v(1e7 m) <= {v_core:.4g} m/s, sigma_v(1e8 m) <= {v_planet:.4g} m/s")

    print("\n=== 4. Realistic 1% Solar Dyson Capture (P_eff = 1.91e24 W) at Close Neighbor Distances ===")
    p_eff_1pct = 0.01 * L_SUN * ETA_BEAM
    for d_ly, sv in [(4.22, 0.01), (10.0, 0.01), (50.0, 0.01), (300.0, 0.01)]:
        r_diff, r_lead, r_spot, irr, phi = beam_fluence(d_ly, 1.0e4, sv, p_eff_w=p_eff_1pct)
        print(
            f"1% swarm + 10km mirrors @ {d_ly:5.2f} ly (sv={sv} m/s): "
            f"r_spot={r_spot:.3g} m, I={irr:.3g} W/m^2, Phi={phi:.3g} J/m^2 ({phi / PHI_KILL_0:.3g}x kill0)"
        )
