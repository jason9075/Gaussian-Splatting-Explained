import { createDemo, createCanvas, text, rgbToCanvas, cssRgb, COLORS } from '../lib/shell.js';
import { Fit2D, DENSIFY } from '../lib/fit2d.js';
import { renderObject, sampleSurface, isFeature, HERO_CAMERA } from '../lib/duck.js';
import { toCamera, clamp } from '../lib/gmath.js';
import { t } from '../lib/i18n.js';

// Training that really runs in the page: gradient descent on 2D Gaussians.
const W = 128, H = 96, FOCAL = 134, BG = [0.14, 0.16, 0.2], ITERATIONS = 1600, BUDGET_MS = 9;
const FLASH = { clone: COLORS.green, split: COLORS.orange, prune: COLORS.red };

/** Start from SfM-like seeds: points only where the image has corners. */
function buildSeeds() {
    return sampleSurface(4000, 5).filter(isFeature)
        .filter(({ p, n }) => n.reduce((s, x, i) => s + x * (HERO_CAMERA.eye[i] - p[i]), 0) > 0)
        .slice(0, 60)
        .map(({ p }) => { const c = toCamera(HERO_CAMERA, p); return [W / 2 + FOCAL * c[0] / c[2], H / 2 - FOCAL * c[1] / c[2]]; });
}

