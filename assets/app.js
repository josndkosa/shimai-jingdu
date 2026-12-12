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

function buildData(raw) {
  const data = { ...raw };
  data.termsById = new Map((data.terms?.terms ?? []).map((t) => [t.id, t]));
  data.passagesById = new Map((data.passages?.passages ?? []).map((p) => [p.id, p]));
  data.decisionsById = new Map((data.decisions?.decisions ?? []).map((d) => [d.id, d]));
  return data;
}

async function loadContent() {
  // 单文件版：内容已内联（build-single.mjs 注入 window.__SJD_DATA__），无需 fetch
  if (window.__SJD_DATA__) {
    try {
      state.data = buildData(window.__SJD_DATA__);
      state.error = null;
    } catch (e) {
      state.data = null;
      state.error = e;
    }
    return;
  }
  try {
    const entries = await Promise.all(CONTENT_FILES.map(async (name) => {
      const res = await fetch(`content/${name}.json`);
      if (!res.ok) throw new Error(`${name}.json 加载失败（HTTP ${res.status}）`);
      return [name, await res.json()];
    }));
    state.data = buildData(Object.fromEntries(entries));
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
  // 路由切换时收起浮层，避免面板跨页面残留
  closeTermDrawer();
  closeChat();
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
  // 小屏用短标签，避免顶栏溢出
  const compact = window.matchMedia('(max-width: 640px)').matches;
  text.textContent = compact ? prog.shortLabel : prog.label;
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
  return { percent, label: parts.join(' · '), shortLabel: `${seen.length}/${total} 句` };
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

  // 段落底部出口：决策推演（R04）与小测（R05）
  const hasDecision = passage.decisionId && state.data.decisionsById.has(passage.decisionId);
  const quizCount = (state.data.quiz?.quiz ?? []).filter((q) => q.passageId === passage.id).length;
  const passageFoot = el('div', { class: 'decide-actions', style: 'margin-top:28px;' },
    hasDecision ? el('button', {
      class: 'btn-primary',
      text: `站进${eraHead(passage.era)}`,
      onclick: () => navigate(`#/decide/${passage.decisionId}`)
    }) : null,
    quizCount > 0 ? el('button', {
      class: 'btn-ghost',
      text: `测一测（${quizCount} 题）`,
      onclick: () => navigate(`#/quiz/${passage.id}`)
    }) : null
  );

  // 浮起入口：问XX（人设存在时才显示）
  document.querySelectorAll('.chat-fab').forEach((n) => n.remove());
  const persona = state.data.personas?.[passage.figure];
  const fab = persona ? el('button', {
    class: 'chat-fab',
    text: `问${personaShortName(persona)}`,
    'aria-haspopup': 'dialog',
    onclick: (ev) => openChat(passage, ev.currentTarget)
  }) : null;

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
    }, rows),
    passageFoot,
    fab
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

// ---------- 人物追问（R03） ----------
let chatCtx = null;

function chatEscHandler(ev) {
  if (ev.key === 'Escape') closeChat();
}

function personaShortName(p) {
  return (p.name ?? '').replace(/（.*?）$/, '').trim();
}

function eraPointHead(p) {
  return (p.era_point ?? '').split(/[，。]/)[0].replace(/^对话时点为/, '');
}

function normalizeQ(s) {
  return String(s)
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .toLowerCase()
    .replace(/[\s！？。，、；：""''「」『』（）\[\]()·—\-]/g, '');
}

// 离线剧本匹配：全角转半角、去空白后按 triggers 命中，命中词最长优先
function matchOffline(persona, input) {
  const q = normalizeQ(input);
  let best = null;
  for (const g of persona.offline ?? []) {
    for (const trig of g.triggers ?? []) {
      const t = normalizeQ(trig);
      if (t && q.includes(t) && (!best || t.length > best.trigLen)) {
        best = { g, trigLen: t.length };
      }
    }
  }
  return best ? best.g : null;
}

