//! Independently compiled generic engineering reference catalog of 10 common alloys.
//!
//! All entries contain rounded nominal engineering reference values for educational
//! exploration and are not extracted from any proprietary or copyrighted standard.

use serde::{Deserialize, Serialize};

/// Generic reference alloy record (SI units).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MaterialRecord {
    pub name: String,
    pub category: String,
    pub ductile: bool,
    pub density_g_cm3: f64,
    pub e_gpa: f64,
    pub nu: f64,
    /// Yield strength or 0.2% proof stress [MPa] (ultimate tensile strength for brittle cast iron).
    pub r_p02_mpa: f64,
    /// Ultimate tensile strength [MPa].
    pub r_m_mpa: f64,
    /// Nominal fully reversed (`R = -1`) specimen endurance limit [MPa].
    pub sigma_w_mpa: f64,
    /// Nominal mean-stress sensitivity factor `M` for Haigh diagram construction.
    pub mean_stress_m: f64,
    pub note: String,
}

/// Returns the 10-alloy generic engineering reference catalog.
pub fn material_catalog() -> Vec<MaterialRecord> {
    let mk = |name: &str,
              category: &str,
              ductile: bool,
              density_g_cm3: f64,
              e_gpa: f64,
              nu: f64,
              r_p02_mpa: f64,
              r_m_mpa: f64,
              sigma_w_mpa: f64,
              mean_stress_m: f64,
              note: &str| MaterialRecord {
        name: name.to_string(),
        category: category.to_string(),
        ductile,
        density_g_cm3,
        e_gpa,
        nu,
        r_p02_mpa,
        r_m_mpa,
        sigma_w_mpa,
        mean_stress_m,
        note: note.to_string(),
    };

    vec![
        mk(
            "S235 Structural Steel",
            "Structural steel",
            true,
            7.85,
            210.0,
            0.30,
            235.0,
            360.0,
            175.0,
            0.10,
            "Low-carbon structural steel (nominal reference values).",
        ),
        mk(
            "S355 Structural Steel",
            "Structural steel",
            true,
            7.85,
            210.0,
            0.30,
            355.0,
            510.0,
            230.0,
            0.15,
            "High-strength low-alloy structural steel (nominal reference values).",
        ),
        mk(
            "C45 Carbon Steel",
            "Quenched & tempered steel",
            true,
            7.85,
            210.0,
            0.30,
            490.0,
            700.0,
            300.0,
            0.20,
            "Medium-carbon engineering steel, quenched and tempered (nominal).",
        ),
        mk(
            "42CrMo4 Alloy Steel",
            "Quenched & tempered steel",
            true,
            7.85,
            210.0,
            0.30,
            750.0,
            1000.0,
            420.0,
            0.25,
            "Chromium-molybdenum alloy steel, quenched and tempered (nominal).",
        ),
        mk(
            "304 Stainless Steel",
            "Austenitic stainless steel",
            true,
            7.90,
            195.0,
            0.30,
            210.0,
            580.0,
            210.0,
            0.15,
            "Austenitic Cr-Ni stainless steel, solution annealed (nominal).",
        ),
        mk(
            "EN-GJS-400 Ductile Iron",
            "Ductile cast iron",
            true,
            7.10,
            170.0,
            0.28,
            250.0,
            400.0,
            190.0,
            0.22,
            "Spheroidal-graphite ferritic cast iron (nominal).",
        ),
        mk(
            "EN-GJL-250 Grey Cast Iron",
            "Grey cast iron",
            false,
            7.20,
            110.0,
            0.26,
            250.0,
            250.0,
            95.0,
            0.38,
            "Flake-graphite grey cast iron, brittle tension limit (nominal).",
        ),
        mk(
            "Al 6061-T6",
            "Aluminium alloy",
            true,
            2.70,
            69.0,
            0.33,
            275.0,
            310.0,
            95.0,
            0.20,
            "Precipitation-hardened Al-Mg-Si wrought alloy, long-life reference (nominal).",
        ),
        mk(
            "Al 7075-T6",
            "Aluminium alloy",
            true,
            2.81,
            72.0,
            0.33,
            500.0,
            570.0,
            160.0,
            0.30,
            "High-strength Al-Zn-Mg-Cu wrought alloy, long-life reference (nominal).",
        ),
        mk(
            "Ti-6Al-4V",
            "Titanium alloy",
            true,
            4.43,
            114.0,
            0.34,
            880.0,
            950.0,
            380.0,
            0.30,
            "Alpha-beta titanium alloy, annealed (nominal).",
        ),
    ]
}

fn normalize_key(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

/// Case-, space-, and hyphen-insensitive catalog lookup (supports exact match or unique prefix,
/// e.g. `"42CrMo4"` matches `"42CrMo4 Alloy Steel"`).
pub fn find_material(query: &str) -> Option<MaterialRecord> {
    let key = normalize_key(query);
    if key.is_empty() {
        return None;
    }
    let cat = material_catalog();
    if let Some(exact) = cat.iter().find(|m| normalize_key(&m.name) == key) {
        return Some(exact.clone());
    }
    cat.into_iter().find(|m| normalize_key(&m.name).starts_with(&key))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_catalog_completeness_and_lookup() {
        let cat = material_catalog();
        assert_eq!(cat.len(), 10);
        for m in &cat {
            assert!(m.density_g_cm3 > 0.0 && m.e_gpa > 0.0);
            assert!(m.nu > 0.0 && m.nu < 0.5);
            assert!(m.r_p02_mpa > 0.0 && m.r_p02_mpa <= m.r_m_mpa);
            assert!(m.sigma_w_mpa > 0.0 && m.sigma_w_mpa < m.r_m_mpa);
            assert!(m.mean_stress_m > 0.0 && m.mean_stress_m < 1.0);
        }
        assert_eq!(find_material("42CrMo4").unwrap().name, "42CrMo4 Alloy Steel");
        assert_eq!(find_material("ti-6al-4v").unwrap().name, "Ti-6Al-4V");
        assert!(!find_material("EN-GJL-250").unwrap().ductile);
    }
}
