//! Analytical elastic stress concentration factors:
//! - Kirsch (1898) circular hole in an infinite plate (`K_t = 3` under uniaxial tension).
//! - Inglis (1913) elliptical hole in an infinite plate (`K_t = 1 + 2a/b` under uniaxial tension).
//! - Neuber (1937, 1958) hyperbolic interpolation between shallow-notch (`K_ts`) and
//!   deep-notch (`K_td`) closed-form elasticity asymptotics for circumferentially grooved,
//!   V-notched, and shouldered circular shafts under tension, bending, and torsion.

use serde::{Deserialize, Serialize};

/// Errors produced by notch geometry validation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum NotchError {
    InvalidGeometry(&'static str),
}

/// Stress field around a circular hole in an infinite elastic plate (Kirsch, 1898).
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct KirschField {
    pub sigma_r_mpa: f64,
    pub sigma_theta_mpa: f64,
    pub tau_r_theta_mpa: f64,
}

/// Evaluates the Kirsch (1898) polar stress field around a circular hole of radius `hole_radius_mm`
/// under remote stress `sigma_mpa` along y (`theta = pi/2`) and `biaxial_ratio * sigma_mpa` along x (`theta = 0`).
pub fn kirsch_circular_hole(
    sigma_mpa: f64,
    hole_radius_mm: f64,
    r_mm: f64,
    theta_rad: f64,
    biaxial_ratio: f64,
) -> Result<KirschField, NotchError> {
    if !(hole_radius_mm > 0.0 && r_mm >= hole_radius_mm) {
        return Err(NotchError::InvalidGeometry(
            "Require r_mm >= hole_radius_mm > 0.",
        ));
    }
    let ar2 = (hole_radius_mm / r_mm).powi(2);
    let ar4 = ar2 * ar2;
    let (s2, c2) = (2.0 * theta_rad).sin_cos();

    let sr_y = 0.5 * sigma_mpa * (1.0 - ar2) - 0.5 * sigma_mpa * (1.0 + 3.0 * ar4 - 4.0 * ar2) * c2;
    let st_y = 0.5 * sigma_mpa * (1.0 + ar2) + 0.5 * sigma_mpa * (1.0 + 3.0 * ar4) * c2;
    let trt_y = 0.5 * sigma_mpa * (1.0 + 2.0 * ar2 - 3.0 * ar4) * s2;

    let sx = biaxial_ratio * sigma_mpa;
    let sr_x = 0.5 * sx * (1.0 - ar2) + 0.5 * sx * (1.0 + 3.0 * ar4 - 4.0 * ar2) * c2;
    let st_x = 0.5 * sx * (1.0 + ar2) - 0.5 * sx * (1.0 + 3.0 * ar4) * c2;
    let trt_x = -0.5 * sx * (1.0 + 2.0 * ar2 - 3.0 * ar4) * s2;

    Ok(KirschField {
        sigma_r_mpa: sr_y + sr_x,
        sigma_theta_mpa: st_y + st_x,
        tau_r_theta_mpa: trt_y + trt_x,
    })
}

/// Peak boundary stresses around an elliptical hole in an infinite plate (Inglis, 1913).
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct InglisResult {
    pub sigma_a_mpa: f64,
    pub sigma_b_mpa: f64,
    pub k_t_a: f64,
    pub k_t_b: f64,
    pub root_radius_mm: f64,
}

