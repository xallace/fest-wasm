//! Isotropic linear elasticity (Hooke's law) and strain-rosette stress recovery.

use serde::{Deserialize, Serialize};

use crate::mohr_stress::{mohr_stress, MohrStressInput, MohrStressResult};
use crate::strain_rosette::{
    solve_strain_rosette, StrainError, StrainRosetteInput, StrainRosetteResult,
};

/// Errors produced by isotropic Hooke's law calculations.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum HookeError {
    InvalidYoungModulus,
    InvalidPoissonRatio,
    Strain(StrainError),
}

impl From<StrainError> for HookeError {
    fn from(e: StrainError) -> Self {
        HookeError::Strain(e)
    }
}

/// Isotropic elastic constants `E` [MPa] and Poisson's ratio `nu` [-].
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct ElasticConstants {
    pub e_mpa: f64,
    pub nu: f64,
}

impl ElasticConstants {
    pub fn validate(&self) -> Result<(), HookeError> {
        if !(self.e_mpa > 0.0 && self.e_mpa.is_finite()) {
            return Err(HookeError::InvalidYoungModulus);
        }
        if !(self.nu > -1.0 && self.nu < 0.5 && self.nu.is_finite()) {
            return Err(HookeError::InvalidPoissonRatio);
        }
        Ok(())
    }

    /// Shear modulus `G = E / (2 * (1 + nu))` [MPa].
    pub fn shear_modulus_mpa(&self) -> f64 {
        self.e_mpa / (2.0 * (1.0 + self.nu))
    }

    /// Bulk modulus `K = E / (3 * (1 - 2*nu))` [MPa].
    pub fn bulk_modulus_mpa(&self) -> f64 {
        self.e_mpa / (3.0 * (1.0 - 2.0 * self.nu))
    }

    /// 6x6 isotropic stiffness matrix `C` mapping `[eps_x, eps_y, eps_z, gamma_xy, gamma_yz, gamma_zx]` to stresses.
    pub fn stiffness_matrix(&self) -> Result<[[f64; 6]; 6], HookeError> {
        self.validate()?;
        let f = self.e_mpa / (1.0 + self.nu);
        let d = f * (1.0 - self.nu) / (1.0 - 2.0 * self.nu);
        let o = f * self.nu / (1.0 - 2.0 * self.nu);
        let g = 0.5 * f;
        Ok([
            [d, o, o, 0.0, 0.0, 0.0],
            [o, d, o, 0.0, 0.0, 0.0],
            [o, o, d, 0.0, 0.0, 0.0],
            [0.0, 0.0, 0.0, g, 0.0, 0.0],
            [0.0, 0.0, 0.0, 0.0, g, 0.0],
            [0.0, 0.0, 0.0, 0.0, 0.0, g],
        ])
    }

    /// 6x6 isotropic compliance matrix `S = C^-1`.
    pub fn compliance_matrix(&self) -> Result<[[f64; 6]; 6], HookeError> {
        self.validate()?;
        let inv_e = 1.0 / self.e_mpa;
        let m = -self.nu / self.e_mpa;
        let inv_g = 2.0 * (1.0 + self.nu) / self.e_mpa;
        Ok([
            [inv_e, m, m, 0.0, 0.0, 0.0],
            [m, inv_e, m, 0.0, 0.0, 0.0],
            [m, m, inv_e, 0.0, 0.0, 0.0],
            [0.0, 0.0, 0.0, inv_g, 0.0, 0.0],
            [0.0, 0.0, 0.0, 0.0, inv_g, 0.0],
            [0.0, 0.0, 0.0, 0.0, 0.0, inv_g],
        ])
    }
}

/// Input for recovering stresses from a surface strain rosette (with optional out-of-plane `sigma_z_mpa`).
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct HookeRosetteInput {
    pub rosette: StrainRosetteInput,
    pub e_mpa: f64,
    pub nu: f64,
    #[serde(default)]
    pub sigma_z_mpa: f64,
}

