import { createDemo, createCanvas, text, cssRgb, COLORS } from '../lib/shell.js';
import { clamp, smooth } from '../lib/gmath.js';
import { t } from '../lib/i18n.js';

// One pixel, five Gaussians: C = Σ cᵢ αᵢ Tᵢ, computed front to back.
// Everything shares one horizontal depth axis, so the chart lines up with the splats.
const BG = [0.16, 0.18, 0.23];
const START = [
    { name: 'A', color: [0.53, 0.75, 0.82], alpha: 0.35, x: 0.16 },
    { name: 'B', color: [0.92, 0.80, 0.55], alpha: 0.55, x: 0.34 },
    { name: 'C', color: [0.75, 0.38, 0.42], alpha: 0.70, x: 0.52 },
    { name: 'D', color: [0.64, 0.75, 0.55], alpha: 0.50, x: 0.70 },
    { name: 'E', color: [0.71, 0.56, 0.68], alpha: 0.80, x: 0.88 },
];

function composite(order) {
    let T = 1;
    const C = [0, 0, 0];
    const parts = order.map((s) => {
        const weight = s.alpha * T, before = T;
        T -= weight;
        s.color.forEach((c, i) => { C[i] += c * weight; });
        return { s, weight, before, after: T };
    });
    return { parts, T, color: C.map((c, i) => c + BG[i] * T) };
}

