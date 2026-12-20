/* Strength of Materials Lab (FEST-WASM) UI controller: navigation, synced slider + numeric
   inputs, presets, verdicts, readouts, SVG/JSON export and reactive diagram redraws.
   Classic script, zero hardcoded colours. */
(function () {
  'use strict';

  const M = window.FestModel;
  const W = window.FestWasm;
  const $ = id => document.getElementById(id);

  /* ---------- state ---------- */
  const state = {};
  for (const m of M.MODULES) state[m.id] = M.defaults(m);
  const lastModuleByGroup = { stress: 'mohr', yield: 'shaft', notch: 'notch', fatigue: 'sn' };
  let activeGroup = 'stress';
  let activeModule = 'mohr';
  let lastCtx = null;
  let lastResult = null;
  let catalog = [];

  /* ---------- safe HTML formatting (subscripts, no raw underscores) ---------- */
  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  /** Formats compact scientific notation like "S_F", "τ_φ", "σ_vM", "R_p0.2" into HTML with <sub>.
      Excludes '*' from subscript so σ_An* renders σ<sub>An</sub>*, matching Readouts. */
  function mathHtml(s) {
    return escHtml(s)
      .replace(/([A-Za-z|\u00c0-\u024f\u0370-\u03ff\u2100-\u214f])_\{([^}]+)\}/g, '$1<sub>$2</sub>')
      .replace(/([A-Za-z|\u00c0-\u024f\u0370-\u03ff\u2100-\u214f])_([A-Za-z0-9,.\u00c0-\u024f\u0370-\u03ff]+)/g, '$1<sub>$2</sub>');
  }

  /* ---------- helpers ---------- */
  function updateHash(val) {
    try {
      if (window.location.hash !== '#' + val) history.replaceState(null, '', '#' + val);
    } catch (e) { /* ignore in restricted contexts */ }
  }

  function sameValues(a, b) {
    for (const k in b) {
      if (typeof b[k] === 'number') {
        if (Math.abs(Number(a[k]) - b[k]) > 1e-9) return false;
      } else if (typeof b[k] === 'boolean') {
        if (Boolean(a[k]) !== b[k]) return false;
      } else if (String(a[k]) !== String(b[k])) return false;
    }
    return true;
  }

  function syncCustomFromCatalog(matName) {
    const entry = catalog.find(x => x.name === matName);
    if (!entry) return;
    state.haigh.r_p02_mpa = entry.r_p02_mpa;
    state.haigh.r_m_mpa = entry.r_m_mpa;
    state.haigh.sigma_w_mpa = entry.sigma_w_mpa;
    state.haigh.mean_stress_m = entry.mean_stress_m;
  }

  /* ---------- About table ---------- */
  function renderAboutTable() {
    const tb = document.querySelector('#about-modules tbody');
    if (!tb) return;
    tb.innerHTML = M.MODULES.map(m =>
      `<tr><th>${escHtml(m.tag)} · ${escHtml(m.title)}</th><td>${escHtml(m.ref)}</td><td>${m.ops.map(o => '<code>' + escHtml(o) + '</code>').join(' ')}</td></tr>`
    ).join('');
  }

  /* ---------- top tabs & sub-module bar ---------- */
  function syncTopTabs() {
    document.querySelectorAll('#main-tabs .tab-btn').forEach(btn => {
      const on = btn.dataset.group === activeGroup;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.setAttribute('tabindex', on ? '0' : '-1');
    });
    const isAbout = activeGroup === 'about';
    $('view-lab').classList.toggle('active', !isAbout);
    $('view-about').classList.toggle('active', isAbout);
  }

  function renderModuleBar() {
    const bar = $('module-bar');
    const mods = M.MODULES.filter(m => m.group === activeGroup);
    bar.innerHTML = mods.map(m => {
      const on = m.id === activeModule;
      return `<button type="button" class="mod-btn${on ? ' active' : ''}" role="tab" aria-selected="${on ? 'true' : 'false'}" tabindex="${on ? '0' : '-1'}" data-mod="${m.id}">` +
        `<span class="mod-ch">${escHtml(m.tag)}</span><span>${escHtml(m.title)}</span></button>`;
    }).join('');
    bar.querySelectorAll('.mod-btn').forEach(btn => btn.addEventListener('click', () => selectModule(btn.dataset.mod)));
  }

  /* ---------- controls & presets ---------- */
  function renderPresets(m) {
    const box = $('presets');
    const cur = state[m.id];
    box.innerHTML = m.presets.map((p, i) =>
      `<button type="button" class="preset-btn${sameValues(cur, p.v) ? ' active' : ''}" data-preset="${i}">${escHtml(p.label)}</button>`
    ).join('');
    box.querySelectorAll('.preset-btn').forEach(btn => btn.addEventListener('click', () => {
      const p = m.presets[Number(btn.dataset.preset)];
      Object.assign(state[m.id], p.v);
      if (m.id === 'haigh' && !state.haigh.custom_enabled) syncCustomFromCatalog(state.haigh.material_name);
      syncControlValues(m);
      syncPresetHighlight(m);
      evaluateAndRender();
    }));
  }

  function syncPresetHighlight(m) {
    const cur = state[m.id];
    $('presets').querySelectorAll('.preset-btn').forEach((btn, i) => {
      btn.classList.toggle('active', sameValues(cur, m.presets[i].v));
    });
  }

  function renderControls(m) {
    const box = $('controls');
    const cur = state[m.id];
    const parts = [];
    for (const c of m.controls) {
      const id = 'ctrl-' + m.id + '-' + c.key;
      if (c.type === 'select') {
        const opts = (m.id === 'haigh' && c.key === 'material_name' && catalog.length)
          ? catalog.map(w => [w.name, M.materialLabel(w)])
          : c.options;
        const optHtml = opts.map(([val, lbl]) =>
          `<option value="${escHtml(val)}"${String(cur[c.key]) === String(val) ? ' selected' : ''}>${escHtml(lbl)}</option>`
        ).join('');
        parts.push(`<div class="ctrl-row" data-key="${c.key}"><label class="field" for="${id}"><span>${c.label}</span><select id="${id}" data-key="${c.key}">${optHtml}</select></label></div>`);
      } else if (c.type === 'checkbox') {
        const noteHtml = c.note ? `<p class="slider-note">${c.note}</p>` : '';
        parts.push(
          `<div class="ctrl-row check-row" data-key="${c.key}">` +
            `<label class="inline-check" for="${id}"><input type="checkbox" id="${id}" data-key="${c.key}"${cur[c.key] ? ' checked' : ''} /><span>${c.label}</span></label>` +
            noteHtml +
          `</div>`
        );
      } else {
        const val = cur[c.key];
        const unitHtml = c.unit ? `<span class="ctrl-unit">${escHtml(c.unit)}</span>` : '';
        const noteHtml = c.note ? `<p class="slider-note">${c.note}</p>` : '';
        parts.push(
          `<div class="ctrl-row slider-item" data-key="${c.key}">` +
            `<div class="slider-head">` +
              `<label class="ctrl-label" for="${id}">${c.label}</label>` +
              `<span class="ctrl-val-wrap">` +
                `<input type="number" class="num-input" id="${id}-num" data-key="${c.key}" min="${c.min}" max="${c.max}" step="${c.step}" value="${val}" aria-label="${escHtml(c.label.replace(/<[^>]+>/g, ''))} numeric value" />` +
                unitHtml +
              `</span>` +
            `</div>` +
            `<input type="range" id="${id}" data-key="${c.key}" min="${c.min}" max="${c.max}" step="${c.step}" value="${val}" />` +
            noteHtml +
          `</div>`
        );
      }
    }
    box.innerHTML = parts.join('');
    updateConditionalControls(m);

    box.querySelectorAll('select[data-key]').forEach(el => {
      el.addEventListener('change', () => {
        state[m.id][el.dataset.key] = el.value;
        if (m.id === 'haigh' && el.dataset.key === 'material_name') syncCustomFromCatalog(el.value);
        updateConditionalControls(m);
        syncControlValues(m);
        syncPresetHighlight(m);
        evaluateAndRender();
      });
    });

    box.querySelectorAll('input[type="checkbox"][data-key]').forEach(el => {
      el.addEventListener('change', () => {
        state[m.id][el.dataset.key] = el.checked;
        if (m.id === 'haigh' && el.dataset.key === 'custom_enabled' && el.checked) {
          syncCustomFromCatalog(state.haigh.material_name);
        }
        updateConditionalControls(m);
        syncControlValues(m);
        syncPresetHighlight(m);
        evaluateAndRender();
      });
    });

    box.querySelectorAll('input[type="range"][data-key]').forEach(rangeEl => {
      const key = rangeEl.dataset.key;
      const numEl = $(rangeEl.id + '-num');
      rangeEl.addEventListener('input', () => {
        const v = Number(rangeEl.value);
        state[m.id][key] = v;
        if (numEl) numEl.value = v;
        syncPresetHighlight(m);
        evaluateAndRender();
      });
    });

    box.querySelectorAll('input.num-input[data-key]').forEach(numEl => {
      const key = numEl.dataset.key;
      const c = m.controls.find(x => x.key === key);
      const rangeEl = $('ctrl-' + m.id + '-' + key);
      numEl.addEventListener('input', () => {
        if (numEl.value === '' || numEl.value === '-') return;
        const v = Number(numEl.value);
        if (!Number.isFinite(v)) return;
        state[m.id][key] = v;
        if (rangeEl) rangeEl.value = Math.min(c.max, Math.max(c.min, v));
        syncPresetHighlight(m);
        evaluateAndRender();
      });
      numEl.addEventListener('change', () => {
        let v = Number(numEl.value);
        if (!Number.isFinite(v)) v = c.value;
        v = Math.min(c.max, Math.max(c.min, v));
        state[m.id][key] = v;
        numEl.value = v;
        if (rangeEl) rangeEl.value = v;
        syncPresetHighlight(m);
        evaluateAndRender();
      });
    });
  }

  function updateConditionalControls(m) {
    const box = $('controls');
    if (m.id === 'notch') {
      const row = box.querySelector('.ctrl-row[data-key="flank_angle_deg"]');
      if (row) row.classList.toggle('hidden', state.notch.notch_form !== 'VNotch');
    } else if (m.id === 'haigh') {
      const custom = !!state.haigh.custom_enabled;
      const matRow = box.querySelector('.ctrl-row[data-key="material_name"]');
      if (matRow) matRow.classList.toggle('hidden', custom);
      for (const k of ['r_p02_mpa', 'r_m_mpa', 'sigma_w_mpa']) {
        const r = box.querySelector(`.ctrl-row[data-key="${k}"]`);
        if (r) r.classList.toggle('hidden', !custom);
      }
      const mRow = box.querySelector('.ctrl-row[data-key="mean_stress_m"]');
      if (mRow) mRow.classList.toggle('hidden', !custom || state.haigh.model !== 'Piecewise');
    }
  }

  function syncControlValues(m) {
    const cur = state[m.id];
    for (const c of m.controls) {
      const id = 'ctrl-' + m.id + '-' + c.key;
      const el = $(id);
      if (!el) continue;
      if (c.type === 'checkbox') el.checked = !!cur[c.key];
      else el.value = cur[c.key];
      const numEl = $(id + '-num');
      if (numEl && document.activeElement !== numEl) numEl.value = cur[c.key];
    }
    updateConditionalControls(m);
  }

  /* ---------- verdict strip, readouts, issues, diagram ---------- */
  function renderVerdicts(list) {
    $('verdicts').innerHTML = list.map(v => {
      const cls = v.cls || 'info';
      const unitHtml = v.u ? `<span class="v-unit">${escHtml(v.u)}</span>` : '';
      return `<div class="verdict-cell ${cls}">` +
        `<span class="v-kicker">${mathHtml(v.k)}</span>` +
        `<div class="v-value"><span>${escHtml(v.v)}</span>${unitHtml}</div>` +
        `<span class="v-sub">${mathHtml(v.s || '')}</span>` +
      `</div>`;
    }).join('');
  }

  function renderReadouts(rows) {
    $('readouts').innerHTML = rows.map(([k, v]) => `<tr><th>${k}</th><td>${escHtml(v)}</td></tr>`).join('');
  }

  function renderIssues(items) {
    $('issues').innerHTML = items.map(([cls, title, body]) =>
      `<div class="issue-item ${cls}"><strong>${escHtml(title)}</strong> · ${body}</div>`
    ).join('');
  }

  function drawPlate() {
    if (activeGroup === 'about' || !lastCtx) return;
    const svg = $('fig');
    if (window.FestDiagrams && typeof window.FestDiagrams.render === 'function') {
      window.FestDiagrams.render(activeModule, svg, lastCtx);
    }
  }

  function evaluateAndRender() {
    const m = M.byId[activeModule];
    if (!m) return;
    if (!W.ready) {
      renderVerdicts([
        { k: 'WASM CORE', cls: 'info', v: 'LOADING', s: 'Initialising fest_wasm.wasm…' },
        { k: 'MODULE', cls: 'info', v: m.tag, s: m.title },
        { k: 'REFERENCE', cls: 'info', v: m.ref, s: 'Classical solid mechanics' },
        { k: 'STATUS', cls: 'info', v: 'WAIT', s: 'Stand by' }
      ]);
      renderReadouts([]);
      return;
    }

    const res = M.evaluate(m.id, state[m.id], W.call);
    Object.assign(state[m.id], res.inp);
    syncControlValues(m);
    syncPresetHighlight(m);

    const issues = [];
    if (res.note) issues.push(['note', 'Input clamped', res.note]);

    if (res.error) {
      issues.push(['error', 'No result', escHtml(res.error)]);
      renderVerdicts([
        { k: 'STATUS', cls: 'fail', v: 'NO RESULT', s: 'Inputs rejected by WASM core' },
        { k: 'MODULE', cls: 'info', v: m.tag, s: m.title },
        { k: 'REFERENCE', cls: 'info', v: m.ref, s: 'Adjust parameters to resume' },
        { k: 'ACTION', cls: 'warn', v: 'CHECK', s: res.error }
      ]);
      renderReadouts([['State', 'No result (see message below plate)']]);
    } else {
      renderVerdicts(res.view.verdicts);
      renderReadouts(res.view.rows);
      if (m.id === 'static' && res.out.static_assessment && res.out.static_assessment.reverse_yield_warning) {
        issues.push(['warn', 'Reverse yielding', 'Local peak stress exceeds twice the elastic range — check for alternating plasticity on unloading.']);
      }
      if (m.id === 'haigh' && !state.haigh.custom_enabled) {
        const entry = catalog.find(x => x.name === state.haigh.material_name);
        if (entry && entry.note) issues.push(['note', entry.name, escHtml(entry.note)]);
      }
    }

    renderIssues(issues);
    lastResult = res;
    lastCtx = { inputs: Object.assign({}, res.inp), out: res.out, error: res.error };
    drawPlate();
  }

  /* ---------- navigation ---------- */
  function selectModule(modId, skipHash) {
    const m = M.byId[modId];
    if (!m) return;
    activeGroup = m.group;
    activeModule = m.id;
    lastModuleByGroup[m.group] = m.id;

    syncTopTabs();
    renderModuleBar();

    $('module-heading').textContent = m.tag + ' · ' + m.heading;
    $('module-desc').innerHTML = m.desc;
    $('module-meta').innerHTML =
      `<span class="chip info">${escHtml(m.ref)}</span>` +
      m.ops.map(op => `<span class="chip">${escHtml(op)}</span>`).join('');
    $('fig-label').innerHTML = mathHtml(m.fig);
    $('fig-note').innerHTML = mathHtml(m.note);

    renderPresets(m);
    renderControls(m);
    if (!skipHash) updateHash(m.id);
    evaluateAndRender();
  }

  function selectGroup(groupId, skipHash) {
    if (groupId === 'about') {
      activeGroup = 'about';
      syncTopTabs();
      if (!skipHash) updateHash('about');
      return;
    }
    const target = lastModuleByGroup[groupId] || M.MODULES.find(m => m.group === groupId).id;
    selectModule(target, skipHash);
  }

  /* ---------- keyboard tablist support ---------- */
  function wireTablistKeys(container, selector, onSelect) {
    container.addEventListener('keydown', e => {
      const items = Array.from(container.querySelectorAll(selector));
      const idx = items.indexOf(document.activeElement);
      if (idx < 0) return;
      let next = idx;
      if (e.key === 'ArrowRight') next = (idx + 1) % items.length;
      else if (e.key === 'ArrowLeft') next = (idx - 1 + items.length) % items.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = items.length - 1;
      else return;
      e.preventDefault();
      items[next].focus();
      onSelect(items[next]);
    });
  }

  /* ---------- exports ---------- */
  function exportJson() {
    if (!lastResult) return;
    const m = M.byId[activeModule];
    const payload = {
      app: 'Strength of Materials Lab (FEST-WASM)',
      wasm_version: W.version,
      module: m.id,
      reference: m.ref,
      inputs: lastResult.inp,
      outputs: lastResult.out,
      error: lastResult.error
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'fest-wasm-' + m.id + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function applyHash() {
    const h = (window.location.hash || '').replace(/^#/, '').trim();
    if (h === 'about') selectGroup('about', true);
    else if (M.byId[h]) selectModule(h, true);
    else selectModule(activeModule, true);
  }

  /* ---------- boot ---------- */
  function bindEvents() {
    const mainTabs = $('main-tabs');
    mainTabs.querySelectorAll('.tab-btn').forEach(btn =>
      btn.addEventListener('click', () => selectGroup(btn.dataset.group))
    );
    wireTablistKeys(mainTabs, '.tab-btn', el => selectGroup(el.dataset.group));
    wireTablistKeys($('module-bar'), '.mod-btn', el => {
      selectModule(el.dataset.mod);
      const active = $('module-bar').querySelector('.mod-btn.active');
      if (active) active.focus();
    });

    $('btn-export-svg').addEventListener('click', () => {
      if (window.FestDiagrams && typeof window.FestDiagrams.exportPrintSvg === 'function') {
        window.FestDiagrams.exportPrintSvg($('fig'), 'fest-wasm-' + activeModule + '.svg');
      }
    });
    $('btn-json').addEventListener('click', exportJson);

    let resizeTimer = 0;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(drawPlate, 40);
    });
    window.addEventListener('hashchange', applyHash);
  }

  async function boot() {
    renderAboutTable();
    bindEvents();
    applyHash();

    const badge = $('wasm-status');
    try {
      const ver = await W.init('./fest_wasm.wasm');
      catalog = W.call('material_catalog', {});
      syncCustomFromCatalog(state.haigh.material_name);
      badge.textContent = 'WASM v' + ver + ' · READY';
      badge.className = 'chip ok';
      if (activeGroup !== 'about') {
        if (activeModule === 'haigh') renderControls(M.byId.haigh);
        evaluateAndRender();
      }
    } catch (err) {
      badge.textContent = 'WASM FAIL';
      badge.className = 'chip fail';
      const msg = err && err.message ? err.message : String(err);
      renderVerdicts([
        { k: 'WASM CORE', cls: 'fail', v: 'FAIL', s: 'Could not load fest_wasm.wasm' },
        { k: 'HINT', cls: 'warn', v: 'HTTP SERVER', s: 'Serve via HTTP, not file://' },
        { k: 'MODULE', cls: 'info', v: activeModule, s: 'Waiting for core' },
        { k: 'DETAIL', cls: 'info', v: 'ERROR', s: msg }
      ]);
      renderIssues([['error', 'WASM load failed', escHtml(msg)]]);
    }
  }

  boot();
})();
