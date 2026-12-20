//! Zero-import WebAssembly JSON bridge for `fest-core`.
//!
//! Build with `cargo build -p fest-wasm --target wasm32-unknown-unknown --release`.
//! Exports linear `memory` plus `fest_alloc`, `fest_dealloc`, and `fest_dispatch`,
//! always returning valid UTF-8 JSON: `{"ok": <value>}` or `{"err": "<message>"}`.

use fest_core::{
    flow_curve, haigh_diagram, hooke, materials, mohr_stress, neuber_plasticity, shaft_loads,
    sn_fatigue, static_assessment, strain_rosette, stress_concentration, yield_criteria,
};
use serde::{Deserialize, Serialize};

fn to_json<T: Serialize>(val: &T) -> Result<String, String> {
    serde_json::to_string(val).map_err(|e| format!("JSON serialization error: {}", e))
}

fn from_json<'a, T: Deserialize<'a>>(s: &'a str) -> Result<T, String> {
    serde_json::from_str(s).map_err(|e| format!("JSON deserialization error: {}", e))
}

/// Central JSON dispatcher for all 13 solid-mechanics and fatigue operations.
pub fn dispatch_inner(op: &str, input_json: &str) -> Result<String, String> {
    match op {
        "version" => to_json(&env!("CARGO_PKG_VERSION")),
        "material_catalog" => to_json(&materials::material_catalog()),
        "strain_rosette" => {
            let inp: strain_rosette::StrainRosetteInput = from_json(input_json)?;
            let res = strain_rosette::solve_strain_rosette(inp).map_err(|e| format!("{:?}", e))?;
            to_json(&res)
        }
        "mohr_stress" => {
            let inp: mohr_stress::MohrStressInput = from_json(input_json)?;
            to_json(&mohr_stress::mohr_stress(inp))
        }
        "hooke_rosette" => {
            let inp: hooke::HookeRosetteInput = from_json(input_json)?;
            let res = hooke::hooke_from_rosette(inp).map_err(|e| format!("{:?}", e))?;
            to_json(&res)
        }
        "shaft_loads" => {
            let inp: shaft_loads::ShaftLoadsInput = from_json(input_json)?;
            let res = shaft_loads::analyze_shaft_loads(inp).map_err(|e| format!("{:?}", e))?;
            to_json(&res)
        }
        "flow_curve" => {
            let inp: flow_curve::FlowCurveInput = from_json(input_json)?;
            let res =
                flow_curve::fit_and_sample_flow_curve(inp).map_err(|e| format!("{:?}", e))?;
            to_json(&res)
        }
        "yield_criteria" => {
            let inp: yield_criteria::YieldCriteriaInput = from_json(input_json)?;
            let res =
                yield_criteria::evaluate_yield_criteria(inp).map_err(|e| format!("{:?}", e))?;
            to_json(&res)
        }
        "notch_kt_curve" => {
            let inp: stress_concentration::NotchKtCurveInput = from_json(input_json)?;
            let res = stress_concentration::sample_notch_kt_curve(inp)
                .map_err(|e| format!("{:?}", e))?;
            to_json(&res)
        }
        "neuber_curve" => {
            let inp: neuber_plasticity::NeuberCurveInput = from_json(input_json)?;
            let res =
                neuber_plasticity::compute_neuber_curve(inp).map_err(|e| format!("{:?}", e))?;
            to_json(&res)
        }
        "static_assessment" => {
            let inp: static_assessment::StaticAssessmentInput = from_json(input_json)?;
            let res =
                static_assessment::assess_static_strength(inp).map_err(|e| format!("{:?}", e))?;
            to_json(&res)
        }
        "sn_curve" => {
            let inp: sn_fatigue::SnCurveInput = from_json(input_json)?;
            let res = sn_fatigue::compute_sn_curve(inp).map_err(|e| format!("{:?}", e))?;
            to_json(&res)
        }
        "haigh_envelope" => {
            let inp: haigh_diagram::HaighEnvelopeInput = from_json(input_json)?;
            let res =
                haigh_diagram::evaluate_haigh_envelope(inp).map_err(|e| format!("{:?}", e))?;
            to_json(&res)
        }
        _ => Err(format!("Unknown operation: '{}'", op)),
    }
}

/// Always returns valid JSON: `{"ok": <json>}` or `{"err": "<message>"}`.
pub fn dispatch_json(op: &str, input_json: &str) -> String {
    match dispatch_inner(op, input_json) {
        Ok(ok_json) => format!("{{\"ok\":{}}}", ok_json),
        Err(msg) => {
            let esc = serde_json::to_string(&msg).unwrap_or_else(|_| "\"Error\"".to_string());
            format!("{{\"err\":{}}}", esc)
        }
    }
}

// ============================================================================
// Minimal C-ABI linear-memory allocator and JSON dispatch exports
// ============================================================================

/// Allocates `len` bytes in WASM linear memory and returns the pointer.
#[no_mangle]
pub extern "C" fn fest_alloc(len: usize) -> *mut u8 {
    let boxed: Box<[u8]> = vec![0u8; len].into_boxed_slice();
    Box::into_raw(boxed) as *mut u8
}

/// Frees a buffer previously allocated by `fest_alloc` or returned by `fest_dispatch`.
///
/// # Safety
/// `ptr` and `len` must match an unfreed buffer from `fest_alloc` or `fest_dispatch`.
#[no_mangle]
pub unsafe extern "C" fn fest_dealloc(ptr: *mut u8, len: usize) {
    if !ptr.is_null() {
        let slice_ptr: *mut [u8] = std::ptr::slice_from_raw_parts_mut(ptr, len);
        drop(Box::from_raw(slice_ptr));
    }
}

