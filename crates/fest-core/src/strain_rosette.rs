//! Plane strain transformation, Mohr's strain circle (Mohr, 1882), and 3-gauge strain rosettes.
//!
//! Sign convention: angles are measured counter-clockwise from the +x axis, and `gamma_xy`
//! is the engineering shear strain (`2 * eps_xy`).

use serde::{Deserialize, Serialize};

/// Errors produced by strain-rosette inversion.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum StrainError {
    SingularRosette { det: f64 },
}

/// Plane strain state and section angle.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct StrainMohrInput {
    pub eps_x: f64,
    pub eps_y: f64,
    pub gamma_xy: f64,
    #[serde(default)]
    pub phi_deg: f64,
}

/// Mohr's strain circle parameters and transformed strains at `phi_deg`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct StrainMohrResult {
    pub center: f64,
    pub radius: f64,
    pub eps_phi: f64,
    pub gamma_phi: f64,
    pub eps_1: f64,
    pub eps_2: f64,
    pub phi_1_deg: f64,
    pub phi_2_deg: f64,
    pub gamma_max: f64,
    pub phi_gamma_max_deg: f64,
}

/// Computes Mohr's strain circle and transformed plane strains at angle `phi_deg`.
pub fn mohr_strain(input: StrainMohrInput) -> StrainMohrResult {
    let center = 0.5 * (input.eps_x + input.eps_y);
    let diff = 0.5 * (input.eps_x - input.eps_y);
    let half_gamma = 0.5 * input.gamma_xy;
    let radius = diff.hypot(half_gamma);

    let two_phi = (2.0 * input.phi_deg).to_radians();
    let (s2, c2) = two_phi.sin_cos();
    let eps_phi = center + diff * c2 + half_gamma * s2;
    let gamma_phi = -2.0 * diff * s2 + input.gamma_xy * c2;

    let eps_1 = center + radius;
    let eps_2 = center - radius;
    let phi_1_deg = if radius < 1e-15 {
        0.0
    } else {
        0.5 * half_gamma.atan2(diff).to_degrees()
    };
    let phi_2_deg = if phi_1_deg > 0.0 {
        phi_1_deg - 90.0
    } else {
        phi_1_deg + 90.0
    };
    let gamma_max = 2.0 * radius;
    let phi_gamma_max_deg = phi_1_deg + 45.0;

    StrainMohrResult {
        center,
        radius,
        eps_phi,
        gamma_phi,
        eps_1,
        eps_2,
        phi_1_deg,
        phi_2_deg,
        gamma_max,
        phi_gamma_max_deg,
    }
}

/// Input for a 3-gauge strain rosette with arbitrary gauge orientations (CCW from +x).
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct StrainRosetteInput {
    pub eps_a: f64,
    pub eps_b: f64,
    pub eps_c: f64,
    pub alpha_deg: f64,
    pub beta_deg: f64,
    pub gamma_deg: f64,
}

impl StrainRosetteInput {
    /// Standard 0°/45°/90° rectangular rosette.
    pub fn rectangular_45(eps_a: f64, eps_b: f64, eps_c: f64) -> Self {
        Self {
            eps_a,
            eps_b,
            eps_c,
            alpha_deg: 0.0,
            beta_deg: 45.0,
            gamma_deg: 90.0,
        }
    }

    /// Standard 0°/60°/120° delta rosette.
    pub fn delta_60(eps_a: f64, eps_b: f64, eps_c: f64) -> Self {
        Self {
            eps_a,
            eps_b,
            eps_c,
            alpha_deg: 0.0,
            beta_deg: 60.0,
            gamma_deg: 120.0,
        }
    }
}

/// Gauge reading mapped onto Mohr's strain circle `(eps, gamma/2)`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct RosetteGaugePoint {
    pub angle_deg: f64,
    pub eps: f64,
    pub half_gamma: f64,
}

/// Full plane-strain state reconstructed from a 3-gauge rosette.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct StrainRosetteResult {
    pub eps_x: f64,
    pub eps_y: f64,
    pub gamma_xy: f64,
    pub mohr: StrainMohrResult,
    pub gauges: [RosetteGaugePoint; 3],
}