function onlineCfg() {
  const cfg = store.get(STORE_KEYS.llm, {});
  return (cfg.baseUrl && cfg.apiKey && cfg.model) ? cfg : null;
}

function openChat(passage, trigger) {
  closeChat();
  const persona = state.data.personas?.[passage.figure];
  const cfgReady = !!onlineCfg();
  chatCtx = {
    persona,
    passage,
    trigger,
    mode: 'offline',
    history: [],
    sending: false
  };

  const log = el('div', { class: 'chat-log', 'aria-live': 'polite' });
  const input = el('input', {
    type: 'text',
    placeholder: `向${persona ? personaShortName(persona) : '人物'}提问 ……`,
    'aria-label': '输入问题'
  });
  const sendBtn = el('button', { class: 'chat-send', text: '发送', type: 'submit' });
  const badge = el('span', { class: 'chat-badge offline', text: '离线剧本模式' });

  const form = el('form', { class: 'chat-form' }, input, sendBtn);
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    void submitChat();
  });

  const chips = el('div', { class: 'chat-chips', 'aria-label': '一键测试句' },
    (persona?.tests ?? []).map((q) =>
      el('button', {
        class: 'chat-chip',
        type: 'button',
        text: q,
        onclick: () => {
          if (chatCtx.sending) return;
          input.value = q;
          void submitChat();
        }
      })
    )
  );

  const head = el('div', { class: 'chat-head' },
    el('div', { class: 'row1' },
      el('h2', { id: 'chat-title', text: persona ? `问${personaShortName(persona)}` : '人物追问' }),
      el('div', { style: 'display:flex;align-items:center;gap:10px;' },
        badge,
        el('button', {
          class: 'drawer-close',
          text: '✕',
          'aria-label': '关闭对话面板',
          onclick: () => closeChat()
        })
      )
    ),
    persona ? el('div', { class: 'chat-era', text: eraPointHead(persona) }) : null,
    cfgReady ? el('div', { class: 'row1', style: 'margin-top:6px;' },
      el('button', {
        class: 'chat-chip', type: 'button', text: '离线剧本',
        onclick: () => setChatMode('offline')
      }),
      el('button', {
        class: 'chat-chip', type: 'button', text: '在线模式',
        onclick: () => setChatMode('online')
      })
    ) : el('p', { class: 'chat-offline-hint' },
      '当前为离线剧本模式（不联网）。想连真模型，可在',
      el('a', { href: '#/settings', text: '设置' }),
      '里填入自己的 API Key（只存本机浏览器）。'
    )
  );

  const panel = el('section', {
    class: 'chat-panel',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'chat-title',
    tabindex: '-1'
  }, head, log, chips, form);

  if (!persona) {
    log.append(el('div', { class: 'msg figure' },
      el('div', { class: 'bubble', text: '未找到本段对应的人物数据（personas.json 缺失该人设）。' })
    ));
  }

  document.body.append(panel);
  document.body.classList.add('no-scroll');
  requestAnimationFrame(() => panel.classList.add('show'));
  input.focus();
  document.addEventListener('keydown', chatEscHandler);
  Object.assign(chatCtx, { panel, log, input, sendBtn, badge });
}

function setChatMode(mode) {
  if (!chatCtx) return;
  chatCtx.mode = mode;
  chatCtx.badge.textContent = mode === 'online' ? '在线模式' : '离线剧本模式';
  chatCtx.badge.className = `chat-badge ${mode === 'online' ? 'online' : 'offline'}`;
}

async function submitChat() {
  if (!chatCtx || chatCtx.sending) return;
  const { input, log } = chatCtx;
  const text = input.value.trim();
  if (!text) return;
  appendUserMsg(text);
  input.value = '';
  if (chatCtx.mode === 'online') {
    await sendOnline(text);
  } else {
    appendOfflineReply(text);
  }
}

