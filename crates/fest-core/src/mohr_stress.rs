//! Plane-stress Mohr's circle (Mohr, 1882) and 3D Cauchy stress traction / eigensolver.
//!
//! Sign convention: angles are measured counter-clockwise from +x, positive normal stress is tension,
//! and positive `tau_xy` acts in the +y direction on the +x face.

use serde::{Deserialize, Serialize};

/// Errors produced by 3D stress traction analysis.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum StressError {
    ZeroNormalVector,
}

/// Symmetric 3D Cauchy stress tensor [MPa].
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
pub struct StressTensor3D {
    pub sigma_x: f64,
    pub sigma_y: f64,
    #[serde(default)]
    pub sigma_z: f64,
    #[serde(default)]
    pub tau_xy: f64,
    #[serde(default)]
    pub tau_xz: f64,
    #[serde(default)]
    pub tau_yz: f64,
}

impl StressTensor3D {
    pub fn matrix(&self) -> [[f64; 3]; 3] {
        [
            [self.sigma_x, self.tau_xy, self.tau_xz],
            [self.tau_xy, self.sigma_y, self.tau_yz],
            [self.tau_xz, self.tau_yz, self.sigma_z],
        ]
    }
}

/// Result of Cauchy stress traction and principal-value decomposition in 3D.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct StressTraction3DResult {
    pub normal_unit: [f64; 3],
    pub traction_mpa: [f64; 3],
    pub sigma_n_mpa: f64,
    pub tau_t_mpa: f64,
    /// Descending principal stresses `[sigma_1, sigma_2, sigma_3]` [MPa].
    pub principal_stresses_mpa: [f64; 3],
    /// Corresponding unit principal directions.
    pub principal_directions: [[f64; 3]; 3],
    /// Invariant residual `|tr(S) - (sigma_1 + sigma_2 + sigma_3)|`.
    pub trace_residual: f64,
}

/// Computes descending principal stresses and orthonormal eigenvectors via symmetric Jacobi rotations.
pub fn principal_stresses_3d(tensor: StressTensor3D) -> ([f64; 3], [[f64; 3]; 3]) {
    jacobi_eigen_3x3(tensor.matrix())
}

/// Evaluates the Cauchy traction vector on a plane with normal `normal` and solves the 3D eigenproblem.
pub fn stress_traction_3d(
    tensor: StressTensor3D,
    normal: [f64; 3],
) -> Result<StressTraction3DResult, StressError> {
    let [nx_raw, ny_raw, nz_raw] = normal;
    let norm = (nx_raw * nx_raw + ny_raw * ny_raw + nz_raw * nz_raw).sqrt();
    if norm < 1e-15 {
        return Err(StressError::ZeroNormalVector);
    }
    let n = [nx_raw / norm, ny_raw / norm, nz_raw / norm];
    let mat = tensor.matrix();
    let [[m00, m01, m02], [m10, m11, m12], [m20, m21, m22]] = mat;
    let t = [
        m00 * n[0] + m01 * n[1] + m02 * n[2],
        m10 * n[0] + m11 * n[1] + m12 * n[2],
        m20 * n[0] + m21 * n[1] + m22 * n[2],
    ];
    let sigma_n = t[0] * n[0] + t[1] * n[1] + t[2] * n[2];
    let t_sq = t[0] * t[0] + t[1] * t[1] + t[2] * t[2];
    let tau_t = (t_sq - sigma_n * sigma_n).max(0.0).sqrt();

    let (principal_stresses_mpa, principal_directions) = jacobi_eigen_3x3(mat);
    let trace_raw = tensor.sigma_x + tensor.sigma_y + tensor.sigma_z;
    let trace_eig =
        principal_stresses_mpa[0] + principal_stresses_mpa[1] + principal_stresses_mpa[2];

    Ok(StressTraction3DResult {
        normal_unit: n,
        traction_mpa: t,
        sigma_n_mpa: sigma_n,
        tau_t_mpa: tau_t,
        principal_stresses_mpa,
        principal_directions,
        trace_residual: (trace_raw - trace_eig).abs(),
    })
}

/// Plane-stress input for Mohr's circle [MPa, deg].
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct MohrStressInput {
    pub sigma_x: f64,
    pub sigma_y: f64,
    pub tau_xy: f64,
    #[serde(default)]
    pub phi_deg: f64,
}

