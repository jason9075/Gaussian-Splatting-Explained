import * as THREE from 'three';
import { edgeTable, triTable } from 'three/addons/objects/MarchingCubes.js';
import { createDemo, createView, frustumLines, COLORS } from '../lib/shell.js';
import { renderObject, fibonacciSphere, albedo, BOUNDS } from '../lib/duck.js';
import { lookAt, makeRng, clamp, smooth, lerp } from '../lib/gmath.js';
import { t } from '../lib/i18n.js';

// The full depth → TSDF → Marching Cubes pipeline. Depth maps are ray-traced from the
// same duck with added noise, standing in for depth rendered from trained Gaussians.
const NUM_CAMERAS = 14, DEPTH_RES = 80, DEPTH_FOCAL = 105, DEPTH_NOISE = 0.012;
const EXTENT = BOUNDS * 0.97;

function captureDepth() {
    const rng = makeRng(9);
    return fibonacciSphere(NUM_CAMERAS).map((d) => {
        const cam = lookAt(d.map((x) => x * 4), [0, -0.05, 0]);
        const { depth } = renderObject(cam, DEPTH_RES, DEPTH_RES, DEPTH_FOCAL, null);
        for (let i = 0; i < depth.length; i++) if (depth[i] > 0) depth[i] += rng.normal() * DEPTH_NOISE;
        return { ...cam, depth };
    });
}

/** Fuse the first `count` depth maps at one point. Returns the TSDF in [-1, 1], or NaN if unobserved. */
function tsdfAt(cams, count, trunc, x, y, z) {
    let sum = 0, weight = 0;
    for (let i = 0; i < count; i++) {
        const { eye, W, depth } = cams[i];
        const dx = x - eye[0], dy = y - eye[1], dz = z - eye[2];
        const cz = W[6] * dx + W[7] * dy + W[8] * dz;
        const px = Math.floor(DEPTH_FOCAL * (W[0] * dx + W[1] * dy + W[2] * dz) / cz + DEPTH_RES / 2);
        const py = Math.floor(DEPTH_RES / 2 - DEPTH_FOCAL * (W[3] * dx + W[4] * dy + W[5] * dz) / cz);
        if (px < 0 || py < 0 || px >= DEPTH_RES || py >= DEPTH_RES) continue;
        const observed = depth[py * DEPTH_RES + px];
        const signed = observed > 0 ? observed - cz : Infinity; // background: free space
        if (signed < -trunc) continue; // hidden behind the surface, this view knows nothing
        sum += Math.min(1, signed / trunc);
        weight++;
    }
    return weight ? sum / weight : NaN;
}

// Corner offsets and edges in the order used by the lookup tables
const CORNERS = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

/** Marching Cubes over the volume, one z-layer at a time so it can be revealed in order. */
function marchingCubes(field, n) {
    const h = 2 * EXTENT / (n - 1), at = (i) => -EXTENT + i * h;
    const positions = [], colors = [], layers = [0], boxes = [];
    const value = new Array(8), verts = new Array(12), color = new THREE.Color();
    for (let k = 0; k < n - 1; k++) {
        const cubes = [];
        for (let j = 0; j < n - 1; j++) {
            for (let i = 0; i < n - 1; i++) {
                let index = 0, known = true;
                for (let c = 0; c < 8; c++) {
                    const [a, b, d] = CORNERS[c];
                    value[c] = field[((k + d) * n + j + b) * n + i + a];
                    if (Number.isNaN(value[c])) known = false;
                    if (value[c] < 0) index |= 1 << c;
                }
                if (!known || !edgeTable[index]) continue;
                cubes.push([i, j]);
                for (let e = 0; e < 12; e++) {
                    if (!(edgeTable[index] & (1 << e))) continue;
                    const [p, q] = EDGES[e], s = value[p] / (value[p] - value[q]);
                    verts[e] = [0, 1, 2].map((ax) => at([i, j, k][ax]) + lerp(CORNERS[p][ax], CORNERS[q][ax], s) * h);
                }
                for (let m = index * 16; triTable[m] !== -1; m += 3) {
                    const tri = [verts[triTable[m]], verts[triTable[m + 1]], verts[triTable[m + 2]]];
                    const mid = [0, 1, 2].map((ax) => (tri[0][ax] + tri[1][ax] + tri[2][ax]) / 3);
                    color.setRGB(...albedo(...mid), THREE.SRGBColorSpace);
                    for (const v of tri) { positions.push(...v); colors.push(color.r, color.g, color.b); }
                }
            }
        }
        layers.push(positions.length / 3);
        boxes.push(cubes);
    }
    return { positions, colors, layers, boxes, h };
}