function scrollLog() {
  if (chatCtx) chatCtx.log.scrollTop = chatCtx.log.scrollHeight;
}

function appendUserMsg(text) {
  chatCtx.log.append(el('div', { class: 'msg user' }, el('div', { class: 'bubble', text })));
  scrollLog();
}

function appendFigureMsg({ text, boundary, cites, offline, failed }) {
  const persona = chatCtx.persona;
  let bubbleText = text;
  if (boundary && persona) {
    bubbleText += `\n（本人物只知道到${eraPointHead(persona)}，此后之事一概不知）`;
  }
  const msg = el('div', { class: 'msg figure' },
    boundary ? el('span', { class: 'boundary-tag', text: '时代边界' }) : null,
    el('div', { class: 'bubble', text: bubbleText }),
    offline ? el('span', { class: 'offline-note', text: '（离线剧本·非模型生成）' }) : null,
    el('div', { class: 'cites' }, citesBlock(cites, offline, failed))
  );
  chatCtx.log.append(msg);
  scrollLog();
}

function citesBlock(cites, offline, failed) {
  if (failed) return [];
  const passage = chatCtx.passage;
  const sids = (cites ?? []).filter((s) => state.data.passagesById
    .get(passage.id)?.sentences.some((x) => x.id === s));
  if (sids.length === 0) {
    return offline
      ? [el('span', { class: 'no-cite', text: '依据材料：本条为背景知识，不出自本段材料' })]
      : [el('span', { class: 'no-cite', text: '未标注引用（在线模式）' })];
  }
  return [
    el('span', { text: '依据材料：' }),
    ...sids.map((sid) => el('button', {
      type: 'button',
      text: sid,
      'aria-label': `跳到原文 ${sid}`,
      onclick: () => {
        closeChat();
        backToSentence(passage, sid);
      }
    }))
  ];
}

function appendOfflineReply(inputText) {
  const persona = chatCtx.persona;
  if (!persona) return;
  const g = matchOffline(persona, inputText);
  appendFigureMsg({
    text: g ? g.answer : persona.fallback,
    boundary: !!g?.boundary,
    cites: g ? (g.cites ?? []) : [],
    offline: true
  });
  chatCtx.history.push({ role: 'user', content: inputText });
  chatCtx.history.push({ role: 'assistant', content: g ? g.answer : persona.fallback });
}

// 在线模式：直连用户填写的 OpenAI 兼容接口
function buildSystemPrompt(persona, passage) {
  const lines = [
    `你在扮演一位历史人物，与用户对话。人设如下：`,
    `姓名：${persona.name}`,
    `对话时点：${persona.era_point}`,
    `语气：${persona.voice}`,
    `立场：${persona.stance}`,
    `边界（必须严格遵守）：${persona.boundaries}`,
    `本段史料（《明史》）逐句编号如下，供你引用：`,
    ...passage.sentences.map((s) => `${s.id}：${s.original}`),
    `回答要求：`,
    `1. 始终用该人物的口吻回答，不跳出角色。`,
    `2. 用户问到对话时点之后的事，必须明确表示不知，并说明自己只知道到哪一年，绝不预言。`,
    `3. 遇到不认识的现代词汇，先反问对方是什么意思。`,
    `4. 若回答引用了本段材料，请在回复最末尾另起一行输出标记，格式形如：[引用: s1,s2]`
  ];
  return lines.join('\n');
}

async function callLlm(cfg, messages, maxTokens) {
  let res;
  const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature: 0.7,
        ...(maxTokens ? { max_tokens: maxTokens } : {})
      })
    });
  } catch (e) {
    const err = new Error(`网络失败：无法连接到 ${cfg.baseUrl}。请检查网络与地址是否正确。`);
    err.kind = 'network';
    throw err;
  }
  if (!res.ok) {
    let detail = '';
    try {
      const j = await res.json();
      detail = j?.error?.message ?? j?.message ?? '';
    } catch (e) { /* 上游非 JSON 响应 */ }
    const err = new Error(`上游返回错误（HTTP ${res.status}）${detail ? '：' + detail : ''}。请检查 Key 与模型名是否正确。`);
    err.kind = 'upstream';
    throw err;
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    const err = new Error('上游返回了无法解析的响应结构。');
    err.kind = 'upstream';
    throw err;
  }
  return content;
}

