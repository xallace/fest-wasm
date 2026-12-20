//! Three-point elastic-plastic hardening curve calibration:
//! Ludwik (1909) and Ramberg & Osgood (1943) analytical models.

use serde::{Deserialize, Serialize};

/// Errors produced by flow-curve parameter calibration.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum FlowCurveError {
    InvalidSupportPoints(&'static str),
}

/// Uniaxial stress-strain support point (dimensionless strain `eps`, stress `sigma_mpa` [MPa]).
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct StrainStressPoint {
    pub eps: f64,
    pub sigma_mpa: f64,
}

/// Calibrated Ludwik (1909) hardening parameters:
/// `sigma = sigma_f + k_l * ln(1 + eps - eps_f)^n_l` for `eps > eps_f`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct LudwikParams {
    pub sigma_f_mpa: f64,
    pub eps_f: f64,
    pub k_l_mpa: f64,
    pub n_l: f64,
    pub r_p001_mpa: f64,
    pub r_p02_mpa: f64,
}

impl LudwikParams {
    /// Evaluates Ludwik stress `sigma(eps)` [MPa] for `eps >= 0`.
    pub fn stress_at(&self, e_mpa: f64, eps: f64) -> f64 {
        if eps <= 0.0 {
            0.0
        } else if eps <= self.eps_f {
            e_mpa * eps
        } else {
            let phi_pl = (1.0 + (eps - self.eps_f)).ln();
            self.sigma_f_mpa + self.k_l_mpa * phi_pl.powf(self.n_l)
        }
    }

    /// Solves the offset yield strength `R_p(offset)` where `eps_total = sigma / E + offset`.
    pub fn proof_stress(&self, e_mpa: f64, offset_strain: f64) -> Result<f64, FlowCurveError> {
        if !(offset_strain > 0.0 && e_mpa > 0.0) {
            return Err(FlowCurveError::InvalidSupportPoints(
                "E and offset strain must be positive.",
            ));
        }
        // Solve g(sigma) = sigma_ludwik(sigma/E + offset) - sigma = 0 for sigma >= sigma_f.
        let mut lo = self.sigma_f_mpa;
        let mut hi = self.stress_at(e_mpa, self.eps_f + offset_strain).max(lo * 1.05);
        while self.stress_at(e_mpa, hi / e_mpa + offset_strain) > hi {
            hi *= 2.0;
            if hi > 1e9 {
                break;
            }
        }
        for _ in 0..80 {
            let mid = 0.5 * (lo + hi);
            let f_mid = self.stress_at(e_mpa, mid / e_mpa + offset_strain) - mid;
            if f_mid > 0.0 {
                lo = mid;
            } else {
                hi = mid;
            }
            if (hi - lo) <= 1e-12 * hi.max(1.0) {
                break;
            }
        }
        Ok(0.5 * (lo + hi))
    }
}

/// Calibrated Ramberg & Osgood (1943) parameters:
/// `eps = sigma / E + (sigma / h_mpa)^n`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct RambergOsgoodParams {
    pub e_mpa: f64,
    pub h_mpa: f64,
    pub n: f64,
    pub r_p001_mpa: f64,
    pub r_p02_mpa: f64,
}

impl RambergOsgoodParams {
    /// Evaluates total strain `eps(sigma)` for `sigma >= 0`.
    pub fn strain_at(&self, sigma_mpa: f64) -> f64 {
        if sigma_mpa <= 0.0 {
            0.0
        } else {
            sigma_mpa / self.e_mpa + (sigma_mpa / self.h_mpa).powf(self.n)
        }
    }

