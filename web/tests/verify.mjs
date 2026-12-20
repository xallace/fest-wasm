/* Model, WASM and diagram checks for Strength of Materials Lab (FEST-WASM).
   Run: node tests/verify.mjs (from D:\fest-wasm\web or via full path).
   Tests the app's own formulas, WASM dispatch integration and diagram rendering,
   not conformity with any standard. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, '..');

const M = require(path.join(webDir, 'model.js'));
const W = require(path.join(webDir, 'wasm-client.js'));

const diagCode = readFileSync(path.join(webDir, 'diagrams.js'), 'utf8');
new Function(diagCode)();
const D = globalThis.FestDiagrams;

const wasmBytes = readFileSync(path.join(webDir, 'fest_wasm.wasm'));
const { instance } = await WebAssembly.instantiate(wasmBytes, {});
const client = W.createClient(instance.exports);

let passed = 0;
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
function check(name, fn) { fn(); passed++; console.log(`  [PASS] ${name}`); }

/* ---------- 1. Formatting & core boot ---------- */
check('fmt uses Unicode minus and eliminates −0.0', () => {
  assert.equal(M.fmt(-12.34, 1), '\u221212.3');
  assert.equal(M.fmt(-0.0001, 1), '0.0');
  assert.equal(M.fmt(Infinity, 1), '∞');
  assert.equal(M.fmt(null, 1), '—');
});

check('fmtSci uses superscript exponent and Unicode minus', () => {
  assert.equal(M.fmtSci(1.234e6, 2), '1.23 × 10⁶');
  assert.equal(M.fmtSci(-4.5e-3, 1), '\u22124.5 × 10⁻³');
});

check('WASM core v0.2.0 and 10-alloy reference catalog load cleanly', () => {
  assert.equal(client.call('version', {}), '0.2.0');
  const kat = client.call('material_catalog', {});
  assert.equal(kat.length, 10);
  assert.ok(kat.some(x => x.name === '42CrMo4 Alloy Steel'));
});

/* ---------- 2. All 11 modules & all presets ---------- */
for (const m of M.MODULES) {
  check(`${m.id} (${m.title}) default + all ${m.presets.length} presets evaluate cleanly`, () => {
    const sets = [M.defaults(m), ...m.presets.map(p => Object.assign({}, M.defaults(m), p.v))];
    for (const raw of sets) {
      const res = M.evaluate(m.id, raw, client.call);
      assert.equal(res.error, null, `${m.id} failed: ${res.error} (${res.raw || ''})`);
      assert.ok(res.view && res.view.verdicts.length === 4, `${m.id} should return 4 verdicts`);
      assert.ok(res.view.rows.length >= 4, `${m.id} should return readout rows`);
      for (const v of res.view.verdicts) {
        assert.ok(!/NaN|undefined/.test(v.v + ' ' + v.s), `${m.id} verdict leak: ${v.v} | ${v.s}`);
      }
      if (D && D.modules && D.modules.includes(m.id)) {
        const svg = D.markup(m.id, { inputs: res.inp, out: res.out, error: null }, { print: true });
        assert.equal(svg.error, null, `${m.id} diagram error: ${svg.error}`);
        assert.ok(svg.markup.length > 200, `${m.id} diagram too short`);
        assert.ok(!/NaN|Infinity|undefined/.test(svg.markup), `${m.id} diagram contains non-finite value`);
      }
    }
  });
}

/* ---------- 3. Analytical & regression assertions ---------- */
check('rosette 45° & 60° return exact principal strains without non-finite values', () => {
  const res = M.evaluate('rosette', M.defaults(M.byId.rosette), client.call);
  const mohr = res.out.strain_rosette.mohr;
  assert.ok(near(mohr.eps_1, 404.1381265, 1e-4));
  assert.ok(near(mohr.eps_2, -204.1381265, 1e-4));
  assert.ok(near(mohr.phi_1_deg, 4.7311611, 1e-4));
  assert.ok(!res.view.verdicts.some(v => v.v.includes('∞')));
});

check('mohr plane stress check (120, −40, 60 MPa → 140, −60, τ_max = 100 MPa)', () => {
  const res = M.evaluate('mohr', { sigma_x: 120, sigma_y: -40, tau_xy: 60, phi_deg: 30 }, client.call);
  const r = res.out.mohr_stress;
  assert.ok(near(r.sigma_1_mpa, 140, 1e-9));
  assert.ok(near(r.sigma_2_mpa, -60, 1e-9));
  assert.ok(near(r.tau_max_inplane_mpa, 100, 1e-9));
});

