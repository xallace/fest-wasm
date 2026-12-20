//! Classical Basquin (1910) synthetic log-log S-N fatigue curve and Peterson (1959)
//! notch sensitivity relation.

use serde::{Deserialize, Serialize};

use crate::haigh_diagram::{haigh_point, HaighModel};

/// Errors produced by S-N curve generation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum FatigueError {
    InvalidParameter(&'static str),
}

/// Classical Peterson (1959) notch sensitivity `q = 1 / (1 + a / r)` and fatigue notch factor `K_f`.
pub fn peterson_kf(k_t: f64, notch_radius_mm: f64, peterson_a_mm: f64) -> Result<(f64, f64), FatigueError> {
    if !(k_t >= 1.0 && notch_radius_mm > 0.0 && peterson_a_mm >= 0.0) {
        return Err(FatigueError::InvalidParameter(
            "Require k_t >= 1, notch_radius_mm > 0, and peterson_a_mm >= 0.",
        ));
    }
    let q = 1.0 / (1.0 + peterson_a_mm / notch_radius_mm);
    let k_f = 1.0 + q * (k_t - 1.0);
    Ok((q, k_f))
}

/// Basquin (1910) finite-life cycle count `N = N_D * (sigma_a / sigma_end)^(-k)` (`None` if endurance-safe).
pub fn basquin_life_cycles(sigma_a: f64, sigma_end: f64, n_d: f64, k_slope: f64) -> Option<f64> {
    if sigma_a <= sigma_end || sigma_end <= 0.0 {
        None
    } else {
        Some(n_d * (sigma_a / sigma_end).powf(-k_slope))
    }
}

/// Input for synthetic log-log Basquin S-N curve evaluation.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct SnCurveInput {
    /// Fully reversed (`R = -1`) specimen endurance limit [MPa].
    pub sigma_w_mpa: f64,
    /// Yield strength `R_e` / `R_p0.2` [MPa].
    pub r_e_mpa: f64,
    /// Ultimate tensile strength `R_m` [MPa].
    pub r_m_mpa: f64,
    /// Surface finish factor `k_surf` in `(0, 1]`.
    pub k_surf: f64,
    /// Size factor `k_size` in `(0, 1]`.
    pub k_size: f64,
    /// Optional additional knockdown factor `k_misc` in `(0, 1]` (default `1.0`).
    pub k_misc: Option<f64>,
    /// Optional elastic stress concentration factor `K_t >= 1` for local yield check (default `k_f`).
    pub k_t: Option<f64>,
    /// Fatigue notch factor `K_f >= 1`.
    pub k_f: f64,
    /// Static plastic-collapse load factor `L` (default `1.0`).
    pub load_factor_l: Option<f64>,
    /// Ductile (`true`, default) or brittle (`false`) static ultimate check.
    pub ductile: Option<bool>,
    /// Mean-stress Haigh model (default `Piecewise { m: 0.3, m_prime: None }`).
    pub mean_stress_model: Option<HaighModel>,
    /// Knee cycle count `N_D` (e.g. `1e6` or `2e6`).
    pub n_d: f64,
    /// Inverse Basquin slope `k > 0`.
    pub k_slope: f64,
    /// Nominal mean stress `sigma_mn` [MPa] (default `0.0`).
    #[serde(default)]
    pub sigma_mn_mpa: f64,
    /// Nominal alternating stress amplitude `sigma_an` [MPa].
    pub sigma_an_mpa: f64,
    pub n_min: Option<f64>,
    pub n_max: Option<f64>,
    pub n_points: Option<usize>,
}

/// Characteristic point `(N, sigma_an)` on the S-N diagram.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct SnPoint {
    pub n: f64,
    pub sigma_an_mpa: f64,
}

/// Sampled point along the S-N curve with regime tag.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct SnCurvePoint {
    pub n: f64,
    pub sigma_an_mpa: f64,
    /// `"static"`, `"finite"`, or `"endurance"`.
    pub regime: &'static str,
}

/// Operating point on the S-N diagram (`n = None` when endurance-safe).
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct SnOperatingPoint {
    pub n: Option<f64>,
    pub sigma_an_mpa: f64,
    pub endurance_safe: bool,
}

