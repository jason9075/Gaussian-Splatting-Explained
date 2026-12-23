import { createCanvas, text, COLORS } from '../lib/shell.js';
import { lerp, smooth, clamp } from '../lib/gmath.js';
import { t } from '../lib/i18n.js';

// Three looping sketches for the clone / split / prune cards. Dashed = the shape to cover.
const PERIOD = 6;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const phase = (k, from, to) => smooth((k - from) / (to - from));

function blob(ctx, x, y, rx, ry, color, alpha = 1) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `${color}e6`);
    g.addColorStop(0.45, `${color}99`);
    g.addColorStop(1, `${color}00`);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, 1, 0, 7); ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.ellipse(x, y, rx * 0.62, ry * 0.62, 0, 0, 7); ctx.stroke();
    ctx.restore();
}

function goal(ctx, draw) {
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = COLORS.muted;
    ctx.fillStyle = 'rgba(163,173,191,0.08)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); draw(); ctx.fill(); ctx.stroke();
    ctx.restore();
}

function arrow(ctx, x0, x1, y, alpha) {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = ctx.fillStyle = COLORS.yellow;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1 - 6, y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x1 - 8, y - 5); ctx.lineTo(x1 - 8, y + 5); ctx.fill();
    ctx.restore();
}

const SCENES = {
    clone(ctx, cx, cy, k) {
        goal(ctx, () => ctx.ellipse(cx, cy, 74, 28, 0, 0, 7));
        const copy = phase(k, 0.35, 0.42), move = phase(k, 0.45, 0.75);
        blob(ctx, cx - 36, cy, 42 + 8 * move, 34 + 4 * move, COLORS.frost);
        if (copy > 0) blob(ctx, cx - 36 + 72 * move, cy, 42 + 8 * move, 34 + 4 * move, COLORS.green, copy);
        arrow(ctx, cx - 28, cx + 22, cy, phase(k, 0.1, 0.2) * (1 - phase(k, 0.55, 0.7)));
        return k < 0.35 ? t('pulled towards the gap', '被拉向空缺') : k < 0.72 ? t('copied, then moved apart', '複製後各自移開') : t('gap covered', '空缺補上了');
    },
    split(ctx, cx, cy, k) {
        goal(ctx, () => { ctx.ellipse(cx - 42, cy, 26, 26, 0, 0, 7); ctx.moveTo(cx + 68, cy); ctx.ellipse(cx + 42, cy, 26, 26, 0, 0, 7); });
        const cut = phase(k, 0.35, 0.65);
        if (cut <= 0) blob(ctx, cx, cy, 104, 56, COLORS.frost);
        else {
            blob(ctx, cx - 42 * cut, cy, lerp(104, 40, cut), lerp(56, 40, cut), COLORS.orange, lerp(0.6, 1, cut));
            blob(ctx, cx + 42 * cut, cy, lerp(104, 40, cut), lerp(56, 40, cut), COLORS.orange, lerp(0.6, 1, cut));
        }
        return k < 0.35 ? t('one blur over two details', '一團模糊蓋住兩個細節') : k < 0.65 ? t('split in two, σ ÷ 1.6', '一分為二，σ ÷ 1.6') : t('both details resolved', '兩個細節都清楚了');
    },
    prune(ctx, cx, cy, k) {
        goal(ctx, () => ctx.ellipse(cx, cy, 74, 28, 0, 0, 7));
        const fade = phase(k, 0.1, 0.4), gone = phase(k, 0.5, 0.62);
        blob(ctx, cx - 36, cy, 50, 38, COLORS.frost);
        blob(ctx, cx + 36, cy, 50, 38, COLORS.frost);
        const a = lerp(0.75, 0.14, fade) * (1 - gone);
        if (a > 0.01) blob(ctx, cx + 4, cy - 34, 38, 22, COLORS.red, a);
        text(ctx, k < 0.62 ? `α = ${lerp(0.42, 0.003, fade).toFixed(3)}` : '', cx + 44, cy - 42, { size: 11, color: COLORS.text });
        return k < 0.4 ? t('training lowers its opacity', '訓練讓它越來越透明') : k < 0.62 ? t('below the threshold', '低於門檻') : t('removed, image unchanged', '刪除，畫面不變');
    },
};

export function initDensityCards(containerId) {
    const root = document.getElementById(containerId);
    if (!root) return;
    const cards = [...root.querySelectorAll('[data-scene]')].map((node) => ({ node, scene: SCENES[node.dataset.scene], canvas: createCanvas(node) }));
    let id = null, last = 0, time = 0;
    const draw = () => {
        const k = reducedMotion ? 1 : clamp((time % PERIOD) / (PERIOD * 0.9), 0, 1);
        for (const { scene, canvas } of cards) {
            const { ctx } = canvas, { w, h } = canvas.begin();
            const note = scene(ctx, w / 2, h / 2 - 8, k);
            text(ctx, note, w / 2, h - 10, { size: 12, color: COLORS.text, align: 'center' });
        }
    };
    const loop = (now) => {
        id = requestAnimationFrame(loop);
        time += Math.min(Math.max(now - last, 0) / 1000, 0.05);
        last = now;
        draw();
    };
    return {
        start() { if (id === null) { last = performance.now(); id = requestAnimationFrame(loop); } },
        stop() { if (id !== null) { cancelAnimationFrame(id); id = null; } },
    };
}