function parseCitations(content) {
  const m = content.match(/\[\s*引用\s*[:：]\s*([^\]]*?)\s*\]\s*$/);
  if (!m) return { body: content.trim(), sids: [] };
  return {
    body: content.slice(0, m.index).trim(),
    sids: m[1].match(/s\d+/g) ?? []
  };
}

async function sendOnline(text) {
  const ctx = chatCtx;
  const { persona, passage } = ctx;
  const cfg = onlineCfg();
  ctx.sending = true;
  ctx.sendBtn.disabled = true;

  const typing = el('div', { class: 'msg figure' },
    el('span', { class: 'chat-typing', text: '…… 正在请求模型' }));
  ctx.log.append(typing);
  scrollLog();

  try {
    if (!cfg) {
      const err = new Error('未填写在线模式配置。请到「设置」填入接口地址、API Key 与模型名（只存本机浏览器）。');
      err.kind = 'nokey';
      throw err;
    }
    ctx.history.push({ role: 'user', content: text });
    const messages = [
      { role: 'system', content: buildSystemPrompt(persona, passage) },
      ...ctx.history.slice(-12)
    ];
    const content = await callLlm(cfg, messages);
    const { body, sids } = parseCitations(content);
    ctx.history.push({ role: 'assistant', content });
    if (chatCtx === ctx) {
      typing.remove();
      appendFigureMsg({ text: body, boundary: false, cites: sids, offline: false });
    }
  } catch (err) {
    if (chatCtx === ctx) {
      typing.remove();
      appendFigureMsg({ text: `【调用失败】${err.message}`, cites: [], offline: false, failed: true });
    }
  } finally {
    ctx.sending = false;
    if (chatCtx === ctx && ctx.sendBtn) ctx.sendBtn.disabled = false;
    scrollLog();
  }
}

function closeChat() {
  if (!chatCtx) return;
  const { panel, trigger } = chatCtx;
  document.removeEventListener('keydown', chatEscHandler);
  panel.remove();
  document.body.classList.remove('no-scroll');
  chatCtx = null;
  if (trigger && trigger.isConnected) trigger.focus();
}