export function initTrainingDemo(containerId) {
    const demo = createDemo(containerId, { height: 500 });
    if (!demo) return;
    const canvas = createCanvas(demo.stage);
    const target = renderObject(HERO_CAMERA, W, H, FOCAL, BG).rgb;
    const targetCanvas = rgbToCanvas(target, W, H);
    const renderCanvas = document.createElement('canvas'), errorCanvas = document.createElement('canvas');
    const seeds = buildSeeds();

    let densify = true, view = 'ellipses', fit, playing = !demo.reducedMotion, hover = null;
    const previous = {}; // finished or abandoned curves, keyed by densify on/off
    let wait = 0;
    const play = demo.button('', () => { if (fit.iter >= ITERATIONS) restart(); else playing = !playing; });
    const again = demo.button(t('Restart', '重新訓練'), () => restart());
    demo.choice({
        label: t('Density control', '密度控制'), value: 'on', options: [['on', t('On', '開')], ['off', t('Off', '關')]],
        onChange: (v) => { densify = v === 'on'; restart(); },
    });
    demo.choice({
        label: t('Third panel', '第三格'), value: view, options: [['ellipses', t('Gaussians', '高斯')], ['error', t('Error', '誤差')]],
        onChange: (v) => { view = v; },
    });

    function restart() {
        if (fit && fit.iter > 200) previous[fit.densify] = fit.history;
        fit = new Fit2D({ target, width: W, height: H, background: BG, seeds, densify });
        playing = true;
        wait = 1.2; // let the reader see the starting state
    }
    restart();
    if (demo.reducedMotion) playing = false;

    canvas.canvas.addEventListener('pointermove', (e) => { hover = canvas.point(e); });
    canvas.canvas.addEventListener('pointerleave', () => { hover = null; });

    function drawEllipses(ctx, x, y, w) {
        const s = w / W;
        ctx.save();
        ctx.beginPath(); ctx.rect(x, y, w, H * s); ctx.clip();
        ctx.fillStyle = cssRgb(BG); ctx.fillRect(x, y, w, H * s);
        ctx.translate(x, y); ctx.scale(s, s);
        ctx.lineWidth = 0.35;
        for (const { p } of fit.items) {
            const o = 1 / (1 + Math.exp(-p[5]));
            ctx.beginPath();
            ctx.ellipse(p[0], p[1], Math.exp(p[2]) * 1.2, Math.exp(p[3]) * 1.2, p[4], 0, 7);
            ctx.fillStyle = cssRgb([p[6], p[7], p[8]], 0.3 + 0.5 * o); ctx.fill();
            ctx.strokeStyle = 'rgba(20,23,30,0.55)'; ctx.stroke();
        }
        // Mark what density control just did
        for (const f of fit.flashes) {
            const age = (fit.iter - f.iter) / 45;
            if (age > 1) continue;
            ctx.globalAlpha = 1 - age;
            ctx.strokeStyle = FLASH[f.type];
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.ellipse(f.x, f.y, f.s1 * 1.5 + age * 2, f.s2 * 1.5 + age * 2, f.theta, 0, 7);
            ctx.stroke();
        }
        ctx.restore();
    }

    function errorImage() {
        const e = new Float32Array(W * H * 3);
        for (let k = 0; k < W * H; k++) {
            const d = clamp((Math.abs(fit.image[k * 3] - target[k * 3]) + Math.abs(fit.image[k * 3 + 1] - target[k * 3 + 1]) + Math.abs(fit.image[k * 3 + 2] - target[k * 3 + 2])) * 1.1, 0, 1);
            // One hue, dark to light
            e[k * 3] = 0.12 + 0.84 * d; e[k * 3 + 1] = 0.13 + 0.6 * d * d + 0.12 * d; e[k * 3 + 2] = 0.17 + 0.5 * d * d * d;
        }
        return rgbToCanvas(e, W, H, errorCanvas);
    }

    function draw() {
        const { ctx } = canvas, { w, h } = canvas.begin();
        const narrow = w < 560, pad = narrow ? 12 : 20, gap = narrow ? 6 : 12;
        const pw = (w - pad * 2 - gap * 2) / 3, ph = pw * H / W, py = 38;
        rgbToCanvas(fit.image, W, H, renderCanvas);
        const titles = [t('Photo', '照片'), t('Render', '渲染結果'), view === 'error' ? t('Error', '誤差') : t(`${fit.items.length} Gaussians`, `${fit.items.length} 個高斯`)];
        [0, 1, 2].forEach((i) => {
            const x = pad + i * (pw + gap);
            text(ctx, titles[i], x, py - 12, { size: 12, color: COLORS.text, weight: 600 });
            ctx.imageSmoothingEnabled = true;
            if (i === 0) ctx.drawImage(targetCanvas, x, py, pw, ph);
            else if (i === 1) ctx.drawImage(renderCanvas, x, py, pw, ph);
            else if (view === 'error') ctx.drawImage(errorImage(), x, py, pw, ph);
            else drawEllipses(ctx, x, py, pw);
        });

        // --- Loss curve, log scale ---
        const L = pad + 44, R = w - pad - 8, top = py + ph + 58, bottom = h - 34;
        const hi = Math.log10(0.1), lo = Math.log10(0.002);
        const X = (i) => L + i / ITERATIONS * (R - L), Y = (v) => bottom - (clamp(Math.log10(v), lo, hi) - lo) / (hi - lo) * (bottom - top);
        text(ctx, t('Loss (log scale)', '損失（對數刻度）'), pad, top - 22, { size: 12, color: COLORS.text, weight: 600 });
        ctx.lineWidth = 1;
        for (const v of [0.1, 0.03, 0.01, 0.003]) {
            ctx.strokeStyle = 'rgba(163,173,191,0.18)';
            ctx.beginPath(); ctx.moveTo(L, Y(v)); ctx.lineTo(R, Y(v)); ctx.stroke();
            text(ctx, String(v), L - 8, Y(v), { size: 11, align: 'right', baseline: 'middle' });
        }
        for (const i of [0, 400, 800, 1200, 1600]) text(ctx, i === 0 ? '0' : i.toLocaleString('en-US'), X(i), bottom + 18, { size: 11, align: i === 1600 ? 'right' : 'center' });

        // Density control events as ticks along the top
        for (const e of fit.events) {
            if (!(e.clone + e.split + e.prune)) continue;
            ctx.strokeStyle = 'rgba(163,173,191,0.45)';
            ctx.beginPath(); ctx.moveTo(X(e.iter), top - 6); ctx.lineTo(X(e.iter), top + 2); ctx.stroke();
        }
        const curve = (history, color, width) => {
            ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round';
            ctx.beginPath();
            for (let i = 0; i < history.length; i += 4) ctx.lineTo(X(i), Y(history[i]));
            ctx.lineTo(X(history.length - 1), Y(history.at(-1)));
            ctx.stroke();
        };
        const other = previous[!fit.densify];
        if (other) {
            curve(other, COLORS.line, 2);
            const end = other.length - 1;
            text(ctx, fit.densify ? t('without density control', '沒有密度控制') : t('with density control', '有密度控制'), X(end), Y(other[end]) - 9, { size: 11, align: end > ITERATIONS * 0.3 ? 'right' : 'left' });
        }
        curve(fit.history, COLORS.frost, 2);
        const hx = X(fit.iter), hy = Y(fit.history.at(-1));
        ctx.fillStyle = COLORS.bg; ctx.beginPath(); ctx.arc(hx, hy, 6, 0, 7); ctx.fill();
        ctx.fillStyle = COLORS.frost; ctx.beginPath(); ctx.arc(hx, hy, 4, 0, 7); ctx.fill();

        // Header of the chart: current numbers, or the hovered iteration
        let i = fit.iter;
        if (hover && hover[1] > top - 10 && hover[1] < bottom + 10 && hover[0] > L) {
            i = clamp(Math.round((hover[0] - L) / (R - L) * ITERATIONS), 0, fit.iter);
            ctx.strokeStyle = COLORS.muted; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(X(i), top); ctx.lineTo(X(i), bottom); ctx.stroke();
        }
        text(ctx, t(`iteration ${i.toLocaleString('en-US')}   loss ${fit.history[i].toFixed(4)}`, `第 ${i.toLocaleString('en-US')} 次迭代　損失 ${fit.history[i].toFixed(4)}`), R, top - 22, { size: 12, align: 'right', color: COLORS.text });
    }

    function caption() {
        const last = fit.events.at(-1), i = fit.iter, done = i >= ITERATIONS;
        const colors = `<span class="key" style="--key:${FLASH.clone}"></span>${t('cloned', '複製')} <span class="key" style="--key:${FLASH.split}"></span>${t('split', '分割')} <span class="key" style="--key:${FLASH.prune}"></span>${t('pruned', '刪除')}`;
        if (i === 0) {
            return t(`<strong>${seeds.length} seeds, placed where SfM finds corners.</strong> Most sit on the pedestal and the duck is barely covered. Nothing here is pre-recorded: your browser is about to train it.`,
                `<strong>${seeds.length} 個種子，放在 SfM 找得到角點的地方。</strong>大多在底座上，鴨子幾乎沒被蓋到。這不是預錄影片，接下來是你的瀏覽器現場訓練。`);
        }
        if (!fit.densify) {
            return done
                ? t(`<strong>Stuck at ${fit.items.length} blurry Gaussians.</strong> Gradient descent moved, stretched and recoloured them as well as it could, but it cannot create new ones. Turn density control on and compare the curves.`,
                    `<strong>卡在 ${fit.items.length} 個模糊的高斯。</strong>梯度下降已經盡力移動、拉伸、改顏色，但它沒辦法生出新的高斯。打開密度控制，比較兩條曲線。`)
                : t('<strong>Gradient descent only.</strong> Each Gaussian moves, stretches and changes colour to lower the loss. The number of Gaussians is fixed.',
                    '<strong>只有梯度下降。</strong>每個高斯會移動、拉伸、變色來降低損失，但數量固定不變。');
        }
        if (done) {
            return t(`<strong>From ${seeds.length} to ${fit.items.length} Gaussians.</strong> Small ones gathered at the eye and the checkerboard, large ones cover the smooth body. Now switch density control off to see how much it contributed.`,
                `<strong>從 ${seeds.length} 個長到 ${fit.items.length} 個。</strong>小的集中在眼睛和棋盤格，大的負責光滑的鴨身。現在把密度控制關掉，看看它貢獻了多少。`);
        }
        if (i < DENSIFY.from) {
            return t('<strong>Gradient descent.</strong> Compare render and photo, compute how each parameter should change, take a small step, repeat. Colours settle first, then shapes.',
                '<strong>梯度下降。</strong>比較渲染與照片，算出每個參數該怎麼改，走一小步，重複。顏色最先到位，接著是形狀。');
        }
        return t(`<strong>Density control, every ${DENSIFY.every} iterations.</strong> Gaussians that keep being pushed around get help. Last round: ${last.clone} cloned, ${last.split} split, ${last.prune} pruned. ${colors}`,
            `<strong>每 ${DENSIFY.every} 次迭代做一次密度控制。</strong>一直被梯度推來推去的高斯會得到幫手。上一輪：複製 ${last.clone}、分割 ${last.split}、刪除 ${last.prune}。${colors}`);
    }

    return demo.run((dt) => {
        if (dt > 0 && playing && fit.iter < ITERATIONS) {
            wait -= dt;
            if (wait <= 0) {
                // A fixed time budget keeps the page responsive on slow machines
                const t0 = performance.now();
                do fit.step(); while (performance.now() - t0 < BUDGET_MS && fit.iter < ITERATIONS && fit.iter > 40);
            }
        }
        const label = fit.iter >= ITERATIONS ? t('Train again', '再訓練一次') : playing ? t('Pause', '暫停') : t('Train', '開始訓練');
        if (play.textContent !== label) play.textContent = label;
        again.hidden = fit.iter >= ITERATIONS; // the main button does the same then
        demo.setCaption(caption());
        draw();
    });
}
