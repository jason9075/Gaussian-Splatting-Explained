# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

An interactive, browser-based educational tutorial on **3D Gaussian Splatting (3DGS)** — a novel view synthesis technique. Features 10 interactive demos (Three.js and 2D canvas), KaTeX math rendering, and dual-language support (English + Traditional Chinese).

## Commands

```bash
# Enter dev environment (NixOS)
nix develop

# Install dependencies
just setup        # npm install

# Start dev server at http://localhost:8080
just dev          # npm run dev / node server.js
```

No build step — native ES modules served directly.

## Architecture

### No Bundler

Libraries (Three.js, KaTeX) are loaded via **importmap** in `index.html`/`index_zh.html`. Do not introduce a bundler or build pipeline.

### Module Structure

- `server.js` — Vanilla Node.js HTTP server (port 8080), static file serving with MIME types
- `src/main.js` — Entry point: dynamically imports demo modules, triggers KaTeX rendering
- `src/style.css` — Nord color palette theme, responsive layout
- `src/demos/*.js` — One self-contained ES module per demo
- `src/lib/shell.js` — Demo frame shared by all demos: stage, side panel, step timeline, caption, controls, Three.js view, 2D canvas
- `src/lib/duck.js` — The subject used everywhere (an SDF): ray-traced images, surface samples, Gaussians
- `src/lib/SplatMesh.js` — Real-time 3DGS renderer (CPU depth sort, projection in the vertex shader)
- `src/lib/fit2d.js` — 2D Gaussian training engine (analytic gradients, Adam, clone / split / prune)
- `src/lib/gmath.js`, `src/lib/i18n.js` — Gaussian math helpers; `t(en, zh)` for strings inside demos

### Dual-Language Pages

`index.html` (English) and `index_zh.html` (Traditional Chinese) are maintained in parallel. Changes to demo integration or structure must be reflected in both files.

### Demo Pattern

```js
export function initXxxDemo(containerId) {
  const demo = createDemo(containerId, { side: true, height: 440 });
  if (!demo) return;
  // build the scene, add demo.slider() / demo.choice() / demo.timeline()
  return demo.run((dt) => { /* update and draw */ }); // { start, stop }
}
```

The HTML only holds an empty `<div id="xxx-demo" class="demo"></div>`; `createDemo` builds the rest. Demos are registered in `demoInits` in `src/main.js`, created when they come near the viewport, and stopped when they leave it. `dt` is 0 until the stage is visible.

Demos compute what they show with the real formulas. When something is simplified or stands in for real data, say so in the `.demo-note` below the demo. Text inside demos goes through `t(en, zh)`.

## Content Guidelines

The `guildlines` file (note: intentional filename) documents the mathematical content scope — Gaussian kernels, covariance decomposition, projection, tile-based rasterization, alpha blending, adaptive density control, and mesh extraction (marching cubes).