export function initBlendingDemo(containerId) {
    const demo = createDemo(containerId, { height: 470 });
    if (!demo) return;
    const canvas = createCanvas(demo.stage);
    const splats = START.map((s) => ({ ...s }));
    const N = splats.length;
    let selected = splats[1], dragging = null, moved = false, sorted = true, progress = demo.reducedMotion ? N : 0, playing = !demo.reducedMotion;

    const alpha = demo.slider({
        label: '', min: 0.05, max: 1, step: 0.01, value: selected.alpha, format: (v) => (+v).toFixed(2),
        onInput: (v) => { selected.alpha = v; touch(); },
    });
    const alphaName = demo.root.querySelector('.demo-slider-head span');
    demo.choice({
        label: t('Order', '順序'), value: 'sorted',
        options: [['sorted', t('Sorted by depth', '依深度排序')], ['unsorted', t('Not sorted', '不排序')]],
        onChange: (v) => { sorted = v === 'sorted'; touch(); },
    });
    demo.button(t('Play from the front', '從最前面開始播放'), () => { progress = 0; playing = true; });
    demo.button(t('Reset', '重設'), () => { splats.forEach((s, i) => Object.assign(s, START[i])); select(splats[1]); touch(); });

    const touch = () => { moved = true; playing = false; progress = N; };
    const select = (s) => { selected = s; alpha.set(s.alpha); alphaName.textContent = t(`Opacity α of ${s.name}`, `${s.name} 的不透明度 α`); };
    select(selected);

    // Shared geometry of the drawing
    const layout = (w, h) => {
        const left = w < 520 ? 64 : 92, right = w - 26;
        return { left, right, rayY: h * 0.235, ry: h * 0.155, chartTop: h * 0.49, chartBottom: h * 0.735, barY: h * 0.86, barH: 26, x: (d) => left + 14 + d * (right - left - 28) };
    };
    const hitTest = (e) => {
        const [px, py] = canvas.point(e), L = layout(demo.stage.clientWidth, demo.stage.clientHeight);
        if (py > L.chartTop - 8) return null;
        const near = splats.map((s) => [Math.abs(L.x(s.x) - px), s]).sort((a, b) => a[0] - b[0])[0];
        return near[0] < 34 ? near[1] : null;
    };
    canvas.canvas.style.touchAction = 'pan-y';
    canvas.canvas.addEventListener('pointerdown', (e) => {
        dragging = hitTest(e);
        if (!dragging) return;
        select(dragging);
        canvas.canvas.setPointerCapture(e.pointerId);
    });
    canvas.canvas.addEventListener('pointermove', (e) => {
        if (!dragging) { canvas.canvas.style.cursor = hitTest(e) ? 'grab' : ''; return; }
        const [px] = canvas.point(e), L = layout(demo.stage.clientWidth, demo.stage.clientHeight);
        dragging.x = clamp((px - L.x(0)) / (L.x(1) - L.x(0)), 0.02, 0.98);
        canvas.canvas.style.cursor = 'grabbing';
        touch();
    });
    ['pointerup', 'pointercancel'].forEach((n) => canvas.canvas.addEventListener(n, () => { dragging = null; }));

    function draw() {
        const { ctx } = canvas, { w, h } = canvas.begin(), L = layout(w, h);
        const depthOrder = splats.slice().sort((a, b) => a.x - b.x);
        const correct = composite(depthOrder);
        const current = sorted ? correct : composite(splats); // unsorted: whatever order they are stored in
        const at = new Map(current.parts.map((q, i) => [q.s, { ...q, i, on: smooth(progress - i) }]));
        const narrow = w < 520;

        // --- Beam: its thickness is the light that still gets through ---
        if (sorted) {
            const thick = (T) => 1 + T * L.ry * 0.62;
            let x = L.left - 6, T = 1;
            const top = [[x, T]];
            for (const s of depthOrder) {
                const q = at.get(s), next = q.before + (q.after - q.before) * q.on;
                top.push([L.x(s.x), T], [L.x(s.x), Math.min(T, next)]);
                T = Math.min(T, next);
            }
            top.push([L.right, T]);
            ctx.beginPath();
            top.forEach(([a, b]) => ctx.lineTo(a, L.rayY - thick(b) / 2));
            top.reverse().forEach(([a, b]) => ctx.lineTo(a, L.rayY + thick(b) / 2));
            ctx.fillStyle = 'rgba(229,233,240,0.17)';
            ctx.fill();
        } else {
            ctx.strokeStyle = 'rgba(229,233,240,0.3)';
            ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(L.left - 6, L.rayY); ctx.lineTo(L.right, L.rayY); ctx.stroke();
        }

        // --- Pixel swatch: the running sum so far ---
        const partial = [0, 0, 0];
        let left = 1;
        for (const q of current.parts) {
            const k = at.get(q.s).on;
            q.s.color.forEach((c, i) => { partial[i] += c * q.weight * k; });
            left -= q.weight * k;
        }
        const swatch = partial.map((c, i) => c + BG[i] * left), size = narrow ? 40 : 56, sx = narrow ? 12 : 20;
        ctx.fillStyle = cssRgb(swatch);
        ctx.fillRect(sx, L.rayY - size / 2, size, size);
        ctx.strokeStyle = COLORS.muted;
        ctx.lineWidth = 1;
        ctx.strokeRect(sx, L.rayY - size / 2, size, size);
        text(ctx, t('pixel', '像素'), sx + size / 2, L.rayY - size / 2 - 9, { align: 'center' });
        if (!sorted) {
            ctx.fillStyle = cssRgb(correct.color);
            ctx.fillRect(sx, L.rayY + size / 2 + 26, size, size * 0.5);
            text(ctx, t('correct', '正確'), sx + size / 2, L.rayY + size / 2 + 20, { size: 11, align: 'center' });
        }

        // --- Splats, far ones first so near ones overlap them ---
        for (const s of depthOrder.slice().reverse()) {
            const q = at.get(s), x = L.x(s.x), rx = L.ry * 0.36;
            ctx.save();
            ctx.translate(x, L.rayY);
            ctx.scale(rx, L.ry);
            const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
            const strength = (0.25 + 0.75 * q.on) * s.alpha;
            for (let i = 0; i <= 8; i++) grad.addColorStop(i / 8, cssRgb(s.color, strength * (Math.exp(-0.5 * (i / 8 * 2.4) ** 2) - 0.056 * i / 8)));
            ctx.fillStyle = grad;
            ctx.beginPath(); ctx.arc(0, 0, 1, 0, 7); ctx.fill();
            ctx.restore();
            ctx.beginPath();
            ctx.ellipse(x, L.rayY, rx * 0.72, L.ry * 0.72, 0, 0, 7);
            ctx.strokeStyle = s === selected ? COLORS.text : cssRgb(s.color, 0.55);
            ctx.lineWidth = s === selected ? 2 : 1;
            ctx.stroke();
            text(ctx, s.name, x, L.rayY - L.ry - 7, { size: 13, color: COLORS.text, align: 'center', weight: 700 });
            text(ctx, `${narrow ? '' : 'α '}${s.alpha.toFixed(2)}`, x, L.rayY + L.ry + 13, { size: 11, align: 'center' });
        }

        // --- Transmittance chart on the same depth axis ---
        const y = (T) => L.chartBottom - T * (L.chartBottom - L.chartTop);
        text(ctx, sorted ? t('Light still getting through, T', '還能通過的光 T') : t('T when each one is processed', '處理到每一個時的 T'), L.left, L.chartTop - 11, { size: 12, color: COLORS.text, weight: 600 });
        ctx.strokeStyle = 'rgba(163,173,191,0.2)';
        ctx.lineWidth = 1;
        for (const v of [0, 0.5, 1]) {
            ctx.beginPath(); ctx.moveTo(L.left, y(v)); ctx.lineTo(L.right, y(v)); ctx.stroke();
            text(ctx, v === 0.5 ? '0.5' : String(v), L.left - 8, y(v), { size: 11, align: 'right', baseline: 'middle' });
        }
        for (const s of splats) {
            const q = at.get(s), x = L.x(s.x), hgt = (y(q.after) - y(q.before)) * q.on;
            // The drop at each splat is exactly its weight αT
            ctx.fillStyle = cssRgb(s.color);
            ctx.fillRect(x - 6, y(q.before) + (hgt > 3 ? 1 : 0), 12, Math.max(0, hgt - (hgt > 3 ? 2 : 0)));
            if (q.on > 0.6) {
                const label = narrow ? q.weight.toFixed(2) : `αT ${q.weight.toFixed(2)}`;
                const right = x + (narrow ? 34 : 60) < L.right;
                text(ctx, label, x + (right ? 11 : -11), q.weight < 0.12 ? y(q.before) - 9 : (y(q.before) + y(q.after)) / 2, { size: 11, color: COLORS.text, align: right ? 'left' : 'right', baseline: 'middle' });
            }
            if (!sorted) text(ctx, t(`#${q.i + 1}`, `第 ${q.i + 1} 個`), x, L.chartBottom + 14, { size: 11, align: 'center' });
        }
        if (sorted) {
            ctx.strokeStyle = COLORS.text;
            ctx.lineWidth = 2;
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(L.left, y(1));
            let T = 1;
            for (const s of depthOrder) {
                const q = at.get(s);
                if (q.on <= 0) break;
                ctx.lineTo(L.x(s.x), y(T));
                T = q.before + (q.after - q.before) * q.on;
                ctx.lineTo(L.x(s.x), y(T));
            }
            if (progress >= N) ctx.lineTo(L.right, y(T));
            ctx.stroke();
            text(ctx, t('near', '近'), L.left, L.chartBottom + 15, { size: 11 });
            text(ctx, t('far', '遠'), L.right, L.chartBottom + 15, { size: 11, align: 'right' });
        }

        // --- What the pixel is made of ---
        text(ctx, t('What the pixel is made of', '這個像素的組成'), L.left, L.barY - 9, { size: 12, color: COLORS.text, weight: 600 });
        let bx = L.left;
        const full = L.right - L.left;
        for (const q of current.parts) {
            const width = full * q.weight * at.get(q.s).on;
            ctx.fillStyle = cssRgb(q.s.color);
            ctx.fillRect(bx, L.barY, Math.max(0, width - 2), L.barH);
            if (width > 44) text(ctx, `${q.s.name} ${Math.round(q.weight * 100)}%`, bx + width / 2 - 1, L.barY + L.barH / 2, { size: 11, color: '#242933', align: 'center', baseline: 'middle', weight: 700 });
            bx += width;
        }
        ctx.fillStyle = cssRgb(BG.map((c) => c + 0.06));
        ctx.fillRect(bx, L.barY, L.left + full - bx, L.barH);
        if (L.left + full - bx > 90) text(ctx, t('background', '背景'), (bx + L.left + full) / 2, L.barY + L.barH / 2, { size: 11, align: 'center', baseline: 'middle' });

        // --- Caption ---
        const i = Math.min(N - 1, Math.floor(progress)), q = current.parts[i];
        if (!sorted) {
            demo.setCaption(t(
                '<strong>Skipping the sort gives the wrong colour.</strong> The Gaussians are blended in storage order A to E, whatever their depth. Drag one across another: the pixel ignores it, and drifts away from the correct colour shown below it.',
                '<strong>不排序，顏色就錯了。</strong>這裡固定照儲存順序 A 到 E 混合，不管實際遠近。把其中一個拖過另一個：像素毫無反應，和下方的正確顏色越差越多。'));
        } else if (progress < N) {
            demo.setCaption(t(
                `<strong>Gaussian ${q.s.name}.</strong> ${Math.round(q.before * 100)}% of the light still gets this far, and ${q.s.name} takes α = ${q.s.alpha.toFixed(2)} of it. Its share of the pixel is ${q.s.alpha.toFixed(2)} × ${q.before.toFixed(2)} = <strong>${q.weight.toFixed(2)}</strong>.`,
                `<strong>高斯 ${q.s.name}。</strong>到這裡還剩 ${Math.round(q.before * 100)}% 的光，${q.s.name} 取走其中的 α = ${q.s.alpha.toFixed(2)}。它在像素裡的占比是 ${q.s.alpha.toFixed(2)} × ${q.before.toFixed(2)} = <strong>${q.weight.toFixed(2)}</strong>。`));
        } else {
            const last = current.parts[N - 1];
            demo.setCaption(moved
                ? t(`<strong>Drag the Gaussians to reorder them.</strong> ${last.s.name} is now farthest away and contributes ${Math.round(last.weight * 100)}%, although its own opacity is ${last.s.alpha.toFixed(2)}. Set the front one to α = 1 and everything behind it disappears.`,
                    `<strong>拖曳高斯來改變前後順序。</strong>現在最遠的是 ${last.s.name}，自身不透明度 ${last.s.alpha.toFixed(2)}，卻只貢獻 ${Math.round(last.weight * 100)}%。把最前面那個的 α 調到 1，後面的就全部消失。`)
                : t(`<strong>Position matters as much as opacity.</strong> ${last.s.name} is the most opaque of the five (α = ${last.s.alpha.toFixed(2)}), yet it makes up only ${Math.round(last.weight * 100)}% of the pixel because the others are in front. Drag it forward and see.`,
                    `<strong>位置和不透明度一樣重要。</strong>${last.s.name} 是五個裡最不透明的（α = ${last.s.alpha.toFixed(2)}），卻只占像素的 ${Math.round(last.weight * 100)}%，因為前面擋了四個。把它往前拖看看。`));
        }
    }

    return demo.run((dt) => {
        if (playing) {
            progress += dt * 0.42;
            if (progress >= N) { progress = N; playing = false; }
        }
        draw();
    });
}
