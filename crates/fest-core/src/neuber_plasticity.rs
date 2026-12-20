//! Elastic-plastic notch-root plasticity:
//! Neuber (1961) hyperbola rule and Dixon & Strannigan (1964) Poisson-corrected relation.

use serde::{Deserialize, Serialize};

/// Errors produced by elastic-plastic notch calculations.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum PlasticityError {
    InvalidParameter(&'static str),
}

/// Uniaxial hardening law `sigma(eps)` [MPa].
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub enum MaterialHardening {
    IdealPlastic {
        e_mpa: f64,
        r_e_mpa: f64,
    },
    LinearHardening {
        e_mpa: f64,
        sigma_f_mpa: f64,
        tangent_modulus_mpa: f64,
    },
    RambergOsgood {
        e_mpa: f64,
        h_mpa: f64,
        n: f64,
    },
    Ludwik {
        e_mpa: f64,
        sigma_f_mpa: f64,
        k_l_mpa: f64,
        n_l: f64,
    },
}

impl MaterialHardening {
    pub fn e_mpa(&self) -> f64 {
        match *self {
            MaterialHardening::IdealPlastic { e_mpa, .. }
            | MaterialHardening::LinearHardening { e_mpa, .. }
            | MaterialHardening::RambergOsgood { e_mpa, .. }
            | MaterialHardening::Ludwik { e_mpa, .. } => e_mpa,
        }
    }

    /// Yield stress (for Ramberg-Osgood: 0.2% offset proof stress `H * 0.002^(1/n)`).
    pub fn yield_stress_mpa(&self) -> f64 {
        match *self {
            MaterialHardening::IdealPlastic { r_e_mpa, .. } => r_e_mpa,
            MaterialHardening::LinearHardening { sigma_f_mpa, .. } => sigma_f_mpa,
            MaterialHardening::Ludwik { sigma_f_mpa, .. } => sigma_f_mpa,
            MaterialHardening::RambergOsgood { h_mpa, n, .. } => h_mpa * 0.002_f64.powf(1.0 / n),
        }
    }

    pub fn validate(&self) -> Result<(), PlasticityError> {
        match *self {
            MaterialHardening::IdealPlastic { e_mpa, r_e_mpa } => {
                if !(e_mpa > 0.0 && r_e_mpa > 0.0) {
                    return Err(PlasticityError::InvalidParameter(
                        "IdealPlastic requires e_mpa > 0 and r_e_mpa > 0.",
                    ));
                }
            }
            MaterialHardening::LinearHardening {
                e_mpa,
                sigma_f_mpa,
                tangent_modulus_mpa,
            } => {
                if !(e_mpa > 0.0
                    && sigma_f_mpa > 0.0
                    && tangent_modulus_mpa >= 0.0
                    && tangent_modulus_mpa <= e_mpa)
                {
                    return Err(PlasticityError::InvalidParameter(
                        "LinearHardening requires e_mpa > 0, sigma_f_mpa > 0, 0 <= T <= E.",
                    ));
                }
            }
            MaterialHardening::RambergOsgood { e_mpa, h_mpa, n } => {
                if !(e_mpa > 0.0 && h_mpa > 0.0 && n > 1.0) {
                    return Err(PlasticityError::InvalidParameter(
                        "RambergOsgood requires e_mpa > 0, h_mpa > 0, and n > 1.",
                    ));
                }
            }
            MaterialHardening::Ludwik {
                e_mpa,
                sigma_f_mpa,
                k_l_mpa,
                n_l,
            } => {
                if !(e_mpa > 0.0 && sigma_f_mpa > 0.0 && k_l_mpa >= 0.0 && n_l > 0.0) {
                    return Err(PlasticityError::InvalidParameter(
                        "Ludwik requires e_mpa > 0, sigma_f_mpa > 0, k_l_mpa >= 0, n_l > 0.",
                    ));
                }
            }
        }
        Ok(())
    }