/// Executes `dispatch_json(op, input_json)` and returns `(out_ptr << 32) | out_len`.
///
/// # Safety
/// `op_ptr`/`op_len` and `in_ptr`/`in_len` must be valid UTF-8 byte ranges in linear memory.
#[no_mangle]
pub unsafe extern "C" fn fest_dispatch(
    op_ptr: *const u8,
    op_len: usize,
    in_ptr: *const u8,
    in_len: usize,
) -> u64 {
    let op_bytes: &[u8] = if op_len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(op_ptr, op_len)
    };
    let in_bytes: &[u8] = if in_len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(in_ptr, in_len)
    };

    let op_str: &str = std::str::from_utf8(op_bytes).unwrap_or("");
    let in_str: &str = std::str::from_utf8(in_bytes).unwrap_or("");

    let out_bytes: Box<[u8]> = dispatch_json(op_str, in_str).into_bytes().into_boxed_slice();
    let out_len: usize = out_bytes.len();
    let out_ptr: *mut u8 = Box::into_raw(out_bytes) as *mut u8;

    ((out_ptr as u64) << 32) | (out_len as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_all_13_ops_dispatch() {
        assert_eq!(dispatch_inner("version", "{}").unwrap(), "\"0.2.0\"");
        let cat: Vec<materials::MaterialRecord> =
            serde_json::from_str(&dispatch_inner("material_catalog", "{}").unwrap()).unwrap();
        assert_eq!(cat.len(), 10);

        let r = dispatch_inner(
            "strain_rosette",
            r#"{"eps_a":400,"eps_b":200,"eps_c":-200,"alpha_deg":0,"beta_deg":45,"gamma_deg":90}"#,
        )
        .unwrap();
        assert!(r.contains("\"eps_1\""));

        let m = dispatch_inner(
            "mohr_stress",
            r#"{"sigma_x":120,"sigma_y":-40,"tau_xy":60,"phi_deg":30}"#,
        )
        .unwrap();
        let mv: serde_json::Value = serde_json::from_str(&m).unwrap();
        assert!((mv["sigma_1_mpa"].as_f64().unwrap() - 140.0).abs() < 1e-9);

        let h = dispatch_inner(
            "hooke_rosette",
            r#"{"rosette":{"eps_a":0.001,"eps_b":0.00035,"eps_c":-0.0003,"alpha_deg":0,"beta_deg":45,"gamma_deg":90},"e_mpa":210000,"nu":0.3,"sigma_z_mpa":0}"#,
        )
        .unwrap();
        let hv: serde_json::Value = serde_json::from_str(&h).unwrap();
        assert!((hv["sigma_x_mpa"].as_f64().unwrap() - 210.0).abs() < 1e-6);

        let sh = dispatch_inner(
            "shaft_loads",
            r#"{"section":{"HollowCircle":{"outer_d_mm":50,"inner_d_mm":30}},"axial_force_n":40000,"bending_moment_nmm":800000,"torque_nmm":600000,"n_profile":21}"#,
        )
        .unwrap();
        assert!(sh.contains("\"sigma_vm_mpa\""));

        let fc = dispatch_inner(
            "flow_curve",
            r#"{"p1":{"eps":0.001,"sigma_mpa":210},"p2":{"eps":0.005,"sigma_mpa":480},"p3":{"eps":0.02,"sigma_mpa":620},"n_points":40}"#,
        )
        .unwrap();
        assert!(fc.contains("\"ramberg_osgood\""));

        let yc = dispatch_inner(
            "yield_criteria",
            r#"{"tensor":{"sigma_x":220,"sigma_y":80,"tau_xy":90},"r_e_mpa":355,"r_m_mpa":510}"#,
        )
        .unwrap();
        assert!(yc.contains("\"principal_stresses_mpa\""));

        let kt = dispatch_inner(
            "notch_kt_curve",
            r#"{"notch_form":"Shoulder","d_major_mm":60,"d_minor_mm":40,"radius_mm":3,"n_points":25,"family_d_ratio":[0.5,0.7,0.9]}"#,
        )
        .unwrap();
        assert!(kt.contains("\"family\""));

        let nb = dispatch_inner(
            "neuber_curve",
            r#"{"material":{"IdealPlastic":{"e_mpa":210000,"r_e_mpa":355}},"k_t":2.5,"nu_el":0.3,"eps_max_target":0.008,"n_points":30}"#,
        )
        .unwrap();
        assert!(nb.contains("\"sigma_n_target_dixon_mpa\""));

        let st = dispatch_inner(
            "static_assessment",
            r#"{"membrane":{"sigma_x":120},"peak":{"sigma_x":140},"r_e_mpa":355,"r_m_mpa":510,"e_mpa":210000,"eps_pl_allow":0.002}"#,
        )
        .unwrap();
        let stv: serde_json::Value = serde_json::from_str(&st).unwrap();
        assert!(stv["passed"].as_bool().unwrap());

        let sn = dispatch_inner(
            "sn_curve",
            r#"{"sigma_w_mpa":420,"r_e_mpa":750,"r_m_mpa":1000,"k_surf":0.8,"k_size":0.85,"k_f":1.5,"n_d":2000000,"k_slope":7,"sigma_mn_mpa":0,"sigma_an_mpa":250}"#,
        )
        .unwrap();
        assert!(sn.contains("\"operating_point\""));

        let hg = dispatch_inner(
            "haigh_envelope",
            r#"{"material_name":"42CrMo4","sigma_m_load_mpa":150,"sigma_a_load_mpa":200,"sigma_residual_mpa":-100}"#,
        )
        .unwrap();
        assert!(hg.contains("\"envelope\""));

        assert!(dispatch_json("unknown_op", "{}").contains("\"err\""));
    }
}
