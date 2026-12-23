import * as THREE from 'three';
import { createDemo, createView, el, COLORS } from '../lib/shell.js';
import { SplatMesh } from '../lib/SplatMesh.js';
import { rotationXYZ, covariance, eigenSym3, lerp, smooth } from '../lib/gmath.js';
import { t } from '../lib/i18n.js';

// Σ = R S Sᵀ Rᵀ with the live matrix, and what goes wrong if Σ is edited directly.
const U_SEG = 48, V_SEG = 24, V_MAX = 1.35;

/** Unit grid over (u, v), shaped by setSurface(). */
function surfaceGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((U_SEG + 1) * (V_SEG + 1) * 3), 3));
    const lines = [];
    const at = (i, j) => j * (U_SEG + 1) + i;
    for (let j = 0; j <= V_SEG; j++) for (let i = 0; i < U_SEG; i++) if (j % 3 === 0) lines.push(at(i, j), at(i + 1, j));
    for (let i = 0; i < U_SEG; i++) for (let j = 0; j < V_SEG; j++) if (i % 4 === 0) lines.push(at(i, j), at(i, j + 1));
    g.setIndex(lines);
    return g;
}

/**
 * The level set xᵀ Σ⁻¹ x = k². With all eigenvalues positive it is an ellipsoid.
 * With one negative it is a hyperboloid, which never closes.
 */
function setSurface(geometry, { values, vectors: V }, k) {
    const pos = geometry.attributes.position;
    const neg = values.findIndex((v) => v <= 0);
    const axis = neg < 0 ? 1 : neg, a = (axis + 1) % 3, b = (axis + 2) % 3;
    const r = values.map((v) => k * Math.sqrt(Math.abs(v)));
    const q = [0, 0, 0];
    for (let j = 0, n = 0; j <= V_SEG; j++) {
        const v = (j / V_SEG - 0.5) * 2;
        const [ring, along] = neg < 0
            ? [Math.cos(v * Math.PI / 2), Math.sin(v * Math.PI / 2)]
            : [Math.cosh(v * V_MAX * 1.6), Math.sinh(v * V_MAX * 1.6)];
        for (let i = 0; i <= U_SEG; i++, n++) {
            const u = i / U_SEG * Math.PI * 2;
            q[axis] = r[axis] * along; q[a] = r[a] * ring * Math.cos(u); q[b] = r[b] * ring * Math.sin(u);
            pos.setXYZ(n,
                V[0] * q[0] + V[1] * q[1] + V[2] * q[2],
                V[3] * q[0] + V[4] * q[1] + V[5] * q[2],
                V[6] * q[0] + V[7] * q[1] + V[8] * q[2]);
        }
    }
    pos.needsUpdate = true;
}

const fmt = (x) => (Math.abs(x) < 0.005 ? 0 : x).toFixed(2).replace('-', '−');
const matrix = (M, cls = '', hot = []) => `<span class="mat ${cls}">${M.map((x, i) => `<span${hot.includes(i) ? ' class="hot"' : ''}>${fmt(x)}</span>`).join('')}</span>`;

