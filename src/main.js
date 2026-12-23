import katex from 'katex';
import { t } from './lib/i18n.js';
import { initOverviewDemo } from './demos/OverviewDemo.js';
import { initGaussianKernelDemo } from './demos/GaussianKernel.js';
import { initProjectionDemo } from './demos/ProjectionDemo.js';
import { initTileDemo } from './demos/TileDemo.js';
import { initBlendingDemo } from './demos/BlendingDemo.js';
import { initTrainingDemo } from './demos/TrainingDemo.js';
import { initDensityCards } from './demos/DensityCards.js';
import { initColmapDemo } from './demos/ColmapDemo.js';
import { initSHDemo } from './demos/SphericalHarmonicsDemo.js';
import { initMeshExtractionDemo } from './demos/MeshExtractionDemo.js';

// Initialize Math Rendering
const mathElements = {
    'math-pdf': 'G(x) = e^{-\\frac{1}{2}(x-\\mu)^T \\Sigma^{-1} (x-\\mu)}',
    'math-influence': 'Intensity(x) = \\alpha \\cdot e^{-\\frac{1}{2}(x-\\mu)^T \\Sigma^{-1} (x-\\mu)}',
    'math-covariance': '\\Sigma = RSS^TR^T',
    'math-sh': 'c(\\theta, \\phi) = \\sum_{l=0}^{k} \\sum_{m=-l}^{l} y_{lm} Y_{lm}(\\theta, \\phi)',
    'math-projection': '\\Sigma\' = J W \\Sigma W^T J^T',
    'math-alpha': 'C = \\sum_{i \\in N} c_i \\alpha_i T_i \\quad , \\quad T_i = \\prod_{j=1}^{i-1} (1 - \\alpha_j)',
    'math-loss': '\\mathcal{L} = (1 - \\lambda)\\mathcal{L}_1(I_{render}, I_{gt}) + \\lambda \\mathcal{L}_{D-SSIM}(I_{render}, I_{gt})'
};

document.addEventListener('DOMContentLoaded', () => {
    Object.entries(mathElements).forEach(([id, tex]) => {
        const element = document.getElementById(id);
        if (element) {
            katex.render(tex, element, {
                throwOnError: false,
                displayMode: true
            });
        }
    });

    // --- Sidebar Toggle ---
    const toggleBtn = document.getElementById('sidebar-toggle');
    const sidebar = document.getElementById('sidebar');
    const layoutWrapper = document.getElementById('layout-wrapper');

    // Restore sidebar state from previous session
    if (localStorage.getItem('sidebarOpen') === 'true') {
        sidebar.classList.add('visible');
        layoutWrapper.classList.add('sidebar-open');
        toggleBtn.innerHTML = '✕';
    }

    toggleBtn?.addEventListener('click', () => {
        sidebar.classList.toggle('visible');
        layoutWrapper.classList.toggle('sidebar-open');
        const isOpen = sidebar.classList.contains('visible');
        localStorage.setItem('sidebarOpen', isOpen);
        toggleBtn.innerHTML = isOpen ? '✕' : '☰';
    });

    // Close sidebar when a navigation link is clicked (mobile friendly)
    const navLinks = document.querySelectorAll('.sidebar nav a');
    navLinks.forEach(link => {
        link.addEventListener('click', () => {
            if (window.innerWidth <= 768) {
                sidebar.classList.remove('visible');
                layoutWrapper.classList.remove('sidebar-open');
                localStorage.setItem('sidebarOpen', false);
                toggleBtn.innerHTML = '☰';
            }
        });
    });

    // --- Scroll Spy: highlight current section in sidebar ---
    const sections = document.querySelectorAll('section[id]');
    const sectionObserver = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                navLinks.forEach(link => link.classList.remove('active'));
                const activeLink = document.querySelector(`.sidebar nav a[href="#${entry.target.id}"]`);
                activeLink?.classList.add('active');
            }
        });
    }, { threshold: 0.3 });

    sections.forEach(s => sectionObserver.observe(s));

    // --- Lazy Demo Initialization via IntersectionObserver ---
    const demoInits = {
        'intro-demo':      initOverviewDemo,
        'colmap-demo':     initColmapDemo,
        'kernel-demo':     initGaussianKernelDemo,
        'projection-demo': initProjectionDemo,
        'tile-demo':       initTileDemo,
        'blending-demo':   initBlendingDemo,
        'density-cards':   initDensityCards,
        'training-demo':   initTrainingDemo,
        'sh-demo':         initSHDemo,
        'mesh-demo':       initMeshExtractionDemo,
    };

    const demoHandles = {};

    // A demo that cannot start (for example without WebGL) must not take the page down.
    const startDemo = (id) => {
        try {
            return demoInits[id](id);
        } catch (error) {
            console.error(`Demo "${id}" failed to start`, error);
            document.getElementById(id).innerHTML = `<p class="demo-error">${t('This demo needs WebGL 2, which is not available in this browser.', '這個展示需要 WebGL 2，但目前的瀏覽器無法使用。')}</p>`;
            return { start() {}, stop() {} };
        }
    };

    const demoObserver = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            const id = entry.target.id;
            if (entry.isIntersecting) {
                if (!demoHandles[id]) {
                    demoHandles[id] = startDemo(id);
                }
                demoHandles[id]?.start();
            } else {
                demoHandles[id]?.stop();
            }
        });
    }, { rootMargin: '150px 0px' });

    Object.keys(demoInits).forEach(id => {
        const el = document.getElementById(id);
        if (el) demoObserver.observe(el);
    });
});