/// Evaluates the Inglis (1913) analytical stress concentration at the tips of an elliptical hole
/// with semi-axis `semi_axis_a_mm` transverse to `sigma_mpa` and `semi_axis_b_mm` parallel to it.
pub fn inglis_elliptical_hole(
    sigma_mpa: f64,
    semi_axis_a_mm: f64,
    semi_axis_b_mm: f64,
    biaxial_ratio: f64,
) -> Result<InglisResult, NotchError> {
    if !(semi_axis_a_mm > 0.0 && semi_axis_b_mm > 0.0) {
        return Err(NotchError::InvalidGeometry(
            "Elliptical semi-axes a and b must be positive.",
        ));
    }
    let k_t_a = (1.0 - biaxial_ratio) + 2.0 * (semi_axis_a_mm / semi_axis_b_mm);
    let k_t_b = biaxial_ratio * (1.0 + 2.0 * (semi_axis_b_mm / semi_axis_a_mm)) - 1.0;
    let root_radius_mm = (semi_axis_b_mm * semi_axis_b_mm) / semi_axis_a_mm;
    Ok(InglisResult {
        sigma_a_mpa: sigma_mpa * k_t_a,
        sigma_b_mpa: sigma_mpa * k_t_b,
        k_t_a,
        k_t_b,
        root_radius_mm,
    })
}

/// Axisymmetric shaft notch geometries evaluated via Neuber (1937, 1958) asymptotics.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub enum ShaftNotchForm {
    /// Stepped shaft shoulder fillet (one-sided transition).
    Shoulder,
    /// Circumferential U-groove (parallel flanks, flank angle 0 deg).
    UGroove,
    /// Circumferential V-notch with opening angle `flank_angle_deg` in `[0, 180)`.
    VNotch { flank_angle_deg: f64 },
}

/// Single-point stress concentration factors for a notched circular shaft.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct ShaftNotchResult {
    pub k_tz: f64,
    pub k_tb: f64,
    pub k_tt: f64,
    pub notch_depth_t_mm: f64,
    pub d_ratio: f64,
    pub r_over_t: f64,
}

/// Neuber (1937) hyperbolic interpolation between shallow (`k_ts`) and deep (`k_td`) limits.
#[inline]
fn neuber_interpolate(k_ts: f64, k_td: f64) -> f64 {
    let xs = k_ts - 1.0;
    let xd = k_td - 1.0;
    if xs <= 0.0 || xd <= 0.0 {
        1.0
    } else {
        1.0 + (xs * xd) / xs.hypot(xd)
    }
}

