//! Combined axial, bending, and torsional stress analysis for standard shaft/bar sections.

use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

/// Errors for section geometry validation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum SectionError {
    InvalidGeometry(&'static str),
}

/// Supported cross-section geometries [mm].
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub enum SectionGeometry {
    SolidCircle { diameter_mm: f64 },
    HollowCircle { outer_d_mm: f64, inner_d_mm: f64 },
    Rectangle { width_mm: f64, height_mm: f64 },
}

impl SectionGeometry {
    pub fn validate(&self) -> Result<(), SectionError> {
        match *self {
            SectionGeometry::SolidCircle { diameter_mm } => {
                if !(diameter_mm > 0.0 && diameter_mm.is_finite()) {
                    return Err(SectionError::InvalidGeometry("diameter_mm must be > 0."));
                }
            }
            SectionGeometry::HollowCircle {
                outer_d_mm,
                inner_d_mm,
            } => {
                if !(outer_d_mm > 0.0
                    && inner_d_mm >= 0.0
                    && inner_d_mm < outer_d_mm
                    && outer_d_mm.is_finite())
                {
                    return Err(SectionError::InvalidGeometry(
                        "Require 0 <= inner_d_mm < outer_d_mm.",
                    ));
                }
            }
            SectionGeometry::Rectangle {
                width_mm,
                height_mm,
            } => {
                if !(width_mm > 0.0
                    && height_mm > 0.0
                    && width_mm.is_finite()
                    && height_mm.is_finite())
                {
                    return Err(SectionError::InvalidGeometry(
                        "width_mm and height_mm must be > 0.",
                    ));
                }
            }
        }
        Ok(())
    }

    pub fn area_mm2(&self) -> Result<f64, SectionError> {
        self.validate()?;
        Ok(match *self {
            SectionGeometry::SolidCircle { diameter_mm } => 0.25 * PI * diameter_mm * diameter_mm,
            SectionGeometry::HollowCircle {
                outer_d_mm,
                inner_d_mm,
            } => 0.25 * PI * (outer_d_mm * outer_d_mm - inner_d_mm * inner_d_mm),
            SectionGeometry::Rectangle {
                width_mm,
                height_mm,
            } => width_mm * height_mm,
        })
    }

    pub fn i_y_mm4(&self) -> Result<f64, SectionError> {
        self.validate()?;
        Ok(match *self {
            SectionGeometry::SolidCircle { diameter_mm } => PI * diameter_mm.powi(4) / 64.0,
            SectionGeometry::HollowCircle {
                outer_d_mm,
                inner_d_mm,
            } => PI * (outer_d_mm.powi(4) - inner_d_mm.powi(4)) / 64.0,
            SectionGeometry::Rectangle {
                width_mm,
                height_mm,
            } => width_mm * height_mm.powi(3) / 12.0,
        })
    }

    pub fn z_max_mm(&self) -> f64 {
        match *self {
            SectionGeometry::SolidCircle { diameter_mm } => 0.5 * diameter_mm,
            SectionGeometry::HollowCircle { outer_d_mm, .. } => 0.5 * outer_d_mm,
            SectionGeometry::Rectangle { height_mm, .. } => 0.5 * height_mm,
        }
    }

    pub fn w_b_mm3(&self) -> Result<f64, SectionError> {
        Ok(self.i_y_mm4()? / self.z_max_mm())
    }

    /// Polar moment of inertia `I_p` [mm^4] for circular sections (`None` for non-circular).
    pub fn i_p_mm4(&self) -> Result<Option<f64>, SectionError> {
        self.validate()?;
        Ok(match *self {
            SectionGeometry::SolidCircle { diameter_mm } => Some(PI * diameter_mm.powi(4) / 32.0),
            SectionGeometry::HollowCircle {
                outer_d_mm,
                inner_d_mm,
            } => Some(PI * (outer_d_mm.powi(4) - inner_d_mm.powi(4)) / 32.0),
            SectionGeometry::Rectangle { .. } => None,
        })
    }