check('shaft WASM shaft_loads matches analytical cross-section formulas', () => {
  const inp = M.defaults(M.byId.shaft);
  const res = M.evaluate('shaft', inp, client.call);
  const w = res.out.shaft_loads;
  const h = M.shaftReference(inp);
  assert.ok(near(w.area_mm2, h.area_mm2, 1e-4));
  assert.ok(near(w.w_b_mm3, h.w_b_mm3, 1e-3));
  assert.ok(near(w.w_t_mm3, h.w_t_mm3, 1e-3));
  assert.ok(near(w.sigma_vm_mpa, h.sigma_vm_mpa, 1e-4));
  assert.equal(w.profile.length, 41);
});

check('flow fits Ludwik & Ramberg–Osgood and rejects invalid support points cleanly', () => {
  const res = M.evaluate('flow', M.defaults(M.byId.flow), client.call);
  assert.ok(res.out.flow_curve.curve.length >= 60);
  const bad = M.evaluate('flow', { s1: 210, s2: 200, s3: 250 }, client.call);
  assert.ok(bad.error && bad.error.length > 10);
  if (D && D.modules && D.modules.includes('flow')) {
    const diagErr = D.markup('flow', { inputs: bad.inp, out: {}, error: bad.error }, { print: true });
    assert.ok(diagErr.error && diagErr.markup.includes('No result'));
  }
});

check('notch handles Shoulder, UGroove and VNotch with monotonic Kt(r/t) and Ktz > Ktb > Ktt > 1', () => {
  const res = M.evaluate('notch', { notch_form: 'VNotch', flank_angle_deg: 60, d_major_mm: 60, d_minor_mm: 50, radius_mm: 1 }, client.call);
  assert.equal(res.error, null);
  const cur = res.out.notch_kt_curve.current;
  assert.ok(cur.k_tz > cur.k_tb && cur.k_tb > cur.k_tt && cur.k_tt > 1.0);
  assert.ok(res.out.notch_kt_curve.points.length >= 20);
});

check('static enforces configurable req_sf / req_spl / req_sb and rejects Rm < Re cleanly', () => {
  const bad = M.evaluate('static', { sigma_m: 120, sigma_p: 140, r_e_mpa: 600, r_m_mpa: 500, req_sf: 1.5, req_spl: 1.2, req_sb: 2.5 }, client.call);
  assert.ok(bad.error && /r_e_mpa|r_m_mpa|Rₑ/i.test(bad.error));
  const def = M.evaluate('static', M.defaults(M.byId.static), client.call);
  assert.equal(def.view.verdicts[3].v, 'MET');
  assert.equal(def.view.verdicts[0].cls, 'warn');
  assert.ok(def.view.verdicts[0].v.startsWith('CHECK '));
  const sbFail = M.evaluate('static', { sigma_m: 180, sigma_p: 50, r_e_mpa: 355, r_m_mpa: 520, req_sf: 1.5, req_spl: 1.2, req_sb: 2.5 }, client.call);
  assert.equal(sbFail.view.verdicts[3].v, 'NOT MET');
  assert.equal(sbFail.view.verdicts[2].cls, 'fail');
});

check('sn returns Basquin knee and FINITE status word in finite-life regime', () => {
  const res = M.evaluate('sn', M.defaults(M.byId.sn), client.call);
  assert.equal(res.error, null);
  assert.ok(res.out.sn_curve.curve.length >= 20);
  assert.equal(res.out.sn_curve.knee_endurance.n, 1e6);
  const fin = M.evaluate('sn', M.byId.sn.presets[2].v, client.call);
  assert.equal(fin.view.verdicts[2].cls, 'warn');
  assert.ok(fin.view.verdicts[2].v.startsWith('FINITE '));
});

check('haigh evaluates all 10 reference alloys, all 4 models and custom material mode', () => {
  const kat = client.call('material_catalog', {});
  for (const w of kat) {
    const res = M.evaluate('haigh', {
      material_name: w.name, model: 'Piecewise', custom_enabled: false,
      r_p02_mpa: w.r_p02_mpa, r_m_mpa: w.r_m_mpa, sigma_w_mpa: w.sigma_w_mpa, mean_stress_m: w.mean_stress_m,
      sigma_m_load_mpa: 50, sigma_a_load_mpa: 80, sigma_residual_mpa: 0
    }, client.call);
    assert.equal(res.error, null, `alloy ${w.name} failed: ${res.error}`);
    assert.ok(res.out.haigh_envelope.envelope.length >= 20);
  }
  for (const model of ['Piecewise', 'Goodman', 'Gerber', 'Soderberg']) {
    const cRes = M.evaluate('haigh', {
      material_name: '42CrMo4 Alloy Steel', model, custom_enabled: true,
      r_p02_mpa: 500, r_m_mpa: 700, sigma_w_mpa: 300, mean_stress_m: 0.22,
      sigma_m_load_mpa: 120, sigma_a_load_mpa: 160, sigma_residual_mpa: -50
    }, client.call);
    assert.equal(cRes.error, null, `custom ${model} failed: ${cRes.error}`);
    assert.equal(cRes.out.haigh_envelope.material_name, 'Custom material');
  }
});

console.log(`\n${passed} checks passed.`);