export function initMeshExtractionDemo(containerId) {
    const demo = createDemo(containerId, { height: 480 });
    if (!demo) return;

    const view = createView(demo.stage, { fov: 36, position: [2.8, 2.0, 5.6], target: [0, -0.05, 0] });
    const { scene } = view;
    scene.add(new THREE.HemisphereLight('#ffffff', '#5b6475', 1.7));
    const sun = new THREE.DirectionalLight('#ffffff', 2.2);
    sun.position.set(2, 4, 3);
    scene.add(sun);
    scene.add(new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(EXTENT * 2, EXTENT * 2, EXTENT * 2)),
        new THREE.LineBasicMaterial({ color: COLORS.line, transparent: true, opacity: 0.7 })));

    const cams = captureDepth();
    const frusta = cams.map((c) => {
        const f = frustumLines(COLORS.blue, 0.34, 0.15, 0.15);
        f.position.set(...c.eye).multiplyScalar(0.56); // drawn closer than they are, to fit the view
        f.lookAt(0, -0.05, 0);
        scene.add(f);
        return f;
    });

    // Depth maps, back-projected to 3D
    const scan = [], scanEnd = [];
    cams.forEach(({ eye, W, depth }) => {
        for (let j = 0; j < DEPTH_RES; j += 2) {
            for (let i = 0; i < DEPTH_RES; i += 2) {
                const z = depth[j * DEPTH_RES + i];
                if (!z) continue;
                const u = (i + 0.5 - DEPTH_RES / 2) / DEPTH_FOCAL * z, v = (DEPTH_RES / 2 - j - 0.5) / DEPTH_FOCAL * z;
                scan.push(eye[0] + W[0] * u + W[3] * v + W[6] * z, eye[1] + W[1] * u + W[4] * v + W[7] * z, eye[2] + W[2] * u + W[5] * v + W[8] * z);
            }
        }
        scanEnd.push(scan.length / 3);
    });
    const scanGeometry = new THREE.BufferGeometry();
    scanGeometry.setAttribute('position', new THREE.Float32BufferAttribute(scan, 3));
    const scanPoints = new THREE.Points(scanGeometry, new THREE.PointsMaterial({ color: COLORS.frost, size: 1.8, sizeAttenuation: false, transparent: true }));
    scene.add(scanPoints);

    // The TSDF slice: nearest filtering, so each voxel is a visible square
    const slice = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true, opacity: 0.93, toneMapped: false }));
    scene.add(slice);

    const meshMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), meshMaterial);
    const wire = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#1f2430', transparent: true, opacity: 0.35 }));
    const cubes = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: COLORS.text, transparent: true, opacity: 0.3 }));
    [mesh, wire, cubes].forEach((m) => { m.frustumCulled = false; scene.add(m); });

    const legend = demo.legend([
        [COLORS.frost, t('outside (+)', '外部（+）'), 'square'],
        [COLORS.yellow, t('zero crossing', '零交界'), 'square'],
        [COLORS.red, t('inside (−)', '內部（−）'), 'square'],
        ['#363d4a', t('not observed', '沒有觀測到'), 'square'],
    ]);
    const readout = demo.readout();

    let n = 40, trunc, volume, mc, shownCubes = -1, sliceKey = '';
    function build() {
        const h = 2 * EXTENT / (n - 1);
        trunc = 3 * h;
        volume = new Float32Array(n ** 3);
        for (let k = 0, o = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++, o++) {
            volume[o] = tsdfAt(cams, NUM_CAMERAS, trunc, -EXTENT + i * h, -EXTENT + j * h, -EXTENT + k * h);
        }
        mc = marchingCubes(volume, n);
        mesh.geometry.dispose();
        mesh.geometry = new THREE.BufferGeometry();
        mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(mc.positions, 3));
        mesh.geometry.setAttribute('color', new THREE.Float32BufferAttribute(mc.colors, 3));
        const index = [];
        for (let i = 0; i < mc.positions.length / 3; i += 3) index.push(i, i + 1, i + 1, i + 2, i + 2, i);
        wire.geometry.dispose();
        wire.geometry = new THREE.BufferGeometry();
        wire.geometry.setAttribute('position', mesh.geometry.attributes.position);
        wire.geometry.setIndex(index);

        slice.material.map?.dispose();
        const texture = new THREE.DataTexture(new Uint8Array(n * n * 4), n, n);
        texture.colorSpace = THREE.SRGBColorSpace;
        slice.material.map = texture;
        slice.material.needsUpdate = true;
        slice.scale.setScalar(2 * EXTENT + h); // texel centres sit on the voxel grid
        shownCubes = -1;
        sliceKey = '';
    }

    const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const OUT = rgb(COLORS.frost), IN = rgb(COLORS.red), ZERO = rgb(COLORS.yellow), FAR = [62, 74, 90], UNKNOWN = [40, 45, 56];
    function paintSlice(z, count) {
        const key = `${z.toFixed(3)}|${count}`;
        if (key === sliceKey) return;
        sliceKey = key;
        const h = 2 * EXTENT / (n - 1), data = slice.material.map.image.data;
        const field = Float32Array.from({ length: n * n }, (_, k) => (
            count ? tsdfAt(cams, count, trunc, -EXTENT + (k % n) * h, -EXTENT + Math.floor(k / n) * h, z) : NaN));
        // On the zero line: the sign flips towards a neighbour, and this side is the closer one.
        const crosses = (v, i, j) => i >= 0 && j >= 0 && i < n && j < n && v * field[j * n + i] <= 0 && Math.abs(v) <= Math.abs(field[j * n + i]);
        for (let j = 0, o = 0; j < n; j++) for (let i = 0; i < n; i++, o += 4) {
            const v = field[j * n + i];
            let c = UNKNOWN;
            if (crosses(v, i - 1, j) || crosses(v, i + 1, j) || crosses(v, i, j - 1) || crosses(v, i, j + 1)) c = ZERO;
            else if (v >= 0.98) c = FAR;
            else if (v > 0) c = OUT.map((x, k) => lerp(x, FAR[k], v * 0.75));
            else if (v < 0) c = IN.map((x) => x * lerp(1, 0.6, -v));
            data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255;
        }
        slice.material.map.needsUpdate = true;
    }

    function showCubes(layer) {
        if (layer === shownCubes) return;
        shownCubes = layer;
        const pts = [], { h } = mc;
        for (const [i, j] of mc.boxes[layer] ?? []) {
            for (const [a, b] of EDGES) for (const c of [a, b]) {
                pts.push(-EXTENT + (i + CORNERS[c][0]) * h, -EXTENT + (j + CORNERS[c][1]) * h, -EXTENT + (layer + CORNERS[c][2]) * h);
            }
        }
        cubes.geometry.dispose();
        cubes.geometry = new THREE.BufferGeometry();
        cubes.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    }
    build();

    const tl = demo.timeline([
        {
            label: t('Depth maps', '深度圖'), duration: 5,
            caption: t(
                `<strong>Look at the scene from ${NUM_CAMERAS} virtual cameras.</strong> Each one records how far away the surface is at every pixel. Back in 3D, every depth map is a noisy, one-sided shell.`,
                `<strong>用 ${NUM_CAMERAS} 台虛擬相機看場景。</strong>每台記錄每個像素離表面有多遠。放回 3D 空間，每張深度圖都是一片帶雜訊、只有單側的殼。`),
        },
        {
            label: t('TSDF fusion', 'TSDF 融合'), duration: 7,
            caption: t(
                '<strong>Average the views into one distance field.</strong> This is a slice through the voxel grid. A single camera only knows about the side it sees; each new one fills in more, and averaging cancels the noise. Only a narrow band around the surface is kept: that is the “truncated” part.',
                '<strong>把所有視角平均成一個距離場。</strong>這是體素網格的一個切面。單一相機只知道它看得到的那一側，每多一台就補上更多，平均也會抵消雜訊。只保留表面附近的窄帶，這就是「截斷」的意思。'),
        },
        {
            label: t('Find zero', '找零交界'), duration: 6,
            caption: t(
                '<strong>The surface is where the sign flips.</strong> Move the slice through the volume and follow the yellow line between outside (+) and inside (−). It traces the outline of the duck.',
                '<strong>正負號改變的地方就是表面。</strong>讓切面掃過整個體積，看黃線如何夾在外部（+）與內部（−）之間，它描出的就是鴨子的輪廓。'),
        },
        {
            label: 'Marching Cubes', duration: 9,
            caption: t(
                '<strong>Visit every cube, emit triangles.</strong> Each cube has 8 corners, each inside or outside: 256 cases, looked up in a table. Only cubes that the surface passes through (outlined) produce triangles.',
                '<strong>走訪每個小方塊，產生三角形。</strong>每個方塊有 8 個角，各自在內或在外，共 256 種情況，查表就知道怎麼接。只有表面穿過的方塊（白框）才會產生三角形。'),
        },
        {
            label: t('Mesh', '網格'), duration: 6,
            caption: t(
                '<strong>A mesh any 3D tool can open.</strong> Lower the voxel resolution to see what it costs: thin parts such as the beak and tail are the first to suffer.',
                '<strong>任何 3D 軟體都能開的網格。</strong>把體素解析度調低看看代價：嘴巴、尾巴這些薄的部位最先壞掉。'),
        },
    ]);

    const position = demo.slider({
        label: t('Slice position', '切面位置'), min: -1, max: 1, step: 0.01, value: 0, format: (v) => (+v).toFixed(2),
        onInput: () => { if (tl.step !== 2) tl.goTo(2, false); tl.playing = false; manual = true; },
    });
    let manual = false;
    demo.choice({
        label: t('Voxels per side', '每邊體素數'), value: n, options: [12, 24, 40, 64].map((x) => [x, String(x)]),
        onChange: (x) => { n = x; build(); },
    });

    return demo.run((dt) => {
        tl.tick(dt);
        if (tl.playing) manual = false;
        const { step, p } = tl;

        // Cameras report one after another in the first two steps
        const reveal = step === 0 ? clamp(p * 1.15, 0, 1) * NUM_CAMERAS : NUM_CAMERAS;
        const fused = step === 1 ? Math.floor(clamp(p * 1.2, 0, 1) * NUM_CAMERAS) : step > 1 ? NUM_CAMERAS : 0;
        frusta.forEach((f, i) => {
            f.visible = step < 2 && i < reveal;
            const active = step === 0 ? i === Math.ceil(reveal) - 1 && p < 0.86 : i === fused - 1 && fused < NUM_CAMERAS;
            f.material.color.set(active ? COLORS.yellow : COLORS.blue);
        });
        scanPoints.visible = step < 2;
        scanPoints.material.opacity = step === 0 ? 0.9 : 0.9 * (1 - smooth(p * 4)) + 0.06;
        scanGeometry.setDrawRange(0, scanEnd[Math.floor(clamp(reveal, 0, NUM_CAMERAS)) - 1] ?? 0);

        // The slice position is in units of the half-extent
        let z = 0;
        if (step === 2) {
            if (!manual) position.set(p < 0.85 ? Math.sin(p / 0.85 * Math.PI * 2) * 0.8 : 0);
            z = position.value;
        } else if (step === 3) z = lerp(-1, 1, p);
        slice.visible = step >= 1 && step <= 3;
        slice.position.z = z * EXTENT;
        slice.material.opacity = step === 3 ? 0.35 : 0.93;
        if (slice.visible) paintSlice(z * EXTENT, fused);

        const layer = step === 3 ? clamp(Math.floor((z + 1) / 2 * (n - 1)), 0, n - 1) : step > 3 ? n - 1 : 0;
        const vertices = mc.layers[layer];
        mesh.visible = wire.visible = step >= 3;
        mesh.geometry.setDrawRange(0, vertices);
        wire.geometry.setDrawRange(0, vertices * 2);
        cubes.visible = step === 3 && layer < n - 1;
        if (cubes.visible) showCubes(layer);

        legend.hidden = step < 1 || step > 2;
        readout.set([
            t(`<b>${Math.floor(reveal)}</b> / ${NUM_CAMERAS} depth maps`, `<b>${Math.floor(reveal)}</b> / ${NUM_CAMERAS} 張深度圖`),
            t(`<b>${fused}</b> / ${NUM_CAMERAS} views fused`, `已融合 <b>${fused}</b> / ${NUM_CAMERAS} 個視角`),
            t(`<b>${n}³</b> voxels`, `<b>${n}³</b> 個體素`),
            t(`<b>${Math.round(vertices / 3).toLocaleString('en-US')}</b> triangles`, `<b>${Math.round(vertices / 3).toLocaleString('en-US')}</b> 個三角形`),
            t(`<b>${Math.round(vertices / 3).toLocaleString('en-US')}</b> triangles from ${n}³ voxels`, `${n}³ 個體素 → <b>${Math.round(vertices / 3).toLocaleString('en-US')}</b> 個三角形`),
        ][step]);
        view.controls.autoRotate = step === 4 && !demo.reducedMotion;
        view.render();
    });
}
