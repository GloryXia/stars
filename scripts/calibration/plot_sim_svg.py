#!/usr/bin/env python3
"""
Generate dark-mode 6-panel calibration SVG from sim_results.json (GDD v0.17.0).
Includes survival, scale trajectory K(t), non-linear point speed v_E(t),
cumulative evolution points E_cum(t), systemic fragility SDI(t), and multi-messenger lock rate.
"""
from __future__ import annotations

import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
IN_JSON = os.path.join(HERE, "sim_results.json")
OUT_SVG = os.path.join(HERE, "sim_curves.svg")

STRATEGIES = [
    ("balanced", "Balanced", "#4CF2A0", "none"),
    ("obs_rusher", "Obs-Rusher (Sensor Blitz)", "#C084FC", "6,3"),
    ("system_hermit", "System Hermit (No Interstellar)", "#38BDF8", "none"),
    ("expander", "Blind Expander (No Def/Gov)", "#F59E0B", "none"),
    ("planet_hermit", "Planet Hermit (No Off-World)", "#F43F5E", "none"),
]

W, H = 1140, 1210


def lerp_x(t: float, px: float, pw: float) -> float:
    return px + (t / 5000.0) * pw


def lerp_y(val: float, ymin: float, ymax: float, py: float, ph: float) -> float:
    clamped = max(ymin, min(ymax, val))
    return py + ph - ((clamped - ymin) / (ymax - ymin)) * ph


