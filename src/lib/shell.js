// The frame every demo lives in: a stage, an optional side panel, a step
// timeline, a caption that explains the current step, and a row of controls.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { t } from './i18n.js';

export const COLORS = {
    bg: '#242933', surface: '#2e3440', line: '#4c566a', muted: '#a3adbf', text: '#e5e9f0',
    frost: '#88c0d0', blue: '#81a1c1', yellow: '#ebcb8b', orange: '#d08770', red: '#bf616a', green: '#a3be8c', purple: '#b48ead',
};
export const FONT = "Inter, 'Noto Sans TC', 'PingFang TC', 'Microsoft JhengHei', sans-serif";

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function el(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.innerHTML = content;
    return node;
}

export function createDemo(containerId, { side = false, height } = {}) {
    const root = document.getElementById(containerId);
    if (!root) return null;
    root.classList.add('demo');
    root.replaceChildren();

    const main = el('div', side ? 'demo-main has-side' : 'demo-main');
    const stage = el('div', 'demo-stage');
    if (height) stage.style.setProperty('--stage-height', `${height}px`);
    main.append(stage);
    const sidePanel = side ? el('div', 'demo-side') : null;
    if (sidePanel) main.append(sidePanel);
    const steps = el('div', 'demo-steps');
    const caption = el('p', 'demo-caption');
    const controls = el('div', 'demo-controls');
    root.append(main, steps, caption, controls);

    const demo = {
        root, stage, side: sidePanel, reducedMotion,

        setCaption(html) {
            if (caption.innerHTML !== html) caption.innerHTML = html;
        },

        slider({ label, min, max, step, value, format = (v) => v, onInput }) {
            const wrap = el('label', 'demo-slider');
            const output = el('output', '', format(value));
            const input = el('input');
            Object.assign(input, { type: 'range', min, max, step, value });
            const head = el('span', 'demo-slider-head');
            head.append(el('span', '', label), output);
            wrap.append(head, input);
            controls.append(wrap);
            const set = (v) => { input.value = v; output.innerHTML = format(+input.value); };
            input.addEventListener('input', () => { output.innerHTML = format(+input.value); onInput?.(+input.value); });
            return { set, get value() { return +input.value; }, show(on) { wrap.hidden = !on; } };
        },

        choice({ label, options, value, onChange }) {
            const wrap = el('div', 'demo-choice');
            wrap.setAttribute('role', 'group');
            wrap.setAttribute('aria-label', label);
            if (label) wrap.append(el('span', 'demo-choice-label', label));
            const group = el('div', 'demo-segments');
            const buttons = options.map(([key, text]) => {
                const b = el('button', '', text);
                b.type = 'button';
                b.addEventListener('click', () => { set(key); onChange?.(key); });
                group.append(b);
                return [key, b];
            });
            wrap.append(group);
            controls.append(wrap);
            const set = (key) => buttons.forEach(([k, b]) => b.setAttribute('aria-pressed', k === key));
            set(value);
            return { set };
        },

        button(label, onClick) {
            const b = el('button', 'demo-button', label);
            b.type = 'button';
            b.addEventListener('click', onClick);
            controls.append(b);
            return b;
        },

        legend(items) {
            const box = el('div', 'demo-legend');
            items.forEach(([color, text, shape = 'dot']) => {
                const item = el('span', '', text);
                const key = el('i', shape);
                key.style.setProperty('--key', color);
                item.prepend(key);
                box.append(item);
            });
            stage.append(box);
            return box;
        },

        readout(className = '') {
            const box = el('div', `demo-readout ${className}`);
            stage.append(box);
            return { el: box, set(html) { if (box.innerHTML !== html) box.innerHTML = html; } };
        },

        /**
         * Steps that play one after another. `list` items: { label, caption, duration (s) }.
         * Read `step` and `p` (0..1 within the step) every frame.
         */
        timeline(list, { onStep } = {}) {
            const play = el('button', 'demo-play');
            play.type = 'button';
            steps.append(play);
            const buttons = list.map((item, i) => {
                const b = el('button', 'demo-step', `<span>${i + 1}. ${item.label}</span><i></i>`);
                b.type = 'button';
                b.addEventListener('click', () => { tl.goTo(i, true); });
                steps.append(b);
                return b;
            });
            const refresh = () => {
                buttons.forEach((b, i) => {
                    b.setAttribute('aria-current', i === tl.step ? 'step' : 'false');
                    b.lastChild.style.transform = `scaleX(${i < tl.step ? 1 : i === tl.step ? tl.p : 0})`;
                });
                const mode = tl.playing ? 'pause' : tl.done ? 'replay' : 'play';
                if (play.dataset.mode !== mode) {
                    play.dataset.mode = mode;
                    play.textContent = { pause: '❚❚', replay: '↻', play: '▶' }[mode];
                    play.setAttribute('aria-label', { pause: t('Pause', '暫停'), replay: t('Replay', '重播'), play: t('Play', '播放') }[mode]);
                }
            };
            const tl = {
                step: 0, p: 0, playing: !reducedMotion,
                get done() { return tl.step === list.length - 1 && tl.p >= 1; },
                goTo(i, playing = tl.playing) {
                    tl.step = i;
                    // Without motion, jump to the finished state of the step.
                    tl.p = reducedMotion ? 1 : 0;
                    tl.playing = playing && !reducedMotion;
                    demo.setCaption(list[i].caption);
                    onStep?.(i);
                    refresh();
                },
                tick(dt) {
                    if (tl.playing) {
                        tl.p += dt / list[tl.step].duration;
                        if (tl.p >= 1) {
                            if (tl.step < list.length - 1) tl.goTo(tl.step + 1);
                            else { tl.p = 1; tl.playing = false; }
                        }
                    }
                    refresh();
                },
            };
            play.addEventListener('click', () => {
                if (tl.done) tl.goTo(0, true);
                else tl.playing = !tl.playing;
                refresh();
            });
            tl.goTo(0);
            return tl;
        },

        /**
         * Wrap a per-frame callback in the start/stop handle main.js expects.
         * Time stands still (dt = 0) until enough of the stage is on screen, so
         * nobody scrolls down to a demo that has already played its opening.
         */
        run(frame) {
            let id = null, last = 0, inView = false;
            new IntersectionObserver(([e]) => { inView = e.isIntersecting; }, { threshold: 0.4 }).observe(stage);
            const loop = (now) => {
                id = requestAnimationFrame(loop);
                const dt = inView ? Math.min(Math.max(now - last, 0) / 1000, 0.05) : 0;
                last = now;
                frame(dt, now / 1000);
            };
            return {
                start() { if (id === null) { last = performance.now(); id = requestAnimationFrame(loop); } },
                stop() { if (id !== null) { cancelAnimationFrame(id); id = null; } },
            };
        },
    };
    return demo;
}

