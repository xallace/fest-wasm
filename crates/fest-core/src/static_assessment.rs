//! Generic stress-category static strength assessment (membrane, bending, peak, secondary)
//! evaluated against user-configurable required safety factors.

use serde::{Deserialize, Serialize};

/// Errors for static assessment parameter validation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum StaticAssessmentError {
    InvalidParameter(&'static str),
}

/// Plane-stress tensor `[sigma_x, sigma_y, tau_xy]` [MPa].
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize, Deserialize)]
pub struct PlaneStress2D {
    pub sigma_x: f64,
    #[serde(default)]
    pub sigma_y: f64,
    #[serde(default)]
    pub tau_xy: f64,
}

impl PlaneStress2D {
    pub fn add(self, other: PlaneStress2D) -> PlaneStress2D {
        PlaneStress2D {
            sigma_x: self.sigma_x + other.sigma_x,
            sigma_y: self.sigma_y + other.sigma_y,
            tau_xy: self.tau_xy + other.tau_xy,
        }
    }

    /// In-plane principal stresses `(sigma_1, sigma_2)` with `sigma_1 >= sigma_2`.
    pub fn principal_2d(self) -> (f64, f64) {
        let m = 0.5 * (self.sigma_x + self.sigma_y);
        let r = (0.5 * (self.sigma_x - self.sigma_y)).hypot(self.tau_xy);
        (m + r, m - r)
    }

    /// Rankine maximum tensile principal stress `max(sigma_1, 0)`.
    pub fn eq_rankine(self) -> f64 {
        self.principal_2d().0.max(0.0)
    }

    /// von Mises (1913) equivalent stress for plane stress.
    pub fn eq_von_mises(self) -> f64 {
        (self.sigma_x * self.sigma_x + self.sigma_y * self.sigma_y - self.sigma_x * self.sigma_y
            + 3.0 * self.tau_xy * self.tau_xy)
            .max(0.0)
            .sqrt()
    }

    /// Tresca (1864) 3D equivalent stress for plane stress (`sigma_3 = 0`).
    pub fn eq_tresca(self) -> f64 {
        let (s1, s2) = self.principal_2d();
        let s_max = s1.max(s2).max(0.0);
        let s_min = s1.min(s2).min(0.0);
        s_max - s_min
    }
}

/// Yield criterion selection for local onset of yielding.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum YieldMode {
    VonMises,
    Tresca,
}

/// Input for stress-category static assessment against user-configured required safety factors.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct StaticAssessmentInput {
    pub membrane: PlaneStress2D,
    #[serde(default)]
    pub bending: PlaneStress2D,
    #[serde(default)]
    pub peak: PlaneStress2D,
    #[serde(default)]
    pub secondary: PlaneStress2D,
    /// Yield strength `R_e` / `R_p0.2` [MPa].
    pub r_e_mpa: f64,
    /// Ultimate tensile strength `R_m` [MPa].
    pub r_m_mpa: f64,
    /// Young's modulus `E` [MPa].
    pub e_mpa: f64,
    /// Allowable local plastic strain `eps_pl` (e.g. `0.002` for 0.2%) for Neuber support factor.
    pub eps_pl_allow: Option<f64>,
    /// Plastic collapse constraint factor `L` (default `1.0`).
    pub constraint_l: Option<f64>,
    /// Yield criterion (`VonMises` default or `Tresca`).
    pub yield_criterion: Option<YieldMode>,
    /// Include secondary stresses in the local yield check (default `false`).
    pub include_secondary_in_yield: Option<bool>,
    /// Required safety factor against local yield onset (default `1.5`).
    pub req_sf: Option<f64>,
    /// Required safety factor against limited local plastic strain (default `1.2`).
    pub req_spl: Option<f64>,
    /// Required safety factor against primary plastic collapse / ultimate failure (default `2.5`).
    pub req_sb: Option<f64>,
}

/// Result of stress-category static strength assessment.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct StaticAssessmentResult {
    pub sigma_primary_tresca_mpa: f64,
    pub sigma_primary_vm_mpa: f64,
    pub sigma_local_eq_mpa: f64,
    pub sigma_total_rankine_mpa: f64,
    /// Flow stress `R_flow = (R_e + R_m) / 2` [MPa].
    pub flow_stress_mpa: f64,
    /// Neuber elastic-plastic support factor `n_pl = sqrt(1 + eps_pl / (R_e / E))`.
    pub support_factor_n_pl: f64,
    /// Safety factor against local yield onset `R_e / sigma_local_eq` (`None` if zero stress).
    pub s_yield: Option<f64>,
    /// Safety factor with limited local plasticity `n_pl * s_yield` (`None` if zero stress).
    pub s_plastic: Option<f64>,
    /// Safety factor against ductile collapse `L * R_flow / sigma_primary_tresca` (`None` if zero primary).
    pub s_ultimate: Option<f64>,
    pub req_sf: f64,
    pub req_spl: f64,
    pub req_sb: f64,
    pub sigma_allow_yield_mpa: f64,
    pub sigma_allow_plastic_mpa: f64,
    pub sigma_allow_ultimate_mpa: f64,
    pub sigma_allow_mpa: f64,
    /// True when elastic local stress exceeds `2 * R_e` (shakedown / reverse-plasticity warning).
    pub reverse_yield_warning: bool,
    pub pass_yield: bool,
    pub pass_plastic: bool,
    pub pass_ultimate: bool,
    /// Overall pass: limited-plasticity check AND primary ultimate/collapse check both satisfied.
    pub passed: bool,
}

