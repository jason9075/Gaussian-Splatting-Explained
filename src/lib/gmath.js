// Small linear-algebra helpers for Gaussians. No DOM or Three.js dependency.
// 3x3 matrices are row-major arrays of 9 numbers.

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (x) => { const k = clamp(x, 0, 1); return k * k * (3 - 2 * k); };

/** Seeded PRNG, so every visitor sees the same scene. */
export function makeRng(seed) {
    let a = seed >>> 0;
    const next = () => {
        a = (a + 0x6d2b79f5) | 0;
        let x = Math.imul(a ^ (a >>> 15), 1 | a);
        x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
    next.normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
    return next;
}

export function mul3(A, B) {
    const out = new Array(9);
    for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
            out[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
        }
    }
    return out;
}

export const transpose3 = (A) => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];

export const apply3 = (A, v) => [
    A[0] * v[0] + A[1] * v[1] + A[2] * v[2],
    A[3] * v[0] + A[4] * v[1] + A[5] * v[2],
    A[6] * v[0] + A[7] * v[1] + A[8] * v[2],
];

/** R = Rz · Ry · Rx */
export function rotationXYZ(x, y, z) {
    const [cx, sx, cy, sy, cz, sz] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)];
    return mul3([cz, -sz, 0, sz, cz, 0, 0, 0, 1], mul3([cy, 0, sy, 0, 1, 0, -sy, 0, cy], [1, 0, 0, 0, cx, -sx, 0, sx, cx]));
}

/** Σ = R S Sᵀ Rᵀ */
export function covariance(R, s) {
    const RS = [
        R[0] * s[0], R[1] * s[1], R[2] * s[2],
        R[3] * s[0], R[4] * s[1], R[5] * s[2],
        R[6] * s[0], R[7] * s[1], R[8] * s[2],
    ];
    return mul3(RS, transpose3(RS));
}

/** Eigen-decomposition of a symmetric 3x3 (Jacobi). Columns of `vectors` are eigenvectors. */
export function eigenSym3(M) {
    let A = M.slice();
    let V = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    for (let sweep = 0; sweep < 12; sweep++) {
        for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
            const apq = A[p * 3 + q];
            if (Math.abs(apq) < 1e-12) continue;
            const theta = 0.5 * Math.atan2(2 * apq, A[q * 3 + q] - A[p * 3 + p]);
            const c = Math.cos(theta), s = Math.sin(theta);
            const J = [1, 0, 0, 0, 1, 0, 0, 0, 1];
            J[p * 3 + p] = c; J[q * 3 + q] = c; J[p * 3 + q] = s; J[q * 3 + p] = -s;
            A = mul3(transpose3(J), mul3(A, J));
            V = mul3(V, J);
        }
    }
    return { values: [A[0], A[4], A[8]], vectors: V };
}

/** Eigen-decomposition of [[a, b], [b, c]]: major/minor std-devs and major-axis angle. */
export function ellipse2(a, b, c) {
    const mid = (a + c) / 2;
    const rad = Math.hypot((a - c) / 2, b);
    return {
        major: Math.sqrt(Math.max(mid + rad, 1e-12)),
        minor: Math.sqrt(Math.max(mid - rad, 1e-12)),
        angle: 0.5 * Math.atan2(2 * b, a - c),
    };
}

/**
 * Pinhole camera. Camera space is x right, y up, z = depth (positive in front),
 * so (u, v) = focal * (x, y) / z.
 */
export function lookAt(eye, target) {
    const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const f = norm(target.map((x, i) => x - eye[i]));
    const up = Math.abs(f[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0];
    const r = norm(cross(f, up));
    const u = cross(r, f);
    return { eye, W: [...r, ...u, ...f] };
}

export const toCamera = (cam, p) => apply3(cam.W, [p[0] - cam.eye[0], p[1] - cam.eye[1], p[2] - cam.eye[2]]);

/** The 3DGS projection: Σ' = J W Σ Wᵀ Jᵀ. Returns the 2D mean, J, and Σ' = [a, b, c]. */
export function projectGaussian(cam, focal, mean, cov) {
    const [x, y, z] = toCamera(cam, mean);
    const V = mul3(cam.W, mul3(cov, transpose3(cam.W)));
    const J = [focal / z, 0, -focal * x / (z * z), 0, focal / z, -focal * y / (z * z)];
    const quad = (i, j) => {
        let sum = 0;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) sum += J[i * 3 + r] * V[r * 3 + c] * J[j * 3 + c];
        return sum;
    };
    return { u: focal * x / z, v: focal * y / z, depth: z, J, cov2: [quad(0, 0), quad(0, 1), quad(1, 1)] };
}