    /// Inverts `eps(sigma) = eps` via bracketed bisection to obtain `sigma(eps)` [MPa].
    pub fn stress_at(&self, eps: f64) -> f64 {
        if eps <= 0.0 {
            return 0.0;
        }
        let mut lo = 0.0_f64;
        let mut hi = (self.e_mpa * eps)
            .min(self.h_mpa * eps.powf(1.0 / self.n))
            .max(1e-12);
        while self.strain_at(hi) < eps {
            hi *= 2.0;
        }
        for _ in 0..80 {
            let mid = 0.5 * (lo + hi);
            if self.strain_at(mid) < eps {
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

    /// Analytical offset yield strength `R_p(offset) = H * offset^(1/n)`.
    pub fn proof_stress(&self, offset_strain: f64) -> Result<f64, FlowCurveError> {
        if offset_strain <= 0.0 {
            return Err(FlowCurveError::InvalidSupportPoints(
                "Offset strain must be positive.",
            ));
        }
        Ok(self.h_mpa * offset_strain.powf(1.0 / self.n))
    }
}

/// Input for 3-point hardening fit and curve sampling.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct FlowCurveInput {
    pub p1: StrainStressPoint,
    pub p2: StrainStressPoint,
    pub p3: StrainStressPoint,
    pub eps_max: Option<f64>,
    pub n_points: Option<usize>,
}

/// Sampled point comparing Ludwik and Ramberg-Osgood stresses at strain `eps`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct FlowCurvePoint {
    pub eps: f64,
    pub sigma_ludwik_mpa: f64,
    pub sigma_ro_mpa: f64,
}

/// Complete 3-point calibration and sampled curves.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FlowCurveResult {
    pub e_mpa: f64,
    pub ludwik: LudwikParams,
    pub ramberg_osgood: RambergOsgoodParams,
    pub eps_max: f64,
    pub support_points: [StrainStressPoint; 3],
    pub curve: Vec<FlowCurvePoint>,
}

