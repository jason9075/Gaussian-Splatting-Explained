import * as THREE from 'three';
import { createDemo, createView, createCanvas, el, text, cssRgb, COLORS } from '../lib/shell.js';
import { fibonacciSphere } from '../lib/duck.js';
import { t } from '../lib/i18n.js';

// Real spherical harmonics up to degree 3, fitted to a glossy appearance.
// The lookup is by viewing direction only: one Gaussian shows one colour per view.
const BASIS = [
    () => 0.2820948,
    (x, y) => 0.4886025 * y, (x, y, z) => 0.4886025 * z, (x) => 0.4886025 * x,
    (x, y) => 1.0925484 * x * y, (x, y, z) => 1.0925484 * y * z, (x, y, z) => 0.3153916 * (3 * z * z - 1),
    (x, y, z) => 1.0925484 * x * z, (x, y) => 0.5462742 * (x * x - y * y),
    (x, y) => 0.5900436 * y * (3 * x * x - y * y), (x, y, z) => 2.8906114 * x * y * z,
    (x, y, z) => 0.4570458 * y * (5 * z * z - 1), (x, y, z) => 0.3731764 * z * (5 * z * z - 3),
    (x, y, z) => 0.4570458 * x * (5 * z * z - 1), (x, y, z) => 1.4453057 * z * (x * x - y * y),
    (x, y) => 0.5900436 * x * (x * x - 3 * y * y),
];
// Our scenes are Y-up; the usual SH convention is Z-up.
const evalBasis = (i, d) => BASIS[i](d[2], d[0], d[1]);

/** The appearance to imitate: a glossy red paint with a warm light, a sky and a cool side light. */
const LOBES = [
    { dir: [0.75, 0.35, 0.56], sharp: 9, color: [0.75, 0.68, 0.50] },
    { dir: [-0.80, 0.25, -0.55], sharp: 4, color: [0.02, 0.28, 0.62] },
    { dir: [0, 1, 0], sharp: 2, color: [0.10, 0.12, 0.16] },
];
const truth = (d) => [0.52, 0.13, 0.13].map((base, c) => base
    + LOBES.reduce((sum, l) => sum + l.color[c] * Math.exp(l.sharp * (d[0] * l.dir[0] + d[1] * l.dir[1] + d[2] * l.dir[2] - 1)), 0));

// Orthonormal basis, so each coefficient is just the average of f·Y over the sphere × 4π.
const DIRS = fibonacciSphere(4000);
const COEFF = BASIS.map((_, i) => {
    const sum = [0, 0, 0];
    for (const d of DIRS) { const y = evalBasis(i, d), f = truth(d); for (let c = 0; c < 3; c++) sum[c] += f[c] * y; }
    return sum.map((x) => x * 4 * Math.PI / DIRS.length);
});
const evalSH = (d, degree) => {
    const out = [0, 0, 0];
    for (let i = 0; i < (degree + 1) ** 2; i++) {
        const y = evalBasis(i, d);
        for (let c = 0; c < 3; c++) out[c] += COEFF[i][c] * y;
    }
    return out;
};
const direction = (azimuth, elevation) => [Math.cos(elevation) * Math.cos(azimuth), Math.sin(elevation), Math.cos(elevation) * Math.sin(azimuth)];

const CAPTIONS = [
    t('<strong>Degree 0: one constant colour.</strong> 3 numbers. The Gaussian looks the same from everywhere, like matte paint. Training starts here.',
        '<strong>0 階：單一固定顏色。</strong>3 個數字。從哪裡看都一樣，像消光漆。訓練就是從這裡開始。'),
    t('<strong>Degree 1: one side brighter than the other.</strong> 12 numbers. Enough for a gradual shift from warm to cool.',
        '<strong>1 階：一側比另一側亮。</strong>12 個數字，足以表現從暖色到冷色的緩慢變化。'),
    t('<strong>Degree 2: narrower lobes.</strong> 27 numbers. The warm highlight and the blue side start to separate.',
        '<strong>2 階：波瓣變窄。</strong>27 個數字。暖色高光和藍色側光開始分開。'),
    t('<strong>Degree 3: what 3DGS uses.</strong> 48 numbers. Broad highlights are close to the target, but the sharp one is still softer than it should be. SH cannot do mirrors.',
        '<strong>3 階：3DGS 的設定。</strong>48 個數字。大範圍的高光已經很接近目標，但尖銳的那個仍然偏糊。SH 做不出鏡面。'),
];

