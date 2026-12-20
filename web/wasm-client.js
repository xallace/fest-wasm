/* FEST-WASM client: loads fest_wasm.wasm (raw C ABI, JSON in / JSON out, no imports) and exposes
   call(op, payload). Works in the browser (window.FestWasm) and in Node (require) for the tests.
   MIME-safe: instantiateStreaming only when the server sends application/wasm, otherwise the
   ArrayBuffer path (the check.mjs test server sends .wasm as application/octet-stream). */
(function (root) {
  'use strict';

  function createClient(ex) {
    if (!ex || typeof ex.fest_dispatch !== 'function') throw new Error('fest_wasm exports missing');
    const enc = new TextEncoder(), dec = new TextDecoder();
    function put(bytes) {
      const ptr = ex.fest_alloc(bytes.length);
      new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
      return ptr;
    }
    function raw(op, payload) {
      const opB = enc.encode(op);
      const inB = enc.encode(typeof payload === 'string' ? payload : JSON.stringify(payload === undefined ? {} : payload));
      const opP = put(opB), inP = put(inB);
      let packed;
      try { packed = ex.fest_dispatch(opP, opB.length, inP, inB.length); }
      finally { ex.fest_dealloc(opP, opB.length); ex.fest_dealloc(inP, inB.length); }
      const outP = Number(packed >> 32n), outL = Number(packed & 0xffffffffn);
      const text = dec.decode(new Uint8Array(ex.memory.buffer, outP, outL));
      ex.fest_dealloc(outP, outL);
      return JSON.parse(text);
    }
    /** Returns the "ok" payload or throws Error(<core message>). */
    function call(op, payload) {
      const r = raw(op, payload);
      if (r && Object.prototype.hasOwnProperty.call(r, 'err')) {
        const e = new Error(String(r.err)); e.op = op; throw e;
      }
      return r.ok;
    }
    return { call, raw };
  }

  async function load(url) {
    const resp = await fetch(url, { cache: 'no-cache' });
    if (!resp.ok) throw new Error('fest_wasm.wasm: HTTP ' + resp.status);
    const ct = resp.headers.get('content-type') || '';
    const res = (WebAssembly.instantiateStreaming && ct.indexOf('application/wasm') !== -1)
      ? await WebAssembly.instantiateStreaming(resp, {})
      : await WebAssembly.instantiate(await resp.arrayBuffer(), {});
    return res.instance.exports;
  }

  const api = {
    ready: false,
    version: null,
    createClient,
    load,
    call() { throw new Error('WASM core not loaded yet'); },
    async init(url) {
      const ex = await load(url || './fest_wasm.wasm');
      const client = createClient(ex);
      api.call = client.call;
      api.version = client.call('version', {});
      api.ready = true;
      return api.version;
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FestWasm = api;
})(this);