    /// Evaluates symmetric uniaxial stress `sigma(eps)` [MPa].
    pub fn stress_at(&self, eps: f64) -> f64 {
        if eps == 0.0 {
            return 0.0;
        }
        let sgn = eps.signum();
        let ea = eps.abs();
        let sig = match *self {
            MaterialHardening::IdealPlastic { e_mpa, r_e_mpa } => (e_mpa * ea).min(r_e_mpa),
            MaterialHardening::LinearHardening {
                e_mpa,
                sigma_f_mpa,
                tangent_modulus_mpa,
            } => {
                let eps_f = sigma_f_mpa / e_mpa;
                if ea <= eps_f {
                    e_mpa * ea
                } else {
                    sigma_f_mpa + tangent_modulus_mpa * (ea - eps_f)
                }
            }
            MaterialHardening::Ludwik {
                e_mpa,
                sigma_f_mpa,
                k_l_mpa,
                n_l,
            } => {
                let eps_f = sigma_f_mpa / e_mpa;
                if ea <= eps_f {
                    e_mpa * ea
                } else {
                    let phi_pl = (1.0 + (ea - eps_f)).ln();
                    sigma_f_mpa + k_l_mpa * phi_pl.powf(n_l)
                }
            }
            MaterialHardening::RambergOsgood { e_mpa, h_mpa, n } => {
                let mut lo = 0.0_f64;
                let mut hi = (e_mpa * ea).min(h_mpa * ea.powf(1.0 / n)).max(1e-12);
                while (hi / e_mpa) + (hi / h_mpa).powf(n) < ea {
                    hi *= 2.0;
                }
                for _ in 0..80 {
                    let mid = 0.5 * (lo + hi);
                    if (mid / e_mpa) + (mid / h_mpa).powf(n) < ea {
                        lo = mid;
                    } else {
                        hi = mid;
                    }
                    if (hi - lo) <= 1e-12 * hi.max(1.0) {
                        break;
                    }
                }
                0.5 * (lo + hi)
            }
        };
        sgn * sig
    }

    /// Secant modulus `E_s = sigma / eps` [MPa].
    pub fn secant_modulus_mpa(&self, eps: f64) -> f64 {
        if eps.abs() < 1e-15 {
            self.e_mpa()
        } else {
            self.stress_at(eps).abs() / eps.abs()
        }
    }
}

/// Request for notch-root Neuber / Dixon-Strannigan curve generation.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct NeuberCurveInput {
    pub material: MaterialHardening,
    pub k_t: f64,
    pub nu_el: f64,
    pub eps_max_target: f64,
    pub n_points: Option<usize>,
}

/// Sampled point along the notched component flow curve.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct NeuberCurvePoint {
    pub eps_max: f64,
    pub sigma_max_mpa: f64,
    pub sigma_n_neuber_mpa: f64,
    pub sigma_n_dixon_mpa: f64,
    pub k_sigma: f64,
    pub k_eps: f64,
    pub n_pl: f64,
    pub nu_pl: f64,
}

/// Complete Neuber (1961) and Dixon-Strannigan (1964) curve result.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NeuberCurveResult {
    pub k_t: f64,
    pub sigma_nf_mpa: f64,
    pub sigma_n_target_neuber_mpa: f64,
    pub sigma_n_target_dixon_mpa: f64,
    pub sigma_max_target_mpa: f64,
    pub k_sigma_target: f64,
    pub k_eps_target: f64,
    pub n_pl_target: f64,
    pub curve: Vec<NeuberCurvePoint>,
}

