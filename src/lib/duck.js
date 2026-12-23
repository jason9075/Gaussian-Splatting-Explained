// The subject used by every demo: a rubber duck on a checkered pedestal,
// defined by a signed distance function. No DOM or Three.js dependency.
//
// The smooth yellow body has no texture, while the pedestal is full of corners.
// That contrast is what makes the SfM and densification demos meaningful.
import { makeRng, covariance, lookAt } from './gmath.js';

export const BOUNDS = 1.4; // the object fits in [-BOUNDS, BOUNDS]^3

const PEDESTAL_Y = -0.98, PEDESTAL_R = 1.12, PEDESTAL_H = 0.12;

function ellipsoid(x, y, z, rx, ry, rz) {
    const a = x / rx, b = y / ry, c = z / rz;
    const k0 = Math.sqrt(a * a + b * b + c * c);
    if (k0 < 1e-6) return -Math.min(rx, ry, rz);
    const d = a / rx, e = b / ry, f = c / rz;
    return k0 * (k0 - 1) / Math.sqrt(d * d + e * e + f * f);
}

function smin(a, b, k) {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
}

const bodySdf = (x, y, z) => {
    let d = ellipsoid(x + 0.05, y + 0.28, z, 0.92, 0.58, 0.68);
    // Tail, tilted upwards
    const tx = x + 0.86, ty = y - 0.06;
    d = smin(d, ellipsoid(tx * 0.83 - ty * 0.56, tx * 0.56 + ty * 0.83, z, 0.36, 0.17, 0.3), 0.22);
    return smin(d, Math.sqrt((x - 0.5) ** 2 + (y - 0.56) ** 2 + z * z) - 0.47, 0.2);
};
const wingSdf = (x, y, z) => ellipsoid(x + 0.16, y + 0.16, Math.abs(z) - 0.62, 0.46, 0.27, 0.15);
const beakSdf = (x, y, z) => ellipsoid(x - 1.0, y - 0.47, z, 0.27, 0.1, 0.23);
const pedestalSdf = (x, y, z) => {
    const r = Math.sqrt(x * x + z * z) - PEDESTAL_R + 0.03;
    const h = Math.abs(y - PEDESTAL_Y) - PEDESTAL_H + 0.03;
    return Math.min(Math.max(r, h), 0) + Math.hypot(Math.max(r, 0), Math.max(h, 0)) - 0.03;
};

export function sdf(x, y, z) {
    const duck = Math.min(smin(bodySdf(x, y, z), wingSdf(x, y, z), 0.06), beakSdf(x, y, z));
    return Math.min(duck, pedestalSdf(x, y, z));
}

export function normal(x, y, z) {
    const e = 0.004;
    const nx = sdf(x + e, y, z) - sdf(x - e, y, z);
    const ny = sdf(x, y + e, z) - sdf(x, y - e, z);
    const nz = sdf(x, y, z + e) - sdf(x, y, z - e);
    const l = Math.hypot(nx, ny, nz) || 1;
    return [nx / l, ny / l, nz / l];
}

export function albedo(x, y, z) {
    const body = bodySdf(x, y, z), wing = wingSdf(x, y, z), beak = beakSdf(x, y, z), pedestal = pedestalSdf(x, y, z);
    const m = Math.min(body, wing, beak, pedestal);
    if (m === pedestal) {
        const cell = Math.floor(x / 0.28 + 100) + Math.floor(z / 0.28 + 100) + (y < PEDESTAL_Y + 0.06 ? 1 : 0);
        return cell % 2 === 0 ? [0.90, 0.92, 0.95] : [0.30, 0.44, 0.62];
    }
    if (m === beak) return [0.93, 0.45, 0.20];
    // Eyes, painted on the head
    const eye = Math.hypot(x - 0.80, y - 0.70, Math.abs(z) - 0.33);
    if (eye < 0.045) return [0.97, 0.97, 0.97];
    if (eye < 0.115) return [0.12, 0.13, 0.17];
    return m === wing ? [0.94, 0.68, 0.17] : [0.98, 0.80, 0.27];
}

/** Albedo with a fixed light baked in, which is what a photo would record. */
export function shade(x, y, z, n) {
    const c = albedo(x, y, z);
    const sun = Math.max(0, n[0] * 0.42 + n[1] * 0.76 + n[2] * 0.5);
    const k = 0.44 + 0.14 * n[1] + 0.48 * sun;
    return [Math.min(1, c[0] * k), Math.min(1, c[1] * k), Math.min(1, c[2] * k)];
}

/** Sphere-trace a ray. Returns the distance along `d`, or -1 on a miss. */
export function trace(o, d, tMax = 9) {
    let s = 0;
    for (let i = 0; i < 90 && s < tMax; i++) {
        const h = sdf(o[0] + d[0] * s, o[1] + d[1] * s, o[2] + d[2] * s);
        if (h < 0.0015) return s;
        s += h * 0.9;
    }
    return -1;
}

/**
 * Ray-trace the object. `depth` is z-depth in camera space (0 = background).
 * Pass background = null to skip shading and only get depth.
 */
export function renderObject(cam, width, height, focal, background) {
    const depth = new Float32Array(width * height);
    const rgb = background ? new Float32Array(width * height * 3) : null;
    const W = cam.W;
    for (let j = 0; j < height; j++) {
        for (let i = 0; i < width; i++) {
            const u = (i + 0.5 - width / 2) / focal, v = -(j + 0.5 - height / 2) / focal;
            const l = Math.sqrt(u * u + v * v + 1);
            const d = [
                (W[0] * u + W[3] * v + W[6]) / l,
                (W[1] * u + W[4] * v + W[7]) / l,
                (W[2] * u + W[5] * v + W[8]) / l,
            ];
            const s = trace(cam.eye, d);
            const k = j * width + i;
            if (s > 0) depth[k] = s / l;
            if (!rgb) continue;
            let c = background;
            if (s > 0) {
                const p = [cam.eye[0] + d[0] * s, cam.eye[1] + d[1] * s, cam.eye[2] + d[2] * s];
                c = shade(...p, normal(...p));
            }
            rgb.set(c, k * 3);
        }
    }
    return { depth, rgb };
}

