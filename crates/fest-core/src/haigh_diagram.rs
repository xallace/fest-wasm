//! Classical Haigh (1917) mean-stress fatigue diagram with Goodman (1899),
//! Gerber (1874), Soderberg (1930), and piecewise mean-stress sensitivity envelopes,
//! yield cutoff, and residual-stress superposition.

use serde::{Deserialize, Serialize};

use crate::materials::find_material;

/// Errors for Haigh diagram evaluation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum HaighError {
    UnknownMaterial(String),
    InvalidParameter(&'static str),
}

/// Classical mean-stress interaction model for the Haigh (1917) diagram.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub enum HaighModel {
    /// Piecewise linear sensitivity `M` up to pulsating tension `R = 0`,
    /// then linear slope `m_prime` (if `None`, connects smoothly to `(R_m, 0)`).
    Piecewise { m: f64, m_prime: Option<f64> },
    /// Modified Goodman (1899) line: `sigma_a = sigma_w * (1 - sigma_m / R_m)`.
    Goodman,
    /// Gerber (1874) parabola: `sigma_a = sigma_w * (1 - (sigma_m / R_m)^2)`.
    Gerber,
    /// Soderberg (1930) line: `sigma_a = sigma_w * (1 - sigma_m / R_e)`.
    Soderberg,
}

impl HaighModel {
    pub fn label(&self) -> &'static str {
        match *self {
            HaighModel::Piecewise { .. } => "Piecewise linear",
            HaighModel::Goodman => "Goodman",
            HaighModel::Gerber => "Gerber",
            HaighModel::Soderberg => "Soderberg",
        }
    }
}

/// Point on the Haigh (1917) amplitude-vs-mean-stress envelope (and equivalent Smith bounds).
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct HaighPoint {
    pub sigma_m_mpa: f64,
    pub sigma_a_fatigue_mpa: f64,
    pub sigma_a_yield_mpa: f64,
    pub sigma_a_allow_mpa: f64,
    pub smith_upper_mpa: f64,
    pub smith_lower_mpa: f64,
    pub yield_limited: bool,
}

/// Evaluates the fatigue-only allowable amplitude without yield cutoff.
pub fn haigh_fatigue_amplitude(
    sigma_m_mpa: f64,
    sigma_w_mpa: f64,
    r_p02_mpa: f64,
    r_m_mpa: f64,
    model: HaighModel,
) -> f64 {
    let raw = match model {
        HaighModel::Goodman => sigma_w_mpa * (1.0 - sigma_m_mpa / r_m_mpa),
        HaighModel::Gerber => {
            let ratio = sigma_m_mpa / r_m_mpa;
            sigma_w_mpa * (1.0 - ratio * ratio)
        }
        HaighModel::Soderberg => sigma_w_mpa * (1.0 - sigma_m_mpa / r_p02_mpa),
        HaighModel::Piecewise { m, m_prime } => {
            let knee_m = sigma_w_mpa / (1.0 + m);
            if sigma_m_mpa <= knee_m {
                sigma_w_mpa - m * sigma_m_mpa
            } else {
                let slope2 = m_prime.unwrap_or_else(|| {
                    let denom = r_m_mpa * (1.0 + m) - sigma_w_mpa;
                    if denom > 1e-12 {
                        sigma_w_mpa / denom
                    } else {
                        m
                    }
                });
                knee_m - slope2 * (sigma_m_mpa - knee_m)
            }
        }
    };
    raw.max(0.0)
}

/// Evaluates a single point on the Haigh diagram including the yield boundary `|sigma_m| + sigma_a <= R_p0.2`.
pub fn haigh_point(
    sigma_m_mpa: f64,
    sigma_w_mpa: f64,
    r_p02_mpa: f64,
    r_m_mpa: f64,
    model: HaighModel,
) -> HaighPoint {
    let sigma_a_fatigue_mpa =
        haigh_fatigue_amplitude(sigma_m_mpa, sigma_w_mpa, r_p02_mpa, r_m_mpa, model);
    let sigma_a_yield_mpa = (r_p02_mpa - sigma_m_mpa.abs()).max(0.0);
    let yield_limited = sigma_a_yield_mpa < sigma_a_fatigue_mpa;
    let sigma_a_allow_mpa = sigma_a_fatigue_mpa.min(sigma_a_yield_mpa);

    HaighPoint {
        sigma_m_mpa,
        sigma_a_fatigue_mpa,
        sigma_a_yield_mpa,
        sigma_a_allow_mpa,
        smith_upper_mpa: sigma_m_mpa + sigma_a_allow_mpa,
        smith_lower_mpa: sigma_m_mpa - sigma_a_allow_mpa,
        yield_limited,
    }
}

