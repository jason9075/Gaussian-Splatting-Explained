import * as THREE from 'three';
import { createDemo, createView, el, COLORS } from '../lib/shell.js';
import { rotationXYZ, covariance, projectGaussian, transpose3, apply3, ellipse2, makeRng, smooth } from '../lib/gmath.js';
import { t } from '../lib/i18n.js';

// Projection with the actual formula. Random samples from the 3D Gaussian fly along
// their own rays onto the image plane, and the splat predicted by Σ' = J W Σ Wᵀ Jᵀ is
// drawn on top, so the reader can check the approximation against the exact result.
const FOCAL = 1.7, PLANE_W = 2.6, PLANE_H = 1.9, SAMPLES = 1500, OUTLINE = 72, K = 2;
const CAM = { eye: [0, 0, 0], W: [1, 0, 0, 0, 1, 0, 0, 0, 1] }; // camera at the origin looking along +z

const line = (n, color, opts = {}) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const L = opts.segments ? THREE.LineSegments : THREE.LineLoop;
    const m = new L(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: opts.opacity ?? 1, depthTest: opts.depthTest ?? true }));
    m.frustumCulled = false;
    m.renderOrder = opts.order ?? 0;
    return m;
};

export function initProjectionDemo(containerId) {
    const demo = createDemo(containerId, { side: true, height: 440 });
    if (!demo) return;

    const view = createView(demo.stage, { fov: 31, position: [-5.2, 2.7, -3.0], target: [0.1, -0.1, 2.9] });
    // World here is right-handed Three.js space with depth along +z. Mirroring x keeps
    // "right" on the image to the right when seen from behind the camera.
    const world = new THREE.Group();
    world.scale.x = -1;
    view.scene.add(world);

    // Camera and image plane
    const halfW = PLANE_W / 2, halfH = PLANE_H / 2;
    const frustum = line(8, COLORS.muted, { segments: true, opacity: 0.45 });
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([x, y], i) => frustum.geometry.attributes.position.setXYZ(i * 2 + 1, x * halfW, y * halfH, FOCAL));
    world.add(frustum);
    const pinhole = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 12), new THREE.MeshBasicMaterial({ color: COLORS.text }));
    world.add(pinhole);

    const splatMaterial = new THREE.ShaderMaterial({
        transparent: true, side: THREE.DoubleSide, depthWrite: false,
        uniforms: { uMean: { value: new THREE.Vector2() }, uInv: { value: new THREE.Vector3() }, uOpacity: { value: 1 } },
        vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `
            varying vec2 vP; uniform vec2 uMean; uniform vec3 uInv; uniform float uOpacity;
            void main() {
                vec2 g = abs(fract(vP * 10.0 / ${PLANE_W.toFixed(1)} * 2.0 + vec2(0.0, 0.5)) - 0.5);
                vec2 fw = fwidth(vP * 20.0 / ${PLANE_W.toFixed(1)});
                float grid = max(1.0 - smoothstep(0.0, fw.x * 1.2, 0.5 - g.x), 1.0 - smoothstep(0.0, fw.y * 1.2, 0.5 - g.y));
                vec2 d = vP - uMean;
                float a = exp(-0.5 * (uInv.x * d.x * d.x + 2.0 * uInv.y * d.x * d.y + uInv.z * d.y * d.y)) * uOpacity;
                vec4 base = vec4(0.30, 0.36, 0.45, 0.45 + 0.35 * grid);
                gl_FragColor = vec4(mix(base.rgb, vec3(0.53, 0.75, 0.82), a), mix(base.a, 0.97, a));
            }`,
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(PLANE_W, PLANE_H), splatMaterial);
    plane.position.z = FOCAL;
    world.add(plane);

    // The 3D Gaussian
    const ellipsoid = new THREE.Mesh(
        new THREE.SphereGeometry(K, 40, 28),
        new THREE.MeshBasicMaterial({ color: COLORS.frost, transparent: true, opacity: 0.22, depthWrite: false }));
    ellipsoid.matrixAutoUpdate = false;
    const wire = new THREE.LineSegments(
        new THREE.WireframeGeometry(new THREE.SphereGeometry(K, 16, 10)),
        new THREE.LineBasicMaterial({ color: COLORS.frost, transparent: true, opacity: 0.22 }));
    wire.matrixAutoUpdate = false;
    world.add(ellipsoid, wire);

    // Samples
    const rng = makeRng(11);
    const unit = [];
    while (unit.length < SAMPLES) {
        const z = [rng.normal(), rng.normal(), rng.normal()];
        if (Math.hypot(...z) < 2.6) unit.push(z);
    }
    const dotGeometry = new THREE.BufferGeometry();
    dotGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SAMPLES * 3), 3));
    const dots = new THREE.Points(dotGeometry, new THREE.PointsMaterial({ color: COLORS.yellow, size: 2.4, sizeAttenuation: false, transparent: true, opacity: 0.85 }));
    dots.frustumCulled = false;
    dots.renderOrder = 2;
    world.add(dots);

    // Exact silhouette vs. the ellipse from Σ'
    const cone = line(24, COLORS.yellow, { segments: true, opacity: 0.35 });
    const exact = line(OUTLINE, COLORS.yellow, { depthTest: false, order: 3 });
    const approx = line(OUTLINE, COLORS.text, { depthTest: false, order: 4 });
    world.add(cone, exact, approx);

    const labels = {
        camera: view.label(t('camera', '相機'), [0, -0.28, 0]),
        plane: view.label(t('image plane', '影像平面'), [0, -halfH - 0.16, FOCAL]),
        gaussian: view.label(t('3D Gaussian', '3D 高斯'), [0, 0, 0]),
    };
    demo.legend([
        [COLORS.yellow, t('exact 2σ outline and samples', '精確的 2σ 輪廓與取樣點'), 'line'],
        [COLORS.text, t('2σ ellipse from Σ′', 'Σ′ 算出的 2σ 橢圓'), 'line'],
    ]);

    // Side: what the camera sees, plus the numbers
    const panel = el('div', 'demo-math');
    demo.side.append(panel);

    let flight = 0, flying = !demo.reducedMotion, spin = 0;
    const distance = demo.slider({ label: t('Distance z', '距離 z'), min: 2.9, max: 6, step: 0.05, value: 4.4, format: (v) => (+v).toFixed(1) });
    const offset = demo.slider({ label: t('Sideways offset x', '左右偏移 x'), min: -2.2, max: 2.2, step: 0.05, value: 0, format: (v) => (+v).toFixed(1) });
    const turn = demo.slider({ label: t('Rotation', '旋轉'), min: 0, max: 180, step: 1, value: 35, format: (v) => `${v}°` });
    const size = demo.slider({ label: t('Size', '大小'), min: 0.4, max: 1.5, step: 0.05, value: 0.8, format: (v) => `${(+v).toFixed(2)}×` });
    demo.choice({
        label: t('Samples', '取樣點'), value: flying ? 'fly' : 'land',
        options: [['stay', t('In 3D', '在 3D 空間')], ['fly', t('Animate', '播放動畫')], ['land', t('On the image', '在影像上')]],
        onChange: (m) => { flying = m === 'fly'; if (!flying) flight = m === 'land' ? 1 : 0; else spin = 0; },
    });
    if (!flying) flight = 1;
    const cell = (x) => `<span>${(Math.abs(x) < 0.0005 ? 0 : x).toFixed(3).replace('-', '−')}</span>`;

    return demo.run((dt) => {
        if (flying) {
            // hold in 3D, fly, hold on the plane, fly back
            spin = (spin + dt / 7) % 1;
            flight = spin < 0.15 ? 0 : spin < 0.45 ? smooth((spin - 0.15) / 0.3) : spin < 0.8 ? 1 : 1 - smooth((spin - 0.8) / 0.2);
        }

        const mean = [offset.value, 0.12, distance.value];
        const a = turn.value * Math.PI / 180;
        const R = rotationXYZ(0.35, a, 0.5 + a * 0.4);
        const s = [0.46, 0.2, 0.3].map((x) => x * size.value);
        const cov = covariance(R, s);
        const proj = projectGaussian(CAM, FOCAL, mean, cov);

        const RS = [R[0] * s[0], R[1] * s[1], R[2] * s[2], R[3] * s[0], R[4] * s[1], R[5] * s[2], R[6] * s[0], R[7] * s[1], R[8] * s[2]];
        ellipsoid.matrix.set(RS[0], RS[1], RS[2], mean[0], RS[3], RS[4], RS[5], mean[1], RS[6], RS[7], RS[8], mean[2], 0, 0, 0, 1);
        wire.matrix.copy(ellipsoid.matrix);
        ellipsoid.matrixWorldNeedsUpdate = wire.matrixWorldNeedsUpdate = true;

        // Samples slide along their own ray until z = focal length
        const dp = dotGeometry.attributes.position;
        unit.forEach((z, i) => {
            const d = apply3(RS, z);
            const p = [mean[0] + d[0], mean[1] + d[1], mean[2] + d[2]];
            const k = 1 + (FOCAL / Math.max(p[2], 0.3) - 1) * flight;
            dp.setXYZ(i, p[0] * k, p[1] * k, p[2] * k - 0.01 * flight);
        });
        dp.needsUpdate = true;

        // Exact silhouette: in the space where the Gaussian is a unit sphere, the
        // tangent points seen from the eye form a circle.
        const Rt = transpose3(R);
        const e = apply3(Rt, mean.map((x) => -x)).map((x, i) => x / s[i]);
        const L = Math.hypot(...e), n = e.map((x) => x / L);
        const h = K * K / L, rc = K * Math.sqrt(1 - K * K / (L * L));
        const h1 = Math.abs(n[1]) < 0.9 ? [n[2], 0, -n[0]] : [0, -n[2], n[1]];
        const l1 = Math.hypot(...h1), b1 = h1.map((x) => x / l1);
        const b2 = [n[1] * b1[2] - n[2] * b1[1], n[2] * b1[0] - n[0] * b1[2], n[0] * b1[1] - n[1] * b1[0]];
        const el2 = ellipse2(...proj.cov2);
        const xp = exact.geometry.attributes.position, ap = approx.geometry.attributes.position, cp = cone.geometry.attributes.position;
        let worst = 0;
        for (let i = 0; i < OUTLINE; i++) {
            const phi = i / OUTLINE * Math.PI * 2, c = Math.cos(phi), sn = Math.sin(phi);
            const q = apply3(RS, n.map((x, k) => x * h + rc * (c * b1[k] + sn * b2[k]))).map((x, k) => x + mean[k]);
            const u = FOCAL * q[0] / q[2], v = FOCAL * q[1] / q[2];
            xp.setXYZ(i, u, v, FOCAL - 0.012);
            if (i % 6 === 0) { cp.setXYZ(i / 3, 0, 0, 0); cp.setXYZ(i / 3 + 1, ...q); }
            // How far this true outline point is from the predicted ellipse, in relative radius
            const du = u - proj.u, dv = v - proj.v, ca = Math.cos(el2.angle), sa = Math.sin(el2.angle);
            const m = Math.hypot((ca * du + sa * dv) / el2.major, (-sa * du + ca * dv) / el2.minor) / K;
            worst = Math.max(worst, Math.abs(m - 1));
            const ea = K * el2.major * c, eb = K * el2.minor * sn;
            ap.setXYZ(i, proj.u + ca * ea - sa * eb, proj.v + sa * ea + ca * eb, FOCAL - 0.014);
        }
        xp.needsUpdate = ap.needsUpdate = cp.needsUpdate = true;

        const [A, B, C] = proj.cov2, det = A * C - B * B;
        splatMaterial.uniforms.uMean.value.set(proj.u, proj.v);
        splatMaterial.uniforms.uInv.value.set(C / det, -B / det, A / det);
        splatMaterial.uniforms.uOpacity.value = 0.25 + 0.7 * flight;
        dots.material.opacity = 0.85 - 0.5 * flight;
        labels.gaussian.pos.set(-mean[0], mean[1] + 1.05 * size.value + 0.1, mean[2]);

        const pct = worst * 100;
        panel.innerHTML = `
            <div><h5>Σ · ${t('3D shape', '3D 形狀')}</h5><span class="mat">${cov.map(cell).join('')}</span></div>
            <div><h5>J · ${t('perspective, linearised at μ', '在 μ 處線性化的透視')}</h5><span class="mat">${proj.J.map(cell).join('')}</span></div>
            <div class="on"><h5>Σ′ = J W Σ Wᵀ Jᵀ</h5><span class="mat two">${[A, B, B, C].map(cell).join('')}</span></div>
            <p>${t('Largest outline error', '輪廓最大誤差')} <b>${pct.toFixed(1)}%</b></p>`;
        demo.setCaption(pct < 10
            ? t('<strong>Every sample lands where its ray hits the image.</strong> Together they form a 2D blob, and Σ′ predicts its shape without tracing a single ray. Move the Gaussian close, make it large, and push it sideways to see the approximation strain.',
                '<strong>每個取樣點都沿著自己的射線落到影像上。</strong>它們合起來形成一塊 2D 斑點，而 Σ′ 不必追蹤任何射線就能算出它的形狀。試著把高斯拉近、放大、再往旁邊推，看看這個近似何時開始吃力。')
            : t('<strong>Here the approximation shows.</strong> J treats perspective as linear around the centre. For a large Gaussian that is close or off to the side, the true outline (yellow) no longer matches the ellipse (white). Trained scenes use small Gaussians, so the error is usually negligible.',
                '<strong>這裡看得出是近似了。</strong>J 把中心附近的透視當成線性。高斯太大、太近或太偏時，真正的輪廓（黃）就和橢圓（白）對不上。訓練好的場景用的是很小的高斯，所以誤差通常可以忽略。'));
        view.render();
    });
}