/// Computes notched component nominal-stress curves using Neuber (1961)
/// `sigma_n = sqrt(E * eps_max * sigma_max) / K_t` and Dixon & Strannigan (1964)
/// Poisson correction `K_t_mod = K_t * (1 + nu_el) / (1 + nu_pl)`.
pub fn compute_neuber_curve(input: NeuberCurveInput) -> Result<NeuberCurveResult, PlasticityError> {
    input.material.validate()?;
    if !(input.k_t >= 1.0 && input.k_t.is_finite()) {
        return Err(PlasticityError::InvalidParameter("k_t must be >= 1.0."));
    }
    if !(input.nu_el > 0.0 && input.nu_el < 0.5) {
        return Err(PlasticityError::InvalidParameter(
            "nu_el must lie in (0, 0.5).",
        ));
    }
    if !(input.eps_max_target > 0.0 && input.eps_max_target.is_finite()) {
        return Err(PlasticityError::InvalidParameter(
            "eps_max_target must be > 0.",
        ));
    }

    let e = input.material.e_mpa();
    let sigma_nf = input.material.yield_stress_mpa() / input.k_t;
    let n_pts = input.n_points.unwrap_or(40).clamp(2, 400);
    let mut curve = Vec::with_capacity(n_pts + 1);

    for k in 0..=n_pts {
        let eps = if k == n_pts {
            input.eps_max_target
        } else {
            input.eps_max_target * (k as f64) / (n_pts as f64)
        };
        if eps == 0.0 {
            curve.push(NeuberCurvePoint {
                eps_max: 0.0,
                sigma_max_mpa: 0.0,
                sigma_n_neuber_mpa: 0.0,
                sigma_n_dixon_mpa: 0.0,
                k_sigma: input.k_t,
                k_eps: input.k_t,
                n_pl: 0.0,
                nu_pl: input.nu_el,
            });
            continue;
        }
        let sig = input.material.stress_at(eps);
        let e_sec = input.material.secant_modulus_mpa(eps);
        let nu_pl = 0.5 * (1.0 - (1.0 - 2.0 * input.nu_el) * (e_sec / e));
        let root_product = (e * eps * sig).sqrt();
        let sigma_n_neuber = root_product / input.k_t;
        let dixon_factor = (1.0 + input.nu_el) / (1.0 + nu_pl);
        let sigma_n_dixon = root_product / (input.k_t * dixon_factor);
        let k_sigma = sig / sigma_n_neuber;
        let k_eps = (eps * e) / sigma_n_neuber;
        let n_pl = sigma_n_neuber / sigma_nf;
        curve.push(NeuberCurvePoint {
            eps_max: eps,
            sigma_max_mpa: sig,
            sigma_n_neuber_mpa: sigma_n_neuber,
            sigma_n_dixon_mpa: sigma_n_dixon,
            k_sigma,
            k_eps,
            n_pl,
            nu_pl,
        });
    }

    let last = *curve.last().unwrap();
    Ok(NeuberCurveResult {
        k_t: input.k_t,
        sigma_nf_mpa: sigma_nf,
        sigma_n_target_neuber_mpa: last.sigma_n_neuber_mpa,
        sigma_n_target_dixon_mpa: last.sigma_n_dixon_mpa,
        sigma_max_target_mpa: last.sigma_max_mpa,
        k_sigma_target: last.k_sigma,
        k_eps_target: last.k_eps,
        n_pl_target: last.n_pl,
        curve,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_neuber_identity_k_sigma_times_k_eps_equals_kt_sq() {
        let res = compute_neuber_curve(NeuberCurveInput {
            material: MaterialHardening::IdealPlastic {
                e_mpa: 210_000.0,
                r_e_mpa: 355.0,
            },
            k_t: 2.5,
            nu_el: 0.3,
            eps_max_target: 0.008,
            n_points: Some(40),
        })
        .unwrap();

        assert!((res.sigma_nf_mpa - 142.0).abs() < 1e-10);
        // Neuber rule identity holds at every positive strain point
        for pt in res.curve.iter().skip(1) {
            assert!((pt.k_sigma * pt.k_eps - 6.25).abs() < 1e-9);
            assert!(pt.sigma_n_dixon_mpa >= pt.sigma_n_neuber_mpa - 1e-12);
        }
        // Analytical ideal-plastic support factor at eps_max > eps_y: n_pl = sqrt(eps_max / eps_y)
        let eps_y: f64 = 355.0 / 210_000.0;
        let expected_n_pl = (0.008_f64 / eps_y).sqrt();
        assert!((res.n_pl_target - expected_n_pl).abs() < 1e-9);
    }

    #[test]
    fn test_neuber_with_ramberg_osgood() {
        let res = compute_neuber_curve(NeuberCurveInput {
            material: MaterialHardening::RambergOsgood {
                e_mpa: 200_000.0,
                h_mpa: 1200.0,
                n: 8.0,
            },
            k_t: 2.0,
            nu_el: 0.3,
            eps_max_target: 0.01,
            n_points: Some(20),
        })
        .unwrap();
        assert!((res.k_sigma_target * res.k_eps_target - 4.0).abs() < 1e-9);
        assert!(res.sigma_n_target_dixon_mpa > res.sigma_n_target_neuber_mpa);
    }
}