/// Evaluates static safety factors for membrane, bending, peak, and secondary stresses.
pub fn assess_static_strength(
    input: StaticAssessmentInput,
) -> Result<StaticAssessmentResult, StaticAssessmentError> {
    if !(input.r_e_mpa > 0.0 && input.r_m_mpa >= input.r_e_mpa && input.e_mpa > 0.0) {
        return Err(StaticAssessmentError::InvalidParameter(
            "Require 0 < r_e_mpa <= r_m_mpa and e_mpa > 0.",
        ));
    }
    let constraint_l = input.constraint_l.unwrap_or(1.0);
    let req_sf = input.req_sf.unwrap_or(1.5);
    let req_spl = input.req_spl.unwrap_or(1.2);
    let req_sb = input.req_sb.unwrap_or(2.5);
    if !(constraint_l > 0.0 && req_sf > 0.0 && req_spl > 0.0 && req_sb > 0.0) {
        return Err(StaticAssessmentError::InvalidParameter(
            "Constraint factor and required safety factors must be positive.",
        ));
    }

    let primary = input.membrane.add(input.bending);
    let local_no_sec = primary.add(input.peak);
    let total = local_no_sec.add(input.secondary);
    let local_for_yield = if input.include_secondary_in_yield.unwrap_or(false) {
        total
    } else {
        local_no_sec
    };

    let sigma_primary_tresca_mpa = primary.eq_tresca();
    let sigma_primary_vm_mpa = primary.eq_von_mises();
    let sigma_local_eq_mpa = match input.yield_criterion.unwrap_or(YieldMode::VonMises) {
        YieldMode::VonMises => local_for_yield.eq_von_mises(),
        YieldMode::Tresca => local_for_yield.eq_tresca(),
    };
    let sigma_total_rankine_mpa = total.eq_rankine();

    let support_factor_n_pl = match input.eps_pl_allow {
        Some(eps_pl) => {
            if eps_pl < 0.0 {
                return Err(StaticAssessmentError::InvalidParameter(
                    "eps_pl_allow must be >= 0.",
                ));
            }
            let eps_y = input.r_e_mpa / input.e_mpa;
            (1.0 + eps_pl / eps_y).sqrt()
        }
        None => 1.0,
    };

    let flow_stress_mpa = 0.5 * (input.r_e_mpa + input.r_m_mpa);

    let s_yield = (sigma_local_eq_mpa > 1e-12).then(|| input.r_e_mpa / sigma_local_eq_mpa);
    let s_plastic = s_yield.map(|sf| sf * support_factor_n_pl);
    let s_ultimate = (sigma_primary_tresca_mpa > 1e-12)
        .then(|| (constraint_l * flow_stress_mpa) / sigma_primary_tresca_mpa);

    let sigma_allow_yield_mpa = input.r_e_mpa / req_sf;
    let sigma_allow_plastic_mpa = (support_factor_n_pl * input.r_e_mpa) / req_spl;
    let sigma_allow_ultimate_mpa = (constraint_l * flow_stress_mpa) / req_sb;
    let sigma_allow_mpa = sigma_allow_yield_mpa.min(sigma_allow_ultimate_mpa);

    let pass_yield = s_yield.map_or(true, |s| s >= req_sf);
    let pass_plastic = s_plastic.map_or(true, |s| s >= req_spl);
    let pass_ultimate = s_ultimate.map_or(true, |s| s >= req_sb);
    let reverse_yield_warning = sigma_local_eq_mpa > 2.0 * input.r_e_mpa;

    Ok(StaticAssessmentResult {
        sigma_primary_tresca_mpa,
        sigma_primary_vm_mpa,
        sigma_local_eq_mpa,
        sigma_total_rankine_mpa,
        flow_stress_mpa,
        support_factor_n_pl,
        s_yield,
        s_plastic,
        s_ultimate,
        req_sf,
        req_spl,
        req_sb,
        sigma_allow_yield_mpa,
        sigma_allow_plastic_mpa,
        sigma_allow_ultimate_mpa,
        sigma_allow_mpa,
        reverse_yield_warning,
        pass_yield,
        pass_plastic,
        pass_ultimate,
        passed: pass_plastic && pass_ultimate,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_static_assessment_categories_and_user_targets() {
        let res = assess_static_strength(StaticAssessmentInput {
            membrane: PlaneStress2D {
                sigma_x: 120.0,
                sigma_y: 0.0,
                tau_xy: 0.0,
            },
            bending: PlaneStress2D::default(),
            peak: PlaneStress2D {
                sigma_x: 140.0,
                sigma_y: 0.0,
                tau_xy: 0.0,
            },
            secondary: PlaneStress2D::default(),
            r_e_mpa: 355.0,
            r_m_mpa: 510.0,
            e_mpa: 210_000.0,
            eps_pl_allow: Some(0.002),
            constraint_l: Some(1.0),
            yield_criterion: Some(YieldMode::VonMises),
            include_secondary_in_yield: Some(false),
            req_sf: Some(1.5),
            req_spl: Some(1.2),
            req_sb: Some(2.5),
        })
        .unwrap();

        assert!((res.sigma_primary_tresca_mpa - 120.0).abs() < 1e-10);
        assert!((res.sigma_local_eq_mpa - 260.0).abs() < 1e-10);
        assert!((res.flow_stress_mpa - 432.5).abs() < 1e-10);
        assert!((res.s_yield.unwrap() - 355.0 / 260.0).abs() < 1e-10);
        assert!((res.s_ultimate.unwrap() - 432.5 / 120.0).abs() < 1e-10);
        assert!(!res.pass_yield); // 1.365 < 1.5
        assert!(res.pass_plastic); // n_pl ~ 1.477 -> s_pl ~ 2.02 >= 1.2
        assert!(res.pass_ultimate); // 3.60 >= 2.5
        assert!(res.passed);
        assert!(!res.reverse_yield_warning);
    }
}