    /// Polar section modulus `W_t` [mm^3] for circular sections (`None` for non-circular).
    pub fn w_t_mm3(&self) -> Result<Option<f64>, SectionError> {
        Ok(self.i_p_mm4()?.map(|ip| ip / self.z_max_mm()))
    }

    /// Material chord width `b(z)` [mm] at vertical coordinate `z`.
    pub fn chord_width_mm(&self, z_mm: f64) -> f64 {
        let za = z_mm.abs();
        let chord = |r: f64| {
            if za < r {
                2.0 * (r * r - za * za).sqrt()
            } else {
                0.0
            }
        };
        match *self {
            SectionGeometry::SolidCircle { diameter_mm } => chord(0.5 * diameter_mm),
            SectionGeometry::HollowCircle {
                outer_d_mm,
                inner_d_mm,
            } => (chord(0.5 * outer_d_mm) - chord(0.5 * inner_d_mm)).max(0.0),
            SectionGeometry::Rectangle {
                width_mm,
                height_mm,
            } => {
                if za <= 0.5 * height_mm {
                    width_mm
                } else {
                    0.0
                }
            }
        }
    }
}

/// Input for combined axial + bending + torsional load analysis.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct ShaftLoadsInput {
    pub section: SectionGeometry,
    #[serde(default)]
    pub axial_force_n: f64,
    #[serde(default)]
    pub bending_moment_nmm: f64,
    #[serde(default)]
    pub torque_nmm: f64,
    pub n_profile: Option<usize>,
}

/// Sample point along the vertical diameter `z in [-z_max, +z_max]`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct ShaftProfilePoint {
    pub z_mm: f64,
    pub chord_width_mm: f64,
    pub in_material: bool,
    pub sigma_mpa: f64,
    pub tau_mpa: f64,
}

/// Section properties, peak stresses, equivalent stresses, and vertical stress profile.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShaftLoadsResult {
    pub area_mm2: f64,
    pub i_y_mm4: f64,
    pub w_b_mm3: f64,
    pub z_max_mm: f64,
    pub i_p_mm4: Option<f64>,
    pub w_t_mm3: Option<f64>,
    pub torsion_supported: bool,
    pub sigma_axial_mpa: f64,
    pub sigma_bending_mpa: f64,
    pub sigma_top_mpa: f64,
    pub sigma_bottom_mpa: f64,
    pub sigma_max_abs_mpa: f64,
    pub tau_torsion_mpa: Option<f64>,
    pub sigma_vm_mpa: f64,
    pub sigma_tresca_mpa: f64,
    pub profile: Vec<ShaftProfilePoint>,
}

