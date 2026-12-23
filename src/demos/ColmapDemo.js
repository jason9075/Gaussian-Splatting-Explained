import * as THREE from 'three';
import { createDemo, createView, createCanvas, frustumLines, text, el, COLORS } from '../lib/shell.js';
import { SplatMesh } from '../lib/SplatMesh.js';
import { buildDuckGaussians, sampleSurface, isFeature, trace, shade } from '../lib/duck.js';
import { lookAt, toCamera, makeRng, clamp, smooth } from '../lib/gmath.js';
import { t } from '../lib/i18n.js';

// Structure-from-Motion with real triangulation: features are detected in rendered
// photos with pixel noise, and each 3D point is the least-squares meeting point of
// the rays through its observations. (Camera poses are given; COLMAP solves for those too.)
const NUM_CAMERAS = 10, PHOTO_W = 256, PHOTO_H = 192, FOV = 50;
const FOCAL = PHOTO_H / 2 / Math.tan(FOV * Math.PI / 360);
const PIXEL_NOISE = 0.5;
const SLOW_POINTS = 4; // how many points are triangulated one by one before speeding up

function buildCameras() {
    return Array.from({ length: NUM_CAMERAS }, (_, i) => {
        const a = (i / NUM_CAMERAS) * Math.PI * 2 + 0.35;
        const eye = [Math.cos(a) * 3.3, 0.75 + 0.75 * (i % 2), Math.sin(a) * 3.3];
        return { ...lookAt(eye, [0, -0.15, 0]), index: i };
    });
}

/** Least squares: the point closest to all rays. */
function triangulate(rays) {
    const A = new THREE.Matrix3().set(0, 0, 0, 0, 0, 0, 0, 0, 0), b = new THREE.Vector3();
    const e = A.elements;
    for (const { o, d } of rays) {
        for (let r = 0; r < 3; r++) {
            for (let c = 0; c < 3; c++) {
                const m = (r === c ? 1 : 0) - d[r] * d[c];
                e[c * 3 + r] += m;
                b.setComponent(r, b.getComponent(r) + m * o[c]);
            }
        }
    }
    return b.applyMatrix3(A.invert()).toArray();
}

function reconstruct(cameras) {
    const rng = makeRng(21);
    const points = [];
    for (const f of sampleSurface(7000, 5).filter(isFeature)) {
        const seen = [];
        for (const cam of cameras) {
            const dir = cam.eye.map((x, i) => x - f.p[i]);
            const l = Math.hypot(...dir);
            if ((dir[0] * f.n[0] + dir[1] * f.n[1] + dir[2] * f.n[2]) / l < 0.25) continue;
            const start = f.p.map((x, i) => x + f.n[i] * 0.02);
            if (trace(start, dir.map((x) => x / l), l) >= 0) continue; // hidden from this camera
            const c = toCamera(cam, f.p);
            const u = FOCAL * c[0] / c[2] + rng.normal() * PIXEL_NOISE, v = FOCAL * c[1] / c[2] + rng.normal() * PIXEL_NOISE;
            if (Math.abs(u) > PHOTO_W / 2 || Math.abs(v) > PHOTO_H / 2) continue;
            const ray = [0, 1, 2].map((i) => cam.W[i] * u / FOCAL + cam.W[3 + i] * v / FOCAL + cam.W[6 + i]);
            const rl = Math.hypot(...ray);
            seen.push({ cam: cam.index, u, v, ray: { o: cam.eye, d: ray.map((x) => x / rl) } });
        }
        if (seen.length < 3) continue;
        points.push({ pos: triangulate(seen.map((s) => s.ray)), color: shade(...f.p, f.n), seen });
    }
    return points;
}