/// Analytical Neuber (1937, 1958) stress concentration factors for tension (`k_tz`),
/// bending (`k_tb`), and torsion (`k_tt`) on a circular shaft.
///
/// Uses Poisson's ratio `nu = 0.30` in Neuber's axisymmetric deep-notch elasticity solutions
/// (tension, bending) and the `nu`-independent exact deep-notch torsion solution.
pub fn shaft_notch_kt(
    notch_form: ShaftNotchForm,
    d_major_mm: f64,
    d_minor_mm: f64,
    radius_mm: f64,
) -> Result<ShaftNotchResult, NotchError> {
    if !(d_major_mm > 0.0 && d_minor_mm > 0.0 && d_minor_mm < d_major_mm) {
        return Err(NotchError::InvalidGeometry(
            "Require 0 < d_minor_mm < d_major_mm.",
        ));
    }
    if !(radius_mm > 0.0 && radius_mm.is_finite()) {
        return Err(NotchError::InvalidGeometry("radius_mm must be > 0."));
    }

    let t = 0.5 * (d_major_mm - d_minor_mm);
    let a = 0.5 * d_minor_mm;
    let v = a / radius_mm;
    let s = (v + 1.0).sqrt();
    let nu = 0.30_f64;

    // Exact Neuber (1937) deep circumferential hyperbolic notch solutions in a round bar:
    //   v -> 0 (r -> inf) => s -> 1 => K_td -> 1 identically for all three load modes.
    //   v -> inf => K_td_z ~ 1.0*sqrt(v), K_td_b ~ 0.75*sqrt(v), K_td_t ~ 0.375*sqrt(v).
    let n_z = v + 2.0 * nu * s + 2.0;
    let k_td_z = (v * s + (0.5 + nu) * v + (1.0 + nu) * (s + 1.0)) / n_z;

    let n_b = 3.0 * (v + 1.0) + (1.0 + 4.0 * nu) * s + (1.0 + nu) / (1.0 + s);
    let k_td_b =
        3.0 * (s + 1.0) * (3.0 * v - (1.0 - 2.0 * nu) * s + 4.0 + nu) / (4.0 * n_b);

    let k_td_t = 3.0 * (1.0 + s).powi(2) / (4.0 * (1.0 + 2.0 * s));

    // Shallow-notch half-space asymptotics (Inglis 1913 / Neuber 1937):
    // For a one-sided shoulder fillet, Neuber (1958) applies an effective relieved depth t_eff = 0.25 * t.
    let (u_eff, angle_factor) = match notch_form {
        ShaftNotchForm::UGroove => (t / radius_mm, 1.0),
        ShaftNotchForm::Shoulder => (0.25 * t / radius_mm, 1.0),
        ShaftNotchForm::VNotch { flank_angle_deg } => {
            if !(0.0..180.0).contains(&flank_angle_deg) {
                return Err(NotchError::InvalidGeometry(
                    "V-notch flank_angle_deg must lie in [0, 180).",
                ));
            }
            // Smooth monotonic flank-angle relief: 1 at 0 deg (U-groove), 0 at 180 deg (smooth bar).
            let factor = (0.5 * flank_angle_deg).to_radians().cos();
            (t / radius_mm, factor)
        }
    };

    let sqrt_u = u_eff.sqrt();
    let k_ts_z = 1.0 + 2.0 * sqrt_u;
    let k_ts_b = 1.0 + 2.0 * sqrt_u;
    let k_ts_t = 1.0 + sqrt_u;

    let base_z = neuber_interpolate(k_ts_z, k_td_z);
    let base_b = neuber_interpolate(k_ts_b, k_td_b);
    let base_t = neuber_interpolate(k_ts_t, k_td_t);

    let k_tz = 1.0 + (base_z - 1.0) * angle_factor;
    let k_tb = 1.0 + (base_b - 1.0) * angle_factor;
    let k_tt = 1.0 + (base_t - 1.0) * angle_factor;

    Ok(ShaftNotchResult {
        k_tz,
        k_tb,
        k_tt,
        notch_depth_t_mm: t,
        d_ratio: d_minor_mm / d_major_mm,
        r_over_t: radius_mm / t,
    })
}

/// Request for `notch_kt_curve` sampling over `r/t` and optional `d/D` family curves.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotchKtCurveInput {
    pub notch_form: ShaftNotchForm,
    pub d_major_mm: f64,
    pub d_minor_mm: f64,
    pub radius_mm: Option<f64>,
    pub r_over_t_min: Option<f64>,
    pub r_over_t_max: Option<f64>,
    pub n_points: Option<usize>,
    pub family_d_ratio: Option<Vec<f64>>,
}

/// Single sampled point along a `K_t(r/t)` curve.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct NotchKtPoint {
    pub r_over_t: f64,
    pub r_over_d: f64,
    pub radius_mm: f64,
    pub k_tz: f64,
    pub k_tb: f64,
    pub k_tt: f64,
}

/// Reference curve for one `d/D` ratio in the chart family.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotchKtFamilyCurve {
    pub d_ratio: f64,
    pub d_minor_mm: f64,
    pub points: Vec<NotchKtPoint>,
}

/// Full `notch_kt_curve` response.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotchKtCurveResult {
    pub notch_depth_t_mm: f64,
    pub d_ratio: f64,
    pub current: Option<ShaftNotchResult>,
    pub points: Vec<NotchKtPoint>,
    pub family: Vec<NotchKtFamilyCurve>,
}