/// Plane-stress Mohr's circle results (including out-of-plane `sigma_z = 0` 3D max shear).
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct MohrStressResult {
    pub center_mpa: f64,
    pub radius_mpa: f64,
    pub sigma_phi_mpa: f64,
    pub sigma_phi_perp_mpa: f64,
    pub tau_phi_mpa: f64,
    pub sigma_1_mpa: f64,
    pub sigma_2_mpa: f64,
    pub phi_1_deg: f64,
    pub phi_2_deg: f64,
    pub tau_max_inplane_mpa: f64,
    pub tau_max_3d_mpa: f64,
    pub phi_tau_max_deg: f64,
}

/// Computes Mohr's stress circle and rotated-plane components at CCW angle `phi_deg`.
pub fn mohr_stress(input: MohrStressInput) -> MohrStressResult {
    let center = 0.5 * (input.sigma_x + input.sigma_y);
    let diff = 0.5 * (input.sigma_x - input.sigma_y);
    let radius = diff.hypot(input.tau_xy);

    let two_phi = (2.0 * input.phi_deg).to_radians();
    let (s2, c2) = two_phi.sin_cos();
    let sigma_phi = center + diff * c2 + input.tau_xy * s2;
    let sigma_phi_perp = (input.sigma_x + input.sigma_y) - sigma_phi;
    let tau_phi = -diff * s2 + input.tau_xy * c2;

    let sigma_1 = center + radius;
    let sigma_2 = center - radius;
    let phi_1_deg = if radius < 1e-15 {
        0.0
    } else {
        0.5 * input.tau_xy.atan2(diff).to_degrees()
    };
    let phi_2_deg = if phi_1_deg > 0.0 {
        phi_1_deg - 90.0
    } else {
        phi_1_deg + 90.0
    };

    let s_max_3d = sigma_1.max(sigma_2).max(0.0);
    let s_min_3d = sigma_1.min(sigma_2).min(0.0);
    let tau_max_3d = 0.5 * (s_max_3d - s_min_3d);

    MohrStressResult {
        center_mpa: center,
        radius_mpa: radius,
        sigma_phi_mpa: sigma_phi,
        sigma_phi_perp_mpa: sigma_phi_perp,
        tau_phi_mpa: tau_phi,
        sigma_1_mpa: sigma_1,
        sigma_2_mpa: sigma_2,
        phi_1_deg,
        phi_2_deg,
        tau_max_inplane_mpa: radius,
        tau_max_3d_mpa: tau_max_3d,
        phi_tau_max_deg: phi_1_deg + 45.0,
    }
}

/// Symmetric 3x3 cyclic Jacobi eigensolver.
fn jacobi_eigen_3x3(mut a: [[f64; 3]; 3]) -> ([f64; 3], [[f64; 3]; 3]) {
    let mut v = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];

    for _ in 0..50 {
        let [[a00, a01, a02], [_, a11, a12], [_, _, a22]] = a;
        let abs01 = a01.abs();
        let abs02 = a02.abs();
        let abs12 = a12.abs();

        if abs01.max(abs02).max(abs12) < 1e-14 {
            break;
        }

        if abs01 >= abs02 && abs01 >= abs12 {
            let (c, s) = jacobi_cs(a00, a11, a01);
            let t = s / c;
            a = [
                [a00 - t * a01, 0.0, c * a02 - s * a12],
                [0.0, a11 + t * a01, s * a02 + c * a12],
                [c * a02 - s * a12, s * a02 + c * a12, a22],
            ];
            let [[v00, v01, v02], [v10, v11, v12], [v20, v21, v22]] = v;
            v = [
                [c * v00 - s * v01, s * v00 + c * v01, v02],
                [c * v10 - s * v11, s * v10 + c * v11, v12],
                [c * v20 - s * v21, s * v20 + c * v21, v22],
            ];
        } else if abs02 >= abs01 && abs02 >= abs12 {
            let (c, s) = jacobi_cs(a00, a22, a02);
            let t = s / c;
            a = [
                [a00 - t * a02, c * a01 - s * a12, 0.0],
                [c * a01 - s * a12, a11, s * a01 + c * a12],
                [0.0, s * a01 + c * a12, a22 + t * a02],
            ];
            let [[v00, v01, v02], [v10, v11, v12], [v20, v21, v22]] = v;
            v = [
                [c * v00 - s * v02, v01, s * v00 + c * v02],
                [c * v10 - s * v12, v11, s * v10 + c * v12],
                [c * v20 - s * v22, v21, s * v20 + c * v22],
            ];
        } else {
            let (c, s) = jacobi_cs(a11, a22, a12);
            let t = s / c;
            a = [
                [a00, c * a01 - s * a02, s * a01 + c * a02],
                [c * a01 - s * a02, a11 - t * a12, 0.0],
                [s * a01 + c * a02, 0.0, a22 + t * a12],
            ];
            let [[v00, v01, v02], [v10, v11, v12], [v20, v21, v22]] = v;
            v = [
                [v00, c * v01 - s * v02, s * v01 + c * v02],
                [v10, c * v11 - s * v12, s * v11 + c * v12],
                [v20, c * v21 - s * v22, s * v21 + c * v22],
            ];
        }
    }

    let [[d0, _, _], [_, d1, _], [_, _, d2]] = a;
    let [[v00, v01, v02], [v10, v11, v12], [v20, v21, v22]] = v;
    let mut pairs = [
        (d0, [v00, v10, v20]),
        (d1, [v01, v11, v21]),
        (d2, [v02, v12, v22]),
    ];
    pairs.sort_by(|x, y| y.0.partial_cmp(&x.0).unwrap_or(std::cmp::Ordering::Equal));
    let [p0, p1, p2] = pairs;

    ([p0.0, p1.0, p2.0], [p0.1, p1.1, p2.1])
}