def main() -> None:
    with open(IN_JSON, "r", encoding="utf-8") as f:
        data = json.load(f)

    curves = data["ensemble_curves"]
    summary = data["summary"]
    fit = data["human_curve_fit"]
    sector_count = data["sector_registry_summary"]["total_addressed_sectors"]

    svg: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">',
        '<defs>',
        '<style>',
        '  text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", sans-serif; }',
        '  .title { fill: #F8FAFC; font-size: 19px; font-weight: 700; }',
        '  .subtitle { fill: #94A3B8; font-size: 12px; }',
        '  .panel-title { fill: #E2E8F0; font-size: 14px; font-weight: 600; }',
        '  .axis-label { fill: #94A3B8; font-size: 11px; }',
        '  .grid { stroke: #1E293B; stroke-width: 1; }',
        '  .axis { stroke: #475569; stroke-width: 1.2; }',
        '  .legend { fill: #CBD5E1; font-size: 11.5px; font-weight: 500; }',
        '  .note { fill: #94A3B8; font-size: 10.5px; }',
        '</style>',
        '</defs>',
        f'<rect width="{W}" height="{H}" fill="#0B1018"/>',
        '<text x="75" y="34" class="title">Beyond the Light Cone (v0.18.0) — 5-Strategy Continuous Galactic Ensemble (N = 1,000 / strategy, Unattended No-L1)</text>',
        (
            f'<text x="75" y="54" class="subtitle">'
            f'{sector_count:,} Numbered Sectors (GHZ Birth Weight + Instability Index) | Human Curve Fit R2_log = {fit["r2_log"]:.4f} | '
            f'Single-Planet Biosphere Bottleneck + Realistic Astrophysical Hazards'
            f'</text>'
        ),
    ]

    # Top Legend (2 clean non-overlapping rows)
    legend_coords = [
        (75, 76),
        (360, 76),
        (705, 76),
        (75, 98),
        (410, 98),
    ]
    for idx, (key, label, color, dash) in enumerate(STRATEGIES):
        lx, ly = legend_coords[idx]
        dash_attr = f' stroke-dasharray="{dash}"' if dash != "none" else ""
        surv = summary[key]["survival_5000yr"] * 100
        svg.append(f'<line x1="{lx}" y1="{ly - 4}" x2="{lx + 22}" y2="{ly - 4}" stroke="{color}" stroke-width="2.5"{dash_attr}/>')
        svg.append(f'<text x="{lx + 28}" y="{ly}" class="legend">{label} ({surv:.1f}%)</text>')

    panels = [
        ("A. Civilization Survival Curve  S(t)", 75, 134, 455, 260, 0.0, 100.0, "%", "surv_pct"),
        ("B. Mean Civilization Scale  K(t)  [K0 = 0.56]", 625, 134, 455, 260, 0.50, 2.00, "K", "mean_k"),
        ("C. Mean Point Accrual Speed  v_E(t)  [pts / 100 sim yr]", 75, 474, 455, 260, 0.0, 3.0, "", "mean_v_e"),
        ("D. Mean Cumulative Earned Points  E_cum(t)", 625, 474, 455, 260, 0.0, 100.0, " pts", "mean_e_cum"),
        ("E. Mean Systemic Fragility  SDI(t)", 75, 814, 455, 260, 0.0, 100.0, "%", "mean_sdi"),
        ("F. Multi-Messenger Neighbor Lock Rate  P(Lock)", 625, 814, 455, 260, 0.0, 80.0, "%", "lock_pct"),
    ]

    y_ticks_map = {
        "surv_pct": [0, 20, 40, 60, 80, 100],
        "mean_k": [0.56, 0.73, 0.86, 1.05, 1.35, 1.65, 2.00],
        "mean_v_e": [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0],
        "mean_e_cum": [0, 25, 50, 75, 100],
        "mean_sdi": [0, 20, 40, 60, 80, 100],
        "lock_pct": [0, 20, 40, 60, 80],
    }

    for title, px, py, pw, ph, ymin, ymax, unit, field in panels:
        svg.append(f'<rect x="{px}" y="{py}" width="{pw}" height="{ph}" rx="6" fill="#121A26" stroke="#24344A"/>')
        svg.append(f'<text x="{px}" y="{py - 12}" class="panel-title">{title}</text>')

        for yt in y_ticks_map[field]:
            yy = lerp_y(yt, ymin, ymax, py, ph)
            svg.append(f'<line x1="{px}" y1="{yy:.1f}" x2="{px + pw}" y2="{yy:.1f}" class="grid"/>')
            lbl = f"{yt:.2f}" if field == "mean_k" else (f"{yt:.1f}" if field == "mean_v_e" else f"{int(yt)}{unit}")
            svg.append(f'<text x="{px - 8}" y="{yy + 4:.1f}" text-anchor="end" class="axis-label">{lbl}</text>')

        for xt in [0, 1000, 2000, 3000, 4000, 5000]:
            xx = lerp_x(xt, px, pw)
            svg.append(f'<line x1="{xx:.1f}" y1="{py}" x2="{xx:.1f}" y2="{py + ph}" class="grid"/>')
            svg.append(f'<text x="{xx:.1f}" y="{py + ph + 16}" text-anchor="middle" class="axis-label">{xt}y</text>')

        # Reference lines
        if field == "mean_k":
            for ref_k, ref_lbl in [(0.73, "Crit Ref K=0.73"), (0.86, "1-Planet Cap 0.86"), (1.05, "System Cap 1.05")]:
                ry = lerp_y(ref_k, ymin, ymax, py, ph)
                svg.append(f'<line x1="{px}" y1="{ry:.1f}" x2="{px + pw}" y2="{ry:.1f}" stroke="#38BDF8" stroke-width="1" stroke-dasharray="3,3" opacity="0.45"/>')
                svg.append(f'<text x="{px + pw - 6}" y="{ry - 3:.1f}" text-anchor="end" class="note" style="fill:#38BDF8;opacity:0.8">{ref_lbl}</text>')
        elif field == "mean_e_cum":
            ry = lerp_y(75.0, ymin, ymax, py, ph)
            svg.append(f'<line x1="{px}" y1="{ry:.1f}" x2="{px + pw}" y2="{ry:.1f}" stroke="#FBBF24" stroke-width="1.1" stroke-dasharray="4,3" opacity="0.75"/>')
            svg.append(f'<text x="{px + 8}" y="{ry - 4:.1f}" class="note" style="fill:#FBBF24">Max 5-Branch Tech Cap (75 pts)</text>')

        svg.append(f'<line x1="{px}" y1="{py}" x2="{px}" y2="{py + ph}" class="axis"/>')
        svg.append(f'<line x1="{px}" y1="{py + ph}" x2="{px + pw}" y2="{py + ph}" class="axis"/>')

        for key, _, color, dash in STRATEGIES:
            c = curves[key]
            pts = []
            for tv, yv in zip(c["t"], c[field]):
                if yv is None:
                    continue
                xx = lerp_x(tv, px, pw)
                yy = lerp_y(yv, ymin, ymax, py, ph)
                pts.append(f"{xx:.1f},{yy:.1f}")
            dash_attr = f' stroke-dasharray="{dash}"' if dash != "none" else ""
            if pts:
                svg.append(f'<polyline fill="none" stroke="{color}" stroke-width="2.2"{dash_attr} points="{" ".join(pts)}"/>')

        # Panel annotations (read dynamically from sim_results.json, aligned beside each curve)
        if field == "surv_pct":
            regimes = data.get("regime_comparison", {})
            annots = [
                ("system_hermit", "System Hermit", 24, "#38BDF8"),
                ("balanced", "Balanced", 50, "#4CF2A0"),
                ("expander", "Expander", 100, "#F59E0B"),
                ("planet_hermit", "Planet Hermit", 160, "#F43F5E"),
                ("obs_rusher", "Obs-Rusher", 228, "#C084FC"),
            ]
            for s_key, s_name, y_off, col in annots:
                s_no_l1 = summary[s_key]["survival_5000yr"] * 100.0
                s_l1 = regimes.get(s_key, {}).get("l1_armed_with_plan", {}).get("surv_5000yr")
                l1_txt = f" (L1: {s_l1 * 100.0:.1f}%)" if s_l1 is not None else ""
                x_off = px + 265 if s_key == "planet_hermit" else px + 240
                svg.append(f'<text x="{x_off}" y="{py + y_off}" class="note" style="fill:{col}">{s_name}: {s_no_l1:.1f}%{l1_txt}</text>')
        elif field == "mean_v_e":
            svg.append(f'<text x="{px + 12}" y="{py + 20}" class="note">Ensemble mean of +/-65% OU, harmonic &amp; jump ripples</text>')
        elif field == "mean_sdi":
            svg.append(f'<text x="{px + 12}" y="{py + 20}" class="note">Threshold &gt;= 38% triggers Cold War fragility risk</text>')
            ry_sdi = lerp_y(38.0, ymin, ymax, py, ph)
            svg.append(f'<line x1="{px}" y1="{ry_sdi:.1f}" x2="{px + pw}" y2="{ry_sdi:.1f}" stroke="#F59E0B" stroke-width="1" stroke-dasharray="4,3" opacity="0.65"/>')
        elif field == "lock_pct":
            svg.append(f'<text x="{px + 12}" y="{py + 20}" class="note">EM (R_diss) + 1/r GW &gt;=3-star triangulation</text>')

    svg.append(
        f'<text x="75" y="{H - 22}" class="note">'
        f'Sim Engine: scripts/calibration/sim_civ_dynamics.py ({sector_count:,} Numbered Galactic Sectors + Continuous Physical Hazards, EM/nu/GW + 0.10c Expeditions) | 5,000 sim yr | dt = 5y'
        f'</text>'
    )
    svg.append('</svg>')

    with open(OUT_SVG, "w", encoding="utf-8") as f:
        f.write("\n".join(svg))
    print(f"Wrote {OUT_SVG} ({len(svg)} lines)")


if __name__ == "__main__":
    main()