fn sample_kt_sweep(
    notch_form: ShaftNotchForm,
    d_major_mm: f64,
    d_minor_mm: f64,
    rt_min: f64,
    rt_max: f64,
    n: usize,
) -> Vec<NotchKtPoint> {
    let t = 0.5 * (d_major_mm - d_minor_mm);
    let (l0, l1) = (rt_min.ln(), rt_max.ln());
    let mut pts = Vec::with_capacity(n);
    for i in 0..n {
        let rt = if i == 0 {
            rt_min
        } else if i + 1 == n {
            rt_max
        } else {
            (l0 + (l1 - l0) * (i as f64) / ((n - 1) as f64)).exp()
        };
        let radius_mm = rt * t;
        if let Ok(res) = shaft_notch_kt(notch_form, d_major_mm, d_minor_mm, radius_mm) {
            if res.k_tz.is_finite() && res.k_tb.is_finite() && res.k_tt.is_finite() {
                pts.push(NotchKtPoint {
                    r_over_t: rt,
                    r_over_d: radius_mm / d_minor_mm,
                    radius_mm,
                    k_tz: res.k_tz,
                    k_tb: res.k_tb,
                    k_tt: res.k_tt,
                });
            }
        }
    }
    pts
}

/// Samples `K_t(r/t)` across log-spaced notch radii plus optional `d/D` family curves.
pub fn sample_notch_kt_curve(input: NotchKtCurveInput) -> Result<NotchKtCurveResult, NotchError> {
    if !(input.d_major_mm > 0.0 && input.d_minor_mm > 0.0 && input.d_minor_mm < input.d_major_mm) {
        return Err(NotchError::InvalidGeometry(
            "Require 0 < d_minor_mm < d_major_mm.",
        ));
    }
    let rt_min = input.r_over_t_min.unwrap_or(0.05);
    let rt_max = input.r_over_t_max.unwrap_or(5.0);
    if !(rt_min > 0.0 && rt_max > rt_min) {
        return Err(NotchError::InvalidGeometry(
            "Require 0 < r_over_t_min < r_over_t_max.",
        ));
    }
    let n = input.n_points.unwrap_or(30).clamp(2, 400);

    let current = match input.radius_mm {
        Some(r) => Some(shaft_notch_kt(
            input.notch_form,
            input.d_major_mm,
            input.d_minor_mm,
            r,
        )?),
        None => None,
    };

    // Validate VNotch angle even when radius_mm is omitted
    if current.is_none() {
        let _ = shaft_notch_kt(input.notch_form, input.d_major_mm, input.d_minor_mm, 1.0)?;
    }

    let points = sample_kt_sweep(
        input.notch_form,
        input.d_major_mm,
        input.d_minor_mm,
        rt_min,
        rt_max,
        n,
    );

    let mut family = Vec::new();
    for ratio in input.family_d_ratio.unwrap_or_default() {
        if ratio > 0.0 && ratio < 1.0 {
            let d_minor = ratio * input.d_major_mm;
            family.push(NotchKtFamilyCurve {
                d_ratio: ratio,
                d_minor_mm: d_minor,
                points: sample_kt_sweep(
                    input.notch_form,
                    input.d_major_mm,
                    d_minor,
                    rt_min,
                    rt_max,
                    n,
                ),
            });
        }
    }

    Ok(NotchKtCurveResult {
        notch_depth_t_mm: 0.5 * (input.d_major_mm - input.d_minor_mm),
        d_ratio: input.d_minor_mm / input.d_major_mm,
        current,
        points,
        family,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::PI;

    #[test]
    fn test_kirsch_and_inglis_exact_limits() {
        let k0 = kirsch_circular_hole(100.0, 10.0, 10.0, 0.0, 0.0).unwrap();
        assert!(k0.sigma_r_mpa.abs() < 1e-12);
        assert!((k0.sigma_theta_mpa - 300.0).abs() < 1e-10);

        let k90 = kirsch_circular_hole(100.0, 10.0, 10.0, 0.5 * PI, 0.0).unwrap();
        assert!((k90.sigma_theta_mpa - (-100.0)).abs() < 1e-10);

        let shear = kirsch_circular_hole(100.0, 10.0, 10.0, 0.0, -1.0).unwrap();
        assert!((shear.sigma_theta_mpa - 400.0).abs() < 1e-10);

        let circle = inglis_elliptical_hole(50.0, 5.0, 5.0, 0.0).unwrap();
        assert!((circle.k_t_a - 3.0).abs() < 1e-12);
        let slender = inglis_elliptical_hole(50.0, 10.0, 1.0, 0.0).unwrap();
        assert!((slender.k_t_a - 21.0).abs() < 1e-12);
    }

    #[test]
    fn test_neuber_physical_limits_ordering_and_monotonicity() {
        let forms = [
            ShaftNotchForm::Shoulder,
            ShaftNotchForm::UGroove,
            ShaftNotchForm::VNotch {
                flank_angle_deg: 60.0,
            },
            ShaftNotchForm::VNotch {
                flank_angle_deg: 120.0,
            },
        ];

        for form in forms {
            // Physical limit r -> inf => K_t -> 1
            let blunt = shaft_notch_kt(form, 60.0, 40.0, 1.0e6).unwrap();
            assert!((blunt.k_tz - 1.0).abs() < 1e-2);
            assert!((blunt.k_tb - 1.0).abs() < 1e-2);
            assert!((blunt.k_tt - 1.0).abs() < 1e-2);

            // Physical limit d -> D => K_t -> 1
            let vanish = shaft_notch_kt(form, 60.0, 59.9999, 2.0).unwrap();
            assert!((vanish.k_tz - 1.0).abs() < 2e-2);
            assert!((vanish.k_tb - 1.0).abs() < 2e-2);
            assert!((vanish.k_tt - 1.0).abs() < 2e-2);

            // Curve sweep: strict ordering K_tz > K_tb > K_tt > 1 and strictly decreasing in r/t
            let sweep = sample_notch_kt_curve(NotchKtCurveInput {
                notch_form: form,
                d_major_mm: 60.0,
                d_minor_mm: 40.0,
                radius_mm: Some(3.0),
                r_over_t_min: Some(0.05),
                r_over_t_max: Some(5.0),
                n_points: Some(25),
                family_d_ratio: Some(vec![0.5, 0.7, 0.9]),
            })
            .unwrap();
            assert_eq!(sweep.points.len(), 25);
            assert_eq!(sweep.points[0].r_over_t, 0.05);
            assert_eq!(sweep.points[24].r_over_t, 5.0);
            for p in &sweep.points {
                assert!(p.k_tz > p.k_tb && p.k_tb > p.k_tt && p.k_tt > 1.0);
            }
            for w in sweep.points.windows(2) {
                assert!(w[0].k_tz > w[1].k_tz);
                assert!(w[0].k_tb > w[1].k_tb);
                assert!(w[0].k_tt > w[1].k_tt);
            }
        }

        // V-notch flank attenuation and shoulder relief relative to U-groove
        let u = shaft_notch_kt(ShaftNotchForm::UGroove, 60.0, 40.0, 3.0).unwrap();
        let v60 = shaft_notch_kt(
            ShaftNotchForm::VNotch {
                flank_angle_deg: 60.0,
            },
            60.0,
            40.0,
            3.0,
        )
        .unwrap();
        let v120 = shaft_notch_kt(
            ShaftNotchForm::VNotch {
                flank_angle_deg: 120.0,
            },
            60.0,
            40.0,
            3.0,
        )
        .unwrap();
        let sh = shaft_notch_kt(ShaftNotchForm::Shoulder, 60.0, 40.0, 3.0).unwrap();
        assert!(u.k_tz > v60.k_tz && v60.k_tz > v120.k_tz && v120.k_tz > 1.0);
        assert!(u.k_tz > sh.k_tz && sh.k_tz > 1.0);
    }
}