const photoMaterial = (texture) => new THREE.ShaderMaterial({
    uniforms: { map: { value: texture }, uOn: { value: 0 }, uFlash: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 vUv; uniform sampler2D map; uniform float uOn, uFlash; void main() { gl_FragColor = vec4(mix(texture2D(map, vUv).rgb, vec3(1.0), uFlash), uOn); }',
    transparent: true, side: THREE.DoubleSide,
});

export function initColmapDemo(containerId) {
    const demo = createDemo(containerId, { side: true, height: 460 });
    if (!demo) return;

    const view = createView(demo.stage, { fov: 40, position: [3.3, 3.7, 5.9], target: [0, 0.1, 0] });
    const { scene } = view;
    const duck = view.addSplats(new SplatMesh(buildDuckGaussians(14000)));
    const cameras = buildCameras();
    const points = reconstruct(cameras);

    // --- Take the photos: render the splats from every camera ---
    const photoCam = new THREE.PerspectiveCamera(FOV, PHOTO_W / PHOTO_H, 0.05, 50);
    const photoScene = new THREE.Scene();
    const takePhoto = ({ cam, target, image }) => {
        const opacity = duck.u.uOpacity.value;
        duck.u.uOpacity.value = 1;
        duck.visible = true;
        photoScene.add(duck);
        // Render targets store raw values, so give the background in raw sRGB as well.
        view.renderer.setClearColor(new THREE.Color().setRGB(0.24, 0.28, 0.35));
        photoCam.position.set(...cam.eye);
        photoCam.lookAt(0, -0.15, 0);
        duck.prepare(photoCam, PHOTO_W, PHOTO_H);
        view.renderer.setRenderTarget(target);
        view.renderer.clear();
        view.renderer.render(photoScene, photoCam);
        const pixels = new Uint8Array(PHOTO_W * PHOTO_H * 4);
        view.renderer.readRenderTargetPixels(target, 0, 0, PHOTO_W, PHOTO_H, pixels);
        const data = new ImageData(PHOTO_W, PHOTO_H);
        for (let y = 0; y < PHOTO_H; y++) data.data.set(pixels.subarray((PHOTO_H - 1 - y) * PHOTO_W * 4, (PHOTO_H - y) * PHOTO_W * 4), y * PHOTO_W * 4);
        image.getContext('2d').putImageData(data, 0, 0);
        view.renderer.setRenderTarget(null);
        view.renderer.setClearColor(COLORS.bg);
        duck.u.uOpacity.value = opacity;
        scene.add(duck);
    };
    const rigs = cameras.map((cam) => {
        const target = new THREE.WebGLRenderTarget(PHOTO_W, PHOTO_H);
        const image = document.createElement('canvas');
        image.width = PHOTO_W;
        image.height = PHOTO_H;
        const group = new THREE.Group();
        const depth = 0.62, hh = depth * PHOTO_H / 2 / FOCAL, hw = hh * PHOTO_W / PHOTO_H;
        const lines = frustumLines(COLORS.blue, depth, hw, hh);
        const photo = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, hh * 2), photoMaterial(target.texture));
        photo.position.z = depth;
        photo.rotation.y = Math.PI; // the plane's front faces back towards the camera
        group.add(lines, photo);
        group.position.set(...cam.eye);
        group.lookAt(0, -0.15, 0);
        scene.add(group);
        return { cam, target, group, lines, photo, image };
    });
    const waiting = rigs.slice(); // one photo per frame, so the page does not freeze

    // --- Triangulated points and their rays ---
    const cloudGeometry = new THREE.BufferGeometry();
    cloudGeometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap((p) => p.pos), 3));
    const cloud = new THREE.Points(cloudGeometry, new THREE.ShaderMaterial({
        uniforms: { uPx: { value: 6 } },
        vertexShader: 'attribute vec3 tint; varying vec3 vC; uniform float uPx; void main() { vC = tint; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = uPx; }',
        fragmentShader: 'varying vec3 vC; void main() { if (length(gl_PointCoord - 0.5) > 0.5) discard; gl_FragColor = vec4(vC, 1.0); }',
    }));
    cloudGeometry.setAttribute('tint', new THREE.Float32BufferAttribute(points.flatMap((p) => p.color.map((c) => Math.min(1, c * 1.25))), 3));
    cloud.frustumCulled = false;
    cloud.renderOrder = 3;
    scene.add(cloud);

    const rayPositions = new Float32Array(NUM_CAMERAS * 6);
    const rayGeometry = new THREE.BufferGeometry();
    rayGeometry.setAttribute('position', new THREE.BufferAttribute(rayPositions, 3));
    const rays = new THREE.LineSegments(rayGeometry, new THREE.LineBasicMaterial({ color: COLORS.yellow, transparent: true, depthTest: false }));
    rays.frustumCulled = false;
    rays.renderOrder = 4;
    scene.add(rays);
    const hit = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), new THREE.MeshBasicMaterial({ color: COLORS.yellow, depthTest: false, transparent: true }));
    hit.renderOrder = 5;
    scene.add(hit);

    // --- Seed Gaussians: isotropic, sized by the mean distance to 3 neighbours ---
    const seeds = {
        count: points.length, center: new Float32Array(points.flatMap((p) => p.pos)), cov: new Float32Array(points.length * 6),
        color: new Float32Array(points.flatMap((p) => p.color)), opacity: new Float32Array(points.length).fill(0.75),
    };
    points.forEach((p, i) => {
        const d = points.map((q) => Math.hypot(p.pos[0] - q.pos[0], p.pos[1] - q.pos[1], p.pos[2] - q.pos[2])).sort((a, b) => a - b);
        const s2 = ((d[1] + d[2] + d[3]) / 3) ** 2;
        seeds.cov.set([s2, 0, 0, s2, 0, s2], i * 6);
    });
    const seedSplats = view.addSplats(new SplatMesh(seeds));

    // --- Side panel: two of the photos with their features ---
    const picker = [0, 1].map((k) => {
        const box = el('div', 'demo-photo');
        demo.side.append(box);
        return { box, canvas: createCanvas(box), k };
    });
    const stat = el('div', 'demo-stat');
    demo.side.append(stat);

    // Showcase points: seen by many cameras, and one from the duck itself first.
    const showcase = points.map((p, i) => ({ i, score: p.seen.length + (p.pos[1] > -0.8 ? 6 : 0) }))
        .sort((a, b) => b.score - a.score).filter((_, i) => i % 3 === 0).slice(0, SLOW_POINTS).map((x) => x.i);
    const order = [...showcase, ...points.map((_, i) => i).filter((i) => !showcase.includes(i))];
    cloudGeometry.setIndex(order);

    const onBody = points.filter((p) => p.pos[1] > -0.84).length;
    const tl = demo.timeline([
        {
            label: t('Photograph', '拍照'), duration: 4,
            caption: t(
                `<strong>Take photos from all around.</strong> ${NUM_CAMERAS} cameras circle the object and each one records a flat image. Depth is lost; everything after this step is about getting it back.`,
                `<strong>繞著物體拍照。</strong>${NUM_CAMERAS} 台相機各拍下一張平面影像。深度資訊在這一步消失了，後面做的事都是要把它找回來。`),
        },
        {
            label: t('Detect', '找特徵'), duration: 4,
            caption: t(
                '<strong>Find distinctive spots.</strong> The detector fires on corners: the checkerboard, the eye, the beak. The smooth yellow body offers nothing that could be recognised again in another photo.',
                '<strong>找出認得出來的點。</strong>偵測器只對角點有反應，例如棋盤格、眼睛、嘴邊。光滑的黃色鴨身沒有任何地方能在另一張照片裡被認出來。'),
        },
        {
            label: t('Triangulate', '三角測量'), duration: 12,
            caption: t(
                '<strong>Match, then intersect.</strong> The same spot is found in several photos, and each photo gives a ray through that pixel. Where the rays meet is the 3D point. Pixel noise means they never meet exactly, so we take the closest point to all of them.',
                '<strong>配對，再求交點。</strong>在多張照片裡找到同一個點，每張照片都能從那個像素射出一條射線，射線交會處就是 3D 點。像素有雜訊，射線不會完美相交，所以取離所有射線最近的位置。'),
        },
        {
            label: t('Sparse cloud', '稀疏點雲'), duration: 5,
            caption: t(
                `<strong>What SfM actually gives you.</strong> Of ${points.length} points, only ${onBody} are on the duck; the rest are on the pedestal. The body is simply missing. This is what “sparse” means.`,
                `<strong>SfM 真正給你的東西。</strong>${points.length} 個點裡只有 ${onBody} 個在鴨子身上，其餘都在底座，鴨身幾乎整個不見。這就是「稀疏」的意思。`),
        },
        {
            label: t('Seed Gaussians', '種子高斯'), duration: 5,
            caption: t(
                '<strong>Every point becomes a round Gaussian.</strong> Its size is the average distance to its three nearest neighbours, so lonely points start out large. It is a rough guess, and training (section 5) does the rest.',
                '<strong>每個點變成一顆圓形高斯。</strong>大小取自它到最近三個鄰居的平均距離，所以越孤立的點一開始越大。這只是粗略的初始猜測，剩下的交給第 5 章的訓練。'),
        },
    ], { onStep: () => view.controls.autoRotate = false });

    function drawPhoto({ box, canvas, k }, camIndex, active, dots) {
        const { ctx } = canvas, { w, h } = canvas.begin();
        box.style.visibility = 'visible';
        const scale = Math.max(w / PHOTO_W, h / PHOTO_H);
        const ox = (w - PHOTO_W * scale) / 2, oy = (h - PHOTO_H * scale) / 2;
        const on = tl.step > 0 || tl.p * NUM_CAMERAS > camIndex + 0.5;
        if (on) ctx.drawImage(rigs[camIndex].image, ox, oy, PHOTO_W * scale, PHOTO_H * scale);
        const at = (o) => [ox + (o.u + PHOTO_W / 2) * scale, oy + (PHOTO_H / 2 - o.v) * scale];
        if (dots > 0) {
            ctx.fillStyle = COLORS.frost;
            points.forEach((p, i) => {
                if (i / points.length > dots) return;
                const o = p.seen.find((s) => s.cam === camIndex);
                if (!o) return;
                const [x, y] = at(o);
                ctx.globalAlpha = active ? 0.35 : 0.95;
                ctx.beginPath();
                ctx.arc(x, y, 1.8, 0, 7);
                ctx.fill();
            });
            ctx.globalAlpha = 1;
        }
        const obs = active?.seen.find((s) => s.cam === camIndex);
        if (obs) {
            const [x, y] = at(obs);
            ctx.strokeStyle = COLORS.yellow;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(x, y, 9, 0, 7);
            ctx.moveTo(x - 14, y); ctx.lineTo(x - 5, y);
            ctx.moveTo(x + 5, y); ctx.lineTo(x + 14, y);
            ctx.stroke();
        }
        ctx.fillStyle = 'rgba(36,41,51,0.8)';
        ctx.fillRect(0, 0, 74, 20);
        text(ctx, `${t('Photo', '照片')} ${camIndex + 1}`, 8, 14, { size: 11, color: COLORS.text });
    }

    return demo.run((dt) => {
        if (waiting.length) takePhoto(waiting.shift());
        tl.tick(dt);
        const { step, p } = tl;

        // Photos appear one by one, each with a flash
        rigs.forEach((rig, i) => {
            const k = step > 0 ? 1 : p * NUM_CAMERAS * 1.15 - i;
            rig.group.visible = k > 0;
            const fade = step >= 3 ? 1 - smooth(step > 3 ? 1 : p * 3) * 0.82 : 1;
            rig.photo.material.uniforms.uOn.value = clamp(k * 2, 0, 1) * fade;
            rig.photo.material.uniforms.uFlash.value = step > 0 ? 0 : clamp(1.4 - k, 0, 1);
            rig.lines.material.opacity = fade;
        });

        // Triangulation: a few points slowly, then the rest in a rush
        let done = 0, active = null, grow = 0;
        if (step === 2) {
            const slow = 0.72, k = p / slow * SLOW_POINTS;
            if (p < slow) {
                done = Math.floor(k);
                active = points[order[done]];
                grow = smooth((k - done) * 2.2);
                if (grow >= 1) done++;
            } else {
                done = SLOW_POINTS + Math.floor(((p - slow) / (1 - slow)) ** 2 * (points.length - SLOW_POINTS));
            }
        } else if (step > 2) done = points.length;
        cloudGeometry.setDrawRange(0, done);
        cloud.visible = done > 0 && step < 4;
        cloud.material.uniforms.uPx.value = (step === 3 ? 5 : 6) * view.renderer.getPixelRatio();

        rays.visible = !!active;
        hit.visible = !!active && grow >= 1;
        if (active) {
            rayPositions.fill(0);
            active.seen.forEach(({ ray: { o, d } }, i) => {
                const len = Math.hypot(o[0] - active.pos[0], o[1] - active.pos[1], o[2] - active.pos[2]) * grow;
                rayPositions.set([...o, o[0] + d[0] * len, o[1] + d[1] * len, o[2] + d[2] * len], i * 6);
            });
            rayGeometry.setDrawRange(0, active.seen.length * 2);
            rayGeometry.attributes.position.needsUpdate = true;
            hit.position.set(...active.pos);
        }

        const duckOpacity = step < 2 ? 1 : step === 2 ? 1 - 0.75 * smooth(p * 6) : 0.25 * (1 - smooth(step > 3 ? 1 : p * 3));
        duck.visible = duckOpacity > 0.01;
        duck.u.uOpacity.value = duckOpacity;
        seedSplats.visible = step === 4;
        seedSplats.u.uSize.value = 0.05 + 0.95 * smooth(p * 2);
        view.controls.autoRotate = step >= 3 && !demo.reducedMotion;

        // Side panel follows two cameras that both see the active point
        const [a, b] = active ? [active.seen[0].cam, active.seen[Math.min(2, active.seen.length - 1)].cam] : [0, 2];
        const dots = step === 0 ? 0 : step === 1 ? p * 1.3 : 1;
        drawPhoto(picker[0], a, active, dots);
        drawPhoto(picker[1], b, active, dots);
        stat.innerHTML = active
            ? t(`Seen in <b>${active.seen.length}</b> photos`, `在 <b>${active.seen.length}</b> 張照片中出現`)
            : step >= 2 ? t(`<b>${done}</b> points in 3D`, `<b>${done}</b> 個 3D 點`)
                : step === 1 ? t('Dots: detected features', '圓點：偵測到的特徵') : '&nbsp;';
        view.render();
    });
}