/** Small shaded balls showing each basis function: blue = positive, orange = negative. */
function drawBasisBall(size, i) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d'), img = ctx.createImageData(size, size);
    for (let py = 0; py < size; py++) {
        for (let px = 0; px < size; px++) {
            const x = (px + 0.5) / size * 2 - 1, y = 1 - (py + 0.5) / size * 2, r2 = x * x + y * y;
            if (r2 > 1) continue;
            const z = Math.sqrt(1 - r2);
            // Tilted view, so functions along the view axis stay readable
            const d = [0.8 * x + 0.6 * (0.9 * z - 0.44 * y), 0.9 * y + 0.44 * z, -0.6 * x + 0.8 * (0.9 * z - 0.44 * y)];
            const v = Math.max(-1, Math.min(1, evalBasis(i, d) * 1.2));
            const pole = v > 0 ? [136, 192, 208] : [208, 135, 112], k = Math.abs(v), o = (py * size + px) * 4;
            for (let ch = 0; ch < 3; ch++) img.data[o + ch] = (62 + (pole[ch] - 62) * k) * (0.72 + 0.28 * z);
            img.data[o + 3] = 255 * Math.min(1, (1 - Math.sqrt(r2)) * size / 2);
        }
    }
    ctx.putImageData(img, 0, 0);
    return c;
}