/// Complete synthetic S-N curve and safety factor result.
#[derive(Debug, Clone, Serialize)]
pub struct SnCurveResult {
    /// Modified smooth-component endurance limit `sigma_w * k_surf * k_size * k_misc` [MPa].
    pub sigma_w_comp_mpa: f64,
    /// Mean-stress adjusted smooth allowable amplitude [MPa].
    pub sigma_a_smooth_mpa: f64,
    /// Notched component nominal endurance limit `sigma_a_smooth / k_f` [MPa].
    pub sigma_an_endurance_mpa: f64,
    /// Static ultimate amplitude ceiling `sigma_an_static` [MPa].
    pub sigma_an_static_mpa: f64,
    pub s_endurance: Option<f64>,
    pub s_yield: Option<f64>,
    pub s_ultimate: Option<f64>,
    /// Predicted finite life cycles `N_B` (`None` when endurance-safe).
    pub life_cycles: Option<f64>,
    pub endurance_safe: bool,
    pub n_d: f64,
    pub k_slope: f64,
    pub knee_endurance: SnPoint,
    pub knee_static: Option<SnPoint>,
    pub operating_point: SnOperatingPoint,
    pub curve: Vec<SnCurvePoint>,
}

/// Computes the synthetic Basquin (1910) S-N curve, endurance/yield/ultimate safeties,
/// and log-spaced curve points including exact knees.
pub fn compute_sn_curve(input: SnCurveInput) -> Result<SnCurveResult, FatigueError> {
    let k_misc = input.k_misc.unwrap_or(1.0);
    let k_t = input.k_t.unwrap_or(input.k_f);
    let load_l = input.load_factor_l.unwrap_or(1.0);
    let ductile = input.ductile.unwrap_or(true);

    if !(input.sigma_w_mpa > 0.0 && input.r_e_mpa > 0.0 && input.r_m_mpa >= input.r_e_mpa) {
        return Err(FatigueError::InvalidParameter(
            "Require sigma_w_mpa > 0 and 0 < r_e_mpa <= r_m_mpa.",
        ));
    }
    if !(input.k_surf > 0.0
        && input.k_surf <= 1.0
        && input.k_size > 0.0
        && input.k_size <= 1.0
        && k_misc > 0.0
        && k_misc <= 1.0)
    {
        return Err(FatigueError::InvalidParameter(
            "Modifying factors k_surf, k_size, k_misc must lie in (0, 1].",
        ));
    }
    if !(input.k_f >= 1.0 && k_t >= 1.0 && load_l > 0.0) {
        return Err(FatigueError::InvalidParameter(
            "Require k_f >= 1, k_t >= 1, and load_factor_l > 0.",
        ));
    }
    if !(input.n_d > 0.0 && input.k_slope > 0.0 && input.sigma_an_mpa >= 0.0) {
        return Err(FatigueError::InvalidParameter(
            "Require n_d > 0, k_slope > 0, and sigma_an_mpa >= 0.",
        ));
    }

    let n_min = input.n_min.unwrap_or(1.0e3);
    let n_max = input.n_max.unwrap_or((10.0 * input.n_d).max(1.0e7));
    if !(n_min > 0.0 && n_max > n_min) {
        return Err(FatigueError::InvalidParameter("Require 0 < n_min < n_max."));
    }
    let n_pts = input.n_points.unwrap_or(41).clamp(2, 1000);

    let sigma_w_comp_mpa = input.sigma_w_mpa * input.k_surf * input.k_size * k_misc;
    let model = input.mean_stress_model.unwrap_or(HaighModel::Piecewise {
        m: 0.3,
        m_prime: None,
    });
    let haigh = haigh_point(
        input.sigma_mn_mpa,
        sigma_w_comp_mpa,
        input.r_e_mpa,
        input.r_m_mpa,
        model,
    );
    let sigma_a_smooth_mpa = haigh.sigma_a_allow_mpa;
    let sigma_an_endurance_mpa = sigma_a_smooth_mpa / input.k_f;

    let sigma_upper = input.sigma_mn_mpa + input.sigma_an_mpa;
    let sigma_lower = input.sigma_mn_mpa - input.sigma_an_mpa;
    let sigma_peak = sigma_upper.abs().max(sigma_lower.abs());
    let r_ratio = if sigma_upper.abs() > 1e-12 {
        sigma_lower / sigma_upper
    } else {
        -1.0
    };
    let sigma_an_static_mpa = (0.5 * (1.0 - r_ratio) * load_l * input.r_m_mpa).max(0.0);

    let s_endurance = (input.sigma_an_mpa > 1e-12)
        .then(|| sigma_an_endurance_mpa / input.sigma_an_mpa);
    let s_yield = (sigma_peak > 1e-12).then(|| input.r_e_mpa / (k_t * sigma_peak));
    let s_ultimate = (sigma_peak > 1e-12).then(|| {
        if ductile {
            (load_l * input.r_m_mpa) / sigma_peak
        } else {
            input.r_m_mpa / (k_t * sigma_peak)
        }
    });

    let life_cycles = basquin_life_cycles(
        input.sigma_an_mpa,
        sigma_an_endurance_mpa,
        input.n_d,
        input.k_slope,
    );
    let endurance_safe = life_cycles.is_none();

    let knee_static = if sigma_an_endurance_mpa > 0.0 && sigma_an_static_mpa > sigma_an_endurance_mpa {
        let n_s = input.n_d * (sigma_an_static_mpa / sigma_an_endurance_mpa).powf(-input.k_slope);
        (n_s >= 1.0).then_some(SnPoint {
            n: n_s,
            sigma_an_mpa: sigma_an_static_mpa,
        })
    } else {
        None
    };

    let eval_curve = |n: f64| -> (f64, &'static str) {
        if n >= input.n_d {
            (sigma_an_endurance_mpa, "endurance")
        } else {
            let basquin = sigma_an_endurance_mpa * (input.n_d / n).powf(1.0 / input.k_slope);
            if sigma_an_static_mpa > 0.0 && basquin >= sigma_an_static_mpa {
                (sigma_an_static_mpa, "static")
            } else {
                (basquin, "finite")
            }
        }
    };

    let (l0, l1) = (n_min.log10(), n_max.log10());
    let mut ns: Vec<f64> = (0..n_pts)
        .map(|i| {
            if i == 0 {
                n_min
            } else if i + 1 == n_pts {
                n_max
            } else {
                10.0_f64.powf(l0 + (l1 - l0) * (i as f64) / ((n_pts - 1) as f64))
            }
        })
        .collect();
    for extra in [Some(input.n_d), knee_static.map(|p| p.n)]
        .into_iter()
        .flatten()
    {
        if extra > n_min && extra < n_max {
            ns.push(extra);
        }
    }
    ns.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    ns.dedup_by(|a, b| ((*a - *b) / *b).abs() < 1e-12);

    let curve = ns
        .into_iter()
        .map(|n| {
            let (sigma_an_mpa, regime) = eval_curve(n);
            SnCurvePoint {
                n,
                sigma_an_mpa,
                regime,
            }
        })
        .collect();

    Ok(SnCurveResult {
        sigma_w_comp_mpa,
        sigma_a_smooth_mpa,
        sigma_an_endurance_mpa,
        sigma_an_static_mpa,
        s_endurance,
        s_yield,
        s_ultimate,
        life_cycles,
        endurance_safe,
        n_d: input.n_d,
        k_slope: input.k_slope,
        knee_endurance: SnPoint {
            n: input.n_d,
            sigma_an_mpa: sigma_an_endurance_mpa,
        },
        knee_static,
        operating_point: SnOperatingPoint {
            n: life_cycles,
            sigma_an_mpa: input.sigma_an_mpa,
            endurance_safe,
        },
        curve,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_basquin_roundtrip_and_endurance_regime() {
        let base = SnCurveInput {
            sigma_w_mpa: 420.0,
            r_e_mpa: 750.0,
            r_m_mpa: 1000.0,
            k_surf: 0.80,
            k_size: 0.85,
            k_misc: Some(1.0),
            k_t: Some(1.8),
            k_f: 1.5,
            load_factor_l: Some(1.0),
            ductile: Some(true),
            mean_stress_model: None,
            n_d: 2.0e6,
            k_slope: 7.0,
            sigma_mn_mpa: 0.0,
            sigma_an_mpa: 250.0,
            n_min: Some(1.0e3),
            n_max: Some(1.0e8),
            n_points: Some(41),
        };
        let finite = compute_sn_curve(base).unwrap();
        let expected_end = (420.0 * 0.80 * 0.85) / 1.5;
        assert!((finite.sigma_an_endurance_mpa - expected_end).abs() < 1e-10);
        assert!(!finite.endurance_safe);
        let nb = finite.life_cycles.unwrap();
        let back = finite.sigma_an_endurance_mpa * (2.0e6 / nb).powf(1.0 / 7.0);
        assert!((back - 250.0).abs() < 1e-9);
        assert_eq!(finite.curve.last().unwrap().regime, "endurance");

        let safe = compute_sn_curve(SnCurveInput {
            sigma_an_mpa: 150.0,
            ..base
        })
        .unwrap();
        assert!(safe.endurance_safe);
        assert!(safe.life_cycles.is_none());
        assert!(safe.s_endurance.unwrap() > 1.0);

        let (q, kf) = peterson_kf(2.5, 2.0, 0.062).unwrap();
        assert!(q > 0.95 && q < 1.0 && kf > 2.4 && kf < 2.5);
    }
}