// ---------- 设置页（R03：BYOK；R05：清空本机记录） ----------
function renderSettings(view) {
  const cfg = store.get(STORE_KEYS.llm, {});
  const saved = el('span', { class: 'test-result', 'aria-live': 'polite' });

  const baseUrl = el('input', { type: 'url', value: cfg.baseUrl ?? '', placeholder: 'https://api.example.com/v1', id: 'f-base' });
  const apiKey = el('input', { type: 'password', value: cfg.apiKey ?? '', placeholder: 'sk-…（只存本机浏览器 localStorage）', id: 'f-key', autocomplete: 'off' });
  const model = el('input', { type: 'text', value: cfg.model ?? '', placeholder: '模型名，如 deepseek-chat', id: 'f-model' });

  const readForm = () => ({
    baseUrl: baseUrl.value.trim(),
    apiKey: apiKey.value.trim(),
    model: model.value.trim()
  });

  const saveBtn = el('button', {
    class: 'btn-primary',
    text: '保存到本机',
    type: 'button',
    onclick: () => {
      const c = readForm();
      if (!c.baseUrl && !c.apiKey && !c.model) {
        store.remove(STORE_KEYS.llm);
        saved.textContent = '已清空本机在线配置。';
        saved.className = 'test-result';
        return;
      }
      if (!c.baseUrl || !c.apiKey || !c.model) {
        saved.textContent = '三项都填了才能用在线模式；现在只保存了部分内容。';
        saved.className = 'test-result fail';
      } else {
        saved.textContent = '已保存（只存在这台浏览器的 localStorage 里）。';
        saved.className = 'test-result ok';
      }
      store.set(STORE_KEYS.llm, c);
    }
  });

  const testBtn = el('button', {
    class: 'btn-ghost',
    text: '测试连接',
    type: 'button',
    onclick: async () => {
      const c = readForm();
      saved.className = 'test-result';
      if (!c.baseUrl || !c.apiKey || !c.model) {
        saved.textContent = '请先填齐三项（接口地址 / API Key / 模型名）。';
        saved.className = 'test-result fail';
        return;
      }
      saved.textContent = '正在测试连接 ……';
      try {
        const reply = await callLlm(c, [{ role: 'user', content: '收到请回复：连接成功' }], 20);
        saved.textContent = `连接成功，模型返回：${reply.trim().slice(0, 60)}`;
        saved.className = 'test-result ok';
      } catch (err) {
        saved.textContent = `连接失败：${err.message}`;
        saved.className = 'test-result fail';
      }
    }
  });

  view.replaceChildren(
    el('div', { class: 'settings-wrap' },
      el('h1', { text: '设置' }),
      el('section', { class: 'settings-card', 'aria-labelledby': 'set-llm' },
        el('h2', { id: 'set-llm', text: '在线模式（自带 Key）' }),
        el('p', { class: 'desc', text: '填入一个 OpenAI 兼容的对话接口。Key 只保存在这台浏览器的 localStorage，不经过任何第三方服务器，直接从你的浏览器发到你填的地址；本站不含任何内置 Key。' }),
        el('div', { class: 'field' },
          el('label', { for: 'f-base', text: '接口地址 baseUrl' }),
          baseUrl,
          el('span', { class: 'hint', text: '例如 https://api.deepseek.com/v1 或本地 Ollama 的 http://localhost:11434/v1' })
        ),
        el('div', { class: 'field' },
          el('label', { for: 'f-key', text: 'API Key' }),
          apiKey,
          el('span', { class: 'hint', text: '以密文输入框显示，不会回显在页面上' })
        ),
        el('div', { class: 'field' },
          el('label', { for: 'f-model', text: '模型名' }),
          model
        ),
        el('div', { class: 'settings-actions' }, saveBtn, testBtn),
        saved
      ),
      el('section', { class: 'settings-card danger-zone', 'aria-labelledby': 'set-clear' },
        el('h2', { id: 'set-clear', text: '本机记录' }),
        el('p', { class: 'desc', text: '清除已读句子、已看词卡、推演完成标记与全部错题记录。' }),
        clearRecordsBlock(saved)
      ),
      el('a', { class: 'btn-ghost', href: '#/home', text: '回到首页', style: 'text-align:center;text-decoration:none;' })
    )
  );
}

function clearRecordsBlock(saved) {
  let bar = null;
  const zone = el('div', {},
    el('button', {
      class: 'btn-ghost',
      text: '清空本机记录',
      type: 'button',
      onclick: () => {
        if (bar) return;
        bar = el('div', { class: 'confirm-bar', role: 'alertdialog', 'aria-label': '确认清空本机记录' },
          el('span', { text: '确定要清空这台浏览器上的全部记录吗？此操作不可撤销。' }),
          el('button', {
            class: 'btn-primary', text: '确认清空', type: 'button',
            onclick: () => {
              if (store.usable) {
                try {
                  Object.keys(localStorage).filter((k) => k.startsWith('sjd.')).forEach((k) => store.remove(k));
                } catch (e) { /* 隐私模式下无记录可清 */ }
              }
              bar.remove(); bar = null;
              saved.textContent = store.usable
                ? '已清空全部本机记录。'
                : '隐私模式下本就没有可清的记录。';
              saved.className = 'test-result ok';
            }
          }),
          el('button', {
            class: 'btn-ghost', text: '取消', type: 'button',
            onclick: () => { bar.remove(); bar = null; }
          })
        );
        zone.append(bar);
      }
    })
  );
  return zone;
}