/// Evaluates combined stresses and vertical-diameter stress distribution for a shaft/bar section.
pub fn analyze_shaft_loads(input: ShaftLoadsInput) -> Result<ShaftLoadsResult, SectionError> {
    let sec = input.section;
    let area_mm2 = sec.area_mm2()?;
    let i_y_mm4 = sec.i_y_mm4()?;
    let w_b_mm3 = sec.w_b_mm3()?;
    let z_max_mm = sec.z_max_mm();
    let i_p_mm4 = sec.i_p_mm4()?;
    let w_t_mm3 = sec.w_t_mm3()?;

    let r_inner = match sec {
        SectionGeometry::HollowCircle { inner_d_mm, .. } => 0.5 * inner_d_mm,
        _ => 0.0,
    };

    let sigma_axial_mpa = input.axial_force_n / area_mm2;
    let sigma_bending_mpa = input.bending_moment_nmm / w_b_mm3;
    let sigma_top_mpa = sigma_axial_mpa + sigma_bending_mpa;
    let sigma_bottom_mpa = sigma_axial_mpa - sigma_bending_mpa;
    let sigma_max_abs_mpa = sigma_top_mpa.abs().max(sigma_bottom_mpa.abs());

    let tau_torsion_mpa = w_t_mm3.map(|wt| input.torque_nmm / wt);
    let tau = tau_torsion_mpa.unwrap_or(0.0);
    let sigma_vm_mpa = (sigma_max_abs_mpa * sigma_max_abs_mpa + 3.0 * tau * tau).sqrt();
    let sigma_tresca_mpa = (sigma_max_abs_mpa * sigma_max_abs_mpa + 4.0 * tau * tau).sqrt();

    let n = input.n_profile.unwrap_or(41).clamp(3, 1001);
    let mut profile = Vec::with_capacity(n);
    for k in 0..n {
        let z_mm = -z_max_mm + 2.0 * z_max_mm * (k as f64) / ((n - 1) as f64);
        let in_material = z_mm.abs() >= r_inner - 1e-12;
        let sigma_mpa = sigma_axial_mpa + (input.bending_moment_nmm / i_y_mm4) * z_mm;
        let tau_mpa = match i_p_mm4 {
            Some(ip) if in_material => input.torque_nmm * z_mm.abs() / ip,
            _ => 0.0,
        };
        profile.push(ShaftProfilePoint {
            z_mm,
            chord_width_mm: sec.chord_width_mm(z_mm),
            in_material,
            sigma_mpa,
            tau_mpa,
        });
    }

    Ok(ShaftLoadsResult {
        area_mm2,
        i_y_mm4,
        w_b_mm3,
        z_max_mm,
        i_p_mm4,
        w_t_mm3,
        torsion_supported: i_p_mm4.is_some(),
        sigma_axial_mpa,
        sigma_bending_mpa,
        sigma_top_mpa,
        sigma_bottom_mpa,
        sigma_max_abs_mpa,
        tau_torsion_mpa,
        sigma_vm_mpa,
        sigma_tresca_mpa,
        profile,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_hollow_shaft_combined_loads() {
        let res = analyze_shaft_loads(ShaftLoadsInput {
            section: SectionGeometry::HollowCircle {
                outer_d_mm: 50.0,
                inner_d_mm: 30.0,
            },
            axial_force_n: 40_000.0,
            bending_moment_nmm: 800_000.0,
            torque_nmm: 600_000.0,
            n_profile: Some(21),
        })
        .unwrap();

        let expected_area = 0.25 * PI * (2500.0 - 900.0);
        let expected_iy = PI * (50.0_f64.powi(4) - 30.0_f64.powi(4)) / 64.0;
        assert!((res.area_mm2 - expected_area).abs() < 1e-9);
        assert!((res.i_y_mm4 - expected_iy).abs() < 1e-6);
        assert!((res.i_p_mm4.unwrap() - 2.0 * expected_iy).abs() < 1e-6);
        assert!((res.w_t_mm3.unwrap() - 2.0 * res.w_b_mm3).abs() < 1e-6);
        assert!(!res.profile[10].in_material);
        assert_eq!(res.profile[10].tau_mpa, 0.0);
        assert!((res.profile[20].sigma_mpa - res.sigma_top_mpa).abs() < 1e-9);
    }

    #[test]
    fn test_rectangle_no_torsion() {
        let res = analyze_shaft_loads(ShaftLoadsInput {
            section: SectionGeometry::Rectangle {
                width_mm: 20.0,
                height_mm: 40.0,
            },
            axial_force_n: 8_000.0,
            bending_moment_nmm: 160_000.0,
            torque_nmm: 0.0,
            n_profile: Some(5),
        })
        .unwrap();
        assert!(!res.torsion_supported);
        assert!(res.tau_torsion_mpa.is_none());
        assert!((res.sigma_axial_mpa - 10.0).abs() < 1e-12);
        assert!((res.sigma_bending_mpa - 30.0).abs() < 1e-12);
        assert!((res.sigma_top_mpa - 40.0).abs() < 1e-12);
    }
}