/// Plane-stress and 3D principal-stress recovery from surface strain rosette readings.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct HookeRosetteResult {
    pub strain: StrainRosetteResult,
    pub e_mpa: f64,
    pub nu: f64,
    pub g_mpa: f64,
    pub sigma_x_mpa: f64,
    pub sigma_y_mpa: f64,
    pub sigma_z_mpa: f64,
    pub tau_xy_mpa: f64,
    pub eps_z: f64,
    pub volumetric_strain: f64,
    pub mohr_stress: MohrStressResult,
    /// Descending 3D principal stresses `[sigma_1, sigma_2, sigma_3]` [MPa].
    pub principal_stresses_3d_mpa: [f64; 3],
    pub tau_max_3d_mpa: f64,
}

/// Converts a 3-gauge strain rosette reading (dimensionless strains) into stresses via Hooke's law.
pub fn hooke_from_rosette(input: HookeRosetteInput) -> Result<HookeRosetteResult, HookeError> {
    let mat = ElasticConstants {
        e_mpa: input.e_mpa,
        nu: input.nu,
    };
    mat.validate()?;
    let strain = solve_strain_rosette(input.rosette)?;

    let g_mpa = mat.shear_modulus_mpa();
    let factor = mat.e_mpa / (1.0 - mat.nu * mat.nu);
    let z_term = (mat.nu / (1.0 - mat.nu)) * input.sigma_z_mpa;

    let sigma_x_mpa = factor * (strain.eps_x + mat.nu * strain.eps_y) + z_term;
    let sigma_y_mpa = factor * (strain.eps_y + mat.nu * strain.eps_x) + z_term;
    let tau_xy_mpa = g_mpa * strain.gamma_xy;
    let eps_z = (input.sigma_z_mpa - mat.nu * (sigma_x_mpa + sigma_y_mpa)) / mat.e_mpa;
    let volumetric_strain = strain.eps_x + strain.eps_y + eps_z;

    let mohr = mohr_stress(MohrStressInput {
        sigma_x: sigma_x_mpa,
        sigma_y: sigma_y_mpa,
        tau_xy: tau_xy_mpa,
        phi_deg: 0.0,
    });

    let mut p3 = [mohr.sigma_1_mpa, mohr.sigma_2_mpa, input.sigma_z_mpa];
    p3.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
    let tau_max_3d_mpa = 0.5 * (p3[0] - p3[2]);

    Ok(HookeRosetteResult {
        strain,
        e_mpa: mat.e_mpa,
        nu: mat.nu,
        g_mpa,
        sigma_x_mpa,
        sigma_y_mpa,
        sigma_z_mpa: input.sigma_z_mpa,
        tau_xy_mpa,
        eps_z,
        volumetric_strain,
        mohr_stress: mohr,
        principal_stresses_3d_mpa: p3,
        tau_max_3d_mpa,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_uniaxial_tension_roundtrip() {
        // Uniaxial sigma_x = 210 MPa with E = 210000 MPa, nu = 0.3 -> eps_x = 1e-3, eps_y = -3e-4, gamma = 0
        let rosette = StrainRosetteInput::rectangular_45(1.0e-3, 0.35e-3, -0.3e-3);
        let res = hooke_from_rosette(HookeRosetteInput {
            rosette,
            e_mpa: 210_000.0,
            nu: 0.3,
            sigma_z_mpa: 0.0,
        })
        .unwrap();
        assert!((res.sigma_x_mpa - 210.0).abs() < 1e-9);
        assert!(res.sigma_y_mpa.abs() < 1e-9);
        assert!(res.tau_xy_mpa.abs() < 1e-9);
        assert!((res.eps_z - (-0.3e-3)).abs() < 1e-12);
        assert!((res.volumetric_strain - 0.4e-3).abs() < 1e-12);
    }

    #[test]
    fn test_stiffness_compliance_inverse() {
        let mat = ElasticConstants {
            e_mpa: 200_000.0,
            nu: 0.29,
        };
        let c = mat.stiffness_matrix().unwrap();
        let s = mat.compliance_matrix().unwrap();
        for i in 0..6 {
            for j in 0..6 {
                let prod: f64 = (0..6).map(|k| c[i][k] * s[k][j]).sum();
                let expected = if i == j { 1.0 } else { 0.0 };
                assert!((prod - expected).abs() < 1e-12);
            }
        }
    }
}
