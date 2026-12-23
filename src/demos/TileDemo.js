import { createDemo, createCanvas, el, text, cssRgb, COLORS } from '../lib/shell.js';
import { buildDuckGaussians, HERO_CAMERA } from '../lib/duck.js';
import { projectGaussian, ellipse2, clamp, smooth, makeRng } from '../lib/gmath.js';
import { t } from '../lib/i18n.js';

// A complete tile-based rasteriser on the CPU: project, bin into 16×16 tiles,
// sort each tile by depth, then blend each tile on its own.
const W = 256, H = 176, TILE = 16, COLS = W / TILE, ROWS = H / TILE, COUNT = 900, FOCAL = 265;
const BG = [0.14, 0.16, 0.2];

function buildSplats() {
    const g = buildDuckGaussians(COUNT, 12), out = [];
    for (let i = 0; i < COUNT; i++) {
        const c = g.cov.subarray(i * 6, i * 6 + 6);
        const q = projectGaussian(HERO_CAMERA, FOCAL, Array.from(g.center.subarray(i * 3, i * 3 + 3)), [c[0], c[1], c[2], c[1], c[3], c[4], c[2], c[4], c[5]]);
        const [a, b, d] = q.cov2, det = a * d - b * b;
        out.push({
            x: W / 2 + q.u, y: H / 2 - q.v, depth: q.depth,
            inv: [d / det, b / det, a / det], // y points down on screen, so the off-diagonal flips sign
            ex: 3 * Math.sqrt(a), ey: 3 * Math.sqrt(d), shape: ellipse2(a, -b, d),
            color: Array.from(g.color.subarray(i * 3, i * 3 + 3)), alpha: g.opacity[i],
        });
    }
    return out;
}

