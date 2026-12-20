//! Classical multiaxial strength and yield criteria:
//! Rankine (1858), Tresca (1864), and von Mises (1913).

use serde::{Deserialize, Serialize};

use crate::mohr_stress::{principal_stresses_3d, StressTensor3D};

/// Errors for strength/yield criterion evaluation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum YieldCriteriaError {
    InvalidStrength(&'static str),
}

/// Input for multiaxial strength criterion evaluation.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct YieldCriteriaInput {
    pub tensor: StressTensor3D,
    /// Yield strength `R_e` or `R_p0.2` [MPa].
    pub r_e_mpa: f64,
    /// Ultimate tensile strength `R_m` [MPa].
    pub r_m_mpa: f64,
    /// Ductile material (`true`, default) uses von Mises; brittle (`false`) uses Rankine.
    pub ductile: Option<bool>,
}

/// Principal stresses, equivalent stresses, stress triaxiality, and safety factors.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct YieldCriteriaResult {
    /// Descending principal stresses `[sigma_1, sigma_2, sigma_3]` [MPa].
    pub principal_stresses_mpa: [f64; 3],
    /// Rankine (1858) tensile maximum principal stress `max(sigma_1, 0)` [MPa].
    pub sigma_rankine_mpa: f64,
    /// Tresca (1864) equivalent stress `sigma_1 - sigma_3` [MPa].
    pub sigma_tresca_mpa: f64,
    /// von Mises (1913) distortional-energy equivalent stress [MPa].
    pub sigma_vm_mpa: f64,
    /// Maximum shear stress `tau_max = (sigma_1 - sigma_3) / 2` [MPa].
    pub tau_max_mpa: f64,
    /// Octahedral shear stress `tau_oct = sqrt(2)/3 * sigma_vm` [MPa].
    pub tau_oct_mpa: f64,
    /// Hydrostatic (mean) stress `sigma_m = (sigma_1 + sigma_2 + sigma_3) / 3` [MPa].
    pub sigma_hydrostatic_mpa: f64,
    /// Stress triaxiality `eta = sigma_m / sigma_vm` (`None` when `sigma_vm == 0`).
    pub triaxiality: Option<f64>,
    pub s_yield_vm: Option<f64>,
    pub s_yield_tresca: Option<f64>,
    pub s_fracture_rankine: Option<f64>,
    pub governing_criterion: &'static str,
    pub governing_safety: Option<f64>,
}

/// Evaluates Rankine, Tresca, and von Mises equivalent stresses and safety factors.
pub fn evaluate_yield_criteria(
    input: YieldCriteriaInput,
) -> Result<YieldCriteriaResult, YieldCriteriaError> {
    if !(input.r_e_mpa > 0.0 && input.r_e_mpa.is_finite()) {
        return Err(YieldCriteriaError::InvalidStrength(
            "r_e_mpa must be positive and finite.",
        ));
    }
    if !(input.r_m_mpa > 0.0 && input.r_m_mpa.is_finite()) {
        return Err(YieldCriteriaError::InvalidStrength(
            "r_m_mpa must be positive and finite.",
        ));
    }

    let (principal_stresses_mpa, _) = principal_stresses_3d(input.tensor);
    let [s1, s2, s3] = principal_stresses_mpa;

    let sigma_rankine_mpa = s1.max(0.0);
    let sigma_tresca_mpa = s1 - s3;
    let sigma_vm_mpa =
        (0.5 * ((s1 - s2).powi(2) + (s2 - s3).powi(2) + (s3 - s1).powi(2))).sqrt();
    let tau_max_mpa = 0.5 * sigma_tresca_mpa;
    let tau_oct_mpa = (2.0_f64.sqrt() / 3.0) * sigma_vm_mpa;
    let sigma_hydrostatic_mpa = (s1 + s2 + s3) / 3.0;
    let triaxiality = if sigma_vm_mpa > 1e-12 {
        Some(sigma_hydrostatic_mpa / sigma_vm_mpa)
    } else {
        None
    };

    let s_yield_vm = (sigma_vm_mpa > 1e-12).then(|| input.r_e_mpa / sigma_vm_mpa);
    let s_yield_tresca = (sigma_tresca_mpa > 1e-12).then(|| input.r_e_mpa / sigma_tresca_mpa);
    let s_fracture_rankine = (sigma_rankine_mpa > 1e-12).then(|| input.r_m_mpa / sigma_rankine_mpa);

    let ductile = input.ductile.unwrap_or(true);
    let (governing_criterion, governing_safety) = if ductile {
        ("von Mises", s_yield_vm)
    } else {
        ("Rankine", s_fracture_rankine)
    };

    Ok(YieldCriteriaResult {
        principal_stresses_mpa,
        sigma_rankine_mpa,
        sigma_tresca_mpa,
        sigma_vm_mpa,
        tau_max_mpa,
        tau_oct_mpa,
        sigma_hydrostatic_mpa,
        triaxiality,
        s_yield_vm,
        s_yield_tresca,
        s_fracture_rankine,
        governing_criterion,
        governing_safety,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_pure_shear_and_hydrostatic_invariants() {
        // Pure shear tau_xy = 100 MPa -> s1 = 100, s2 = 0, s3 = -100
        // Tresca = 200, von Mises = sqrt(3)*100, Rankine = 100, triaxiality = 0
        let res = evaluate_yield_criteria(YieldCriteriaInput {
            tensor: StressTensor3D {
                tau_xy: 100.0,
                ..Default::default()
            },
            r_e_mpa: 400.0,
            r_m_mpa: 600.0,
            ductile: Some(true),
        })
        .unwrap();
        assert!((res.sigma_tresca_mpa - 200.0).abs() < 1e-10);
        assert!((res.sigma_vm_mpa - 100.0 * 3.0_f64.sqrt()).abs() < 1e-10);
        assert!((res.sigma_rankine_mpa - 100.0).abs() < 1e-10);
        assert!(res.triaxiality.unwrap().abs() < 1e-12);
        assert!((res.s_yield_tresca.unwrap() - 2.0).abs() < 1e-10);
        assert!((res.s_yield_vm.unwrap() - 4.0 / 3.0_f64.sqrt()).abs() < 1e-10);

        // Equal biaxial tension sigma_x = sigma_y = 200, sigma_z = 0 -> vm = Tresca = Rankine = 200, eta = 2/3
        let bi = evaluate_yield_criteria(YieldCriteriaInput {
            tensor: StressTensor3D {
                sigma_x: 200.0,
                sigma_y: 200.0,
                ..Default::default()
            },
            r_e_mpa: 400.0,
            r_m_mpa: 500.0,
            ductile: Some(true),
        })
        .unwrap();
        assert!((bi.sigma_vm_mpa - 200.0).abs() < 1e-10);
        assert!((bi.sigma_tresca_mpa - 200.0).abs() < 1e-10);
        assert!((bi.triaxiality.unwrap() - 2.0 / 3.0).abs() < 1e-10);
    }
}
