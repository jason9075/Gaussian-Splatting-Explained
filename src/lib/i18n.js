// Demos share one codebase between index.html and index_zh.html.
// The page language decides which string a demo shows.
const isZh = document.documentElement.lang.toLowerCase().startsWith('zh');

export const t = (en, zh) => (isZh ? zh : en);