// ---------- 决策推演（R04） ----------
let decideCtx = null;

function eraHead(era) {
  return String(era ?? '').split(/[（(]/)[0].trim();
}

function renderDecide(view) {
  const decision = state.data.decisionsById.get(state.route.id);
  if (!decision) return renderMissing(view, `推演「${state.route.id}」`);

  // 进入新推演（或从结果页重开）时初始化
  if (!decideCtx || decideCtx.decision.id !== decision.id) {
    decideCtx = { decision, phase: 'setting', stepIndex: 0, choices: [] };
  }
  const ctx = decideCtx;

  if (ctx.phase === 'setting') {
    view.replaceChildren(el('div', { class: 'decide-wrap' },
      el('span', { class: 'decide-role', text: `你将扮演：${decision.role}` }),
      el('h1', { text: '站进历史现场' }),
      el('p', { class: 'decide-setting', text: decision.setting }),
      el('div', { class: 'decide-actions' },
        el('button', {
          class: 'btn-primary',
          text: '开始',
          onclick: () => { ctx.phase = 'step'; render(); }
        }),
        el('button', {
          class: 'btn-ghost',
          text: '回到原文',
          onclick: () => navigate(`#/read/${decision.passageId}`)
        })
      ),
      store.get(STORE_KEYS.decisionDone(decision.id), false)
        ? el('p', { class: 'decide-done-note', text: '你曾完整走过这条推演（记录保存在本机）。' })
        : null
    ));
    return;
  }

  if (ctx.phase === 'step') {
    renderDecideStep(view, ctx);
    return;
  }

  // 结果页
  view.replaceChildren(el('div', { class: 'decide-wrap' },
    el('span', { class: 'decide-role', text: decision.role }),
    el('h1', { text: '你的选择' }),
    el('ol', { class: 'timeline' },
      ctx.choices.map((c, i) => el('li', {},
        el('span', { class: 'tl-dot', 'aria-hidden': 'true' }),
        el('div', { class: 'tl-step', text: `第 ${i + 1} 步 · ${c.stepId}` }),
        el('div', { class: 'tl-choice', text: `${c.optionKey}. ${c.optionText}` }),
        el('div', { class: 'tl-verdict', text: c.verdict })
      ))
    ),
    el('p', { class: 'afterword', text: decision.afterword }),
    el('div', { class: 'decide-actions' },
      el('button', {
        class: 'btn-primary',
        text: '换个选法再走一遍',
        onclick: () => {
          decideCtx = { decision, phase: 'setting', stepIndex: 0, choices: [] };
          render();
        }
      }),
      el('button', {
        class: 'btn-ghost',
        text: '回到原文',
        onclick: () => navigate(`#/read/${decision.passageId}`)
      })
    )
  ));
}

function renderDecideStep(view, ctx) {
  const { decision } = ctx;
  const step = decision.steps[ctx.stepIndex];
  const chosenKey = ctx.chosenKey ?? null;

  const optionNodes = step.options.map((o) => {
    const chosen = chosenKey === o.key;
    const nodes = [el('button', {
      class: `opt-card${chosen ? ' chosen' : ''}`,
      'data-key': o.key,
      'aria-expanded': chosen ? 'true' : 'false',
      onclick: () => {
        if (ctx.chosenKey != null) return; // 本步已选，锁定
        ctx.chosenKey = o.key;
        ctx.choices.push({
          stepId: step.id,
          optionKey: o.key,
          optionText: o.text,
          verdict: o.verdict
        });
        render();
      }
    },
      el('span', { class: 'opt-key', text: o.key }),
      el('span', { text: o.text })
    )];
    // 选完后就地展开三块（选前不渲染任何后果文本）
    if (chosen) {
      nodes.push(el('div', { class: 'dec-block reveal' },
        el('span', { class: 'drawer-label', text: '后果' }),
        el('p', { text: o.consequence })
      ));
      nodes.push(el('div', { class: 'dec-block historical reveal' },
        el('span', { class: 'drawer-label', text: '史实走了哪条' }),
        el('p', { text: o.historical })
      ));
      nodes.push(el('div', { class: 'dec-block reveal' },
        el('span', { class: 'drawer-label', text: '一句复盘' }),
        el('p', { text: o.verdict })
      ));
    }
    return el('div', { class: 'opt-item' }, nodes);
  });

  const isLast = ctx.stepIndex === decision.steps.length - 1;

  view.replaceChildren(el('div', { class: 'decide-wrap' },
    el('div', { class: 'step-progress', text: `第 ${ctx.stepIndex + 1} 步 / 共 ${decision.steps.length} 步` }),
    el('p', { class: 'decide-situation', text: step.situation }),
    el('div', { class: 'opt-list' }, optionNodes),
    chosenKey != null ? el('div', { class: 'decide-actions decide-next reveal' },
      el('button', {
        class: 'btn-primary',
        text: isLast ? '看完整条线' : '继续',
        onclick: () => {
          if (isLast) {
            ctx.phase = 'result';
            store.set(STORE_KEYS.decisionDone(decision.id), true);
            updateTopbar();
          } else {
            ctx.stepIndex += 1;
            ctx.chosenKey = null;
          }
          render();
        }
      })
    ) : null
  ));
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

// ---------- 小测（R05） ----------
let quizCtx = null;

function recordWrongAnswer(passageId, questionId) {
  const map = store.get(STORE_KEYS.wrongQuiz, {});
  const list = map[passageId] ?? [];
  if (!list.includes(questionId)) list.push(questionId);
  map[passageId] = list;
  store.set(STORE_KEYS.wrongQuiz, map);
}

function renderQuiz(view) {
  const passage = state.data.passagesById.get(state.route.id);
  if (!passage) return renderMissing(view, `段落「${state.route.id}」`);

  // 每题必须有 sentenceId 且回链真实存在：缺了就警告并跳过（宁可少题，不许没有回链）
  const all = (state.data.quiz?.quiz ?? []).filter((q) => q.passageId === passage.id);
  const questions = all.filter((q) => {
    const ok = !!q.sentenceId && passage.sentences.some((s) => s.id === q.sentenceId);
    if (!ok) console.warn(`小测 ${q.id}：sentenceId 缺失或回链不存在，已跳过`);
    return ok;
  });

  if (questions.length === 0) {
    view.replaceChildren(el('div', { class: 'state-block state-error' },
      el('h2', { text: '本段暂无可测的题' }),
      el('a', { class: 'card-start', href: `#/read/${passage.id}`, text: '回到原文' })
    ));
    return;
  }

  if (!quizCtx || quizCtx.passageId !== passage.id) {
    quizCtx = { passageId: passage.id, questions, index: 0, answers: [], picked: null };
  }
  const ctx = quizCtx;

  if (ctx.index >= ctx.questions.length) {
    renderQuizResult(view, passage, ctx);
    return;
  }
  renderQuizQuestion(view, passage, ctx);
}

function renderQuizQuestion(view, passage, ctx) {
  const q = ctx.questions[ctx.index];
  const picked = ctx.picked;

  const optionBtns = q.options.map((opt, i) => {
    let cls = 'opt-card quiz-option';
    let disabledPick = false;
    if (picked != null) {
      if (i === picked) cls += q.answer === i ? ' picked-correct' : ' picked-wrong';
      else if (i === q.answer) cls += ' reveal-correct';
      disabledPick = true;
    }
    return el('button', {
      class: cls,
      disabled: picked != null ? '' : null,
      'aria-pressed': picked === i ? 'true' : 'false',
      onclick: () => {
        if (ctx.picked != null) return;
        ctx.picked = i;
        ctx.answers.push({ qid: q.id, picked: i, correct: i === q.answer });
        if (i !== q.answer) recordWrongAnswer(passage.id, q.id);
        render();
      }
    }, el('span', { class: 'opt-key', text: String.fromCharCode(65 + i) }), el('span', { text: opt }));
  });

  const explainBlock = picked != null ? el('div', { class: 'quiz-explain reveal' },
    el('div', { text: q.explain }),
    el('div', { style: 'margin-top:8px;' },
      '回原文：',
      el('a', {
        class: 'back-link',
        href: `#/read/${passage.id}?s=${q.sentenceId}`,
        text: `跳到第 ${q.sentenceId} 句`
      })
    ),
    q.dispute ? el('div', { class: 'quiz-dispute', text: `本题为推断题：${q.dispute}` }) : null
  ) : null;

  const isLast = ctx.index === ctx.questions.length - 1;

  view.replaceChildren(el('div', { class: 'quiz-wrap' },
    el('div', { class: 'quiz-progress', text: `第 ${ctx.index + 1} / ${ctx.questions.length} 题` }),
    el('p', { class: 'quiz-stem', text: q.stem }),
    el('div', { class: 'opt-list' }, optionBtns),
    explainBlock,
    picked != null ? el('div', { class: 'decide-actions' },
      el('button', {
        class: 'btn-primary',
        text: isLast ? '看结果' : '下一题',
        onclick: () => {
          ctx.index += 1;
          ctx.picked = null;
          if (ctx.index >= ctx.questions.length) updateTopbar();
          render();
        }
      })
    ) : null
  ));
}

function renderQuizResult(view, passage, ctx) {
  const correct = ctx.answers.filter((a) => a.correct).length;
  const wrongCount = (store.get(STORE_KEYS.wrongQuiz, {})[passage.id] ?? []).length;

  const rows = ctx.questions.map((q, i) => {
    const a = ctx.answers[i];
    const ok = a?.correct;
    return el('li', {},
      el('div', { class: 'rv-head' },
        el('div', { text: `${i + 1}. ${q.stem}` }),
        el('span', { class: `rv-mark ${ok ? 'ok' : 'wrong'}`, text: ok ? '答对' : '答错' })
      ),
      el('div', { text: `你的答案：${a ? q.options[a.picked] : '未作答'}` }),
      el('div', { text: `正解：${q.options[q.answer]}` }),
      el('div', {},
        '回原文：',
        el('a', { class: 'back-link', href: `#/read/${passage.id}?s=${q.sentenceId}`, text: `第 ${q.sentenceId} 句` })
      ),
      q.dispute ? el('div', { class: 'quiz-dispute', text: `本题为推断题：${q.dispute}` }) : null
    );
  });

  view.replaceChildren(el('div', { class: 'quiz-wrap' },
    el('h1', { text: '测完了' }),
    el('p', { class: 'quiz-score', text: `答对 ${correct} / ${ctx.questions.length} 题` }),
    wrongCount > 0
      ? el('p', { class: 'decide-done-note', text: `本段累计有 ${wrongCount} 道错题待复习（记在本机，首页卡片上也会显示）。` })
      : el('p', { class: 'decide-done-note', text: '本段目前没有错题记录。' }),
    el('ul', { class: 'quiz-review' }, rows),
    el('div', { class: 'decide-actions' },
      el('button', {
        class: 'btn-primary',
        text: '再测一遍',
        onclick: () => {
          quizCtx = null;
          render();
        }
      }),
      el('button', {
        class: 'btn-ghost',
        text: '回到原文',
        onclick: () => navigate(`#/read/${passage.id}`)
      })
    )
  ));
}

// ---------- 启动 ----------
window.addEventListener('hashchange', render);
window.addEventListener('DOMContentLoaded', async () => {
  renderLoading($view());
  await loadContent();
  render();
});
