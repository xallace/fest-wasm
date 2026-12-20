// Node smoke test of the clean-room browser WASM ABI (0 imports, 13 English ops).
// Usage: node crates/fest-wasm/scripts/verify_wasm.mjs [path/to/fest_wasm.wasm] [--dump]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const dump = args.includes('--dump');
const wasmPath = args.find((a) => !a.startsWith('--')) ?? resolve(here, '../../../web/fest_wasm.wasm');

const bytes = readFileSync(wasmPath);
const { instance, module } = await WebAssembly.instantiate(bytes, {});
const imports = WebAssembly.Module.imports(module);
const exportsList = WebAssembly.Module.exports(module).map((e) => e.name).sort();
const { memory, fest_alloc, fest_dealloc, fest_dispatch } = instance.exports;
const enc = new TextEncoder();
const dec = new TextDecoder();

function call(op, payload) {
  const ob = enc.encode(op);
  const ib = enc.encode(JSON.stringify(payload));
  const opPtr = fest_alloc(ob.length);
  const inPtr = fest_alloc(ib.length);
  new Uint8Array(memory.buffer, opPtr, ob.length).set(ob);
  new Uint8Array(memory.buffer, inPtr, ib.length).set(ib);
  const packed = fest_dispatch(opPtr, ob.length, inPtr, ib.length);
  fest_dealloc(opPtr, ob.length);
  fest_dealloc(inPtr, ib.length);
  const outPtr = Number(packed >> 32n);
  const outLen = Number(packed & 0xffffffffn);
  const text = dec.decode(new Uint8Array(memory.buffer, outPtr, outLen));
  fest_dealloc(outPtr, outLen);
  return JSON.parse(text);
}

const cases = [
  ['version', {}, (v) => v === '0.2.0'],
  ['material_catalog', {}, (v) => Array.isArray(v) && v.length === 10],
  [
    'strain_rosette',
    { eps_a: 400, eps_b: 200, eps_c: -200, alpha_deg: 0, beta_deg: 45, gamma_deg: 90 },
    (v) => Math.abs(v.eps_x - 400) < 1e-9 && Math.abs(v.gamma_xy - 200) < 1e-9 && v.gauges.length === 3,
  ],
  [
    'mohr_stress',
    { sigma_x: 120, sigma_y: -40, tau_xy: 60, phi_deg: 30 },
    (v) => Math.abs(v.sigma_1_mpa - 140) < 1e-9 && Math.abs(v.sigma_2_mpa - -60) < 1e-9,
  ],
  [
    'hooke_rosette',
    {
      rosette: { eps_a: 1e-3, eps_b: 3.5e-4, eps_c: -3e-4, alpha_deg: 0, beta_deg: 45, gamma_deg: 90 },
      e_mpa: 210000,
      nu: 0.3,
      sigma_z_mpa: 0,
    },
    (v) => Math.abs(v.sigma_x_mpa - 210) < 1e-6 && Math.abs(v.sigma_y_mpa) < 1e-6,
  ],
  [
    'shaft_loads',
    {
      section: { HollowCircle: { outer_d_mm: 50, inner_d_mm: 30 } },
      axial_force_n: 40000,
      bending_moment_nmm: 800000,
      torque_nmm: 600000,
      n_profile: 21,
    },
    (v) => v.profile.length === 21 && v.torsion_supported && !v.profile[10].in_material,
  ],
  [
    'flow_curve',
    {
      p1: { eps: 0.001, sigma_mpa: 210 },
      p2: { eps: 0.005, sigma_mpa: 480 },
      p3: { eps: 0.02, sigma_mpa: 620 },
      n_points: 50,
    },
    (v) => Math.abs(v.e_mpa - 210000) < 1e-6 && v.curve.length >= 50,
  ],
  [
    'yield_criteria',
    { tensor: { sigma_x: 220, sigma_y: 80, tau_xy: 90 }, r_e_mpa: 355, r_m_mpa: 510, ductile: true },
    (v) => v.principal_stresses_mpa.length === 3 && v.sigma_tresca_mpa >= v.sigma_vm_mpa,
  ],
  [
    'notch_kt_curve',
    {
      notch_form: 'Shoulder',
      d_major_mm: 60,
      d_minor_mm: 40,
      radius_mm: 3.0,
      n_points: 25,
      family_d_ratio: [0.5, 0.7, 0.9],
    },
    (v) =>
      v.points.length === 25 &&
      v.points[24].r_over_t === 5.0 &&
      v.current.k_tz > v.current.k_tb &&
      v.current.k_tb > v.current.k_tt &&
      v.current.k_tt > 1.0 &&
      v.family.length === 3,
  ],
  [
    'neuber_curve',
    {
      material: { IdealPlastic: { e_mpa: 210000, r_e_mpa: 355 } },
      k_t: 2.5,
      nu_el: 0.3,
      eps_max_target: 0.008,
      n_points: 30,
    },
    (v) =>
      Math.abs(v.sigma_nf_mpa - 142) < 1e-9 &&
      Math.abs(v.k_sigma_target * v.k_eps_target - 6.25) < 1e-9,
  ],
  [
    'static_assessment',
    {
      membrane: { sigma_x: 120 },
      peak: { sigma_x: 140 },
      r_e_mpa: 355,
      r_m_mpa: 510,
      e_mpa: 210000,
      eps_pl_allow: 0.002,
      req_sf: 1.5,
      req_spl: 1.2,
      req_sb: 2.5,
    },
    (v) => v.passed === true && v.pass_plastic === true && v.pass_ultimate === true,
  ],
  [
    'sn_curve',
    {
      sigma_w_mpa: 420,
      r_e_mpa: 750,
      r_m_mpa: 1000,
      k_surf: 0.8,
      k_size: 0.85,
      k_f: 1.5,
      n_d: 2e6,
      k_slope: 7,
      sigma_mn_mpa: 0,
      sigma_an_mpa: 250,
      n_points: 41,
    },
    (v) => !v.endurance_safe && v.life_cycles > 0 && v.curve.at(-1).regime === 'endurance',
  ],
  [
    'haigh_envelope',
    {
      material_name: '42CrMo4 Alloy Steel',
      sigma_m_load_mpa: 150,
      sigma_a_load_mpa: 200,
      sigma_residual_mpa: -100,
      n_points: 41,
    },
    (v) => v.material_name === '42CrMo4 Alloy Steel' && v.sigma_m_total_mpa === 50 && v.envelope.length >= 41,
  ],
];