/// Solves for `(eps_x, eps_y, gamma_xy)` and principal strains from three rosette readings.
pub fn solve_strain_rosette(input: StrainRosetteInput) -> Result<StrainRosetteResult, StrainError> {
    let a2 = (2.0 * input.alpha_deg).to_radians();
    let b2 = (2.0 * input.beta_deg).to_radians();
    let g2 = (2.0 * input.gamma_deg).to_radians();

    let mat = [
        [1.0, a2.cos(), a2.sin()],
        [1.0, b2.cos(), b2.sin()],
        [1.0, g2.cos(), g2.sin()],
    ];
    let rhs = [input.eps_a, input.eps_b, input.eps_c];
    let [u, v, w] = solve_3x3(mat, rhs)?;

    let eps_x = u + v;
    let eps_y = u - v;
    let gamma_xy = 2.0 * w;

    let mohr = mohr_strain(StrainMohrInput {
        eps_x,
        eps_y,
        gamma_xy,
        phi_deg: 0.0,
    });

    let gauge_pt = |angle_deg: f64, eps: f64| {
        let two_t = (2.0 * angle_deg).to_radians();
        let (s2, c2) = two_t.sin_cos();
        let half_gamma = -v * s2 + w * c2;
        RosetteGaugePoint {
            angle_deg,
            eps,
            half_gamma,
        }
    };

    Ok(StrainRosetteResult {
        eps_x,
        eps_y,
        gamma_xy,
        mohr,
        gauges: [
            gauge_pt(input.alpha_deg, input.eps_a),
            gauge_pt(input.beta_deg, input.eps_b),
            gauge_pt(input.gamma_deg, input.eps_c),
        ],
    })
}

fn det3(a: [[f64; 3]; 3]) -> f64 {
    let [[a00, a01, a02], [a10, a11, a12], [a20, a21, a22]] = a;
    a00 * (a11 * a22 - a12 * a21) - a01 * (a10 * a22 - a12 * a20) + a02 * (a10 * a21 - a11 * a20)
}

fn solve_3x3(a: [[f64; 3]; 3], b: [f64; 3]) -> Result<[f64; 3], StrainError> {
    let d = det3(a);
    if d.abs() < 1e-12 {
        return Err(StrainError::SingularRosette { det: d });
    }
    let [[a00, a01, a02], [a10, a11, a12], [a20, a21, a22]] = a;
    let [b0, b1, b2] = b;

    let dx = det3([[b0, a01, a02], [b1, a11, a12], [b2, a21, a22]]);
    let dy = det3([[a00, b0, a02], [a10, b1, a12], [a20, b2, a22]]);
    let dz = det3([[a00, a01, b0], [a10, a11, b1], [a20, a21, b2]]);
    Ok([dx / d, dy / d, dz / d])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rectangular_45_rosette_exact() {
        // Known state: eps_x = 400, eps_y = -200, gamma_xy = 200 -> eps_45 = (400-200)/2 + 200/2 = 200
        let res = solve_strain_rosette(StrainRosetteInput::rectangular_45(400.0, 200.0, -200.0))
            .unwrap();
        assert!((res.eps_x - 400.0).abs() < 1e-10);
        assert!((res.eps_y - (-200.0)).abs() < 1e-10);
        assert!((res.gamma_xy - 200.0).abs() < 1e-10);
        let expected_r = (300.0_f64).hypot(100.0);
        assert!((res.mohr.radius - expected_r).abs() < 1e-10);
        assert!((res.mohr.eps_1 - (100.0 + expected_r)).abs() < 1e-10);
        assert!((res.mohr.eps_2 - (100.0 - expected_r)).abs() < 1e-10);
        // Principal angle check: evaluating mohr_strain at phi_1 must reproduce eps_1 and zero shear
        let check = mohr_strain(StrainMohrInput {
            eps_x: res.eps_x,
            eps_y: res.eps_y,
            gamma_xy: res.gamma_xy,
            phi_deg: res.mohr.phi_1_deg,
        });
        assert!((check.eps_phi - res.mohr.eps_1).abs() < 1e-9);
        assert!(check.gamma_phi.abs() < 1e-9);
    }

    #[test]
    fn test_delta_60_rosette_and_singular_detection() {
        // Pure shear: eps_x = 0, eps_y = 0, gamma_xy = 600 -> eps(theta) = 300 * sin(2*theta)
        let s60 = (120.0_f64).to_radians().sin();
        let s120 = (240.0_f64).to_radians().sin();
        let res = solve_strain_rosette(StrainRosetteInput::delta_60(0.0, 300.0 * s60, 300.0 * s120))
            .unwrap();
        assert!(res.eps_x.abs() < 1e-10);
        assert!(res.eps_y.abs() < 1e-10);
        assert!((res.gamma_xy - 600.0).abs() < 1e-10);
        assert!((res.mohr.phi_1_deg - 45.0).abs() < 1e-10);
        assert!((res.mohr.eps_1 - 300.0).abs() < 1e-10);

        let singular = solve_strain_rosette(StrainRosetteInput {
            eps_a: 1.0,
            eps_b: 2.0,
            eps_c: 3.0,
            alpha_deg: 0.0,
            beta_deg: 0.0,
            gamma_deg: 90.0,
        });
        assert!(matches!(singular, Err(StrainError::SingularRosette { .. })));
    }
}