/** A Three.js viewport that fills `stage`, with orbit controls and HTML labels. */
export function createView(stage, { fov = 40, position, target = [0, 0, 0], minAspect = 1.5 }) {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(fov, 1, 0.05, 100);
    camera.position.set(...position);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(COLORS.bg);
    stage.prepend(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...target);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.enableZoom = false; // keep the wheel for scrolling the page
    renderer.domElement.style.touchAction = 'pan-y'; // and vertical swipes too
    controls.update();

    const splats = [], labels = [];
    const size = new THREE.Vector2();
    const resize = () => {
        const w = stage.clientWidth, h = stage.clientHeight;
        if (!w || !h) return;
        camera.aspect = w / h;
        // On narrow screens widen the view so the subject is not cropped.
        const k = Math.max(1, minAspect / camera.aspect);
        camera.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) * k));
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
    };
    new ResizeObserver(resize).observe(stage);
    resize();

    return {
        scene, camera, renderer, controls,
        addSplats(mesh) { splats.push(mesh); scene.add(mesh); return mesh; },
        label(text, pos, className = '') {
            const node = el('div', `demo-label ${className}`, text);
            stage.append(node);
            const label = { node, pos: new THREE.Vector3(...pos), visible: true };
            labels.push(label);
            return label;
        },
        render() {
            controls.update();
            renderer.getDrawingBufferSize(size);
            for (const s of splats) if (s.visible) s.prepare(camera, size.x, size.y);
            renderer.render(scene, camera);
            for (const { node, pos, visible } of labels) {
                const v = pos.clone().project(camera);
                node.style.display = visible && v.z < 1 ? '' : 'none';
                node.style.transform = `translate(-50%, -50%) translate(${(v.x + 1) / 2 * stage.clientWidth}px, ${(1 - v.y) / 2 * stage.clientHeight}px)`;
            }
        },
    };
}

/** A crisp 2D canvas that fills `parent`. `begin()` clears it and returns the CSS size. */
export function createCanvas(parent) {
    const canvas = el('canvas', 'demo-canvas');
    parent.prepend(canvas);
    const ctx = canvas.getContext('2d');
    return {
        canvas, ctx,
        begin() {
            const w = parent.clientWidth, h = parent.clientHeight, dpr = Math.min(window.devicePixelRatio, 2);
            if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
                canvas.width = Math.round(w * dpr);
                canvas.height = Math.round(h * dpr);
            }
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, w, h);
            return { w, h };
        },
        /** Pointer position in CSS pixels. */
        point(event) {
            const r = canvas.getBoundingClientRect();
            return [event.clientX - r.left, event.clientY - r.top];
        },
    };
}

export function text(ctx, str, x, y, { size = 12, color = COLORS.muted, align = 'left', baseline = 'alphabetic', weight = 500 } = {}) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    ctx.fillText(str, x, y);
}

export const cssRgb = (c, a = 1) => `rgba(${c.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255)).join(',')},${a})`;

/** Float RGB image (0..1) to a canvas, for drawing scaled. */
export function rgbToCanvas(rgb, width, height, canvas = document.createElement('canvas')) {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(width, height);
    for (let i = 0; i < width * height; i++) {
        img.data[i * 4] = rgb[i * 3] * 255;
        img.data[i * 4 + 1] = rgb[i * 3 + 1] * 255;
        img.data[i * 4 + 2] = rgb[i * 3 + 2] * 255;
        img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
}

/** Wireframe camera frustum. Points along +z of its local frame, like lookAt() on a mesh. */
export function frustumLines(color, depth = 0.5, halfW = 0.32, halfH = 0.24) {
    const c = [[-halfW, halfH], [halfW, halfH], [halfW, -halfH], [-halfW, -halfH]];
    const pts = [];
    c.forEach(([x, y], i) => {
        const [x2, y2] = c[(i + 1) % 4];
        pts.push(0, 0, 0, x, y, depth, x, y, depth, x2, y2, depth);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, transparent: true }));
}