let fail = 0;
for (const [op, payload, check] of cases) {
  const res = call(op, payload);
  if (!('ok' in res) || check(res.ok) !== true) {
    fail++;
    console.log(`FAIL ${op}: ${JSON.stringify(res).slice(0, 300)}`);
  }
}

// Verify VNotch, custom Haigh, and error paths
const vnotch = call('notch_kt_curve', {
  notch_form: { VNotch: { flank_angle_deg: 90 } },
  d_major_mm: 60,
  d_minor_mm: 40,
  radius_mm: 3.0,
});
if (!('ok' in vnotch) || !(vnotch.ok.current.k_tz > vnotch.ok.current.k_tb)) {
  fail++;
  console.log('FAIL VNotch check');
}
const customHaigh = call('haigh_envelope', {
  r_p02_mpa: 400,
  r_m_mpa: 600,
  sigma_w_mpa: 240,
  model: 'Goodman',
  sigma_m_load_mpa: 100,
  sigma_a_load_mpa: 120,
});
if (!('ok' in customHaigh) || customHaigh.ok.model_label !== 'Goodman') {
  fail++;
  console.log('FAIL custom Haigh check');
}
if (!('err' in call('notch_kt_curve', { notch_form: 'Shoulder', d_major_mm: 40, d_minor_mm: 60 }))) {
  fail++;
  console.log('FAIL bad geometry error path');
}
if (!('err' in call('does_not_exist', {}))) {
  fail++;
  console.log('FAIL unknown op error path');
}

console.log(`wasm: ${wasmPath} (${bytes.length} B), imports=${imports.length}, exports=[${exportsList.join(', ')}]`);
console.log(`${cases.length - fail}/${cases.length} clean ops + extra/error checks ${fail ? 'FAILED' : 'OK'}`);

if (dump) {
  for (const [op, payload] of cases) {
    console.log(`\n### ${op}\nREQUEST ${JSON.stringify(payload)}\nRESPONSE ${JSON.stringify(call(op, payload))}`);
  }
}
process.exit(fail ? 1 : 0);
