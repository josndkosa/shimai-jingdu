/* ============================================================
   史脉·精读 · 应用逻辑（R00：外壳 + 路由 + 数据加载 + 首页）
   纯原生 ES Module，无任何依赖。
   ============================================================ */

// ---------- 本机存储（localStorage 不可用时降级为不记录） ----------
const store = (() => {
  let usable = true;
  const mem = new Map();
  try {
    const k = '__sjd_probe__';
    localStorage.setItem(k, '1');
    localStorage.removeItem(k);
  } catch (e) {
    usable = false;
  }
  return {
    usable,
    get(key, fallback) {
      try {
        const raw = usable ? localStorage.getItem(key) : mem.get(key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch (e) { return fallback; }
    },
    set(key, value) {
      const raw = JSON.stringify(value);
      if (usable) { try { localStorage.setItem(key, raw); } catch (e) { /* 忽略配额错误 */ } }
      else mem.set(key, raw);
    },
    remove(key) {
      if (usable) { try { localStorage.removeItem(key); } catch (e) {} }
      else mem.delete(key);
    }
  };
})();

const STORE_KEYS = {
  seenSent: (pid) => `sjd.sent.${pid}`,   // 已点过的句
  readTerms: 'sjd.terms',                  // 已看过的词
  decisionDone: (did) => `sjd.decide.${did}`,
  wrongQuiz: 'sjd.wrong',                  // { passageId: [questionId] }
  llm: 'sjd.llm'                           // { baseUrl, apiKey, model }
};

// ---------- 全局数据 ----------
const state = {
  data: null,        // { passages, terms, decisions, quiz, personas }
  error: null,
  route: { view: 'home', id: null, params: {} }
};

const CONTENT_FILES = ['passages', 'terms', 'decisions', 'quiz', 'personas'];

async function loadContent() {
  try {
    const entries = await Promise.all(CONTENT_FILES.map(async (name) => {
      const res = await fetch(`content/${name}.json`);
      if (!res.ok) throw new Error(`${name}.json 加载失败（HTTP ${res.status}）`);
      return [name, await res.json()];
    }));
    const data = Object.fromEntries(entries);
    data.termsById = new Map((data.terms?.terms ?? []).map((t) => [t.id, t]));
    data.passagesById = new Map((data.passages?.passages ?? []).map((p) => [p.id, p]));
    data.decisionsById = new Map((data.decisions?.decisions ?? []).map((d) => [d.id, d]));
    state.data = data;
    state.error = null;
  } catch (e) {
    state.data = null;
    state.error = e;
  }
}

// ---------- 工具 ----------
const $view = () => document.getElementById('view');

function el(tag, attrs = {}, ...rest) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v; // 仅用于数据内的受控 HTML 片段
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const c of rest.flat(Infinity)) {
    if (c == null) continue;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// ---------- 路由 ----------
function parseHash() {
  const hash = location.hash.replace(/^#/, '') || '/home';
  const [pathPart, queryPart] = hash.split('?');
  const segs = pathPart.split('/').filter(Boolean);
  const params = Object.fromEntries(new URLSearchParams(queryPart || ''));
  if (segs[0] === 'read' && segs[1]) return { view: 'read', id: segs[1], params };
  if (segs[0] === 'decide' && segs[1]) return { view: 'decide', id: segs[1], params };
  if (segs[0] === 'quiz' && segs[1]) return { view: 'quiz', id: segs[1], params };
  if (segs[0] === 'settings') return { view: 'settings', id: null, params };
  return { view: 'home', id: null, params };
}

function navigate(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

async function render() {
  state.route = parseHash();
  const view = $view();
  if (!state.data && !state.error) {
    renderLoading(view);
    return;
  }
  if (state.error) {
    renderError(view);
    updateTopbar();
    return;
  }
  switch (state.route.view) {
    case 'read': renderRead(view); break;
    case 'decide': renderDecide(view); break;
    case 'quiz': renderQuiz(view); break;
    case 'settings': renderSettings(view); break;
    default: renderHome(view);
  }
  updateTopbar();
}

function renderLoading(view) {
  view.replaceChildren(
    el('div', { class: 'state-block state-loading', text: '正在展开书卷 ……' })
  );
}

function renderError(view) {
  view.replaceChildren(
    el('div', { class: 'state-block state-error' },
      el('div', { 'aria-hidden': 'true', html: inkwellSvg() }),
      el('h2', { text: '数据加载失败，请刷新重试' }),
      el('p', { text: '可能是网络中断或内容文件缺失。本站为纯静态站点，刷新即可重新加载；若反复出现，请检查 content/ 目录下的数据文件是否完整。' }),
      el('button', {
        class: 'card-start',
        text: '重新加载',
        onclick: async () => {
          state.error = null;
          renderLoading($view());
          await loadContent();
          render();
        }
      })
    )
  );
}

function inkwellSvg() {
  return `<svg width="56" height="56" viewBox="0 0 56 56" fill="none" aria-hidden="true">
    <rect x="10" y="6" width="36" height="44" rx="3" stroke="#a33b34" stroke-width="2"/>
    <line x1="10" y1="14" x2="46" y2="14" stroke="#a33b34" stroke-width="2"/>
    <line x1="16" y1="24" x2="40" y2="24" stroke="#d8cfbb" stroke-width="2"/>
    <line x1="16" y1="32" x2="40" y2="32" stroke="#d8cfbb" stroke-width="2"/>
    <line x1="16" y1="40" x2="32" y2="40" stroke="#d8cfbb" stroke-width="2"/>
  </svg>`;
}

function renderMissing(view, what) {
  view.replaceChildren(
    el('div', { class: 'state-block state-error' },
      el('h2', { text: '数据缺失' }),
      el('p', { text: `找不到${what}，请从首页重新进入。` }),
      el('a', { class: 'card-start', href: '#/home', text: '回到首页' })
    )
  );
}

// ---------- 顶栏 ----------
function updateTopbar() {
  const navPassage = document.getElementById('nav-passage');
  const navProgress = document.getElementById('nav-progress');
  const fill = document.getElementById('progress-fill');
  const text = document.getElementById('progress-text');
  const track = navProgress?.querySelector('.progress-track');

  const pid = state.route.id;
  const passage = pid ? state.data?.passagesById?.get(pid) : null;

  if (!passage) {
    navPassage.textContent = state.route.view === 'settings' ? '设置' : '';
    navProgress.hidden = true;
    return;
  }
  navPassage.textContent = passage.title;
  const prog = passageProgress(passage);
  navProgress.hidden = false;
  fill.style.width = `${prog.percent}%`;
  text.textContent = prog.label;
  track.setAttribute('aria-valuenow', String(prog.percent));
  track.setAttribute('aria-valuetext', prog.label);
}

function passageProgress(passage) {
  const total = passage.sentences.length;
  const seen = store.get(STORE_KEYS.seenSent(passage.id), []);
  const readTerms = (store.get(STORE_KEYS.readTerms, []))
    .filter((tid) => passage.termIds.includes(tid)).length;
  const done = store.get(STORE_KEYS.decisionDone(passage.decisionId), false);
  const percent = total ? Math.round(seen.length / total * 100) : 0;
  const parts = [`读完 ${seen.length}/${total} 句`, `看过 ${readTerms} 词`];
  if (passage.decisionId) parts.push(done ? '推演已完成' : '推演未完成');
  return { percent, label: parts.join(' · ') };
}

// ---------- 首页 ----------
function renderHome(view) {
  const passages = state.data.passages?.passages ?? [];
  const wrongMap = store.get(STORE_KEYS.wrongQuiz, {});

  const cards = passages.map((p) => {
    const wrong = (wrongMap[p.id] ?? []).length;
    return el('li', {},
      el('article', { class: 'passage-card', 'aria-label': p.title },
        el('span', { class: 'card-era', text: p.era }),
        el('h2', { text: p.title }),
        el('p', { class: 'card-hook', text: p.hook }),
        el('div', { class: 'card-meta' },
          el('span', { text: `共 ${p.sentences.length} 句` }),
          el('span', { text: `词卡 ${p.termIds.length} 张` }),
          wrong > 0 ? el('span', { class: 'card-wrong', text: `有 ${wrong} 道错题待复习` }) : null
        ),
        el('button', {
          class: 'card-start',
          text: '开始精读',
          onclick: () => navigate(`#/read/${p.id}`)
        })
      )
    );
  });

  view.replaceChildren(
    el('div', { class: 'home-hero' },
      el('h1', { text: '把一段史料读透' }),
      el('p', {
        text: '原文与白话逐句对读，疑难词随点随拆，可以站进历史现场做一次抉择。全部原文出自《明史》，出处与核验状态附于每句之下。'
      })
    ),
    el('ul', { class: 'card-list' }, cards),
    store.usable ? null : el('p', {
      class: 'privacy-note',
      text: '本机记录不可用（隐私模式）：进度与错题不会被保存，其余功能不受影响。'
    })
  );
}

// ---------- 对读页（R01） ----------
const VIEW_MODES = [
  { key: 'both', label: '原文+白话' },
  { key: 'orig', label: '只看原文' },
  { key: 'modern', label: '只看白话' }
];

function buildHash(route) {
  const base = route.view === 'read' ? `#/read/${route.id}` : '#/home';
  const qs = new URLSearchParams(route.params);
  const q = qs.toString();
  return q ? `${base}?${q}` : base;
}

function setRouteParam(key, value) {
  const route = state.route;
  if (value == null) delete route.params[key];
  else route.params[key] = value;
  const next = buildHash(route);
  if (location.hash === next) render();
  else location.hash = next;
}

// 就地更新 hash（不触发重渲染），用于句子锚点
function replaceRouteParam(key, value) {
  const route = state.route;
  if (value == null) delete route.params[key];
  else route.params[key] = value;
  history.replaceState(null, '', buildHash(route));
}

function renderRead(view) {
  const passage = state.data.passagesById.get(state.route.id);
  if (!passage) return renderMissing(view, `段落「${state.route.id}」`);

  // 视图模式（存 hash，切换不重置高亮）
  const mode = VIEW_MODES.some((m) => m.key === state.route.params.view)
    ? state.route.params.view : 'both';

  const modeBtns = VIEW_MODES.map((m) =>
    el('button', {
      class: 'mode-btn',
      text: m.label,
      'aria-pressed': String(m.key === mode),
      onclick: () => setRouteParam('view', m.key === 'both' ? null : m.key)
    })
  );

  const rows = passage.sentences.map((s) => sentenceRow(passage, s));

  view.replaceChildren(
    el('div', { class: 'read-head' },
      el('h1', { text: passage.title }),
      el('div', { class: 'read-era', text: passage.era }),
      el('p', { class: 'read-backdrop', text: passage.backdrop ?? '' }),
      el('p', { class: 'read-source', text: `出处：${passage.source}` }),
      el('details', { class: 'read-verify' },
        el('summary', { text: '出处与核验' }),
        el('dl', {},
          el('dt', { text: '版本' }), el('dd', { text: passage.edition ?? '待补' }),
          el('dt', { text: '核验' }), el('dd', { text: passage.verification ?? '待补' })
        )
      )
    ),
    el('div', { class: 'read-toolbar', role: 'group', 'aria-label': '显示方式' }, modeBtns),
    el('div', {
      class: `sentences mode-${mode}`,
      'aria-label': '逐句对读'
    }, rows)
  );

  // 初始高亮：#/read/:id?s=sN
  const target = state.route.params.s;
  if (target) {
    const row = view.querySelector(`[data-sid="${CSS.escape(target)}"]`);
    if (row) {
      setActiveSentence(view, passage, target);
      requestAnimationFrame(() => row.scrollIntoView({ block: 'center' }));
    }
  }
}

// 词卡候选匹配串：全词、括号内外、斜杠/顿号分隔段，按长度优先（termIds 为准，不猜词）
function termCandidates(term) {
  const parts = new Set();
  parts.add(term);
  const m = term.match(/^(.*?)（(.*?)）$/);
  if (m) { if (m[1]) parts.add(m[1]); if (m[2]) parts.add(m[2]); }
  term.split(/[\/，,、\s]+/).forEach((p) => { if (p) parts.add(p); });
  return [...parts].filter((p) => p.length >= 2).sort((a, b) => b.length - a.length);
}

function isTermRead(termId) {
  return store.get(STORE_KEYS.readTerms, []).includes(termId);
}

function markTermRead(termId) {
  const list = store.get(STORE_KEYS.readTerms, []);
  if (!list.includes(termId)) {
    list.push(termId);
    store.set(STORE_KEYS.readTerms, list);
    updateTopbar();
  }
  document.querySelectorAll(`.term-link[data-term-id="${CSS.escape(termId)}"]`)
    .forEach((b) => b.classList.add('read'));
}

// 把一句原文渲染成 文本 + 可点词 + 注释 的段落
function renderOriginal(passage, s) {
  const origP = el('p', {});
  const text = s.original ?? '';

  if (!text) {
    origP.appendChild(document.createTextNode('（本段据《明史》转述，无原文摘录）'));
  } else {
    // 依 termIds 在原文中定位（找不到的词以〔词〕形附在句尾，不做正则猜测）
    let cursor = 0;
    const missing = [];
    for (const tid of s.termIds ?? []) {
      const t = state.data.termsById.get(tid);
      if (!t) continue;
      let hit = null;
      for (const cand of termCandidates(t.term)) {
        const idx = text.indexOf(cand, cursor);
        if (idx >= 0) { hit = { start: idx, end: idx + cand.length, label: cand }; break; }
      }
      if (hit) {
        if (hit.start > cursor) origP.appendChild(document.createTextNode(text.slice(cursor, hit.start)));
        origP.appendChild(termButton(t, tid, hit.label, false, passage, s.id));
        cursor = hit.end;
      } else {
        missing.push(t);
      }
    }
    if (cursor < text.length) origP.appendChild(document.createTextNode(text.slice(cursor)));
    for (const t of missing) {
      const label = termCandidates(t.term).at(-1) ?? t.term;
      origP.appendChild(termButton(t, t.id, label, true, passage, s.id));
    }
  }

  if (s.note) {
    const noteText = el('p', { class: 'note-text', text: s.note, hidden: true });
    const noteBtn = el('button', {
      class: 'note-mark',
      text: '注',
      'aria-expanded': 'false',
      'aria-label': `查看第 ${s.id} 句注释`,
      onclick: (ev) => {
        ev.stopPropagation();
        const open = noteText.hidden;
        noteText.hidden = !open;
        noteBtn.setAttribute('aria-expanded', String(open));
      }
    });
    origP.appendChild(noteBtn);
    origP.appendChild(noteText);
  }
  return origP;
}

function termButton(t, termId, label, fallback, passage, sid) {
  return el('button', {
    class: fallback ? 'term-link term-fallback' : 'term-link',
    'data-term-id': termId,
    text: fallback ? `〔${label}〕` : label,
    'aria-haspopup': 'dialog',
    'aria-label': `查看词卡：${t.term}`,
    onclick: (ev) => {
      ev.stopPropagation();
      openTermDrawer(termId, sid, passage, ev.currentTarget);
    }
  });
}

// ---------- 词卡抽屉（R02） ----------
let drawerCtx = null;

function escHandler(ev) {
  if (ev.key === 'Escape') closeTermDrawer();
}

function openTermDrawer(termId, sentenceId, passage, trigger) {
  closeTermDrawer();
  const t = state.data.termsById.get(termId);
  if (!t) return;

  const overlay = el('div', { class: 'drawer-overlay', onclick: () => closeTermDrawer() });
  const drawer = el('aside', {
    class: 'term-drawer',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'drawer-title',
    tabindex: '-1'
  },
    el('button', {
      class: 'drawer-close',
      text: '✕',
      'aria-label': '关闭词卡',
      onclick: () => closeTermDrawer()
    }),
    el('div', { class: 'drawer-head' },
      el('div', { class: 'drawer-pinyin', text: t.pinyin ?? '' }),
      el('h2', { id: 'drawer-title', text: t.term })
    ),
    el('div', { class: 'drawer-block' },
      el('span', { class: 'drawer-label', text: '是什么' }),
      el('p', { class: 'drawer-what', text: t.what })
    ),
    el('div', { class: 'drawer-block' },
      el('span', { class: 'drawer-label', text: '为什么关键' }),
      el('p', { class: 'drawer-why', text: t.why })
    ),
    el('dl', { class: 'drawer-source' },
      el('dt', { text: '出处' }), el('dd', { text: t.source ?? '待补' }),
      el('dt', { text: '版本' }), el('dd', { text: t.edition ?? '待补' }),
      el('dt', { text: '核验' }), el('dd', { text: t.verification ?? '待补' })
    ),
    t.dispute ? el('div', { class: 'drawer-dispute' },
      el('span', { class: 'drawer-label', text: '争议' }),
      el('p', { text: t.dispute, style: 'margin:0;' })
    ) : null,
    el('button', {
      class: 'drawer-back',
      text: '回到原文这句',
      onclick: () => {
        closeTermDrawer();
        backToSentence(passage, sentenceId);
      }
    })
  );

  document.body.append(overlay, drawer);
  document.body.classList.add('no-scroll');
  requestAnimationFrame(() => {
    overlay.classList.add('show');
    drawer.classList.add('show');
  });
  drawer.focus();
  document.addEventListener('keydown', escHandler);
  markTermRead(termId);
  drawerCtx = { overlay, drawer, trigger };
}

function closeTermDrawer() {
  if (!drawerCtx) return;
  const { overlay, drawer, trigger } = drawerCtx;
  document.removeEventListener('keydown', escHandler);
  overlay.remove();
  drawer.remove();
  document.body.classList.remove('no-scroll');
  drawerCtx = null;
  if (trigger && trigger.isConnected) trigger.focus();
}

function backToSentence(passage, sid) {
  const container = document.querySelector('.sentences');
  if (!container) return;
  setActiveSentence(container, passage, sid);
  replaceRouteParam('s', sid);
  const row = container.querySelector(`[data-sid="${CSS.escape(sid)}"]`);
  if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function sentenceRow(passage, s) {
  const origP = renderOriginal(passage, s);

  const row = el('div', {
    class: 's-row',
    'data-sid': s.id,
    role: 'button',
    tabindex: '0',
    'aria-label': `第 ${s.id} 句：点按以对照定位`
  },
    el('span', { class: 's-id', text: s.id }),
    el('div', { class: 's-cell s-orig' }, origP),
    el('div', { class: 's-cell s-mod' }, el('p', { text: s.modern }))
  );

  const activate = () => {
    setActiveSentence(row.closest('.sentences'), passage, s.id);
    replaceRouteParam('s', s.id);
  };
  row.addEventListener('click', activate);
  row.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      activate();
    }
  });
  return row;
}

function setActiveSentence(container, passage, sid) {
  container.querySelectorAll('.s-row.active').forEach((r) => r.classList.remove('active'));
  const row = container.querySelector(`[data-sid="${CSS.escape(sid)}"]`);
  if (!row) return;
  row.classList.add('active');
  // 记录"读过这句"（进度条用）
  const key = STORE_KEYS.seenSent(passage.id);
  const seen = store.get(key, []);
  if (!seen.includes(sid)) {
    seen.push(sid);
    store.set(key, seen);
    updateTopbar();
  }
}

// ---------- 占位视图（后续轮次补齐） ----------
function renderDecide(view) {
  renderMissing(view, '决策推演（尚未开放）');
}

function renderQuiz(view) {
  renderMissing(view, '小测（尚未开放）');
}

function renderSettings(view) {
  view.replaceChildren(
    el('div', { class: 'state-block' },
      el('h2', { text: '设置（尚未开放）' }),
      el('a', { class: 'card-start', href: '#/home', text: '回到首页' })
    )
  );
}

// ---------- 启动 ----------
window.addEventListener('hashchange', render);
window.addEventListener('DOMContentLoaded', async () => {
  renderLoading($view());
  await loadContent();
  render();
});
