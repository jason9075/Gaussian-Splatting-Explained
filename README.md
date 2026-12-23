# 3D Gaussian Splatting Explained

![UI Preview](https://img.shields.io/badge/UI-Nord_Theme-88c0d0?style=flat-square)
![Tech Stack](https://img.shields.io/badge/Tech-Vanilla_JS_%7C_Three.js_%7C_KaTeX-4c566a?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-a3be8c?style=flat-square)

An interactive, visual, and highly accessible tutorial designed to explain the core concepts of **3D Gaussian Splatting (3DGS)** from the ground up. This project breaks down complex mathematical papers into intuitive, hands-on 3D demonstrations directly in your browser.

👉 **[Live Demo](https://jason9075.github.io/Gaussian-Splatting-Explained/)**

🌐 **Dual Language Support**: Available in both English and Traditional Chinese (繁體中文).

## ✨ Features

Every demo runs the actual algorithm in the browser instead of playing a canned animation. One subject, a rubber duck on a checkered pedestal, is followed through the whole pipeline:

1. **Points, ellipsoids, splats**: The same 14,000 Gaussians drawn three ways by a small real-time splat renderer.
2. **Initialization (SfM)**: Photos, feature detection, ray triangulation from noisy pixels, and the sparse cloud that results.
3. **The Anatomy of a Gaussian**: Build $\Sigma = RSS^TR^T$ step by step, then edit $\Sigma$ directly and see it stop being a valid ellipsoid.
4. **Spherical Harmonics (SH)**: Degrees 0 to 3 fitted to a glossy material, compared with the target from every side.
5. **Splat Projection**: Samples fly along their rays onto the image plane, next to the ellipse predicted by $\Sigma' = JW\Sigma W^TJ^T$.
6. **Tile-Based Rasterization**: Binning, per-tile depth sorting and blending, with the number of evaluations saved.
7. **Alpha Blending**: Drag Gaussians along the ray of one pixel and watch transmittance and colour change.
8. **Live Training**: Gradient descent with clone / split / prune on 2D Gaussians, with density control on or off.
9. **Mesh Extraction**: Depth maps, TSDF fusion, zero crossing and Marching Cubes.

## 🚀 Getting Started

This project is built with a **zero-dependency** front-end architecture. No bundlers (like Vite or Webpack) are required. Everything uses native ES Modules (`<script type="importmap">`).

### Using Node.js
If you have Node.js installed, simply run the built-in server:
```bash
node server.js
```

### Using Nix & Just
If you are using Nix, this project comes with a Flake and a Justfile for a reproducible environment.
```bash
nix develop
just dev
```

Navigate to `http://localhost:8080` in your browser.

## 🛠 Tech Stack

* **Structure**: Semantic HTML5
* **Styling**: Vanilla CSS featuring the premium [Nord Color Palette](https://www.nordtheme.com/)
* **3D Visualizations**: [Three.js](https://threejs.org/) (Loaded via CDN)
* **Math Rendering**: [KaTeX](https://katex.org/) (Loaded via CDN)
* **Server**: Custom native Node.js HTTP server for zero-overhead local development.

## 🤝 Contributing
Contributions, issues, and feature requests are welcome! Feel free to check the [issues page](https://github.com/jason9075/Gaussian-Splatting-Explained/issues).

## 📝 License
This project is [MIT](LICENSE) licensed.