/// Request for `haigh_envelope`: accepts either `material_name` (catalog lookup)
/// or custom material properties (`r_p02_mpa`, `r_m_mpa`, `sigma_w_mpa`), plus operating loads.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HaighEnvelopeInput {
    pub material_name: Option<String>,
    pub r_p02_mpa: Option<f64>,
    pub r_m_mpa: Option<f64>,
    pub sigma_w_mpa: Option<f64>,
    pub mean_stress_m: Option<f64>,
    pub ductile: Option<bool>,
    pub model: Option<HaighModel>,
    #[serde(default)]
    pub sigma_m_load_mpa: f64,
    #[serde(default)]
    pub sigma_a_load_mpa: f64,
    #[serde(default)]
    pub sigma_residual_mpa: f64,
    pub n_points: Option<usize>,
}

/// Complete Haigh diagram envelope and operating-point safety assessment.
#[derive(Debug, Clone, Serialize)]
pub struct HaighEnvelopeResult {
    pub material_name: String,
    pub category: String,
    pub ductile: bool,
    pub r_p02_mpa: f64,
    pub r_m_mpa: f64,
    pub sigma_w_mpa: f64,
    /// Bending endurance estimate `1.2 * sigma_w` [MPa].
    pub sigma_bw_est_mpa: f64,
    /// Torsional endurance estimate `sigma_w / sqrt(3)` [MPa] (von Mises shear ratio).
    pub tau_tw_est_mpa: f64,
    pub mean_stress_m: f64,
    /// Pulsating (`R = 0`) fatigue strength `2 * sigma_w / (1 + M)` [MPa].
    pub sigma_pulsating_mpa: f64,
    pub model: HaighModel,
    pub model_label: &'static str,
    pub sigma_m_load_mpa: f64,
    pub sigma_residual_mpa: f64,
    pub sigma_m_total_mpa: f64,
    pub sigma_a_load_mpa: f64,
    pub sigma_a_allow_mpa: f64,
    pub yield_limited: bool,
    pub s_fatigue: Option<f64>,
    pub s_yield: Option<f64>,
    pub envelope: Vec<HaighPoint>,
}