/// Calibrates Ludwik (1909) and Ramberg-Osgood (1943) from three monotonic support points
/// (`p1` defines the elastic limit `E = sigma_1 / eps_1`; `p2`, `p3` lie below the Hooke line)
/// and samples both curves with `p1..p3` inserted exactly.
pub fn fit_and_sample_flow_curve(input: FlowCurveInput) -> Result<FlowCurveResult, FlowCurveError> {
    let (p1, p2, p3) = (input.p1, input.p2, input.p3);
    if !(p1.eps > 0.0
        && p1.sigma_mpa > 0.0
        && p2.eps > p1.eps
        && p3.eps > p2.eps
        && p2.sigma_mpa > p1.sigma_mpa
        && p3.sigma_mpa > p2.sigma_mpa)
    {
        return Err(FlowCurveError::InvalidSupportPoints(
            "Support points must be strictly positive and increasing in both strain and stress.",
        ));
    }

    let e_mpa = p1.sigma_mpa / p1.eps;

    // Ludwik (1909) fit
    let phi_2 = (1.0 + (p2.eps - p1.eps)).ln();
    let phi_3 = (1.0 + (p3.eps - p1.eps)).ln();
    let n_l = ((p2.sigma_mpa - p1.sigma_mpa) / (p3.sigma_mpa - p1.sigma_mpa)).ln()
        / (phi_2 / phi_3).ln();
    if !(n_l > 0.0 && n_l.is_finite()) {
        return Err(FlowCurveError::InvalidSupportPoints(
            "Ludwik hardening exponent must be positive and finite.",
        ));
    }
    let k_l_mpa = (p2.sigma_mpa - p1.sigma_mpa) / phi_2.powf(n_l);

    let mut ludwik = LudwikParams {
        sigma_f_mpa: p1.sigma_mpa,
        eps_f: p1.eps,
        k_l_mpa,
        n_l,
        r_p001_mpa: 0.0,
        r_p02_mpa: 0.0,
    };
    ludwik.r_p001_mpa = ludwik.proof_stress(e_mpa, 0.0001)?;
    ludwik.r_p02_mpa = ludwik.proof_stress(e_mpa, 0.002)?;

    // Ramberg & Osgood (1943) fit
    let eps_pl_2 = p2.eps - p2.sigma_mpa / e_mpa;
    let eps_pl_3 = p3.eps - p3.sigma_mpa / e_mpa;
    if !(eps_pl_2 > 0.0 && eps_pl_3 > eps_pl_2) {
        return Err(FlowCurveError::InvalidSupportPoints(
            "Points P2 and P3 must lie below the Hooke line with increasing plastic strain.",
        ));
    }
    let n = (eps_pl_3 / eps_pl_2).ln() / (p3.sigma_mpa / p2.sigma_mpa).ln();
    if !(n > 1.0 && n.is_finite()) {
        return Err(FlowCurveError::InvalidSupportPoints(
            "Support points imply non-concave hardening (Ramberg-Osgood n <= 1).",
        ));
    }
    let h_mpa = p2.sigma_mpa / eps_pl_2.powf(1.0 / n);

    let mut ro = RambergOsgoodParams {
        e_mpa,
        h_mpa,
        n,
        r_p001_mpa: 0.0,
        r_p02_mpa: 0.0,
    };
    ro.r_p001_mpa = ro.proof_stress(0.0001)?;
    ro.r_p02_mpa = ro.proof_stress(0.002)?;

    let eps_max = input.eps_max.unwrap_or(1.25 * p3.eps);
    if !(eps_max > 0.0 && eps_max.is_finite()) {
        return Err(FlowCurveError::InvalidSupportPoints(
            "eps_max must be positive and finite.",
        ));
    }
    let n_pts = input.n_points.unwrap_or(80).clamp(2, 1000);
    let mut grid: Vec<f64> = (0..n_pts)
        .map(|i| {
            if i + 1 == n_pts {
                eps_max
            } else {
                eps_max * (i as f64) / ((n_pts - 1) as f64)
            }
        })
        .collect();
    for p in [p1, p2, p3] {
        if p.eps > 0.0 && p.eps < eps_max {
            grid.push(p.eps);
        }
    }
    grid.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    grid.dedup_by(|a, b| (*a - *b).abs() <= 1e-14 * eps_max.max(1.0));

    let curve = grid
        .into_iter()
        .map(|eps| FlowCurvePoint {
            eps,
            sigma_ludwik_mpa: ludwik.stress_at(e_mpa, eps),
            sigma_ro_mpa: ro.stress_at(eps),
        })
        .collect();

    Ok(FlowCurveResult {
        e_mpa,
        ludwik,
        ramberg_osgood: ro,
        eps_max,
        support_points: [p1, p2, p3],
        curve,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_flow_curve_passes_exact_support_points() {
        let res = fit_and_sample_flow_curve(FlowCurveInput {
            p1: StrainStressPoint {
                eps: 0.001,
                sigma_mpa: 210.0,
            },
            p2: StrainStressPoint {
                eps: 0.005,
                sigma_mpa: 480.0,
            },
            p3: StrainStressPoint {
                eps: 0.020,
                sigma_mpa: 620.0,
            },
            eps_max: None,
            n_points: Some(50),
        })
        .unwrap();

        assert!((res.e_mpa - 210_000.0).abs() < 1e-6);
        // Ludwik passes through P1, P2, P3 exactly
        for p in res.support_points {
            let pt = res
                .curve
                .iter()
                .find(|c| (c.eps - p.eps).abs() < 1e-12)
                .unwrap();
            assert!((pt.sigma_ludwik_mpa - p.sigma_mpa).abs() < 1e-6);
        }
        // Ramberg-Osgood passes through P2 and P3 exactly
        for p in [res.support_points[1], res.support_points[2]] {
            let pt = res
                .curve
                .iter()
                .find(|c| (c.eps - p.eps).abs() < 1e-12)
                .unwrap();
            assert!((pt.sigma_ro_mpa - p.sigma_mpa).abs() < 1e-6);
        }
        // Verify R_p0.2 satisfies offset equation for both models
        let rp_ro = res.ramberg_osgood.r_p02_mpa;
        let eps_ro = res.ramberg_osgood.strain_at(rp_ro);
        assert!((eps_ro - rp_ro / res.e_mpa - 0.002).abs() < 1e-12);
        let rp_lu = res.ludwik.r_p02_mpa;
        assert!((res.ludwik.stress_at(res.e_mpa, rp_lu / res.e_mpa + 0.002) - rp_lu).abs() < 1e-8);
    }
}