export function initGaussianKernelDemo(containerId) {
    const demo = createDemo(containerId, { side: true, height: 440 });
    if (!demo) return;

    const view = createView(demo.stage, { fov: 40, position: [3.2, 2.6, 6.2] });
    const { scene } = view;
    const grid = new THREE.GridHelper(8, 8, COLORS.line, '#38404f');
    grid.position.y = -2;
    scene.add(grid);

    const splat = view.addSplats(new SplatMesh({
        count: 1, center: new Float32Array(3), cov: new Float32Array(6), color: new Float32Array([0.53, 0.75, 0.82]), opacity: new Float32Array([0.95]),
    }));
    const shells = [1, 2].map((k) => {
        const mesh = new THREE.LineSegments(surfaceGeometry(), new THREE.LineBasicMaterial({ color: COLORS.text, transparent: true, opacity: k === 1 ? 0.5 : 0.16 }));
        mesh.frustumCulled = false;
        scene.add(mesh);
        return { mesh, k };
    });
    const axisColors = [COLORS.red, COLORS.green, COLORS.blue];
    const arrows = axisColors.map((c) => {
        const arrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, c, 0.16, 0.09);
        arrow.line.material.depthTest = arrow.cone.material.depthTest = false;
        arrow.line.material.transparent = arrow.cone.material.transparent = true; // drawn after the splat
        arrow.line.renderOrder = arrow.cone.renderOrder = 3;
        scene.add(arrow);
        return arrow;
    });
    const axisLabels = [0, 1, 2].map((i) => view.label(`s<sub>${i + 1}</sub>`, [0, 0, 0]));

    const panel = el('div', 'demo-math');
    demo.side.append(panel);

    let mode = 'factored', build = demo.reducedMotion ? 3 : 0;
    const modePicker = demo.choice({
        label: t('Edit', '調整'), value: mode,
        options: [['factored', t('S and R', 'S 與 R')], ['direct', t('Σ directly', '直接改 Σ')]],
        onChange: (m) => { mode = m; build = 3; sync(); },
    });
    const skip = () => { build = 3; };
    const sigma = (v) => (+v).toFixed(1);
    const degrees = (v) => `${v}°`;
    const s = [1.4, 0.7, 0.4].map((value, i) => demo.slider({
        label: t(`Scale s<sub>${i + 1}</sub>`, `縮放 s<sub>${i + 1}</sub>`), min: 0.1, max: 1.8, step: 0.1, value, format: sigma, onInput: skip,
    }));
    const yaw = demo.slider({ label: t('Rotate (vertical axis)', '旋轉（垂直軸）'), min: -180, max: 180, step: 1, value: 35, format: degrees, onInput: skip });
    const roll = demo.slider({ label: t('Rotate (view axis)', '旋轉（前後軸）'), min: -180, max: 180, step: 1, value: 30, format: degrees, onInput: skip });
    const off = demo.slider({ label: t('Off-diagonal Σ<sub>xy</sub>', '非對角項 Σ<sub>xy</sub>'), min: -1.6, max: 1.6, step: 0.02, value: 0.5, format: (v) => (+v).toFixed(2) });
    const replay = demo.button(t('Build it step by step', '逐步組裝'), () => { build = 0; });

    function sync() {
        const factored = mode === 'factored';
        [...s, yaw, roll].forEach((x) => x.show(factored));
        replay.hidden = !factored;
        off.show(!factored);
        modePicker.set(mode);
    }
    sync();

    return demo.run((dt) => {
        let cov;
        if (mode === 'factored') {
            build = Math.min(3, build + dt * 0.55);
            // 0–1: unit sphere, 1–2: apply S, 2–3: apply R
            const kS = smooth(build - 0.6), kR = smooth(build - 1.8);
            const S = s.map((x) => lerp(1, x.value, build >= 3 ? 1 : kS));
            const k = build >= 3 ? 1 : kR;
            const R = rotationXYZ(0, yaw.value * k * Math.PI / 180, roll.value * k * Math.PI / 180);
            cov = covariance(R, S);
            const stage = build >= 3 ? 3 : build < 0.6 ? 0 : build < 1.8 ? 1 : 2;
            panel.innerHTML = `
                <div class="${stage === 1 ? 'on' : ''}"><h5>S · ${t('scale', '縮放')}</h5>${matrix([S[0], 0, 0, 0, S[1], 0, 0, 0, S[2]], '', [0, 4, 8])}</div>
                <div class="${stage === 2 ? 'on' : ''}"><h5>R · ${t('rotation', '旋轉')}</h5>${matrix(R)}</div>
                <div class="${stage === 3 ? 'on' : ''}"><h5>Σ = R S Sᵀ Rᵀ</h5>${matrix(cov)}</div>
                <p class="ok">✓ ${t('Always a valid ellipsoid', '永遠是合法的橢球')}</p>`;
            demo.setCaption([
                t('<strong>Start with a unit sphere.</strong> S and R are both the identity, so Σ is too.', '<strong>從單位球開始。</strong>S 和 R 都是單位矩陣，Σ 也是。'),
                t('<strong>S stretches it along its own axes.</strong> Three numbers, one σ per axis.', '<strong>S 沿著自身的軸拉伸。</strong>三個數字，每個軸一個 σ。'),
                t('<strong>R turns it.</strong> The lengths stay the same, but the off-diagonal entries of Σ fill in: that is what orientation looks like in a covariance matrix.', '<strong>R 負責轉向。</strong>軸長不變，但 Σ 的非對角項開始出現數值，這就是「方向」在共變異數矩陣裡的樣子。'),
                t('<strong>Try the sliders.</strong> The bright wireframe is 1σ, the faint one 2σ. Whatever you choose, Σ stays valid. Set one scale near zero to get the flat disc that trained models use on surfaces.', '<strong>拉拉看滑桿。</strong>亮的線框是 1σ，淡的是 2σ。不管怎麼調，Σ 都合法。把其中一個縮放調到接近零，就會得到訓練後常見、貼在表面上的扁平圓盤。'),
            ][stage]);
        } else {
            const x = off.value;
            cov = [1, x, 0, x, 0.6, 0, 0, 0, 0.5];
        }

        const eig = eigenSym3(cov);
        const min = Math.min(...eig.values), valid = min > 1e-4;
        if (mode === 'direct') {
            panel.innerHTML = `
                <div class="on"><h5>Σ</h5>${matrix(cov, valid ? '' : 'bad', [1, 3])}</div>
                <div><h5>${t('Eigenvalues (σ² along each axis)', '特徵值（各軸的 σ²）')}</h5>
                <span class="eig">${eig.values.slice().sort((a, b) => b - a).map((v) => `<span class="${v > 1e-4 ? '' : 'bad'}">${fmt(v)}</span>`).join('')}</span></div>
                <p class="${valid ? 'ok' : 'bad'}">${valid ? `✓ ${t('Valid ellipsoid', '合法的橢球')}` : `✕ ${t('Negative variance: not a Gaussian', '變異數為負：不是高斯')}`}</p>`;
            demo.setCaption(valid
                ? t('<strong>Now change one entry of Σ by hand.</strong> Push it past ±0.77 and watch what happens. A gradient step does not know where that limit is.', '<strong>現在直接手動改 Σ 的一個數字。</strong>把它推過 ±0.77 看看會怎樣。梯度更新時並不知道這條界線在哪裡。')
                : t('<strong>The ellipsoid tore open.</strong> One eigenvalue is negative, so the surface never closes and the “Gaussian” grows to infinity along that axis. Optimising S and R instead makes this state unreachable.', '<strong>橢球裂開了。</strong>有一個特徵值變成負的，表面無法閉合，這個「高斯」會沿著那個方向無限變大。改成最佳化 S 和 R，就永遠不會走到這個狀態。'));
        }

        splat.visible = valid;
        if (valid) {
            splat.g.cov.set([cov[0], cov[1], cov[2], cov[4], cov[5], cov[8]]);
            splat.upload();
        }
        shells.forEach(({ mesh, k }) => {
            setSurface(mesh.geometry, eig, k);
            mesh.material.color.set(valid ? COLORS.text : COLORS.red);
            mesh.visible = valid || k === 1;
        });

        // In factored mode the axes are the columns of R, in slider order.
        const factored = mode === 'factored';
        const k = build >= 3 ? 1 : smooth(build - 1.8), kS = build >= 3 ? 1 : smooth(build - 0.6);
        const R = factored ? rotationXYZ(0, yaw.value * k * Math.PI / 180, roll.value * k * Math.PI / 180) : eig.vectors;
        arrows.forEach((arrow, i) => {
            const dir = new THREE.Vector3(R[i], R[3 + i], R[6 + i]).normalize();
            const len = factored ? lerp(1, s[i].value, kS) : Math.sqrt(Math.max(eig.values[i], 0));
            arrow.visible = axisLabels[i].visible = factored || eig.values[i] > 1e-4;
            arrow.setDirection(dir);
            arrow.setLength(Math.max(len, 0.02), Math.min(0.16, len * 0.4), Math.min(0.09, len * 0.25));
            axisLabels[i].pos.copy(dir.multiplyScalar(len + 0.2));
        });
        view.render();
    });
}
