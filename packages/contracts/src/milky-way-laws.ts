/**
 * Immutable objective physical laws and Milky Way astrophysical constants.
 * Exposed read-only to the Admin Console as scientific ground truth — never editable at runtime.
 */
export const MILKY_WAY_LAWS = {
  galaxy: {
    sector_radius_ly: 50_000,
    solar_galactocentric_r_ly: 26_600,
    thin_disk_radial_scale_ly: 9_500,
    thin_disk_vertical_scale_ly: 750,
    thick_disk_vertical_scale_ly: 2_900,
    thick_disk_local_fraction: 0.12,
    solar_neighborhood_rho_stars_per_ly3: 0.00385,
    spiral_arm_count: 4,
    sector_count_total: 9_999,
    main_sequence_imf: {
      M: 0.76,
      K: 0.12,
      G: 0.076,
      F: 0.03,
      A: 0.011,
      B: 0.003,
    },
  },
  relativity_and_lightcone: {
    signal_speed_ly_per_yr: 1.0,
    expedition_speed_c: 0.1,
    em_neutrino_flux_law: '1 / d^2',
    gw_strain_law: '1 / d',
    causal_horizon_rule: 't_arrive = t_emit + d / c',
  },
  thermodynamics_and_dyson: {
    solar_luminosity_w: 3.828e26,
    stefan_boltzmann_w_m2_k4: 5.670374419e-8,
    au_meters: 149_597_870_700,
    solar_blackbody_1au_k: 278.55,
    structural_temp_limit_k: 1_200,
    min_orbit_au_floor: 0.25,
    min_passive_radiator_k_floor: 40,
    kardashev_formula: 'P_W = 10^(6 + 10 * K)',
  },
  astrophysical_hazards: {
    sn_ionizing_extinction_fluence_j_m2: 1.0e5,
    sn_reference_distance_ly: 25,
    sn_scan_radius_ly: 60,
    grb_jet_half_angle_deg: 5,
    grb_on_axis_amplification: 120,
    grb_distance_range_ly: [300, 4_500] as const,
    magnetar_distance_range_ly: [15, 150] as const,
    oort_flyby_scaling: 'proportional to local rho_star / rho_solar',
    ms_luminosity_law: 'Gough (1981): L(u) = L_0 / [1 + 0.4 * (1 - u / 0.46)], tau_MS = 10 Gyr * M^(-2.5)',
  },
} as const;

export type MilkyWayLaws = typeof MILKY_WAY_LAWS;
