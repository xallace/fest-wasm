# Strength of Materials Lab (FEST-WASM)

Interactive solid mechanics and high-cycle fatigue workbench powered by a clean-room Rust engine compiled to a zero-import WebAssembly module (`fest_wasm.wasm`, ~258 KB).

**Live demo:** [https://xallace.github.io/fest-wasm/](https://xallace.github.io/fest-wasm/)

## Modules

| # | Module | Method / Primary Reference | WASM Operation |
|---|---|---|---|
| 01 | **Strain rosette** | Plane strain transformation & Mohr strain circle (Mohr 1882) | `strain_rosette` |
| 02 | **Mohr's circle** | 2D plane stress & rotated section traction (Mohr 1882) | `mohr_stress` |
| 03 | **Hooke's law** | Isotropic elasticity & rosette-to-3D stress (Hooke) | `hooke_rosette` |
| 04 | **Shaft loads** | Axial, bending & torsion profiles on solid/hollow shafts | `shaft_loads` |
| 05 | **Flow curve** | 3-point Ramberg–Osgood (1943) & Ludwik (1909) hardening fit | `flow_curve` |
| 06 | **Yield criteria** | Rankine (1858), Tresca (1864) & von Mises (1913) loci | `yield_criteria` |
| 07 | **Notch factors** | Analytical Neuber (1937/1958) hyperbolic $K_t(r/t)$ curves | `notch_kt_curve` |
| 08 | **Neuber plasticity** | Neuber (1961) & Dixon–Strannigan (1964) notch-root curves | `neuber_curve` |
| 09 | **Static proof** | Stress-category static assessment with configurable safety targets | `static_assessment` |
| 10 | **S–N curve** | Basquin (1910) log-log synthetic S–N curve & finite life | `sn_curve` |
| 11 | **Materials & Haigh** | Haigh (1917) mean-stress envelopes (Piecewise, Goodman, Gerber, Soderberg) + 10 nominal alloys & custom mode | `material_catalog`, `haigh_envelope` |

## Repository Structure

```text
├── Cargo.toml                         # Rust workspace (fest-core + fest-wasm)
├── .cargo/config.toml                 # wasm32 release symbol stripping
├── crates/
│   ├── fest-core/                     # 12 pure-Rust continuum mechanics modules
│   └── fest-wasm/                     # Zero-import C-ABI linear-memory JSON bridge
└── web/                               # Static web frontend (no JS build step)
    ├── index.html
    ├── style.css
    ├── model.js                       # Pure module definitions & payload builders
    ├── wasm-client.js                 # MIME-safe WASM loader & FFI client
    ├── diagrams.js                    # 11 bespoke SVG engineering plates + print export
    ├── app.js                         # Reactive UI controller
    ├── fest_wasm.wasm                 # Prebuilt release WebAssembly binary
    ├── design/xallace-ui.css          # Local copy of portfolio v2.0 UI tokens
    ├── fonts/                         # Self-hosted OFL 1.1 typefaces
    └── tests/verify.mjs               # Node.js end-to-end model & WASM checks
```

## Running Locally

Serve `web/` as the document root over HTTP (do not open `index.html` directly via `file://`):

```bash
python -m http.server 8080 --directory web
```

Then open `http://localhost:8080/`.

## Building the WebAssembly Engine

Requires Rust with the `wasm32-unknown-unknown` target:

```bash
rustup target add wasm32-unknown-unknown
cargo build -p fest-wasm --target wasm32-unknown-unknown --release
cp target/wasm32-unknown-unknown/release/fest_wasm.wasm web/fest_wasm.wasm
```

## Running Tests

```bash
cargo test
node crates/fest-wasm/scripts/verify_wasm.mjs web/fest_wasm.wasm
node web/tests/verify.mjs
```

## Disclaimer

This software is an **educational and exploratory tool**. Reference alloy properties are rounded nominal values for comparative illustration. It does not replace certified engineering design standards, material test certificates, or qualified structural analysis.

## License

MIT License — see [LICENSE](LICENSE). Self-hosted fonts under `web/fonts/` are licensed under the SIL Open Font License 1.1 (`web/fonts/OFL.txt`).