/// Constructs the Haigh mean-stress envelope and evaluates operating safety factors
/// under superimposed residual stress `sigma_residual_mpa`.
pub fn evaluate_haigh_envelope(
    input: HaighEnvelopeInput,
) -> Result<HaighEnvelopeResult, HaighError> {
    let (mat_name, category, base_ductile, base_re, base_rm, base_sw, base_m) =
        match input.material_name.as_deref() {
            Some(name) if !name.trim().is_empty() => {
                let rec = find_material(name)
                    .ok_or_else(|| HaighError::UnknownMaterial(name.to_string()))?;
                (
                    rec.name,
                    rec.category,
                    rec.ductile,
                    rec.r_p02_mpa,
                    rec.r_m_mpa,
                    rec.sigma_w_mpa,
                    rec.mean_stress_m,
                )
            }
            _ => {
                let r_p02 = input.r_p02_mpa.ok_or(HaighError::InvalidParameter(
                    "Provide either material_name or custom r_p02_mpa, r_m_mpa, sigma_w_mpa.",
                ))?;
                let r_m = input.r_m_mpa.ok_or(HaighError::InvalidParameter(
                    "Custom Haigh input requires r_m_mpa.",
                ))?;
                let sigma_w = input.sigma_w_mpa.ok_or(HaighError::InvalidParameter(
                    "Custom Haigh input requires sigma_w_mpa.",
                ))?;
                (
                    "Custom material".to_string(),
                    "Custom".to_string(),
                    input.ductile.unwrap_or(true),
                    r_p02,
                    r_m,
                    sigma_w,
                    input.mean_stress_m.unwrap_or(0.25),
                )
            }
        };

    let ductile = input.ductile.unwrap_or(base_ductile);
    let r_p02_mpa = input.r_p02_mpa.unwrap_or(base_re);
    let r_m_mpa = input.r_m_mpa.unwrap_or(base_rm);
    let sigma_w_mpa = input.sigma_w_mpa.unwrap_or(base_sw);
    let mean_stress_m = input.mean_stress_m.unwrap_or(base_m);

    if !(r_p02_mpa > 0.0 && r_m_mpa >= r_p02_mpa && sigma_w_mpa > 0.0 && sigma_w_mpa < r_m_mpa) {
        return Err(HaighError::InvalidParameter(
            "Require 0 < sigma_w_mpa < r_m_mpa and 0 < r_p02_mpa <= r_m_mpa.",
        ));
    }
    if !(mean_stress_m >= 0.0 && mean_stress_m < 1.0) {
        return Err(HaighError::InvalidParameter(
            "mean_stress_m must lie in [0, 1).",
        ));
    }

    let model = input.model.unwrap_or_else(|| {
        if ductile {
            HaighModel::Piecewise {
                m: mean_stress_m,
                m_prime: None,
            }
        } else {
            HaighModel::Goodman
        }
    });

    let n_pts = input.n_points.unwrap_or(41).clamp(5, 400);
    let mut ms: Vec<f64> = (0..n_pts)
        .map(|i| {
            if i == 0 {
                -r_p02_mpa
            } else if i + 1 == n_pts {
                r_p02_mpa
            } else {
                -r_p02_mpa + 2.0 * r_p02_mpa * (i as f64) / ((n_pts - 1) as f64)
            }
        })
        .collect();
    ms.push(0.0);
    if let HaighModel::Piecewise { m, .. } = model {
        let knee = sigma_w_mpa / (1.0 + m);
        if knee > -r_p02_mpa && knee < r_p02_mpa {
            ms.push(knee);
        }
    }
    ms.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    ms.dedup_by(|a, b| (*a - *b).abs() < 1e-9 * r_p02_mpa.max(1.0));

    let envelope: Vec<HaighPoint> = ms
        .into_iter()
        .map(|sm| haigh_point(sm, sigma_w_mpa, r_p02_mpa, r_m_mpa, model))
        .collect();

    let sigma_m_total_mpa = input.sigma_m_load_mpa + input.sigma_residual_mpa;
    let op_pt = haigh_point(sigma_m_total_mpa, sigma_w_mpa, r_p02_mpa, r_m_mpa, model);
    let amp = input.sigma_a_load_mpa.abs();
    let s_fatigue = (amp > 1e-12).then(|| op_pt.sigma_a_allow_mpa / amp);
    let peak_stress = (sigma_m_total_mpa + amp)
        .abs()
        .max((sigma_m_total_mpa - amp).abs());
    let s_yield = (peak_stress > 1e-12).then(|| r_p02_mpa / peak_stress);

    Ok(HaighEnvelopeResult {
        material_name: mat_name,
        category,
        ductile,
        r_p02_mpa,
        r_m_mpa,
        sigma_w_mpa,
        sigma_bw_est_mpa: 1.2 * sigma_w_mpa,
        tau_tw_est_mpa: sigma_w_mpa / 3.0_f64.sqrt(),
        mean_stress_m,
        sigma_pulsating_mpa: (2.0 * sigma_w_mpa) / (1.0 + mean_stress_m),
        model,
        model_label: model.label(),
        sigma_m_load_mpa: input.sigma_m_load_mpa,
        sigma_residual_mpa: input.sigma_residual_mpa,
        sigma_m_total_mpa,
        sigma_a_load_mpa: amp,
        sigma_a_allow_mpa: op_pt.sigma_a_allow_mpa,
        yield_limited: op_pt.yield_limited,
        s_fatigue,
        s_yield,
        envelope,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_haigh_models_and_residual_stress_effect() {
        let base = evaluate_haigh_envelope(HaighEnvelopeInput {
            material_name: Some("42CrMo4".into()),
            r_p02_mpa: None,
            r_m_mpa: None,
            sigma_w_mpa: None,
            mean_stress_m: None,
            ductile: None,
            model: None,
            sigma_m_load_mpa: 150.0,
            sigma_a_load_mpa: 200.0,
            sigma_residual_mpa: 0.0,
            n_points: Some(41),
        })
        .unwrap();
        assert_eq!(base.material_name, "42CrMo4 Alloy Steel");

        let comp = evaluate_haigh_envelope(HaighEnvelopeInput {
            material_name: Some("42CrMo4".into()),
            r_p02_mpa: None,
            r_m_mpa: None,
            sigma_w_mpa: None,
            mean_stress_m: None,
            ductile: None,
            model: None,
            sigma_m_load_mpa: 150.0,
            sigma_a_load_mpa: 200.0,
            sigma_residual_mpa: -200.0,
            n_points: Some(41),
        })
        .unwrap();
        // Compressive residual stress shifts sigma_m left -> higher allowable amplitude & safety
        assert!(comp.sigma_a_allow_mpa > base.sigma_a_allow_mpa);
        assert!(comp.s_fatigue.unwrap() > base.s_fatigue.unwrap());

        // Custom material + Goodman check: at sigma_m = R_m/2, sigma_a_fatigue = sigma_w / 2
        let custom = evaluate_haigh_envelope(HaighEnvelopeInput {
            material_name: None,
            r_p02_mpa: Some(400.0),
            r_m_mpa: Some(600.0),
            sigma_w_mpa: Some(240.0),
            mean_stress_m: None,
            ductile: Some(false),
            model: Some(HaighModel::Goodman),
            sigma_m_load_mpa: 300.0,
            sigma_a_load_mpa: 100.0,
            sigma_residual_mpa: 0.0,
            n_points: Some(21),
        })
        .unwrap();
        // At sigma_m = 300: Goodman gives 120 MPa, yield gives 400 - 300 = 100 MPa (yield-limited!)
        assert!(custom.yield_limited);
        assert!((custom.sigma_a_allow_mpa - 100.0).abs() < 1e-10);
        assert!((custom.s_fatigue.unwrap() - 1.0).abs() < 1e-10);
    }
}
