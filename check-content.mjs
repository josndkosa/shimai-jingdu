#!/usr/bin/env node
/**
 * 《史脉·精读》内容与产物自检脚本 —— 零依赖，node check-content.mjs
 *
 * 用法：
 *   把这个文件放到新仓库根目录，然后：
 *   node check-content.mjs
 *
 * 它检查的是 02 号文件里那几条"硬规则"，眼睛看不出来的东西：
 *   - 每道小测有没有回链锚点（sentenceId 存在且真实存在）
 *   - 每张词卡有没有"出处三件套"（what / why / source / verification）
 *   - 决策推演的每个选项有没有 consequence / historical / verdict
 *   - 有没有"暂无""待填"这类空泛占位
 *   - 页面有没有外链（会破坏断网可用）+ 有没有泄露 API Key
 *
 * 退出码：0 = 全过；1 = 有 ERROR（必须修）；WARN 不阻塞但建议修。
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const ROOT = process.cwd();
const errors = [];
const warns = [];
const ok = [];

const err = (m) => errors.push(m);
const warn = (m) => warns.push(m);
const good = (m) => ok.push(m);

function readJson(rel) {
  const p = join(ROOT, rel);
  if (!existsSync(p)) { warn(`缺文件：${rel}（本轮还没做的话可先忽略）`); return null; }
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch (e) {
    err(`${rel} 不是合法 JSON：${e.message}`);
    return null;
  }
}

// ---------- 1. 读内容 ----------
const passagesFile = readJson('content/passages.json');
const termsFile    = readJson('content/terms.json');
const quizFile     = readJson('content/quiz.json');
const decisionsFile= readJson('content/decisions.json');
const personasFile = readJson('content/personas.json');

const passages  = passagesFile?.passages ?? [];
const terms     = termsFile?.terms ?? [];
const quiz      = quizFile?.quiz ?? [];
const decisions = decisionsFile?.decisions ?? [];

if (passages.length === 0) warn('passages.json 里没有任何段落');
else good(`段落实数：${passages.length}`);

// ---------- 2. 段落 / 句子 ----------
const sentenceById = new Map(); // "passageId#sN" -> 句对象
const passageIds = new Set();

for (const p of passages) {
  const tag = `段落 ${p.id ?? '(无 id)'}`;
  if (!p.id) err(`${tag}：缺 id`);
  if (!p.title) err(`${tag}：缺 title`);
  if (!p.source) err(`${tag}：缺 source（出处）`);
  if (!p.verification) err(`${tag}：缺 verification（核验状态）`);
  if (!p.sentences || !Array.isArray(p.sentences) || p.sentences.length === 0) {
    err(`${tag}：没有 sentences`);
    continue;
  }
  passageIds.add(p.id);

  const ids = new Set();
  for (const s of p.sentences) {
    const st = `${tag} 句 ${s.id ?? '(无 id)'}`;
    if (!s.id) err(`${st}：缺 id`);
    if (ids.has(s.id)) err(`${st}：id 重复`);
    ids.add(s.id);

    if (!('original' in s)) err(`${st}：缺 original 字段（没有原文就显式写 null，不要省略）`);
    if (s.original !== null && typeof s.original === 'string' && s.original.trim() === '')
      err(`${st}：original 是空字符串（没有原文请写 null）`);
    if (!s.modern || !String(s.modern).trim()) err(`${st}：缺 modern（白话）`);
    if (s.modern && s.original && s.modern === s.original)
      err(`${st}：modern 与 original 完全相同（忘了写白话）`);

    sentenceById.set(`${p.id}#${s.id}`, s);

    for (const m of [s.original, s.modern].filter(Boolean)) {
      if (/暂无|待填|TODO|xxx|XXX/.test(m)) err(`${st}：出现占位词「${m.match(/暂无|待填|TODO|xxx|XXX/)[0]}」`);
    }
  }
  good(`${tag}：${p.sentences.length} 句`);
}

// ---------- 3. 词卡 ----------
const termById = new Map(terms.map((t) => [t.id, t]));
const citedTermIds = new Set();

for (const t of terms) {
  const tag = `词卡 ${t.term ?? t.id ?? '(无 id)'}`;
  if (!t.id) err(`${tag}：缺 id`);
  if (!t.term) err(`${tag}：缺 term`);
  if (!t.pinyin) warn(`${tag}：缺 pinyin`);
  if (!t.what || !String(t.what).trim()) err(`${tag}：缺 what（是什么）`);
  if (!t.why || !String(t.why).trim()) err(`${tag}：缺 why（为什么关键）—— 这是产品的价值点`);
  if (!t.source || !String(t.source).trim()) err(`${tag}：缺 source（出处）`);
  if (!t.verification || !String(t.verification).trim()) err(`${tag}：缺 verification（核验状态）`);
  if (!('edition' in t)) warn(`${tag}：缺 edition 字段（没查到就写"待补"，但字段要在）`);
  for (const m of [t.what, t.why].filter(Boolean)) {
    if (/暂无|待填/.test(m)) err(`${tag}：出现占位词`);
  }
}
if (terms.length) good(`词卡实数：${terms.length}`);

// 段落引用的 termId 是否都存在
for (const p of passages) {
  for (const s of p.sentences ?? []) {
    for (const tid of s.termIds ?? []) {
      citedTermIds.add(tid);
      if (!termById.has(tid)) err(`段落 ${p.id} 句 ${s.id}：引用了不存在的词卡 ${tid}`);
    }
  }
  for (const tid of p.termIds ?? []) {
    if (!termById.has(tid)) err(`段落 ${p.id}：termIds 里有不存在的 ${tid}`);
  }
}
// 定义了但没被任何句子引用的词卡
for (const t of terms) {
  if (t.id && !citedTermIds.has(t.id) && !passages.some((p) => (p.termIds ?? []).includes(t.id)))
    warn(`词卡 ${t.term}：没有被任何句子引用（用户点不到它）`);
}

// ---------- 4. 小测 ----------
let quizOk = 0;
for (const q of quiz) {
  const tag = `小测 ${q.id ?? '(无 id)'}`;
  if (!q.id) err(`${tag}：缺 id`);
  if (!q.passageId || !passageIds.has(q.passageId)) err(`${tag}：passageId 不存在`);
  if (!q.sentenceId) err(`${tag}：缺 sentenceId —— 没有回链的题不许进题库`);
  else if (q.passageId && !sentenceById.has(`${q.passageId}#${q.sentenceId}`))
    err(`${tag}：sentenceId「${q.sentenceId}」在该段落里找不到（回链会断）`);

  if (!q.stem || !String(q.stem).trim()) err(`${tag}：缺 stem`);
  if (!Array.isArray(q.options) || q.options.length < 2) err(`${tag}：options 至少 2 个`);
  if (q.options?.some((o) => !String(o).trim())) err(`${tag}：有空选项`);
  if (new Set(q.options ?? []).size !== (q.options ?? []).length) err(`${tag}：选项重复`);
  if (!Number.isInteger(q.answer) || q.answer < 0 || (q.options && q.answer >= q.options.length))
    err(`${tag}：answer 不是合法下标`);
  if (!q.explain || !String(q.explain).trim()) err(`${tag}：缺 explain（解析）`);
  if (q.explain && !/原文|史实|本段|句|见|「/.test(q.explain))
    warn(`${tag}：explain 里没提到原文/依据，建议点出关键句`);
  quizOk++;
}
if (quiz.length) good(`小测实数：${quizOk}（每题都有回链）`);

// ---------- 5. 决策推演 ----------
let stepsTotal = 0;
for (const d of decisions) {
  const tag = `推演 ${d.id ?? '(无 id)'}`;
  if (!d.id) err(`${tag}：缺 id`);
  if (!d.passageId || !passageIds.has(d.passageId)) err(`${tag}：passageId 不存在`);
  if (!d.role) warn(`${tag}：缺 role（玩家扮演谁）`);
  if (!d.setting) err(`${tag}：缺 setting（场景设定）`);
  if (!Array.isArray(d.steps) || d.steps.length === 0) { err(`${tag}：没有 steps`); continue; }

  for (const st of d.steps) {
    stepsTotal++;
    const stag = `${tag} 第 ${st.id ?? '?'} 步`;
    if (!st.situation) err(`${stag}：缺 situation`);
    if (!Array.isArray(st.options) || st.options.length < 2) { err(`${stag}：options 少于 2 个`); continue; }
    for (const o of st.options) {
      const otag = `${stag} 选项 ${o.key ?? '?'}`;
      if (!o.key) err(`${otag}：缺 key`);
      if (!o.text || !String(o.text).trim()) err(`${otag}：缺 text`);
      if (!o.consequence) err(`${otag}：缺 consequence（后果）`);
      if (!o.historical) err(`${otag}：缺 historical（史实对照）`);
      if (!o.verdict) warn(`${otag}：缺 verdict（一句复盘）`);
      // 赛题立意：不许判对错
      if (/回答正确|回答错误|答对了|答错了|得分|得分：|正确答案/.test(String(o.consequence) + String(o.verdict)))
        err(`${otag}：出现"判对错/打分"字样 —— 推演不许判对错，只给代价`);
    }
  }
  // 段落是否指回了这个推演
  const p = passages.find((x) => x.id === d.passageId);
  if (p && p.decisionId !== d.id) warn(`段落 ${p.id} 的 decisionId 与推演 ${d.id} 对不上（入口会断）`);
}
if (decisions.length) good(`推演实数：${decisions.length}（共 ${stepsTotal} 步）`);

// 段落三件套
if (personasFile) {
  const n = Object.keys(personasFile).filter((k) => !['personas'].includes(k)).length;
  good(`人设实数：${n}`);
  for (const [k, v] of Object.entries(personasFile)) {
    if (k === 'personas') continue;
    if (!v.era_point) err(`人设 ${k}：缺 era_point（时代边界，灵魂字段）`);
    if (!v.boundaries) warn(`人设 ${k}：缺 boundaries`);
  }
}

// ---------- 6. 静态产物检查 ----------
const htmlFiles = [];
const jsFiles = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (['node_modules', '.git', '证据', 'docs'].includes(name)) continue;
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) walk(p);
    else if (extname(p) === '.html') htmlFiles.push(p);
    else if (['.js', '.mjs', '.css'].includes(extname(p))) jsFiles.push(p);
  }
})(ROOT);

if (htmlFiles.length === 0) err('根目录下没找到任何 .html —— 产物不可部署');
else good(`HTML 文件：${htmlFiles.length}`);

const EXTERNAL = /(?:src|href)\s*=\s*["']https?:\/\/[^"']+/gi;
const RAW_URL = /https?:\/\/(?!www\.w3\.org)[^\s"')\]<>]+/gi;
let extHits = 0;
for (const f of [...htmlFiles, ...jsFiles]) {
  const txt = readFileSync(f, 'utf8');
  const rel = f.replace(ROOT + '', '').replace(/^\\/, '');

  // 外链（会破坏"断网可用"）
  const m = txt.match(EXTERNAL);
  if (m) { extHits += m.length; warn(`${rel}：有 ${m.length} 处外链资源（src/href）——断网会挂，单文件版必须内联`); }

  // Key 泄露
  const keyish = txt.match(/(sk-[A-Za-z0-9]{16,})|(api[_-]?key\s*[:=]\s*["'][A-Za-z0-9\-_]{20,}["'])/gi);
  if (keyish) err(`${rel}：疑似硬编码 API Key（${keyish[0].slice(0, 12)}…）——必须改为 localStorage 读取`);

  // 前端 console 打印敏感
  if (/console\.(log|info|debug)\([^)]*\b(key|token|secret)\b/i.test(txt))
    warn(`${rel}：console 里可能打印了 key/token`);
}
if (extHits === 0) good('无外链资源（断网可用性 OK）');

// 单文件版是否已生成
const single = readdirSync(ROOT).filter((f) => /单文件.*\.html$/.test(f) || /single.*\.html$/i.test(f));
if (single.length) good(`单文件版：${single.join(', ')}`);
else warn('还没生成单文件版 HTML（R06 的任务；12/21 前必须有）');

// ---------- 7. 汇总 ----------
console.log('\n──────────────── 自检结果 ────────────────');
for (const x of ok) console.log('  ✓ ' + x);
if (warns.length) {
  console.log('\n  ⚠ 提醒（不阻塞，但建议修）：');
  for (const w of warns) console.log('     - ' + w);
}
if (errors.length) {
  console.log('\n  ✗ 必须修的错误：');
  for (const e of errors) console.log('     - ' + e);
  console.log(`\n结果：${errors.length} 个错误 / ${warns.length} 个提醒`);
  console.log('先修错误再提交 —— 这些正是 02 号文件里那几条硬规则。\n');
  process.exit(1);
}
console.log(`\n结果：0 错误 / ${warns.length} 个提醒 —— 内容层可以交了。\n`);
process.exit(0);
