/* Strength of Materials Lab (FEST-WASM) model layer: clean-room module catalogue,
   WASM payload builders, readout builders and number formatting. Pure functions, no DOM.
   Loaded as a classic script (window.FestModel) and via require() in tests/verify.mjs. */
(function (root) {
  'use strict';

  /* ---------- number formatting (real Unicode minus, no "−0.0") ---------- */
  const MINUS = '\u2212';
  function fmt(v, dp) {
    if (dp === undefined) dp = 1;
    if (v === null || v === undefined || typeof v !== 'number' || Number.isNaN(v)) return '—';
    if (!Number.isFinite(v)) return v > 0 ? '∞' : MINUS + '∞';
    const tiny = 0.5 * Math.pow(10, -dp);
    if (Math.abs(v) < tiny) v = 0;
    return v.toFixed(dp).replace('-', MINUS);
  }
  const SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻' };
  /** 1.234e+6 → "1.23 × 10⁶" */
  function fmtSci(v, dp) {
    if (dp === undefined) dp = 2;
    if (v === null || v === undefined || Number.isNaN(v)) return '—';
    if (!Number.isFinite(v)) return '∞';
    if (v === 0) return '0';
    const [m, e] = v.toExponential(dp).split('e');
    const exp = String(Number(e)).split('').map(c => SUP[c] || c).join('');
    return m.replace('-', MINUS) + ' × 10' + exp;
  }
  const num = (v, dp) => fmt(v, dp);

  /* ---------- status helpers (status always comes with a word) ---------- */
  function grade(value, okAt, warnAt) {
    if (value === null || value === undefined || Number.isNaN(value)) return 'info';
    if (!Number.isFinite(value)) return 'pass';
    if (value >= okAt) return 'pass';
    if (warnAt !== undefined && value >= warnAt) return 'warn';
    return 'fail';
  }
  const WORD = { pass: 'PASS', warn: 'CHECK', fail: 'FAIL', info: '' };

  /* ---------- pure analytical reference helper for circular shafts ---------- */
  function shaftReference(inp) {
    const D = inp.outer_d_mm, d = Math.max(0, inp.inner_d_mm);
    const F = inp.axial_kn * 1e3, Mb = inp.bending_nm * 1e3, Mt = inp.torque_nm * 1e3;
    const A = Math.PI / 4 * (D * D - d * d);
    const Iy = Math.PI / 64 * (Math.pow(D, 4) - Math.pow(d, 4));
    const Wb = Iy / (D / 2);
    const Ip = 2 * Iy, Wt = 2 * Wb;
    const sz = F / A, sb = Mb / Wb, tt = Mt / Wt;
    const sMax = Math.abs(sz) + sb;
    const sv = Math.sqrt(sMax * sMax + 3 * tt * tt);
    return { area_mm2: A, i_y_mm4: Iy, w_b_mm3: Wb, i_p_mm4: Ip, w_t_mm3: Wt, sigma_axial_mpa: sz, sigma_bending_mpa: sb, tau_torsion_mpa: tt, sigma_vm_mpa: sv };
  }

  /* ---------- user-facing error cleanup ---------- */
  function explainError(id, raw) {
    const r = String(raw || '');
    const m = r.match(/\("([^"]+)"\)/);
    if (m) return m[1];
    if (/unknown operation/i.test(r)) return 'This operation is not available in the loaded WASM core.';
    if (id === 'flow' || /support/i.test(r)) return 'Support points must increase in strain and stress, with P₂ and P₃ in the plastic range below the Hooke line (σ < E·ε).';
    if (id === 'static' || /r_e_mpa|r_m_mpa/i.test(r)) return 'Material strengths must satisfy 0 < Rₑ ≤ Rₘ and E > 0.';
    return r || 'The WASM core rejected these inputs.';
  }

  /* ---------- control builders ---------- */
  const R = (key, label, unit, min, max, step, value, dp, note) => ({ key, type: 'range', label, unit, min, max, step, value, dp: dp === undefined ? 0 : dp, note });
  const S = (key, label, options, value) => ({ key, type: 'select', label, options, value });
  const C = (key, label, value, note) => ({ key, type: 'checkbox', label, value: !!value, note });

  const GROUPS = [
    { id: 'stress', tab: '1 · Stress & Strain' },
    { id: 'yield', tab: '2 · Loads & Yield' },
    { id: 'notch', tab: '3 · Notches & Proof' },
    { id: 'fatigue', tab: '4 · Fatigue' }
  ];

  const materialLabel = w => `${w.name} · ${w.category} · Rm ${fmt(w.r_m_mpa, 0)} MPa`;
  const um = v => v * 1e6;

  /* ---------- 11 clean-room mechanics modules ---------- */
  const MODULES = [
    /* ===== 1 · Stress & Strain ===== */
    {
      id: 'rosette', group: 'stress', tag: '01', ref: 'Mohr 1882', title: 'Strain rosette',
      heading: 'Strain state & strain-gauge rosette',
      desc: 'Three gauge readings on a rectangular (0°/45°/90°) or delta (0°/60°/120°) foil rosette yield the plane strain tensor (ε<sub>x</sub>, ε<sub>y</sub>, γ<sub>xy</sub>), principal strains and principal directions.',
      ops: ['strain_rosette'], fig: 'FIG. 1 · STRAIN ROSETTE & MOHR STRAIN CIRCLE', note: 'µm/m · plane strain',
      controls: [
        S('type', 'Rosette geometry', [['45', '0° / 45° / 90° (rectangular)'], ['60', '0° / 60° / 120° (delta)']], '45'),
        R('eps_a', 'Gauge a  ε<sub>a</sub>', 'µm/m', -1000, 1500, 10, 400),
        R('eps_b', 'Gauge b  ε<sub>b</sub>', 'µm/m', -1000, 1500, 10, 150),
        R('eps_c', 'Gauge c  ε<sub>c</sub>', 'µm/m', -1000, 1500, 10, -200)
      ],
      presets: [
        { label: 'Biaxial + shear', v: { type: '45', eps_a: 400, eps_b: 150, eps_c: -200 } },
        { label: 'Uniaxial x', v: { type: '45', eps_a: 500, eps_b: 175, eps_c: -150 } },
        { label: 'Pure shear', v: { type: '45', eps_a: 0, eps_b: 300, eps_c: 0 } },
        { label: 'Delta 60°', v: { type: '60', eps_a: 400, eps_b: 150, eps_c: -200 } }
      ],
      run(inp, call) {
        const ang = inp.type === '60' ? [0, 60, 120] : [0, 45, 90];
        return { strain_rosette: call('strain_rosette', { eps_a: inp.eps_a, eps_b: inp.eps_b, eps_c: inp.eps_c, alpha_deg: ang[0], beta_deg: ang[1], gamma_deg: ang[2] }) };
      },
      view(inp, out) {
        const r = out.strain_rosette, m = r.mohr;
        return {
          verdicts: [
            { k: 'PRINCIPAL ε₁', v: fmt(m.eps_1, 0), u: 'µm/m', s: 'direction φ₁ = ' + fmt(m.phi_1_deg, 1) + '°' },
            { k: 'PRINCIPAL ε₂', v: fmt(m.eps_2, 0), u: 'µm/m', s: 'direction φ₂ = ' + fmt(m.phi_2_deg, 1) + '°' },
            { k: 'MAX SHEAR STRAIN γ_max', v: fmt(m.gamma_max, 0), u: 'µm/m', s: 'at φ = ' + fmt(m.phi_gamma_max_deg, 1) + '°' },
            { k: 'CIRCLE CENTRE / RADIUS', v: fmt(m.center, 0), u: 'µm/m', s: 'radius ' + fmt(m.radius, 0) + ' µm/m' }
          ],
          rows: [
            ['ε<sub>x</sub>', fmt(r.eps_x, 1) + ' µm/m'], ['ε<sub>y</sub>', fmt(r.eps_y, 1) + ' µm/m'],
            ['γ<sub>xy</sub>', fmt(r.gamma_xy, 1) + ' µm/m'], ['ε<sub>1</sub> / ε<sub>2</sub>', fmt(m.eps_1, 1) + ' / ' + fmt(m.eps_2, 1) + ' µm/m'],
            ['φ<sub>1</sub> / φ<sub>2</sub>', fmt(m.phi_1_deg, 2) + '° / ' + fmt(m.phi_2_deg, 2) + '°'], ['γ<sub>max</sub>', fmt(m.gamma_max, 1) + ' µm/m']
          ]
        };
      }
    },
    {
      id: 'mohr', group: 'stress', tag: '02', ref: 'Mohr 1882', title: "Mohr's circle",
      heading: "Plane stress & Mohr's circle",
      desc: 'Plane stress state (σ<sub>x</sub>, σ<sub>y</sub>, τ<sub>xy</sub>): principal stresses and orientations, maximum in-plane and 3D shear stress, and traction components on a plane rotated counter-clockwise by φ.',
      ops: ['mohr_stress'], fig: "FIG. 2 · MOHR'S STRESS CIRCLE", note: 'MPa · plane stress',
      controls: [
        R('sigma_x', 'Normal stress σ<sub>x</sub>', 'MPa', -300, 300, 5, 120),
        R('sigma_y', 'Normal stress σ<sub>y</sub>', 'MPa', -300, 300, 5, -40),
        R('tau_xy', 'Shear stress τ<sub>xy</sub>', 'MPa', -200, 200, 5, 60),
        R('phi_deg', 'Section angle φ', '°', -90, 90, 1, 30)
      ],
      presets: [
        { label: 'Biaxial + shear', v: { sigma_x: 120, sigma_y: -40, tau_xy: 60, phi_deg: 30 } },
        { label: 'Uniaxial', v: { sigma_x: 200, sigma_y: 0, tau_xy: 0, phi_deg: 45 } },
        { label: 'Pure shear', v: { sigma_x: 0, sigma_y: 0, tau_xy: 100, phi_deg: 45 } },
        { label: 'Compression + shear', v: { sigma_x: -150, sigma_y: -50, tau_xy: 80, phi_deg: 20 } }
      ],
      run(inp, call) {
        return { mohr_stress: call('mohr_stress', { sigma_x: inp.sigma_x, sigma_y: inp.sigma_y, tau_xy: inp.tau_xy, phi_deg: inp.phi_deg }) };
      },
      view(inp, out) {
        const r = out.mohr_stress;
        return {
          verdicts: [
            { k: 'PRINCIPAL σ₁', v: fmt(r.sigma_1_mpa), u: 'MPa', s: 'direction φ₁ = ' + fmt(r.phi_1_deg, 1) + '°' },
            { k: 'PRINCIPAL σ₂', v: fmt(r.sigma_2_mpa), u: 'MPa', s: 'direction φ₂ = ' + fmt(r.phi_2_deg, 1) + '°' },
            { k: 'MAX SHEAR τ_max', v: fmt(r.tau_max_inplane_mpa), u: 'MPa', s: 'at φ = ' + fmt(r.phi_tau_max_deg, 1) + '°' },
            { k: 'SECTION φ = ' + fmt(inp.phi_deg, 0) + '°', v: fmt(r.sigma_phi_mpa), u: 'MPa', s: 'τ_φ = ' + fmt(r.tau_phi_mpa) + ' MPa' }
          ],
          rows: [
            ['Centre (σ<sub>x</sub> + σ<sub>y</sub>)/2', fmt(r.center_mpa) + ' MPa'], ['Radius', fmt(r.radius_mpa) + ' MPa'],
            ['σ<sub>1</sub> / σ<sub>2</sub>', fmt(r.sigma_1_mpa) + ' / ' + fmt(r.sigma_2_mpa) + ' MPa'], ['φ<sub>1</sub> / φ<sub>2</sub>', fmt(r.phi_1_deg, 2) + '° / ' + fmt(r.phi_2_deg, 2) + '°'],
            ['τ<sub>max</sub> (plane / 3D)', fmt(r.tau_max_inplane_mpa) + ' / ' + fmt(r.tau_max_3d_mpa) + ' MPa'],
            ['σ<sub>φ</sub> / σ<sub>φ+90</sub> / τ<sub>φ</sub>', fmt(r.sigma_phi_mpa) + ' / ' + fmt(r.sigma_phi_perp_mpa) + ' / ' + fmt(r.tau_phi_mpa) + ' MPa']
          ]
        };
      }
    },
    {
      id: 'hooke', group: 'stress', tag: '03', ref: 'Hooke', title: "Hooke's law",
      heading: "Isotropic Hooke's law & rosette stresses",
      desc: 'Converts 0°/45°/90° rosette strains on a free surface (σ<sub>z</sub> = 0) into in-plane stresses, 3D principal stresses and through-thickness Poisson strain ε<sub>z</sub>.',
      ops: ['hooke_rosette'], fig: 'FIG. 3 · ROSETTE STRESSES & 3D MOHR CIRCLES', note: 'MPa · σ_z = 0',
      controls: [
        R('e_gpa', "Young's modulus E", 'GPa', 60, 220, 5, 210),
        R('nu', "Poisson's ratio ν", '', 0.2, 0.4, 0.01, 0.3, 2),
        R('eps_a', 'Gauge a  ε<sub>a</sub> (0°)', 'µm/m', -1000, 1500, 10, 500),
        R('eps_b', 'Gauge b  ε<sub>b</sub> (45°)', 'µm/m', -1000, 1500, 10, 200),
        R('eps_c', 'Gauge c  ε<sub>c</sub> (90°)', 'µm/m', -1000, 1500, 10, -150)
      ],
      presets: [
        { label: 'Steel', v: { e_gpa: 210, nu: 0.3, eps_a: 500, eps_b: 200, eps_c: -150 } },
        { label: 'Aluminium', v: { e_gpa: 70, nu: 0.33, eps_a: 500, eps_b: 200, eps_c: -150 } },
        { label: 'Pure shear', v: { e_gpa: 210, nu: 0.3, eps_a: 0, eps_b: 300, eps_c: 0 } },
        { label: 'Equal biaxial', v: { e_gpa: 210, nu: 0.3, eps_a: 400, eps_b: 400, eps_c: 400 } }
      ],
      run(inp, call) {
        return {
          hooke_rosette: call('hooke_rosette', {
            rosette: { eps_a: inp.eps_a * 1e-6, eps_b: inp.eps_b * 1e-6, eps_c: inp.eps_c * 1e-6, alpha_deg: 0, beta_deg: 45, gamma_deg: 90 },
            e_mpa: inp.e_gpa * 1e3, nu: inp.nu, sigma_z_mpa: 0
          })
        };
      },
      view(inp, out) {
        const r = out.hooke_rosette, h = r.principal_stresses_3d_mpa;
        return {
          verdicts: [
            { k: 'STRESS σ_x', v: fmt(r.sigma_x_mpa), u: 'MPa', s: 'σ_y = ' + fmt(r.sigma_y_mpa) + ' MPa' },
            { k: 'SHEAR τ_xy', v: fmt(r.tau_xy_mpa), u: 'MPa', s: 'τ_max,3D = ' + fmt(r.tau_max_3d_mpa) + ' MPa' },
            { k: 'PRINCIPAL σ₁ / σ₃', v: fmt(h[0]), u: 'MPa', s: 'σ₃ = ' + fmt(h[2]) + ' MPa' },
            { k: 'OUT-OF-PLANE ε_z', v: fmt(um(r.eps_z), 0), u: 'µm/m', s: 'free surface, σ_z = 0' }
          ],
          rows: [
            ['Shear modulus G', fmt(r.g_mpa / 1e3, 1) + ' GPa'],
            ['σ<sub>x</sub> / σ<sub>y</sub>', fmt(r.sigma_x_mpa) + ' / ' + fmt(r.sigma_y_mpa) + ' MPa'], ['τ<sub>xy</sub>', fmt(r.tau_xy_mpa) + ' MPa'],
            ['σ<sub>1</sub> / σ<sub>2</sub> / σ<sub>3</sub>', fmt(h[0]) + ' / ' + fmt(h[1]) + ' / ' + fmt(h[2]) + ' MPa'],
            ['φ<sub>1</sub>', fmt(r.mohr_stress.phi_1_deg, 2) + '°'],
            ['ε<sub>1</sub> / ε<sub>2</sub>', fmt(um(r.strain.mohr.eps_1), 1) + ' / ' + fmt(um(r.strain.mohr.eps_2), 1) + ' µm/m'],
            ['ε<sub>z</sub> / ε<sub>vol</sub>', fmt(um(r.eps_z), 1) + ' / ' + fmt(um(r.volumetric_strain), 1) + ' µm/m']
          ]
        };
      }
    },

    /* ===== 2 · Loads & Yield ===== */
    {
      id: 'shaft', group: 'yield', tag: '04', ref: 'Euler–Bernoulli / Saint-Venant', title: 'Shaft loads',
      heading: 'Combined loading on a solid or hollow shaft',
      desc: 'Axial force, bending moment and torsion on a circular or annular cross-section D/d, with full through-diameter normal and shear stress profiles and outer-fibre equivalent stresses.',
      ops: ['shaft_loads'], fig: 'FIG. 4 · SHAFT SECTION & STRESS PROFILES', note: 'mm · MPa',
      controls: [
        R('outer_d_mm', 'Outer diameter D', 'mm', 15, 120, 1, 50),
        R('inner_d_mm', 'Inner diameter d', 'mm', 0, 100, 1, 30, 0, 'd ≤ D − 2 mm; d = 0 is a solid shaft.'),
        R('axial_kn', 'Axial force F', 'kN', -200, 200, 5, 40),
        R('bending_nm', 'Bending moment M<sub>b</sub>', 'N·m', 0, 3000, 25, 800),
        R('torque_nm', 'Torque M<sub>t</sub>', 'N·m', 0, 3000, 25, 600),
        R('r_e_mpa', 'Yield strength R<sub>e</sub>', 'MPa', 150, 1100, 5, 355)
      ],
      presets: [
        { label: 'Hollow shaft', v: { outer_d_mm: 50, inner_d_mm: 30, axial_kn: 40, bending_nm: 800, torque_nm: 600, r_e_mpa: 355 } },
        { label: 'Solid shaft', v: { outer_d_mm: 50, inner_d_mm: 0, axial_kn: 40, bending_nm: 800, torque_nm: 600, r_e_mpa: 355 } },
        { label: 'Pure torsion', v: { outer_d_mm: 40, inner_d_mm: 0, axial_kn: 0, bending_nm: 0, torque_nm: 1500, r_e_mpa: 355 } },
        { label: 'Thin tube', v: { outer_d_mm: 80, inner_d_mm: 70, axial_kn: 100, bending_nm: 1500, torque_nm: 1000, r_e_mpa: 355 } }
      ],
      fix(inp) {
        if (inp.inner_d_mm > inp.outer_d_mm - 2) {
          return { inp: Object.assign({}, inp, { inner_d_mm: Math.max(0, inp.outer_d_mm - 2) }), note: 'Inner diameter limited to D − 2 mm.' };
        }
        return { inp };
      },
      run(inp, call) {
        const section = inp.inner_d_mm > 0
          ? { HollowCircle: { outer_d_mm: inp.outer_d_mm, inner_d_mm: inp.inner_d_mm } }
          : { SolidCircle: { diameter_mm: inp.outer_d_mm } };
        return {
          shaft_loads: call('shaft_loads', {
            section, axial_force_n: inp.axial_kn * 1e3, bending_moment_nmm: inp.bending_nm * 1e3, torque_nmm: inp.torque_nm * 1e3, n_profile: 41
          })
        };
      },
      view(inp, out) {
        const r = out.shaft_loads, sf = r.sigma_vm_mpa > 0 ? inp.r_e_mpa / r.sigma_vm_mpa : Infinity, g = grade(sf, 1.5, 1.0);
        return {
          verdicts: [
            { k: 'PEAK NORMAL |σ|_max', v: fmt(r.sigma_max_abs_mpa), u: 'MPa', s: 'σ_ax = ' + fmt(r.sigma_axial_mpa) + ' · σ_b = ' + fmt(r.sigma_bending_mpa) + ' MPa' },
            { k: 'TORSION τ_t', v: fmt(r.tau_torsion_mpa), u: 'MPa', s: 'W_t = ' + fmt(r.w_t_mm3, 0) + ' mm³' },
            { k: 'VON MISES σ_vM', v: fmt(r.sigma_vm_mpa), u: 'MPa', s: 'outer fibre · Tresca ' + fmt(r.sigma_tresca_mpa) + ' MPa' },
            { k: 'YIELD SAFETY S_F', cls: g, v: WORD[g] + ' ' + fmt(sf, 2), s: 'R_e / σ_vM · target ≥ 1.5' }
          ],
          rows: [
            ['Area A', fmt(r.area_mm2, 0) + ' mm²'], ['Second moment I<sub>y</sub>', fmt(r.i_y_mm4, 0) + ' mm⁴'],
            ['Section modulus W<sub>b</sub>', fmt(r.w_b_mm3, 0) + ' mm³'], ['Polar modulus W<sub>t</sub>', fmt(r.w_t_mm3, 0) + ' mm³'],
            ['σ<sub>ax</sub> = F/A', fmt(r.sigma_axial_mpa) + ' MPa'], ['σ<sub>b</sub> = M<sub>b</sub>/W<sub>b</sub>', fmt(r.sigma_bending_mpa) + ' MPa'],
            ['σ top / bottom fibre', fmt(r.sigma_top_mpa) + ' / ' + fmt(r.sigma_bottom_mpa) + ' MPa'],
            ['τ<sub>t</sub> = M<sub>t</sub>/W<sub>t</sub>', fmt(r.tau_torsion_mpa) + ' MPa'], ['σ<sub>vM</sub> / σ<sub>Tresca</sub>', fmt(r.sigma_vm_mpa) + ' / ' + fmt(r.sigma_tresca_mpa) + ' MPa']
          ]
        };
      }
    },
    {
      id: 'flow', group: 'yield', tag: '05', ref: 'Ramberg–Osgood 1943 · Ludwik 1909', title: 'Flow curve',
      heading: 'Stress–strain hardening curve from three points',
      desc: 'Fits Young\'s modulus, R<sub>p0.2</sub>, R<sub>p0.01</sub> and both Ramberg–Osgood (1943) and Ludwik (1909) hardening laws from one elastic point and two plastic points (ε = 0.1 %, 0.5 %, 2.0 %).',
      ops: ['flow_curve'], fig: 'FIG. 5 · FLOW CURVE (RAMBERG–OSGOOD & LUDWIK)', note: 'MPa · %',
      controls: [
        R('s1', 'P<sub>1</sub>: σ at ε = 0.10 % (elastic)', 'MPa', 60, 230, 5, 210),
        R('s2', 'P<sub>2</sub>: σ at ε = 0.50 %', 'MPa', 200, 1000, 10, 620),
        R('s3', 'P<sub>3</sub>: σ at ε = 2.00 %', 'MPa', 250, 1300, 10, 780)
      ],
      presets: [
        { label: 'Alloy steel', v: { s1: 210, s2: 620, s3: 780 } },
        { label: 'Mild steel', v: { s1: 210, s2: 380, s3: 470 } },
        { label: 'Aluminium', v: { s1: 70, s2: 280, s3: 320 } },
        { label: 'High-strength steel', v: { s1: 210, s2: 860, s3: 1050 } }
      ],
      run(inp, call) {
        return {
          flow_curve: call('flow_curve', {
            p1: { eps: 0.001, sigma_mpa: inp.s1 }, p2: { eps: 0.005, sigma_mpa: inp.s2 }, p3: { eps: 0.02, sigma_mpa: inp.s3 },
            eps_max: 0.025, n_points: 80
          })
        };
      },
      view(inp, out) {
        const r = out.flow_curve, ro = r.ramberg_osgood, lu = r.ludwik;
        return {
          verdicts: [
            { k: "YOUNG'S MODULUS E", v: fmt(r.e_mpa / 1e3, 1), u: 'GPa', s: 'from P₁ (elastic)' },
            { k: 'PROOF R_p0.2', v: fmt(ro.r_p02_mpa, 0), u: 'MPa', s: 'Ramberg–Osgood · Ludwik ' + fmt(lu.r_p02_mpa, 0) },
            { k: 'PROOF R_p0.01', v: fmt(ro.r_p001_mpa, 0), u: 'MPa', s: 'Ramberg–Osgood · Ludwik ' + fmt(lu.r_p001_mpa, 0) },
            { k: 'HARDENING n', v: fmt(ro.n, 2), s: 'R–O exponent · H = ' + fmt(ro.h_mpa, 0) + ' MPa' }
          ],
          rows: [
            ['E', fmt(r.e_mpa, 0) + ' MPa'], ['R–O: H', fmt(ro.h_mpa, 1) + ' MPa'], ['R–O: n', fmt(ro.n, 3)],
            ['R–O: R<sub>p0.01</sub> / R<sub>p0.2</sub>', fmt(ro.r_p001_mpa, 1) + ' / ' + fmt(ro.r_p02_mpa, 1) + ' MPa'],
            ['Ludwik: K<sub>L</sub>', fmt(lu.k_l_mpa, 1) + ' MPa'], ['Ludwik: n<sub>L</sub>', fmt(lu.n_l, 4)],
            ['Ludwik: R<sub>p0.01</sub> / R<sub>p0.2</sub>', fmt(lu.r_p001_mpa, 1) + ' / ' + fmt(lu.r_p02_mpa, 1) + ' MPa']
          ]
        };
      }
    },
    {
      id: 'yield', group: 'yield', tag: '06', ref: 'Rankine 1858 · Tresca 1864 · von Mises 1913', title: 'Yield criteria',
      heading: 'Yield criteria: Rankine, Tresca & von Mises',
      desc: 'Compares maximum normal stress (Rankine), maximum shear stress (Tresca) and distortion energy (von Mises) equivalent stresses, yield safety factors and stress triaxiality.',
      ops: ['yield_criteria'], fig: 'FIG. 6 · YIELD LOCI IN THE (σ₁, σ₂) PLANE', note: 'MPa · ductile',
      controls: [
        R('sigma_x', 'Normal stress σ<sub>x</sub>', 'MPa', -300, 400, 5, 220),
        R('sigma_y', 'Normal stress σ<sub>y</sub>', 'MPa', -300, 400, 5, 80),
        R('tau_xy', 'Shear stress τ<sub>xy</sub>', 'MPa', 0, 250, 5, 90),
        R('r_e_mpa', 'Yield strength R<sub>e</sub>', 'MPa', 150, 1100, 5, 355),
        R('r_m_mpa', 'Tensile strength R<sub>m</sub>', 'MPa', 200, 1600, 5, 500, 0, 'R<sub>m</sub> ≥ R<sub>e</sub>.')
      ],
      presets: [
        { label: 'Biaxial + shear', v: { sigma_x: 220, sigma_y: 80, tau_xy: 90, r_e_mpa: 355, r_m_mpa: 500 } },
        { label: 'Uniaxial', v: { sigma_x: 300, sigma_y: 0, tau_xy: 0, r_e_mpa: 355, r_m_mpa: 500 } },
        { label: 'Pure shear', v: { sigma_x: 0, sigma_y: 0, tau_xy: 150, r_e_mpa: 355, r_m_mpa: 500 } },
        { label: 'Biaxial compression', v: { sigma_x: -200, sigma_y: -100, tau_xy: 50, r_e_mpa: 355, r_m_mpa: 500 } }
      ],
      fix(inp) {
        if (inp.r_m_mpa < inp.r_e_mpa) return { inp: Object.assign({}, inp, { r_m_mpa: inp.r_e_mpa }), note: 'R<sub>m</sub> raised to R<sub>e</sub>.' };
        return { inp };
      },
      run(inp, call) {
        return {
          yield_criteria: call('yield_criteria', {
            tensor: { sigma_x: inp.sigma_x, sigma_y: inp.sigma_y, sigma_z: 0, tau_xy: inp.tau_xy, tau_xz: 0, tau_yz: 0 },
            r_e_mpa: inp.r_e_mpa, r_m_mpa: inp.r_m_mpa, ductile: true
          })
        };
      },
      view(inp, out) {
        const r = out.yield_criteria, h = r.principal_stresses_mpa;
        const gVm = grade(r.s_yield_vm, 1.5, 1.0), gTr = grade(r.s_yield_tresca, 1.5, 1.0);
        return {
          verdicts: [
            { k: 'VON MISES σ_vM', v: fmt(r.sigma_vm_mpa), u: 'MPa', s: 'Tresca ' + fmt(r.sigma_tresca_mpa) + ' · Rankine ' + fmt(r.sigma_rankine_mpa) + ' MPa' },
            { k: 'SAFETY S_vM', cls: gVm, v: WORD[gVm] + ' ' + fmt(r.s_yield_vm, 2), s: 'R_e / σ_vM · target ≥ 1.5' },
            { k: 'SAFETY S_Tresca', cls: gTr, v: WORD[gTr] + ' ' + fmt(r.s_yield_tresca, 2), s: 'R_e / σ_Tresca · target ≥ 1.5' },
            { k: 'TRIAXIALITY η', v: fmt(r.triaxiality, 2), s: 'σ_hyd = ' + fmt(r.sigma_hydrostatic_mpa) + ' MPa' }
          ],
          rows: [
            ['σ<sub>1</sub> / σ<sub>2</sub> / σ<sub>3</sub>', fmt(h[0]) + ' / ' + fmt(h[1]) + ' / ' + fmt(h[2]) + ' MPa'],
            ['Rankine / Tresca / von Mises', fmt(r.sigma_rankine_mpa) + ' / ' + fmt(r.sigma_tresca_mpa) + ' / ' + fmt(r.sigma_vm_mpa) + ' MPa'],
            ['τ<sub>max</sub> / τ<sub>oct</sub>', fmt(r.tau_max_mpa) + ' / ' + fmt(r.tau_oct_mpa) + ' MPa'],
            ['S<sub>Tresca</sub> / S<sub>vM</sub>', fmt(r.s_yield_tresca, 2) + ' / ' + fmt(r.s_yield_vm, 2)],
            ['S<sub>Rankine</sub> (R<sub>m</sub>/σ<sub>1</sub>)', fmt(r.s_fracture_rankine, 2)],
            ['Governing / η', r.governing_criterion + ' / ' + fmt(r.triaxiality, 3)]
          ]
        };
      }
    },

    /* ===== 3 · Notches & Proof ===== */
    {
      id: 'notch', group: 'notch', tag: '07', ref: 'Neuber 1937/1958', title: 'Notch factors',
      heading: 'Stress concentration factors of a notched shaft',
      desc: 'Elastic stress concentration factors K<sub>t</sub> in tension, bending and torsion via Neuber (1937/1958) hyperbolic shallow/deep notch interpolation across shoulder fillets, U-grooves and V-notches.',
      ops: ['notch_kt_curve'], fig: 'FIG. 7 · SHAFT NOTCH GEOMETRY & K_t(r/t)', note: 'mm · Neuber interpolation',
      controls: [
        S('notch_form', 'Notch geometry', [['Shoulder', 'Shoulder fillet'], ['UGroove', 'Circumferential U-groove'], ['VNotch', 'Circumferential V-notch']], 'Shoulder'),
        R('flank_angle_deg', 'V-notch flank angle ω', '°', 0, 120, 5, 60, 0, 'Used for the V-notch geometry only.'),
        R('d_major_mm', 'Major diameter D', 'mm', 25, 120, 1, 60),
        R('d_minor_mm', 'Minor diameter d', 'mm', 15, 100, 1, 40, 0, 'd ≤ D − 1 mm.'),
        R('radius_mm', 'Notch root radius r', 'mm', 0.5, 15, 0.5, 3, 1)
      ],
      presets: [
        { label: 'Shoulder r = 3', v: { notch_form: 'Shoulder', d_major_mm: 60, d_minor_mm: 40, radius_mm: 3, flank_angle_deg: 60 } },
        { label: 'Generous fillet', v: { notch_form: 'Shoulder', d_major_mm: 60, d_minor_mm: 50, radius_mm: 5, flank_angle_deg: 60 } },
        { label: 'Sharp U-groove', v: { notch_form: 'UGroove', d_major_mm: 60, d_minor_mm: 50, radius_mm: 1, flank_angle_deg: 60 } },
        { label: 'V-notch 60°', v: { notch_form: 'VNotch', d_major_mm: 60, d_minor_mm: 50, radius_mm: 1, flank_angle_deg: 60 } }
      ],
      fix(inp) {
        if (inp.d_minor_mm > inp.d_major_mm - 1) {
          return { inp: Object.assign({}, inp, { d_minor_mm: inp.d_major_mm - 1 }), note: 'Minor diameter limited to D − 1 mm.' };
        }
        return { inp };
      },
      run(inp, call) {
        const notch_form = inp.notch_form === 'VNotch' ? { VNotch: { flank_angle_deg: inp.flank_angle_deg } } : inp.notch_form;
        return {
          notch_kt_curve: call('notch_kt_curve', {
            notch_form, d_major_mm: inp.d_major_mm, d_minor_mm: inp.d_minor_mm, radius_mm: inp.radius_mm,
            n_points: 30, family_d_ratio: [0.5, 0.7, 0.9]
          })
        };
      },
      view(inp, out) {
        const res = out.notch_kt_curve, r = res.current;
        return {
          verdicts: [
            { k: 'TENSION K_tz', v: fmt(r.k_tz, 2), s: 'σ_max = K_tz · σ_n' },
            { k: 'BENDING K_tb', v: fmt(r.k_tb, 2), s: 'σ_max = K_tb · σ_b,n' },
            { k: 'TORSION K_tt', v: fmt(r.k_tt, 2), s: 'τ_max = K_tt · τ_t,n' },
            { k: 'GEOMETRY d/D · r/t', v: fmt(r.d_ratio, 3), s: 'r/t = ' + fmt(r.r_over_t, 3) + ' · t = ' + fmt(r.notch_depth_t_mm, 1) + ' mm' }
          ],
          rows: [
            ['K<sub>tz</sub> (tension)', fmt(r.k_tz, 3)], ['K<sub>tb</sub> (bending)', fmt(r.k_tb, 3)], ['K<sub>tt</sub> (torsion)', fmt(r.k_tt, 3)],
            ['Notch depth t = (D − d)/2', fmt(r.notch_depth_t_mm, 2) + ' mm'], ['d / D', fmt(r.d_ratio, 3)], ['r / t', fmt(r.r_over_t, 3)]
          ]
        };
      }
    },
    {
      id: 'neuber', group: 'notch', tag: '08', ref: 'Neuber 1961 · Dixon–Strannigan 1964', title: 'Neuber plasticity',
      heading: 'Local notch-root plasticity (Neuber & Dixon–Strannigan)',
      desc: 'Component load-strain curve σ<sub>n</sub>(ε<sub>max</sub>) for an elastic–ideally plastic notched bar using Neuber\'s hyperbola (1961) and the Dixon–Strannigan (1964) plastic-strain approximation.',
      ops: ['neuber_curve'], fig: 'FIG. 8 · NOTCH FLOW CURVE: NEUBER vs DIXON–STRANNIGAN', note: 'MPa · %',
      controls: [
        R('k_t', 'Elastic concentration K<sub>t</sub>', '', 1.2, 4.5, 0.1, 2.5, 1),
        R('r_e_mpa', 'Yield strength R<sub>e</sub>', 'MPa', 150, 900, 5, 355),
        R('eps_max_pct', 'Target notch strain ε<sub>max</sub>', '%', 0.2, 2, 0.05, 0.8, 2)
      ],
      presets: [
        { label: 'Medium notch', v: { k_t: 2.5, r_e_mpa: 355, eps_max_pct: 0.8 } },
        { label: 'Mild notch', v: { k_t: 1.5, r_e_mpa: 355, eps_max_pct: 0.8 } },
        { label: 'Sharp notch, Q&T', v: { k_t: 3.5, r_e_mpa: 750, eps_max_pct: 1.0 } }
      ],
      run(inp, call) {
        return {
          neuber_curve: call('neuber_curve', {
            material: { IdealPlastic: { e_mpa: 210000, r_e_mpa: inp.r_e_mpa } },
            k_t: inp.k_t, nu_el: 0.3, eps_max_target: inp.eps_max_pct / 100, n_points: 40
          })
        };
      },
      view(inp, out) {
        const r = out.neuber_curve;
        return {
          verdicts: [
            { k: 'YIELD ONSET σ_nF', v: fmt(r.sigma_nf_mpa), u: 'MPa', s: 'σ_nF = R_e / K_t' },
            { k: 'NEUBER σ_n', v: fmt(r.sigma_n_target_neuber_mpa), u: 'MPa', s: 'at ε_max = ' + fmt(inp.eps_max_pct, 2) + ' %' },
            { k: 'DIXON σ_n', v: fmt(r.sigma_n_target_dixon_mpa), u: 'MPa', s: 'Dixon–Strannigan (1964)' },
            { k: 'SUPPORT FACTOR n_pl', v: fmt(r.n_pl_target, 2), s: 'K_σ = ' + fmt(r.k_sigma_target, 2) + ' · K_ε = ' + fmt(r.k_eps_target, 2) }
          ],
          rows: [
            ['K<sub>t</sub>', fmt(r.k_t, 2)], ['σ<sub>nF</sub>', fmt(r.sigma_nf_mpa) + ' MPa'], ['σ<sub>max</sub> at target', fmt(r.sigma_max_target_mpa) + ' MPa'],
            ['σ<sub>n</sub> Neuber / Dixon', fmt(r.sigma_n_target_neuber_mpa) + ' / ' + fmt(r.sigma_n_target_dixon_mpa) + ' MPa'],
            ['K<sub>σ</sub> / K<sub>ε</sub>', fmt(r.k_sigma_target, 3) + ' / ' + fmt(r.k_eps_target, 3)], ['n<sub>pl</sub>', fmt(r.n_pl_target, 3)]
          ]
        };
      }
    },
    {
      id: 'static', group: 'notch', tag: '09', ref: 'Stress-category static check', title: 'Static proof',
      heading: 'Static stress-category assessment',
      desc: 'Evaluates primary membrane stress σ<sub>m</sub> and local notch peak stress σ<sub>p</sub> against yielding (S<sub>F</sub>), limited plastic strain (S<sub>pl</sub>, ε<sub>pl</sub> ≤ 0.2 %) and ductile collapse (S<sub>B</sub>) using your chosen required safety factors.',
      ops: ['static_assessment'], fig: 'FIG. 9 · STRESS CATEGORIES & SAFETY MARGINS', note: 'MPa · user targets',
      controls: [
        R('sigma_m', 'Primary membrane stress σ<sub>m</sub>', 'MPa', 0, 400, 5, 120),
        R('sigma_p', 'Notch peak stress σ<sub>p</sub>', 'MPa', 0, 500, 5, 140),
        R('r_e_mpa', 'Yield strength R<sub>e</sub>', 'MPa', 180, 900, 5, 355),
        R('r_m_mpa', 'Tensile strength R<sub>m</sub>', 'MPa', 250, 1200, 10, 520, 0, 'Requires R<sub>m</sub> ≥ R<sub>e</sub>.'),
        R('req_sf', 'Target yield safety S<sub>F,req</sub>', '', 1.0, 3.0, 0.1, 1.5, 1),
        R('req_spl', 'Target plastic safety S<sub>pl,req</sub>', '', 1.0, 2.5, 0.1, 1.2, 1),
        R('req_sb', 'Target collapse safety S<sub>B,req</sub>', '', 1.5, 4.0, 0.1, 2.5, 1)
      ],
      presets: [
        { label: 'Structural steel', v: { sigma_m: 120, sigma_p: 140, r_e_mpa: 355, r_m_mpa: 520, req_sf: 1.5, req_spl: 1.2, req_sb: 2.5 } },
        { label: 'Alloy steel', v: { sigma_m: 250, sigma_p: 320, r_e_mpa: 750, r_m_mpa: 1000, req_sf: 1.5, req_spl: 1.2, req_sb: 2.5 } },
        { label: 'Overloaded', v: { sigma_m: 300, sigma_p: 450, r_e_mpa: 355, r_m_mpa: 520, req_sf: 1.5, req_spl: 1.2, req_sb: 2.5 } }
      ],
      run(inp, call) {
        return {
          static_assessment: call('static_assessment', {
            membrane: { sigma_x: inp.sigma_m, sigma_y: 0, tau_xy: 0 },
            peak: { sigma_x: inp.sigma_p, sigma_y: 0, tau_xy: 0 },
            r_e_mpa: inp.r_e_mpa, r_m_mpa: inp.r_m_mpa, e_mpa: 210000, eps_pl_allow: 0.002,
            constraint_l: 1.0, yield_criterion: 'VonMises', include_secondary_in_yield: false,
            req_sf: inp.req_sf, req_spl: inp.req_spl, req_sb: inp.req_sb
          })
        };
      },
      view(inp, out) {
        const r = out.static_assessment;
        const gPl = r.pass_plastic ? 'pass' : 'fail';
        const gB = r.pass_ultimate ? 'pass' : 'fail';
        const gF = r.pass_yield ? 'pass' : (r.pass_plastic ? 'warn' : 'fail');
        const ok = r.passed ? 'pass' : 'fail';
        const sFSub = gF === 'warn'
          ? 'elastic < req ' + fmt(r.req_sf, 1) + ' · covered by S_pl'
          : 'required ≥ ' + fmt(r.req_sf, 1);
        return {
          verdicts: [
            { k: 'YIELD S_F', cls: gF, v: WORD[gF] + ' ' + fmt(r.s_yield, 2), s: sFSub },
            { k: 'PLASTIC STRAIN S_pl', cls: gPl, v: WORD[gPl] + ' ' + fmt(r.s_plastic, 2), s: 'ε_pl ≤ 0.2 % · req ≥ ' + fmt(r.req_spl, 1) + ' · n_pl = ' + fmt(r.support_factor_n_pl, 2) },
            { k: 'COLLAPSE S_B', cls: gB, v: WORD[gB] + ' ' + fmt(r.s_ultimate, 2), s: 'flow stress R̄ = ' + fmt(r.flow_stress_mpa, 0) + ' MPa · req ≥ ' + fmt(r.req_sb, 1) },
            { k: 'STATIC PROOF', cls: ok, v: r.passed ? 'MET' : 'NOT MET', s: r.reverse_yield_warning ? 'warning: reverse yielding' : 'S_pl ≥ req & S_B ≥ req' }
          ],
          rows: [
            ['σ<sub>local,eq</sub> (von Mises)', fmt(r.sigma_local_eq_mpa) + ' MPa'], ['σ<sub>primary</sub> (Tresca)', fmt(r.sigma_primary_tresca_mpa) + ' MPa'],
            ['σ<sub>allow</sub> (governing)', fmt(r.sigma_allow_mpa) + ' MPa'],
            ['S<sub>F</sub> / S<sub>F,req</sub>', fmt(r.s_yield, 2) + ' / ' + fmt(r.req_sf, 2)],
            ['n<sub>pl</sub> / S<sub>pl</sub> / S<sub>pl,req</sub>', fmt(r.support_factor_n_pl, 2) + ' / ' + fmt(r.s_plastic, 2) + ' / ' + fmt(r.req_spl, 2)],
            ['R̄ / S<sub>B</sub> / S<sub>B,req</sub>', fmt(r.flow_stress_mpa, 1) + ' MPa / ' + fmt(r.s_ultimate, 2) + ' / ' + fmt(r.req_sb, 2)]
          ]
        };
      }
    },

    /* ===== 4 · Fatigue ===== */
    {
      id: 'sn', group: 'fatigue', tag: '10', ref: 'Basquin 1910 · Peterson 1959', title: 'S–N curve',
      heading: 'Synthetic Basquin S–N curve',
      desc: 'Estimates component endurance limit from smooth fatigue strength σ<sub>W</sub> with surface (k<sub>surf</sub>), size (k<sub>size</sub>) and fatigue notch (K<sub>f</sub>) factors, plus finite life N<sub>B</sub> along slope k.',
      ops: ['sn_curve'], fig: 'FIG. 10 · SYNTHETIC S–N CURVE (LOG–LOG)', note: 'MPa · cycles',
      controls: [
        R('sigma_w_mpa', 'Smooth fatigue limit σ<sub>W</sub>', 'MPa', 150, 800, 5, 520),
        R('r_e_mpa', 'Yield strength R<sub>e</sub>', 'MPa', 200, 1400, 10, 750),
        R('r_m_mpa', 'Tensile strength R<sub>m</sub>', 'MPa', 300, 1800, 10, 1000),
        R('k_surf', 'Surface factor k<sub>surf</sub>', '', 0.4, 1, 0.02, 0.76, 2),
        R('k_size', 'Size factor k<sub>size</sub>', '', 0.5, 1, 0.02, 0.84, 2),
        R('k_f', 'Fatigue notch factor K<sub>f</sub>', '', 1, 4, 0.05, 1.5, 2),
        R('sigma_mn_mpa', 'Nominal mean stress σ<sub>mn</sub>', 'MPa', -300, 600, 10, 0),
        R('sigma_an_mpa', 'Nominal amplitude σ<sub>an</sub>', 'MPa', 20, 450, 5, 180),
        R('k_slope', 'Basquin slope k', '', 3, 15, 0.5, 7.5, 1)
      ],
      presets: [
        { label: 'Notched alloy steel', v: { sigma_w_mpa: 520, r_e_mpa: 750, r_m_mpa: 1000, k_surf: 0.76, k_size: 0.84, k_f: 1.5, sigma_mn_mpa: 0, sigma_an_mpa: 180, k_slope: 7.5 } },
        { label: 'Polished smooth', v: { sigma_w_mpa: 520, r_e_mpa: 750, r_m_mpa: 1000, k_surf: 1, k_size: 1, k_f: 1, sigma_mn_mpa: 0, sigma_an_mpa: 250, k_slope: 12 } },
        { label: 'Sharp notch, finite life', v: { sigma_w_mpa: 520, r_e_mpa: 750, r_m_mpa: 1000, k_surf: 0.76, k_size: 0.84, k_f: 2.4, sigma_mn_mpa: 0, sigma_an_mpa: 220, k_slope: 5 } },
        { label: 'Tensile mean stress', v: { sigma_w_mpa: 520, r_e_mpa: 750, r_m_mpa: 1000, k_surf: 0.76, k_size: 0.84, k_f: 1.5, sigma_mn_mpa: 200, sigma_an_mpa: 160, k_slope: 7.5 } }
      ],
      fix(inp) {
        if (inp.r_m_mpa < inp.r_e_mpa) return { inp: Object.assign({}, inp, { r_m_mpa: inp.r_e_mpa }), note: 'R<sub>m</sub> raised to R<sub>e</sub>.' };
        return { inp };
      },
      run(inp, call) {
        return {
          sn_curve: call('sn_curve', {
            sigma_w_mpa: inp.sigma_w_mpa, r_e_mpa: inp.r_e_mpa, r_m_mpa: inp.r_m_mpa,
            k_surf: inp.k_surf, k_size: inp.k_size, k_misc: 1.0, k_t: Math.max(inp.k_f, 1.0), k_f: inp.k_f,
            load_factor_l: 1.0, ductile: true, n_d: 1e6, k_slope: inp.k_slope,
            sigma_mn_mpa: inp.sigma_mn_mpa, sigma_an_mpa: inp.sigma_an_mpa, n_points: 41
          })
        };
      },
      view(inp, out) {
        const r = out.sn_curve, g = grade(r.s_endurance, 1.5, 1.0);
        const infinite = r.endurance_safe || r.life_cycles === null || !Number.isFinite(r.life_cycles);
        return {
          verdicts: [
            { k: 'ENDURANCE LIMIT σ_An*', v: fmt(r.sigma_an_endurance_mpa), u: 'MPa', s: 'σ_W* = ' + fmt(r.sigma_w_comp_mpa) + ' MPa · K_f = ' + fmt(inp.k_f, 2) },
            { k: 'FATIGUE SAFETY S_D', cls: g, v: WORD[g] + ' ' + fmt(r.s_endurance, 2), s: 'σ_An* / σ_an · target ≥ 1.5' },
            { k: 'LIFE N_B', cls: infinite ? 'pass' : 'warn', v: infinite ? 'ENDURANCE' : 'FINITE ' + fmtSci(r.life_cycles, 2), s: infinite ? 'below endurance limit, N_D = 10⁶' : 'cycles, Basquin slope k = ' + fmt(r.k_slope, 1) },
            { k: 'STATIC S_F / S_B', v: fmt(r.s_yield, 2), s: 'S_B = ' + fmt(r.s_ultimate, 2) }
          ],
          rows: [
            ['σ<sub>W</sub>* / σ<sub>A,smooth</sub>', fmt(r.sigma_w_comp_mpa) + ' / ' + fmt(r.sigma_a_smooth_mpa) + ' MPa'],
            ['σ<sub>An</sub>* (endurance limit)', fmt(r.sigma_an_endurance_mpa) + ' MPa'],
            ['σ<sub>An,stat</sub> (static limit)', fmt(r.sigma_an_static_mpa, 0) + ' MPa'],
            ['S<sub>D</sub> / S<sub>F</sub> / S<sub>B</sub>', fmt(r.s_endurance, 2) + ' / ' + fmt(r.s_yield, 2) + ' / ' + fmt(r.s_ultimate, 2)],
            ['N<sub>D</sub> / slope k', fmtSci(r.n_d, 0) + ' / ' + fmt(r.k_slope, 1)],
            ['Life N<sub>B</sub>', infinite ? '∞ (endurance)' : fmtSci(r.life_cycles, 3)]
          ]
        };
      }
    },
    {
      id: 'haigh', group: 'fatigue', tag: '11', ref: 'Haigh 1917 · Goodman · Gerber · Soderberg', title: 'Materials & Haigh',
      heading: 'Mean-stress Haigh diagram & alloy reference',
      desc: 'Haigh (1917) allowable-amplitude envelope comparing Piecewise linear, Goodman, Gerber and Soderberg criteria with yield cutoff and residual-stress shift σ<sub>res</sub> across 10 generic reference alloys or custom values.',
      ops: ['material_catalog', 'haigh_envelope'], fig: 'FIG. 11 · HAIGH MEAN-STRESS DIAGRAM', note: 'MPa · nominal reference values',
      controls: [
        S('material_name', 'Reference alloy (nominal)', [['42CrMo4 Alloy Steel', '42CrMo4 Alloy Steel']], '42CrMo4 Alloy Steel'),
        S('model', 'Mean-stress criterion', [
          ['Piecewise', 'Piecewise linear (sensitivity M)'],
          ['Goodman', 'Goodman (linear to R_m)'],
          ['Gerber', 'Gerber (parabolic to R_m)'],
          ['Soderberg', 'Soderberg (linear to R_p0.2)']
        ], 'Piecewise'),
        C('custom_enabled', 'Use custom material properties', false, 'Nominal reference ranges only — verify against supplier certificates for real designs.'),
        R('r_p02_mpa', 'Custom R<sub>p0.2</sub>', 'MPa', 100, 1400, 10, 750),
        R('r_m_mpa', 'Custom R<sub>m</sub>', 'MPa', 150, 1800, 10, 1000),
        R('sigma_w_mpa', 'Custom σ<sub>W</sub>', 'MPa', 50, 800, 5, 420),
        R('mean_stress_m', 'Mean-stress sensitivity M', '', 0.05, 0.6, 0.01, 0.25, 2),
        R('sigma_m_load_mpa', 'Applied mean stress σ<sub>m</sub>', 'MPa', -600, 1000, 10, 150),
        R('sigma_a_load_mpa', 'Applied amplitude σ<sub>a</sub>', 'MPa', 10, 700, 5, 180),
        R('sigma_residual_mpa', 'Residual stress σ<sub>res</sub>', 'MPa', -500, 300, 10, 0)
      ],
      presets: [
        { label: '42CrMo4', v: { material_name: '42CrMo4 Alloy Steel', model: 'Piecewise', custom_enabled: false, sigma_m_load_mpa: 150, sigma_a_load_mpa: 180, sigma_residual_mpa: 0 } },
        { label: 'Compressive residual', v: { material_name: '42CrMo4 Alloy Steel', model: 'Piecewise', custom_enabled: false, sigma_m_load_mpa: 150, sigma_a_load_mpa: 180, sigma_residual_mpa: -250 } },
        { label: 'Goodman · Al 6061', v: { material_name: 'Al 6061-T6', model: 'Goodman', custom_enabled: false, sigma_m_load_mpa: 60, sigma_a_load_mpa: 70, sigma_residual_mpa: 0 } },
        { label: 'Custom · Gerber', v: { custom_enabled: true, model: 'Gerber', r_p02_mpa: 500, r_m_mpa: 700, sigma_w_mpa: 300, mean_stress_m: 0.22, sigma_m_load_mpa: 120, sigma_a_load_mpa: 160, sigma_residual_mpa: -50 } }
      ],
      fix(inp) {
        if (inp.custom_enabled && inp.r_m_mpa < inp.r_p02_mpa) {
          return { inp: Object.assign({}, inp, { r_m_mpa: inp.r_p02_mpa }), note: 'Custom R<sub>m</sub> raised to R<sub>p0.2</sub>.' };
        }
        return { inp };
      },
      run(inp, call) {
        const req = {
          sigma_m_load_mpa: inp.sigma_m_load_mpa,
          sigma_a_load_mpa: inp.sigma_a_load_mpa,
          sigma_residual_mpa: inp.sigma_residual_mpa,
          n_points: 61
        };
        if (inp.custom_enabled) {
          req.r_p02_mpa = inp.r_p02_mpa;
          req.r_m_mpa = inp.r_m_mpa;
          req.sigma_w_mpa = inp.sigma_w_mpa;
          req.mean_stress_m = inp.mean_stress_m;
          req.ductile = true;
          req.model = inp.model === 'Piecewise' ? { Piecewise: { m: inp.mean_stress_m, m_prime: null } } : inp.model;
        } else {
          req.material_name = inp.material_name;
          if (inp.model !== 'Piecewise') req.model = inp.model;
        }
        return { haigh_envelope: call('haigh_envelope', req) };
      },
      view(inp, out) {
        const r = out.haigh_envelope;
        const gD = grade(r.s_fatigue, 1.5, 1.0), gF = grade(r.s_yield, 1.2);
        return {
          verdicts: [
            { k: 'ALLOWABLE σ_A,allow', v: fmt(r.sigma_a_allow_mpa), u: 'MPa', s: 'at σ_m,total = ' + fmt(r.sigma_m_total_mpa, 0) + ' MPa' },
            { k: 'FATIGUE SAFETY S_D', cls: gD, v: WORD[gD] + ' ' + fmt(r.s_fatigue, 2), s: 'σ_A,allow / σ_a · target ≥ 1.5' },
            { k: 'YIELD SAFETY S_F', cls: gF, v: WORD[gF] + ' ' + fmt(r.s_yield, 2), s: 'R_p0.2 / σ_max · target ≥ 1.2' },
            { k: 'MATERIAL σ_W', v: fmt(r.sigma_w_mpa), u: 'MPa', s: 'R_p0.2 ' + fmt(r.r_p02_mpa, 0) + ' · R_m ' + fmt(r.r_m_mpa, 0) + ' MPa' }
          ],
          rows: [
            ['Material / category', r.material_name + ' / ' + r.category],
            ['R<sub>p0.2</sub> / R<sub>m</sub>', fmt(r.r_p02_mpa, 0) + ' / ' + fmt(r.r_m_mpa, 0) + ' MPa'],
            ['σ<sub>W</sub> / σ<sub>bW,est</sub> / τ<sub>tW,est</sub>', fmt(r.sigma_w_mpa) + ' / ' + fmt(r.sigma_bw_est_mpa) + ' / ' + fmt(r.tau_tw_est_mpa) + ' MPa'],
            ['Mean-stress sensitivity M', fmt(r.mean_stress_m, 3)],
            ['Pulsating limit σ<sub>puls</sub>', fmt(r.sigma_pulsating_mpa) + ' MPa'],
            ['Haigh criterion', r.model_label],
            ['σ<sub>m,total</sub> (incl. σ<sub>res</sub>)', fmt(r.sigma_m_total_mpa) + ' MPa'],
            ['S<sub>D</sub> / S<sub>F</sub>', fmt(r.s_fatigue, 2) + ' / ' + fmt(r.s_yield, 2)]
          ]
        };
      }
    }
  ];

  const byId = Object.fromEntries(MODULES.map(m => [m.id, m]));
  function defaults(m) {
    const o = {};
    for (const c of m.controls) o[c.key] = c.value;
    return o;
  }
  function normalize(m, inp) { return m.fix ? m.fix(inp) : { inp }; }
  function evaluate(id, rawInp, call) {
    const m = byId[id];
    const { inp, note } = normalize(m, rawInp);
    try {
      const out = m.run(inp, call);
      return { inp, out, view: m.view(inp, out), error: null, note: note || null };
    } catch (e) {
      const raw = e && e.message ? e.message : String(e);
      return { inp, out: {}, view: null, error: explainError(id, raw), raw, note: note || null };
    }
  }

  const api = { MINUS, fmt, fmtSci, num, grade, WORD, shaftReference, explainError, GROUPS, MODULES, byId, defaults, normalize, evaluate, materialLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FestModel = api;
})(this);