fn jacobi_cs(app: f64, aqq: f64, apq: f64) -> (f64, f64) {
    let tau = (aqq - app) / (2.0 * apq);
    let t = if tau >= 0.0 {
        1.0 / (tau + (1.0 + tau * tau).sqrt())
    } else {
        -1.0 / (-tau + (1.0 + tau * tau).sqrt())
    };
    let c = 1.0 / (1.0 + t * t).sqrt();
    (c, t * c)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_mohr_stress_invariants_and_principal_angle() {
        let res = mohr_stress(MohrStressInput {
            sigma_x: 120.0,
            sigma_y: -40.0,
            tau_xy: 60.0,
            phi_deg: 30.0,
        });
        assert!((res.center_mpa - 40.0).abs() < 1e-12);
        assert!((res.radius_mpa - 100.0).abs() < 1e-12);
        assert!((res.sigma_1_mpa - 140.0).abs() < 1e-12);
        assert!((res.sigma_2_mpa - (-60.0)).abs() < 1e-12);
        assert!((res.sigma_phi_mpa + res.sigma_phi_perp_mpa - 80.0).abs() < 1e-12);

        // Evaluating at phi_1 must recover sigma_1 and zero shear
        let at_p1 = mohr_stress(MohrStressInput {
            sigma_x: 120.0,
            sigma_y: -40.0,
            tau_xy: 60.0,
            phi_deg: res.phi_1_deg,
        });
        assert!((at_p1.sigma_phi_mpa - res.sigma_1_mpa).abs() < 1e-10);
        assert!(at_p1.tau_phi_mpa.abs() < 1e-10);
    }

    #[test]
    fn test_3d_principal_stresses_repeated_eigenvalue() {
        // S = 30*I + 60*(u u^T) with u = (1,1,1)/sqrt(3) -> eigenvalues 90, 30, 30
        let tensor = StressTensor3D {
            sigma_x: 50.0,
            sigma_y: 50.0,
            sigma_z: 50.0,
            tau_xy: 20.0,
            tau_xz: 20.0,
            tau_yz: 20.0,
        };
        let res = stress_traction_3d(tensor, [1.0, 1.0, 1.0]).unwrap();
        assert!((res.principal_stresses_mpa[0] - 90.0).abs() < 1e-10);
        assert!((res.principal_stresses_mpa[1] - 30.0).abs() < 1e-10);
        assert!((res.principal_stresses_mpa[2] - 30.0).abs() < 1e-10);
        assert!((res.sigma_n_mpa - 90.0).abs() < 1e-10);
        assert!(res.tau_t_mpa < 1e-10);
        assert!(res.trace_residual < 1e-12);
    }
}