function rasterise(splats) {
    const tiles = Array.from({ length: COLS * ROWS }, () => ({ raw: [], sorted: [], image: null }));
    splats.forEach((s, i) => {
        const x0 = Math.max(0, Math.floor((s.x - s.ex) / TILE)), x1 = Math.min(COLS - 1, Math.floor((s.x + s.ex) / TILE));
        const y0 = Math.max(0, Math.floor((s.y - s.ey) / TILE)), y1 = Math.min(ROWS - 1, Math.floor((s.y + s.ey) / TILE));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tiles[y * COLS + x].raw.push(i);
    });
    tiles.forEach((tile, k) => {
        tile.sorted = tile.raw.slice().sort((a, b) => splats[a].depth - splats[b].depth);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = TILE;
        const ctx = canvas.getContext('2d'), img = ctx.createImageData(TILE, TILE);
        const ox = (k % COLS) * TILE, oy = Math.floor(k / COLS) * TILE;
        for (let j = 0; j < TILE; j++) for (let i = 0; i < TILE; i++) {
            let T = 1;
            const c = [0, 0, 0];
            for (const id of tile.sorted) {
                const s = splats[id], dx = ox + i + 0.5 - s.x, dy = oy + j + 0.5 - s.y;
                const w = T * s.alpha * Math.exp(-0.5 * (s.inv[0] * dx * dx + 2 * s.inv[1] * dx * dy + s.inv[2] * dy * dy));
                for (let ch = 0; ch < 3; ch++) c[ch] += w * s.color[ch];
                T -= w;
                if (T < 0.002) break;
            }
            for (let ch = 0; ch < 3; ch++) img.data[(j * TILE + i) * 4 + ch] = (c[ch] + T * BG[ch]) * 255;
            img.data[(j * TILE + i) * 4 + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        tile.image = canvas;
    });
    return tiles;
}

const compact = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e3)}K`);

export function initTileDemo(containerId) {
    const demo = createDemo(containerId, { side: true, height: 420 });
    if (!demo) return;

    const splats = buildSplats(), tiles = rasterise(splats);
    const maxCount = Math.max(...tiles.map((x) => x.raw.length));
    const instances = tiles.reduce((s, x) => s + x.raw.length, 0);
    const near = Math.min(...splats.map((s) => s.depth)), far = Math.max(...splats.map((s) => s.depth));
    const rng = makeRng(4);
    const finish = tiles.map(() => rng()); // when each tile completes: they run independently

    const main = createCanvas(demo.stage);
    const box = el('div', 'demo-fill');
    demo.side.append(box);
    const side = createCanvas(box);
    // Start on the tile with the eye, where the order clearly matters
    let selected = 4 * COLS + 9;

    const tl = demo.timeline([
        {
            label: t('Project', '投影'), duration: 3.5,
            caption: t(
                `<strong>${COUNT} Gaussians land on the screen as ellipses.</strong> Testing every ellipse at every pixel would take ${compact(COUNT * W * H)} evaluations for this small ${W}×${H} image. Almost all of them would find nothing.`,
                `<strong>${COUNT} 個高斯以橢圓的形式落在螢幕上。</strong>如果每個像素都檢查每個橢圓，這張 ${W}×${H} 的小圖就要算 ${compact(COUNT * W * H)} 次，而且幾乎全都算了個空。`),
        },
        {
            label: t('Assign to tiles', '分配到小塊'), duration: 4,
            caption: t(
                `<strong>Cut the screen into 16×16 tiles.</strong> Each ellipse is copied into every tile it touches. Brighter tiles hold more. Now a pixel only looks at its own tile’s list: ${compact(instances * TILE * TILE)} evaluations, ${Math.round(COUNT * W * H / (instances * TILE * TILE))}× fewer.`,
                `<strong>把螢幕切成 16×16 的小塊。</strong>每個橢圓會複製到它碰到的每一塊，越亮代表數量越多。現在每個像素只需要看自己那塊的清單：${compact(instances * TILE * TILE)} 次，少了 ${Math.round(COUNT * W * H / (instances * TILE * TILE))} 倍。`),
        },
        {
            label: t('Sort by depth', '依深度排序'), duration: 4,
            caption: t(
                '<strong>Order each tile’s list from near to far.</strong> The panel shows the selected tile; bar length is distance from the camera. One sort serves all 256 pixels of the tile. Click any tile to inspect it.',
                '<strong>把每塊的清單由近到遠排好。</strong>右側是目前選取的小塊，長條長度代表離相機多遠。排一次，整塊 256 個像素共用。點任何一塊都可以查看。'),
        },
        {
            label: t('Blend', '混合'), duration: 5,
            caption: t(
                '<strong>Every tile finishes on its own.</strong> Tiles share nothing, so a GPU works on thousands at the same time, and each pixel stops as soon as it is opaque. The next demo zooms in on what happens inside a single pixel.',
                '<strong>每一塊各自完成。</strong>小塊之間互不相干，GPU 可以同時處理上千塊；像素一旦不透明就提早結束。下一個展示會放大看單一像素裡發生了什麼。'),
        },
    ]);

    const layout = (w, h) => {
        const s = Math.min((w - 24) / W, (h - 24) / H);
        return { s, ox: (w - W * s) / 2, oy: (h - H * s) / 2 };
    };
    const pick = (event) => {
        const [x, y] = main.point(event), { s, ox, oy } = layout(demo.stage.clientWidth, demo.stage.clientHeight);
        const cx = Math.floor((x - ox) / s / TILE), cy = Math.floor((y - oy) / s / TILE);
        return cx >= 0 && cy >= 0 && cx < COLS && cy < ROWS ? cy * COLS + cx : -1;
    };
    main.canvas.style.cursor = 'pointer';
    main.canvas.addEventListener('click', (e) => { const k = pick(e); if (k >= 0) selected = k; });

    function drawMain() {
        const { ctx } = main, { w, h } = main.begin(), { step, p } = tl, { s, ox, oy } = layout(w, h);
        ctx.save();
        ctx.translate(ox, oy);
        ctx.scale(s, s);
        ctx.fillStyle = cssRgb(BG);
        ctx.fillRect(0, 0, W, H);

        // Ellipses at 1.5σ
        const shown = step === 0 ? Math.floor(smooth(p * 1.3) * COUNT) : COUNT;
        const ellipseAlpha = step === 0 ? 0.9 : step === 1 ? 0.9 - 0.6 * smooth(p * 2) : 0.3;
        if (step < 3 || p < 1) {
            for (let i = 0; i < shown; i++) {
                const q = splats[i];
                ctx.beginPath();
                ctx.ellipse(q.x, q.y, q.shape.major * 1.5, q.shape.minor * 1.5, q.shape.angle, 0, 7);
                ctx.fillStyle = cssRgb(q.color, ellipseAlpha * 0.35);
                ctx.fill();
                ctx.strokeStyle = cssRgb(q.color.map((c) => c * 1.2), ellipseAlpha);
                ctx.lineWidth = 0.4;
                ctx.stroke();
            }
        }
        // Tile counts as brightness of one hue
        if (step >= 1) {
            tiles.forEach((tile, k) => {
                const x = (k % COLS) * TILE, y = Math.floor(k / COLS) * TILE;
                const wave = step === 1 ? smooth(p * 3 - (x + y) / (W + H) * 1.6) : 1;
                const done = step === 3 && clamp(p * 1.15, 0, 1) >= finish[k];
                if (done) {
                    ctx.imageSmoothingEnabled = false;
                    ctx.drawImage(tile.image, x, y, TILE, TILE);
                } else if (tile.raw.length) {
                    ctx.fillStyle = `rgba(136,192,208,${wave * 0.8 * tile.raw.length / maxCount})`;
                    ctx.fillRect(x, y, TILE, TILE);
                }
            });
        }
        if (step >= 1 && !(step === 3 && p >= 1)) {
            ctx.strokeStyle = 'rgba(163,173,191,0.32)';
            ctx.lineWidth = 0.35;
            ctx.beginPath();
            for (let x = 0; x <= W; x += TILE) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
            for (let y = 0; y <= H; y += TILE) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
            ctx.stroke();
            if (step === 1) {
                tiles.forEach((tile, k) => {
                    if (!tile.raw.length || s < 1.7) return;
                    ctx.globalAlpha = smooth(p * 3 - 1);
                    text(ctx, tile.raw.length, (k % COLS + 0.5) * TILE, (Math.floor(k / COLS) + 0.5) * TILE, { size: 5.5, color: COLORS.text, align: 'center', baseline: 'middle', weight: 600 });
                    ctx.globalAlpha = 1;
                });
            }
        }
        if (step >= 1) {
            ctx.strokeStyle = COLORS.yellow;
            ctx.lineWidth = 1;
            ctx.strokeRect((selected % COLS) * TILE, Math.floor(selected / COLS) * TILE, TILE, TILE);
        }
        ctx.restore();
    }

    function drawSide() {
        const { ctx } = side, { w, h } = side.begin(), { step, p } = tl, tile = tiles[selected], pad = 14;
        text(ctx, t('Selected tile', '選取的小塊'), pad, 22, { size: 12, color: COLORS.text, weight: 600 });
        const n = tile.raw.length;
        text(ctx, t(`${n} Gaussians`, `${n} 個高斯`), w - pad, 22, { size: 12, align: 'right' });

        // The tile's pixels
        const px = Math.min(112, w - pad * 2), blend = step === 3 ? clamp((p * 1.15 - finish[selected]) * 6, 0, 1) : 0;
        const bx = pad, by = 34;
        ctx.save();
        ctx.beginPath();
        ctx.rect(bx, by, px, px);
        ctx.clip();
        ctx.fillStyle = cssRgb(BG);
        ctx.fillRect(bx, by, px, px);
        ctx.translate(bx, by);
        ctx.scale(px / TILE, px / TILE);
        ctx.translate(-(selected % COLS) * TILE, -Math.floor(selected / COLS) * TILE);
        for (const id of tile.raw) {
            const q = splats[id];
            ctx.beginPath();
            ctx.ellipse(q.x, q.y, q.shape.major * 1.5, q.shape.minor * 1.5, q.shape.angle, 0, 7);
            ctx.strokeStyle = cssRgb(q.color.map((c) => c * 1.2), 0.8);
            ctx.lineWidth = 0.15;
            ctx.stroke();
        }
        ctx.restore();
        if (blend > 0) {
            ctx.globalAlpha = blend;
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(tile.image, bx, by, px, px);
            ctx.globalAlpha = 1;
        }
        text(ctx, '16 × 16', bx + px + 12, by + 16, { size: 12 });
        text(ctx, t('pixels', '像素'), bx + px + 12, by + 32, { size: 12 });

        // The list: each bar slides from its original row to its sorted row
        const top = by + px + 44, bottom = h - 14;
        text(ctx, step < 2 ? t('List, in arrival order', '清單：依加入順序') : t('List, near to far', '清單：由近到遠'), pad, top - 14, { size: 12, color: COLORS.text, weight: 600 });
        if (step < 1 || !n) {
            text(ctx, step < 1 ? t('Not assigned yet', '尚未分配') : t('Empty tile: skipped', '空的小塊：直接跳過'), pad, top + 10, { size: 12 });
            return;
        }
        const k = step < 2 ? 0 : step === 2 ? smooth(p * 2) : 1;
        const row = Math.min(9, (bottom - top) / n), bar = Math.max(1, row - (row > 4 ? 2 : 0.6));
        const rank = new Map(tile.sorted.map((id, i) => [id, i]));
        tile.raw.forEach((id, i) => {
            const q = splats[id], y = top + (i + (rank.get(id) - i) * k) * row;
            ctx.fillStyle = cssRgb(q.color.map((c) => c * 1.15));
            ctx.fillRect(pad, y, (0.12 + 0.88 * (q.depth - near) / (far - near)) * (w - pad * 2), bar);
        });
    }

    return demo.run((dt) => {
        tl.tick(dt);
        drawMain();
        drawSide();
    });
}
