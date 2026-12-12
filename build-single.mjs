#!/usr/bin/env node
/**
 * 《史脉·精读》单文件打包 —— Node 原生，零依赖
 *   node build-single.mjs
 *
 * 产出：根目录 史脉精读-单文件版.html
 *  - 5 个 content/*.json 内联为 window.__SJD_DATA__（app.js 检测到后不再 fetch）
 *  - assets/styles.css 内联进 <head>
 *  - assets/app.js 内联进 <script type="module">
 *  - file:// 双击即可用，断网可用
 */
import { readFileSync, writeFileSync, statSync } from 'node:fs';

const read = (f) => readFileSync(f, 'utf8');

const JSON_FILES = ['passages', 'terms', 'decisions', 'quiz', 'personas'];

const data = {};
for (const name of JSON_FILES) {
  data[name] = JSON.parse(read(`content/${name}.json`));
}

// </script> 防闭合：把 JSON 里的 < 转义
const dataJson = JSON.stringify(data).replace(/</g, '\\u003c');
const dataScript = `<script>window.__SJD_DATA__ = ${dataJson};</script>`;

const css = read('assets/styles.css');
const js = read('assets/app.js');

let html = read('index.html');

const stylesheetTag = '<link rel="stylesheet" href="assets/styles.css">';
if (!html.includes(stylesheetTag)) {
  console.error('✗ index.html 里找不到样式表链接，打包中止');
  process.exit(1);
}
html = html.replace(stylesheetTag, () => `<style>\n${css}\n</style>`);

const moduleTag = '<script type="module" src="assets/app.js"></script>';
if (!html.includes(moduleTag)) {
  console.error('✗ index.html 里找不到模块脚本标签，打包中止');
  process.exit(1);
}
// 用函数形式替换，避免 $& 等替换模式被误解析
html = html.replace(moduleTag, () => `${dataScript}\n<script type="module">\n${js}\n</script>`);

const OUT = '史脉精读-单文件版.html';
writeFileSync(OUT, html);
const bytes = statSync(OUT).size;
console.log(`✓ 已生成 ${OUT}`);
console.log(`  体积：${(bytes / 1024).toFixed(1)} KB（${bytes} 字节）`);
if (bytes > 500 * 1024) {
  console.warn('⚠ 超过 500KB，考虑压缩内容或样式');
}
