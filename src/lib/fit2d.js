// 2D Gaussian Splatting trained by gradient descent, on the CPU.
// Same recipe as 3DGS with one dimension removed: alpha-composited Gaussians,
// analytic gradients, Adam, and adaptive density control (clone / split / prune).
import { makeRng, clamp } from './gmath.js';

// Per-Gaussian parameters: x, y, log σ1, log σ2, θ, opacity logit, r, g, b
const P = 9;
const LEARNING_RATE = [0.22, 0.22, 0.03, 0.03, 0.03, 0.05, 0.015, 0.015, 0.015];
const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const logit = (p) => Math.log(p / (1 - p));

export const DENSIFY = { every: 100, from: 100, until: 1300, cloneBelow: 3.2, gradThreshold: 1.1e-5, pruneOpacity: 0.03, maxCount: 520 };

export class Fit2D {
    constructor({ target, width, height, background, seeds, densify = true, seed = 3 }) {
        Object.assign(this, { target, width, height, background, densify });
        this.rng = makeRng(seed);
        this.iter = 0;
        this.items = [];
        this.history = [];
        this.events = []; // { iter, clone, split, prune }
        this.flashes = []; // { type, x, y, s1, s2, theta, iter }
        this.image = new Float32Array(width * height * 3);
        this.T = new Float32Array(width * height);
        this.front = new Float32Array(width * height * 3);
        for (const [x, y] of seeds) {
            // As in 3DGS: isotropic, sized by the distance to the nearest neighbours.
            const d = seeds.map(([a, b]) => Math.hypot(a - x, b - y)).sort((a, b) => a - b).slice(1, 4);
            const s = Math.log(clamp((d[0] + d[1] + d[2]) / 3 * 0.6, 0.8, 7));
            const k = (clamp(y | 0, 0, height - 1) * width + clamp(x | 0, 0, width - 1)) * 3;
            this.add([x, y, s, s, 0, logit(0.35), target[k], target[k + 1], target[k + 2]]);
        }
        this.render();
        this.history.push(this.loss());
    }

    add(params) {
        this.items.push({
            p: Float64Array.from(params), g: new Float64Array(P), m: new Float64Array(P), v: new Float64Array(P),
            t: 0, gradSum: 0, gradCount: 0,
        });
    }

    /** Visit every pixel within 3σ of a Gaussian. */
    footprint(p, visit) {
        const s1 = Math.exp(p[2]), s2 = Math.exp(p[3]), c = Math.cos(p[4]), s = Math.sin(p[4]);
        const ex = 3 * Math.hypot(s1 * c, s2 * s), ey = 3 * Math.hypot(s1 * s, s2 * c);
        const x0 = Math.max(0, Math.floor(p[0] - ex)), x1 = Math.min(this.width - 1, Math.ceil(p[0] + ex));
        const y0 = Math.max(0, Math.floor(p[1] - ey)), y1 = Math.min(this.height - 1, Math.ceil(p[1] + ey));
        for (let y = y0; y <= y1; y++) {
            const dy = y + 0.5 - p[1];
            for (let x = x0; x <= x1; x++) {
                const dx = x + 0.5 - p[0];
                const u = (c * dx + s * dy) / s1, v = (-s * dx + c * dy) / s2;
                const r2 = u * u + v * v;
                if (r2 < 9) visit(y * this.width + x, u, v, Math.exp(-0.5 * r2));
            }
        }
    }

    /** Front-to-back compositing: C = Σ cᵢ αᵢ Tᵢ */
    render() {
        const { image, T } = this;
        image.fill(0);
        T.fill(1);
        for (const { p } of this.items) {
            const o = sigmoid(p[5]);
            this.footprint(p, (k, u, v, g) => {
                const w = Math.min(o * g, 0.99) * T[k];
                image[k * 3] += p[6] * w; image[k * 3 + 1] += p[7] * w; image[k * 3 + 2] += p[8] * w;
                T[k] -= w;
            });
        }
        for (let k = 0; k < T.length; k++) for (let c = 0; c < 3; c++) image[k * 3 + c] += T[k] * this.background[c];
    }

    /** Mean absolute error, slightly rounded at zero so its gradient is smooth. */
    loss() {
        let sum = 0;
        for (let i = 0; i < this.image.length; i++) {
            const e = this.image[i] - this.target[i];
            sum += Math.sqrt(e * e + 1e-4) - 1e-2;
        }
        return sum / this.image.length;
    }