export function initSHDemo(containerId) {
    const demo = createDemo(containerId, { side: true, height: 440 });
    if (!demo) return;

    const view = createView(demo.stage, { fov: 38, position: [3.0, 2.7, 5.9], target: [0, 0, 0] });
    const { scene } = view;

    // The lookup table: one coloured dot per viewing direction
    const globeDirs = fibonacciSphere(1100);
    const globeGeometry = new THREE.BufferGeometry();
    globeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(globeDirs.flatMap((d) => d.map((x) => x * 1.5)), 3));
    const tint = new THREE.BufferAttribute(new Float32Array(globeDirs.length * 3), 3);
    globeGeometry.setAttribute('tint', tint);
    const globe = new THREE.Points(globeGeometry, new THREE.ShaderMaterial({
        uniforms: { uPx: { value: 4 } },
        vertexShader: `attribute vec3 tint; varying vec4 vC; uniform float uPx;
            void main() {
                vec4 p = modelViewMatrix * vec4(position, 1.0);
                float facing = dot(normalize(normalMatrix * position), normalize(-p.xyz));
                vC = vec4(tint, facing > 0.0 ? 0.8 : 0.45);
                gl_Position = projectionMatrix * p;
                gl_PointSize = uPx * (facing > 0.0 ? 1.0 : 0.7);
            }`,
        fragmentShader: 'varying vec4 vC; void main() { if (length(gl_PointCoord - 0.5) > 0.5) discard; gl_FragColor = vC; }',
        transparent: true, depthWrite: false,
    }));
    scene.add(globe);

    // The Gaussian itself: one flat colour, whatever the current view asks for
    const splatMaterial = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Vector3() } }, transparent: true, depthWrite: false,
        vertexShader: `varying vec2 vP; void main() { vP = position.xy; vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); gl_Position = projectionMatrix * (c + vec4(position.x * 1.7, position.y * 1.2, 0.0, 0.0)); }`,
        fragmentShader: 'varying vec2 vP; uniform vec3 uColor; void main() { gl_FragColor = vec4(uColor, exp(-0.5 * dot(vP, vP) * 9.0)); }',
    });
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), splatMaterial));

    // Observer: camera model, its line of sight, and the dot it reads on the globe
    const observer = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.3, 4).rotateX(-Math.PI / 2).rotateZ(Math.PI / 4), new THREE.MeshBasicMaterial({ color: COLORS.text }));
    const sight = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: COLORS.text, transparent: true, opacity: 0.7 }));
    sight.frustumCulled = false;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.13, 32), new THREE.MeshBasicMaterial({ color: COLORS.text, side: THREE.DoubleSide, depthTest: false, transparent: true }));
    const orbit = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: COLORS.line }));
    scene.add(observer, sight, ring, orbit);
    const label = view.label(t('viewer', '觀察者'), [0, 0, 0]);

    // Side panel: colour against azimuth, and the basis functions in use
    const box = el('div', 'demo-fill');
    demo.side.append(box);
    const canvas = createCanvas(box);
    const balls = BASIS.map((_, i) => drawBasisBall(64, i));

    let degree = 3, azimuth = 0.2, playing = !demo.reducedMotion;
    demo.choice({
        label: t('SH degree', 'SH 階數'), value: 3, options: [0, 1, 2, 3].map((d) => [d, String(d)]),
        onChange: (d) => { degree = d; paint(); },
    });
    const az = demo.slider({
        label: t('Walk around', '繞著走'), min: 0, max: 360, step: 1, value: 0, format: (v) => `${Math.round(v)}°`,
        onInput: (v) => { playing = false; motion.set('off'); azimuth = v * Math.PI / 180; },
    });
    const elevation = demo.slider({
        label: t('Viewing height', '觀看高度'), min: -60, max: 80, step: 1, value: 20, format: (v) => `${v}°`, onInput: () => paint(),
    });
    const motion = demo.choice({
        label: t('Orbit', '自動繞行'), value: playing ? 'on' : 'off', options: [['on', t('On', '開')], ['off', t('Off', '關')]],
        onChange: (v) => { playing = v === 'on'; },
    });

    // Recomputed only when the degree or elevation changes
    const N = 120;
    let strips = [];
    function paint() {
        globeDirs.forEach((d, i) => tint.array.set(evalSH(d, degree).map((x) => Math.max(0, Math.min(1, x))), i * 3));
        tint.needsUpdate = true;
        const e = elevation.value * Math.PI / 180;
        const dirs = Array.from({ length: N }, (_, i) => direction((i + 0.5) / N * Math.PI * 2, e));
        strips = [...[0, 1, 2, 3].map((k) => dirs.map((d) => cssRgb(evalSH(d, k)))), dirs.map((d) => cssRgb(truth(d)))];
        orbit.geometry.setFromPoints(dirs.map((d) => new THREE.Vector3(...d).multiplyScalar(2.35)));
        demo.setCaption(CAPTIONS[degree]);
    }
    paint();

    function drawSide() {
        const { ctx } = canvas, { w, h } = canvas.begin();
        const left = 14, right = w - 14, width = right - left, rowH = 20, gap = 21;
        text(ctx, t('Colour seen from each side', '從各方位看到的顏色'), left, 22, { size: 12, color: COLORS.text, weight: 600 });
        const names = [0, 1, 2, 3].map((k) => t(`Degree ${k}`, `${k} 階`)).concat(t('Target', '目標'));
        const numbers = ['3', '12', '27', '48', ''];
        strips.forEach((strip, k) => {
            const y = 48 + k * (rowH + gap);
            const on = k === degree || k === 4;
            text(ctx, names[k], left, y - 5, { size: 11, color: on ? COLORS.text : COLORS.muted, weight: k === degree ? 700 : 500 });
            if (numbers[k]) text(ctx, t(`${numbers[k]} numbers`, `${numbers[k]} 個數字`), right, y - 5, { size: 11, align: 'right' });
            ctx.globalAlpha = on ? 1 : 0.45;
            strip.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect(left + i / N * width, y, width / N + 0.6, rowH); });
            ctx.globalAlpha = 1;
        });
        const x = left + (azimuth / (Math.PI * 2)) * width, bottom = 48 + 5 * (rowH + gap) - gap;
        ctx.strokeStyle = COLORS.bg; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(x, 44); ctx.lineTo(x, bottom + 4); ctx.stroke();
        ctx.strokeStyle = COLORS.text; ctx.lineWidth = 2; ctx.stroke();

        const top = bottom + 34;
        text(ctx, t('Basis functions in use', '使用中的基底函數'), left, top, { size: 12, color: COLORS.text, weight: 600 });
        const r = Math.min(13, (h - top - 20) / 8.6);
        for (let l = 0, i = 0; l < 4; l++) {
            for (let m = -l; m <= l; m++, i++) {
                ctx.globalAlpha = l <= degree ? 1 : 0.16;
                ctx.drawImage(balls[i], w / 2 + m * (r * 2 + 6) - r, top + 10 + l * (r * 2 + 3), r * 2, r * 2);
            }
        }
        ctx.globalAlpha = 1;
    }

    return demo.run((dt) => {
        if (playing) {
            azimuth = (azimuth + dt * 0.55) % (Math.PI * 2);
            az.set(azimuth * 180 / Math.PI);
        }
        const d = direction(azimuth, elevation.value * Math.PI / 180), v = new THREE.Vector3(...d);
        splatMaterial.uniforms.uColor.value.set(...evalSH(d, degree).map((x) => Math.max(0, Math.min(1, x))));
        observer.position.copy(v).multiplyScalar(2.35);
        observer.lookAt(0, 0, 0);
        sight.geometry.setFromPoints([observer.position, new THREE.Vector3()]);
        ring.position.copy(v).multiplyScalar(1.5);
        ring.lookAt(view.camera.position);
        label.pos.copy(v).multiplyScalar(2.35).y += 0.34;
        globe.material.uniforms.uPx.value = 4.6 * view.renderer.getPixelRatio();
        drawSide();
        view.render();
    });
}
