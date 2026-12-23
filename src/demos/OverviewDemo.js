import { createDemo, createView } from '../lib/shell.js';
import { SplatMesh } from '../lib/SplatMesh.js';
import { buildDuckGaussians } from '../lib/duck.js';
import { t } from '../lib/i18n.js';

// One set of Gaussians drawn three ways: centres only, solid ellipsoids, soft splats.
const TOTAL = 14000;

const MODES = {
    points: {
        uniforms: { uPoint: 1, uSoft: 0 },
        caption: t(
            '<strong>Points.</strong> Only the centres μ are drawn. Turn the model and you can see straight through the gaps: a point has a position but no size.',
            '<strong>點。</strong>只畫出每個高斯的中心 μ。轉動模型就會看到到處是縫隙：點只有位置，沒有大小。'),
    },
    ellipsoids: {
        uniforms: { uPoint: 0, uSoft: 0 },
        caption: t(
            '<strong>Ellipsoids.</strong> Each point gets its covariance Σ, so it has a size and a direction. The flat discs hug the surface and close the gaps, but every edge is hard.',
            '<strong>橢球。</strong>每個點加上共變異數 Σ，有了大小與方向。扁平的橢球貼著表面，把縫隙補起來，但每一片的邊緣都是硬的。'),
    },
    splats: {
        uniforms: { uPoint: 0, uSoft: 1 },
        caption: t(
            '<strong>Splats.</strong> The same ellipsoids, now fading out from the centre and alpha-blended in depth order. The edges dissolve into a continuous surface. This is 3DGS rendering.',
            '<strong>噴濺。</strong>同一批橢球，改成由中心向外淡出，再依深度順序做 alpha 混合。邊界融掉了，變成連續的表面，這就是 3DGS 的渲染。'),
    },
};
const ORDER = ['points', 'ellipsoids', 'splats'];

export function initOverviewDemo(containerId) {
    const demo = createDemo(containerId, { height: 460 });
    if (!demo) return;

    const view = createView(demo.stage, { fov: 34, position: [2.9, 1.5, 4.0], target: [0.05, -0.1, 0] });
    const splats = view.addSplats(new SplatMesh(buildDuckGaussians(TOTAL)));
    splats.u.uHardR.value = 1.25;
    view.controls.autoRotate = !demo.reducedMotion;
    view.controls.autoRotateSpeed = 1.2;

    let mode = 'points', auto = !demo.reducedMotion, held = 0;
    const picker = demo.choice({
        label: t('Draw as', '繪製方式'),
        options: [['points', t('Points', '點')], ['ellipsoids', t('Ellipsoids', '橢球')], ['splats', t('Splats', '噴濺')]],
        value: mode,
        onChange: (m) => { auto = false; setMode(m); },
    });
    const setMode = (m) => { mode = m; held = 0; picker.set(m); demo.setCaption(MODES[m].caption); };

    // Fewer Gaussians must each cover more area, so σ grows with 1/√n.
    const setCount = (n) => { splats.visibleCount = n; splats.u.uSize.value = Math.sqrt(TOTAL / n); };
    demo.slider({
        label: t('Number of Gaussians', '高斯數量'), min: 7, max: Math.log2(TOTAL), step: 0.01, value: Math.log2(TOTAL),
        format: (v) => Math.round(2 ** v).toLocaleString('en-US'),
        onInput: (v) => setCount(Math.round(2 ** v)),
    });
    setMode(demo.reducedMotion ? 'splats' : 'points');

    return demo.run((dt) => {
        held += dt;
        if (auto && held > 4) {
            const next = ORDER.indexOf(mode) + 1;
            if (next < ORDER.length) setMode(ORDER[next]);
            else auto = false;
        }
        const k = demo.reducedMotion ? 1 : 1 - Math.exp(-dt * 5);
        for (const [name, value] of Object.entries(MODES[mode].uniforms)) {
            splats.u[name].value += (value - splats.u[name].value) * k;
        }
        splats.u.uPointPx.value = 1.5 * view.renderer.getPixelRatio();
        view.render();
    });
}