    /** ∂L/∂parameters for every Gaussian. Call after render(). */
    backward() {
        const { image, target, front, T, width } = this, n = image.length;
        front.fill(0);
        T.fill(1);
        const dC = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            const e = image[i] - target[i];
            dC[i] = e / Math.sqrt(e * e + 1e-4) / n;
        }
        for (const item of this.items) {
            const { p, g: grad } = item;
            grad.fill(0);
            const o = sigmoid(p[5]), s1 = Math.exp(p[2]), s2 = Math.exp(p[3]), c = Math.cos(p[4]), s = Math.sin(p[4]);
            this.footprint(p, (k, u, v, g) => {
                const alpha = Math.min(o * g, 0.99), t = T[k], w = alpha * t, k3 = k * 3;
                let dAlpha = 0;
                for (let ch = 0; ch < 3; ch++) {
                    const col = p[6 + ch], d = dC[k3 + ch];
                    // Colour of everything behind this Gaussian, times its transmittance
                    const behind = (image[k3 + ch] - front[k3 + ch] - w * col) / (1 - alpha);
                    dAlpha += d * (t * col - behind);
                    grad[6 + ch] += d * w;
                    front[k3 + ch] += w * col;
                }
                T[k] = t - w;
                const a = dAlpha * alpha;
                grad[0] += a * (u * c / s1 - v * s / s2);
                grad[1] += a * (u * s / s1 + v * c / s2);
                grad[2] += a * u * u;
                grad[3] += a * v * v;
                grad[4] += a * u * v * (s1 / s2 - s2 / s1);
                grad[5] += a * (1 - o);
            });
        }
    }

    step() {
        this.render();
        this.backward();
        const decay = Math.pow(0.15, Math.min(1, this.iter / 2000));
        for (const item of this.items) {
            const { p, g, m, v } = item;
            item.gradSum += Math.hypot(g[0], g[1]);
            item.gradCount++;
            item.t++;
            for (let i = 0; i < P; i++) {
                m[i] = 0.9 * m[i] + 0.1 * g[i];
                v[i] = 0.99 * v[i] + 0.01 * g[i] * g[i];
                const mh = m[i] / (1 - Math.pow(0.9, item.t)), vh = v[i] / (1 - Math.pow(0.99, item.t));
                p[i] -= LEARNING_RATE[i] * (i < 2 ? decay : Math.sqrt(decay)) * mh / (Math.sqrt(vh) + 1e-12);
            }
            p[2] = clamp(p[2], -0.9, 3.4);
            p[3] = clamp(p[3], -0.9, 3.4);
            p[5] = clamp(p[5], -6, 5);
            for (let i = 6; i < 9; i++) p[i] = clamp(p[i], 0, 1);
        }
        this.iter++;
        this.history.push(this.loss());
        const D = DENSIFY;
        if (this.densify && this.iter >= D.from && this.iter <= D.until && this.iter % D.every === 0) this.controlDensity();
    }

    controlDensity() {
        const D = DENSIFY, event = { iter: this.iter, clone: 0, split: 0, prune: 0 };
        const flash = (type, p) => this.flashes.push({ type, x: p[0], y: p[1], s1: Math.exp(p[2]), s2: Math.exp(p[3]), theta: p[4], iter: this.iter });
        this.flashes = [];
        // Neediest first, so the cap on the count is spent where the error is.
        const byNeed = this.items.slice().sort((a, b) => b.gradSum / b.gradCount - a.gradSum / a.gradCount);
        const keep = new Set(this.items), added = [];
        for (const item of byNeed) {
            const { p } = item;
            if (sigmoid(p[5]) < D.pruneOpacity) {
                keep.delete(item);
                event.prune++;
                flash('prune', p);
                continue;
            }
            if (item.gradSum / item.gradCount < D.gradThreshold || keep.size + added.length >= D.maxCount) continue;
            const s1 = Math.exp(p[2]), s2 = Math.exp(p[3]);
            if (Math.max(s1, s2) < D.cloneBelow) {
                // Small but still pushed around: under-reconstruction. Copy it; the two then drift apart.
                const q = Float64Array.from(p);
                q[0] -= Math.sign(item.m[0]) * s1 * 0.5;
                q[1] -= Math.sign(item.m[1]) * s2 * 0.5;
                added.push(q);
                event.clone++;
                flash('clone', p);
            } else {
                // Too large: over-reconstruction. Replace it by two samples from itself, σ / 1.6.
                const c = Math.cos(p[4]), s = Math.sin(p[4]);
                for (let k = 0; k < 2; k++) {
                    const a = this.rng.normal() * s1, b = this.rng.normal() * s2;
                    const q = Float64Array.from(p);
                    q[0] += c * a - s * b;
                    q[1] += s * a + c * b;
                    q[2] -= Math.log(1.6);
                    q[3] -= Math.log(1.6);
                    added.push(q);
                }
                keep.delete(item);
                event.split++;
                flash('split', p);
            }
        }
        this.items = this.items.filter((x) => keep.has(x));
        this.items.forEach((x) => { x.gradSum = 0; x.gradCount = 0; });
        added.forEach((q) => this.add(q));
        this.events.push(event);
    }
}