/**
 * Uniform samples on the surface: [{ p, n }]. With `spacing`, a sample is rejected when
 * another one is closer than that, which avoids both clumps and holes.
 */
export function sampleSurface(count, seed, spacing = 0) {
    const rng = makeRng(seed);
    const out = [];
    const shell = 0.05;
    const grid = new Map();
    let minDist = spacing, rejected = 0;
    const cell = (x) => Math.floor((x + 2) / spacing);
    const crowded = (p) => {
        const [i, j, k] = p.map(cell);
        for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (let c = k - 1; c <= k + 1; c++) {
            for (const q of grid.get((a * 4096 + b) * 4096 + c) ?? []) {
                if ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2 < minDist * minDist) return true;
            }
        }
        return false;
    };
    while (out.length < count) {
        let p = [(rng() * 2 - 1) * BOUNDS, (rng() * 2 - 1) * BOUNDS, (rng() * 2 - 1) * BOUNDS];
        if (Math.abs(sdf(...p)) > shell) continue;
        for (let k = 0; k < 4; k++) {
            const h = sdf(...p), n = normal(...p);
            p = [p[0] - n[0] * h, p[1] - n[1] * h, p[2] - n[2] * h];
        }
        if (Math.abs(sdf(...p)) > 0.004) continue;
        if (spacing) {
            if (crowded(p)) {
                // Nearly full: relax the spacing a little so the loop always ends
                if (++rejected > 60) { minDist *= 0.98; rejected = 0; }
                continue;
            }
            rejected = 0;
            const [i, j, k] = p.map(cell), key = (i * 4096 + j) * 4096 + k;
            if (!grid.has(key)) grid.set(key, []);
            grid.get(key).push(p);
        }
        out.push({ p, n: normal(...p) });
    }
    return out;
}

/** True where a feature detector would fire: a colour edge or a sharp crease nearby. */
export function isFeature({ p, n }) {
    const helper = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const a = [n[1] * helper[2] - n[2] * helper[1], n[2] * helper[0] - n[0] * helper[2], n[0] * helper[1] - n[1] * helper[0]];
    const l = Math.hypot(...a);
    const b = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
    const base = albedo(...p);
    let axes = 0;
    // A corner changes along both tangent directions; an edge changes along only one.
    for (const dir of [a, b]) {
        let change = 0;
        for (const s of [-0.045, 0.045]) {
            const q = p.map((x, i) => x + dir[i] / l * s);
            const c = albedo(...q);
            change = Math.max(change, Math.abs(c[0] - base[0]) + Math.abs(c[1] - base[1]) + Math.abs(c[2] - base[2]));
        }
        if (change > 0.35) axes++;
    }
    return axes === 2;
}

/**
 * A 3DGS scene of the duck: flat Gaussians lying on the surface.
 * It is generated from the SDF, standing in for a trained model.
 * Order is random, so any prefix is a coarser version of the whole.
 * Results are cached and shared between demos: treat them as read-only.
 */
const cache = new Map();
export function buildDuckGaussians(count, seed = 7) {
    const key = `${count}/${seed}`;
    if (!cache.has(key)) cache.set(key, generateGaussians(count, seed));
    return cache.get(key);
}

function generateGaussians(count, seed) {
    const rng = makeRng(seed + 1);
    const samples = sampleSurface(count, seed, 2.9 / Math.sqrt(count));
    const sigma = 2.7 / Math.sqrt(count);
    const g = {
        count,
        center: new Float32Array(count * 3),
        cov: new Float32Array(count * 6),
        color: new Float32Array(count * 3),
        opacity: new Float32Array(count),
    };
    samples.forEach(({ p, n }, i) => {
        const helper = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        let a = [n[1] * helper[2] - n[2] * helper[1], n[2] * helper[0] - n[0] * helper[2], n[0] * helper[1] - n[1] * helper[0]];
        const l = Math.hypot(...a);
        a = a.map((x) => x / l);
        const b = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
        const phi = rng() * Math.PI, c = Math.cos(phi), s = Math.sin(phi);
        const u = a.map((x, k) => c * x + s * b[k]);
        const v = a.map((x, k) => -s * x + c * b[k]);
        const stretch = 0.75 + rng() * 0.6;
        const R = [u[0], v[0], n[0], u[1], v[1], n[1], u[2], v[2], n[2]];
        const S = covariance(R, [sigma * stretch, sigma / stretch, sigma * 0.22]);
        g.center.set(p, i * 3);
        g.cov.set([S[0], S[1], S[2], S[4], S[5], S[8]], i * 6);
        g.color.set(shade(...p, n), i * 3);
        g.opacity[i] = 0.96;
    });
    return g;
}

/** Directions spread evenly over a sphere. */
export function fibonacciSphere(count) {
    return Array.from({ length: count }, (_, i) => {
        const y = 1 - 2 * (i + 0.5) / count;
        const r = Math.sqrt(1 - y * y), phi = i * Math.PI * (3 - Math.sqrt(5));
        return [Math.cos(phi) * r, y, Math.sin(phi) * r];
    });
}

/** The viewpoint shared by the 2D demos (tiles and training). */
export const HERO_CAMERA = lookAt([2.6, 1.5, 3.6], [0.03, -0.08, 0]);
