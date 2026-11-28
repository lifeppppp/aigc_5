/* 自动整理：扫描只负责把待办写入日历；整理页只读日历，任务过期或删除即消失。
   页签按钮在 index.html 里，面板和样式由本文件运行时注入，不影响原有五个页签。 */
(() => {
  const MAX_NEW = 2;             // 每次自动运行最多调用两次模型，避免一打开就消耗一堆额度
  const HORIZON_DAYS = 14;       // 只整理近两周的任务
  const AUTO_BUDGET = 12;        // 每浏览器每天自动整理上限，手动“重新整理”不受限
  const FEED_MS = 60000;
  const CAL_MS = 12000;
  const FAIL_MS = 10 * 60000;
  const CACHE_KEY = 'starwood.organize.v1';
  const SEEN_KEY = 'starwood.organize.seen.v1';
  const OVERRIDE_KEY = 'starwood.organize.overrides.v1';
  const EDIT_TITLE_MAX = 200;
  const EDIT_DETAIL_MAX = 1000;
  const BUDGET_KEY = 'starwood.organize.budget.v1';
  const FAIL_KEY = 'starwood.organize.fail.v1';
  const LIMIT_KEY = 'starwood.organize.limits.v1';
  const LIMIT_COUNT = 12;
  const LIMIT_CHARS = 200;
  const TYPES = ['作业', '考试', '学习', '计划'];
  const $ = s => document.querySelector(s);
  const pad = n => String(n).padStart(2, '0');
  const dayKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  let today = new Date(); today.setHours(0, 0, 0, 0);
  let todayKey = dayKey(today);
  let horizon = new Date(today); horizon.setDate(horizon.getDate() + HORIZON_DAYS);
  let horizonKey = dayKey(horizon);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const norm = v => String(v || '').replace(/\s+/g, ' ').trim();
  const clip = (v, n) => norm(v).slice(0, n);
  const validDate = v => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return '';
    const d = new Date(v + 'T12:00:00');
    return isNaN(d) ? '' : v;
  };
  const keyOf = t => [clip(t.title, 200), clip(t.details, 400), t.date || ''].join('|').toLowerCase();
  let feed = [];
  let stateEl = null, listEl = null;
  let running = false, queued = false, loadingKey = '';
  let lastFeed = 0, lastCal = '';
  let feedError = '';
  let editing = null;
  let limits = readLimits();
  let lastLimitSig = JSON.stringify(limits);
  let limitGen = 0;
  let limitsWrap = null, limitsInput = null, limitsToggle = null,
      limitsCount = null, limitsDrawer = null, limitsList = null;

  function readMap(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || '{}');
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }
  function writeMap(key, map) {
    try { localStorage.setItem(key, JSON.stringify(map)); } catch {}
  }
  function readLimits() {
    try {
      const value = JSON.parse(localStorage.getItem(LIMIT_KEY) || '[]');
      return Array.isArray(value)
        ? value.map(item => clip(item, LIMIT_CHARS)).filter(Boolean).slice(0, LIMIT_COUNT)
        : [];
    } catch { return []; }
  }
  function prune(map, keep) {
    Object.entries(map)
      .sort((a, b) => (b[1].at || 0) - (a[1].at || 0))
      .slice(keep)
      .forEach(([key]) => delete map[key]);
    return map;
  }
  const openCards = new Set();
  const SCOPE_KEY = 'starwood.organize.scope.v3';
  const STAFF_TITLE_RE = /发展大会|协同会议|教职工|教师代表|党委|党建|干部培训|职称评审|教学工作会议|招生宣传|校长办公会|校领导|辅导员会议|班主任会议/;
  let cache = readMap(CACHE_KEY);
  try {
    if (!localStorage.getItem(SCOPE_KEY)) {
      let dropped = false;
      Object.keys(cache).forEach(key => {
        if (STAFF_TITLE_RE.test(key)) { delete cache[key]; dropped = true; }
      });
      if (dropped) writeMap(CACHE_KEY, cache);
      localStorage.setItem(SCOPE_KEY, '1');
    }
  } catch {}
  const LIMIT_SCOPE_KEY = 'starwood.organize.limitScope.v1';
  try {
    if (!localStorage.getItem(LIMIT_SCOPE_KEY)) {
      let dropped = false;
      Object.keys(cache).forEach(key => {
        const data = cache[key] && cache[key].data;
        const reason = String((data && data.reason) || '');
        if (/spoc/i.test(reason) && !/mooc|慕课|spoc/i.test(key)) {
          delete cache[key];
          dropped = true;
        }
      });
      if (dropped) writeMap(CACHE_KEY, cache);
      localStorage.setItem(LIMIT_SCOPE_KEY, '1');
    }
  } catch {}
  const TEST_CLEANUP_KEY = 'starwood.organize.cleanup.v1';
  function wrongMoocText(value) {
    const text = String(value || '');
    if (!text.includes('大学物理')) return false;
    if (/spoc/i.test(text) && !/非spoc|普通课程/i.test(text)) return false;
    return /复习大学物理第4章电磁感应|学习中国大学MOOC《大学物理》普通课程|非spoc|普通课程|中国大学mooc|慕课/i.test(text);
  }
  try {
    if (!localStorage.getItem(TEST_CLEANUP_KEY)) {
      let dropped = false;
      if (typeof tasks !== 'undefined' && tasks) {
        Object.keys(tasks).forEach(date => {
          const list = Array.isArray(tasks[date]) ? tasks[date] : [];
          const kept = list.filter(task => !wrongMoocText(
            [task && task.title, task && task.details, task && task.source].join(' ')));
          if (kept.length !== list.length) { tasks[date] = kept; dropped = true; }
        });
      }
      Object.keys(cache).forEach(key => {
        const data = cache[key] && cache[key].data;
        if (wrongMoocText(key + ' ' + JSON.stringify(data || {}))) {
          delete cache[key];
          dropped = true;
        }
      });
      if (dropped) {
        writeMap(CACHE_KEY, cache);
        try {
          if (window.persist) window.persist();
          if (window.render) window.render();
          if (typeof window.toast === 'function') window.toast('已清理误抓的慕课课程卡片');
        } catch {}
      }
      localStorage.setItem(TEST_CLEANUP_KEY, '1');
    }
  } catch {}

  const CLEANUP_V3_KEY = 'starwood.organize.cleanup.v3';
  function residualPhysicsText(value) {
    const text = String(value || '');
    if (!text.includes('大学物理')) return false;
    return /复习大学物理第4章电磁感应|学习中国大学MOOC《大学物理》/i.test(text)
      || /中国大学mooc|慕课/i.test(text);
  }
  function residualPhysicsTask(task) {
    const title = norm(task && task.title);
    const details = norm(task && task.details);
    const source = norm(task && task.source);
    if (!title.includes('大学物理') && !details.includes('大学物理')) return false;
    if (/复习大学物理第4章电磁感应|学习中国大学MOOC《大学物理》/.test(title + ' ' + details)) return true;
    return title === '大学物理'
      && (details === 'SPOC课程' || /中国大学mooc|慕课/i.test(source));
  }
  try {
    if (!localStorage.getItem(CLEANUP_V3_KEY)) {
      let dropped = false;
      if (typeof tasks !== 'undefined' && tasks) {
        Object.keys(tasks).forEach(date => {
          const list = Array.isArray(tasks[date]) ? tasks[date] : [];
          const kept = list.filter(task => !residualPhysicsTask(task));
          if (kept.length !== list.length) { tasks[date] = kept; dropped = true; }
        });
      }
      Object.keys(cache).forEach(key => {
        const data = cache[key] && cache[key].data;
        if (residualPhysicsText(key + ' ' + JSON.stringify(data || {}))) {
          delete cache[key];
          dropped = true;
        }
      });
      if (dropped) {
        writeMap(CACHE_KEY, cache);
        try {
          if (window.persist) window.persist();
          if (window.render) window.render();
          if (typeof window.toast === 'function') window.toast('已清理残留的大学物理测试任务');
        } catch {}
      }
      localStorage.setItem(CLEANUP_V3_KEY, '1');
    }
  } catch {}

  let seen = readMap(SEEN_KEY);
  let overrides = readMap(OVERRIDE_KEY);
  let fails = readMap(FAIL_KEY);
  let budget = readMap(BUDGET_KEY);
  if (budget.day !== todayKey) {
    budget = { day: todayKey, count: 0 };
    writeMap(BUDGET_KEY, budget);
  }

  function refreshDay() {
    const now = new Date(); now.setHours(0, 0, 0, 0);
    const key = dayKey(now);
    if (key === todayKey) return false;
    today = now;
    todayKey = key;
    horizon = new Date(now); horizon.setDate(horizon.getDate() + HORIZON_DAYS);
    horizonKey = dayKey(horizon);
    budget = { day: todayKey, count: 0 };
    writeMap(BUDGET_KEY, budget);
    return true;
  }

  function pruneInactive() {
    const active = new Set(calendarTasks().map(keyOf));
    let changed = false;
    [cache, fails].forEach(map => {
      Object.keys(map).forEach(key => {
        if (active.has(key)) return;
        delete map[key];
        changed = true;
      });
    });
    if (changed) { writeMap(CACHE_KEY, cache); writeMap(FAIL_KEY, fails); }
  }

  function calendarTasks() {
    if (typeof tasks === 'undefined' || !tasks) return [];
    const now = new Date();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const out = [];
    Object.entries(tasks).forEach(([date, list]) => {
      if (!date || date < todayKey || date > horizonKey) return;
      (Array.isArray(list) ? list : []).forEach(task => {
        if (!task || task.done) return;
        if (date === todayKey && /^\d{2}:\d{2}$/.test(task.time || '')) {
          const [hour, minute] = task.time.split(':').map(Number);
          if (hour * 60 + minute < nowMinutes) return;
        }
        out.push({
          title: norm(task.title), details: norm(task.details), date,
          time: norm(task.time), type: norm(task.type),
          source: norm(task.source) || '日历',
        });
      });
    });
    return out;
  }

  function feedTasks() {
    const out = [];
    feed.forEach(item => {
      (Array.isArray(item.todos) ? item.todos : []).forEach(task => {
        const title = norm(task.title);
        if (!title) return;
        const date = validDate(task.date) || todayKey;
        out.push({
          title, details: norm(task.details), date,
          time: norm(task.time), type: norm(task.type),
          source: item.site === 'hduhelp' ? '杭电助手 API'
            : '云端页面 · ' + norm(item.label || item.site || '扫描'),
          site: norm(item.site),
        });
      });
    });
    return out;
  }

  function mergedTasks() {
    const map = new Map();
    calendarTasks().forEach(task => {
      if (!task.title || !task.date || task.date < todayKey || task.date > horizonKey) return;
      const override = overrides[keyOf(task)];
      if (override && override.title) {
        task = { ...task, title: override.title, details: override.details || '' };
      }
      const key = keyOf(task);
      if (!map.has(key)) map.set(key, task);
    });
    return [...map.values()].sort((a, b) =>
      a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  }

  function addToCalendar(task) {
    if (typeof tasks === 'undefined' || !tasks) return false;
    tasks[task.date] = Array.isArray(tasks[task.date]) ? tasks[task.date] : [];
    if (tasks[task.date].some(item => norm(item.title) === norm(task.title))) return false;
    tasks[task.date].push({
      id: crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random(),
      title: task.title,
      details: task.details,
      time: /^\d{2}:\d{2}$/.test(task.time) ? task.time : '',
      type: TYPES.includes(task.type) ? task.type : '计划',
      done: false,
      source: task.source,
    });
    return true;
  }

  function autoAddScanned() {
    let added = 0;
    const batch = new Set();
    feedTasks().forEach(task => {
      const signature = [task.site || '', task.date, norm(task.title)].join('|').toLowerCase();
      if (seen[signature] || batch.has(signature)) return;
      batch.add(signature);
      seen[signature] = Date.now();
      if (task.date < todayKey) return;
      if (addToCalendar(task)) added++;
    });
    prune(seen, 300);
    writeMap(SEEN_KEY, seen);
    if (!added) return;
    try {
      if (window.persist) window.persist();
      if (window.render) window.render();
    } catch {}
    if (typeof window.toast === 'function') window.toast('已自动把 ' + added + ' 条扫描待办放进日历');
    lastCal = calendarSig();
  }

  function calendarSig() {
    return calendarTasks().map(task => keyOf(task)).sort().join('||');
  }

  function setState(text) { if (stateEl) stateEl.textContent = text; }
  function activeFail(key) { return fails[key] && Date.now() - (fails[key].at || 0) < FAIL_MS; }

  async function callOrganize(task) {
    const response = await fetch('/api/starwood/organize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: task.title, details: task.details, date: task.date,
        time: task.time, type: task.type, source: task.source,
        constraints: limits,
      }),
      signal: AbortSignal.timeout(90000),
    });
    let data = {};
    try { data = await response.json(); } catch {}
    if (!response.ok) throw new Error(data.detail || 'HTTP ' + response.status);
    if (!data || typeof data !== 'object') throw new Error('整理结果为空');
    return data;
  }

  function spendBudget() {
    if (budget.day !== todayKey) budget = { day: todayKey, count: 0 };
    budget.count += 1;
    writeMap(BUDGET_KEY, budget);
  }

  async function organizeOne(task) {
    const key = keyOf(task);
    const gen = limitGen;
    let result;
    loadingKey = key;
    setState('正在整理：' + clip(task.title, 24) + '…');
    paint();
    try {
      const data = await callOrganize(task);
      if (gen === limitGen) {
        cache[key] = { at: Date.now(), data };
        delete fails[key];
      }
      spendBudget();
      result = { ok: true, data };
    } catch (error) {
      if (gen === limitGen) fails[key] = { at: Date.now(), message: error.message };
      result = { ok: false, error };
    }
    prune(cache, 40); writeMap(CACHE_KEY, cache);
    prune(fails, 40); writeMap(FAIL_KEY, fails);
    loadingKey = '';
    paint();
    return result;
  }

  async function run(force = false) {
    refreshDay();
    if (running) { queued = true; return; }
    syncLimitScope();
    running = true;
    try {
      if (!force && budget.count >= AUTO_BUDGET) { paint(); return; }
      const batch = [];
      for (const task of mergedTasks()) {
        const key = keyOf(task);
        if (cache[key]) continue;
        if (!force && activeFail(key)) continue;
        batch.push(task);
        if (batch.length >= MAX_NEW) break;
      }
      for (const task of batch) {
        if (!force && budget.count >= AUTO_BUDGET) break;
        await organizeOne(task);
      }
    } finally {
      running = false;
      loadingKey = '';
      if (queued) { queued = false; setTimeout(() => run(), 700); }
      paint();
    }
  }

  async function redo(task) {
    if (running) return;
    running = true;
    const key = keyOf(task);
    delete cache[key];
    delete fails[key];
    writeMap(CACHE_KEY, cache);
    writeMap(FAIL_KEY, fails);
    try { await organizeOne(task); }
    finally { running = false; paint(); }
  }

  function sectionTitle(text) { return el('h4', 'auto-section-title', text); }

  function card(task, data, at) {
    const key = keyOf(task);
    let open = openCards.has(key);
    const box = el('article', 'auto-card' + (open ? ' is-open' : ' is-collapsed'));
    box.dataset.key = key;

    const path = Array.isArray(data.path) ? data.path : [];
    const materials = Array.isArray(data.materials) ? data.materials : [];
    const checks = Array.isArray(data.checks) ? data.checks : [];

    const toggle = el('button', 'auto-card-toggle');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.setAttribute('aria-label', (open ? '收起' : '展开') + '：' + task.title);

    const top = el('div', 'auto-top');
    top.append(el('span', 'auto-source', (task.source || '日历') + ' · ' + task.date));
    const topRight = el('span', 'auto-top-right');
    if (data.topic) topRight.append(el('span', 'auto-topic-badge', clip(data.topic, 32)));
    const chevron = el('span', 'auto-chevron');
    chevron.setAttribute('aria-hidden', 'true');
    topRight.append(chevron);
    top.append(topRight);
    toggle.append(top);
    toggle.append(el('span', 'auto-title', task.title));

    const bits = [];
    if (path.length) bits.push(path.length + ' 步学习路径');
    if (materials.length) bits.push(materials.length + ' 份资料');
    if (checks.length) bits.push(checks.length + ' 条自查');
    if (bits.length) toggle.append(el('span', 'auto-card-summary', bits.join(' · ')));
    box.append(toggle);

    const body = el('div', 'auto-body');
    if (!open) body.hidden = true;

    if (task.details && task.details !== task.title) {
      body.append(el('p', 'auto-detail', clip(task.details, 220)));
    }
    if (data.topic) body.append(el('p', 'auto-topic', '整理主题：' + data.topic));

    if (path.length) {
      const ol = el('ol', 'auto-path');
      path.forEach((step, index) => {
        const li = el('li');
        li.append(el('b', '', norm(step.stage) || '第 ' + (index + 1) + ' 步'),
                  el('span', '', norm(step.detail)));
        ol.append(li);
      });
      body.append(sectionTitle('学习路径'), ol);
    }

    if (materials.length) {
      const ul = el('ul', 'auto-materials');
      materials.forEach(material => {
        const li = el('li', 'auto-material');
        const head = el('div', 'auto-material-head');
        head.append(el('b', '', norm(material.name)));
        if (material.kind) head.append(el('span', 'auto-kind', material.kind));
        li.append(head);
        if (material.why) li.append(el('p', '', norm(material.why)));
        ul.append(li);
      });
      body.append(sectionTitle('资料清单'), ul);
    }

    if (checks.length) {
      const ul = el('ul', 'auto-checks');
      checks.forEach(check => ul.append(el('li', '', norm(check))));
      body.append(sectionTitle('完成自查'), ul);
    }

    const foot = el('div', 'auto-card-foot');
    foot.append(el('span', 'auto-at', at
      ? '整理于 ' + new Date(at).toLocaleString('zh-CN', {
          month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
        })
      : ''));
    const again = el('button', 'auto-mini', '重新整理');
    again.type = 'button';
    again.onclick = () => redo(task);
    foot.append(again);
    body.append(foot);
    box.append(body);

    toggle.onclick = () => {
      open = !open;
      if (open) openCards.add(key); else openCards.delete(key);
      body.hidden = !open;
      box.classList.toggle('is-open', open);
      box.classList.toggle('is-collapsed', !open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', (open ? '收起' : '展开') + '：' + task.title);
    };
    return box;
  }

  function loadingCard(task) {
    const box = el('article', 'auto-card auto-loading');
    box.append(el('span', 'auto-spinner'),
               el('span', '', '正在整理「' + clip(task ? task.title : '任务', 36) + '」…'));
    return box;
  }

  function note(text, extra = '') {
    return el('p', 'auto-note' + (extra ? ' ' + extra : ''), text);
  }

  function refineSection(skipped) {
    const wrap = el('section', 'auto-refine-block');
    const head = el('div', 'auto-refine-head');
    head.append(el('h3', 'auto-refine-title', '需要补充信息'),
                el('span', 'auto-refine-count', skipped.length + ' 条'));
    wrap.append(head);
    wrap.append(el('p', 'auto-refine-lead',
      '这些内容已经收进来了，但还没有被整理：可能是描述太笼统，也可能是被你的 AI 限制排除了。补一句课程、章节或主题，保存后会立刻重新判定；通过就会出现在上面。'));
    const list = el('div', 'auto-refine-list');
    skipped.forEach(({ task, reason }) => list.append(refineRow(task, reason)));
    wrap.append(list);
    return wrap;
  }

  function refineRow(task, reason) {
    const key = keyOf(task);
    const editingThis = editing && editing.key === key;
    const row = el('article', 'auto-refine-item' + (editingThis ? ' is-editing' : ''));
    row.dataset.key = key;
    if (editingThis) {
      row.append(buildRefineForm(task));
      return row;
    }
    const main = el('div', 'auto-refine-main');
    main.append(el('span', 'auto-refine-source',
      (task.source || '日历') + ' · ' + task.date));
    main.append(el('h4', 'auto-refine-task', clip(task.title, 120)));
    if (task.details && task.details !== task.title) {
      main.append(el('p', 'auto-refine-detail', clip(task.details, 140)));
    }
    const why = el('p', 'auto-refine-reason');
    const limited = /SPOC|限制|范围|排除/i.test(reason || '');
    why.append(el('span', 'auto-refine-tag' + (limited ? ' is-limit' : ''),
                  limited ? '受限制' : '太笼统'),
               document.createTextNode(' ' + clip(reason || '任务描述不够具体', 160)));
    main.append(why);
    const edit = el('button', 'auto-refine-edit', '补充细节');
    edit.type = 'button';
    edit.setAttribute('aria-label', '补充细节并重新整理：' + clip(task.title, 60));
    edit.onclick = () => startEdit(task);
    row.append(main, edit);
    return row;
  }

  function buildRefineForm(task) {
    const form = el('form', 'auto-refine-form');
    const titleField = el('label', 'auto-refine-field');
    titleField.append(el('span', '', '任务内容（把笼统的地方写具体）'));
    const title = el('textarea', 'auto-refine-input');
    title.rows = 2;
    title.maxLength = EDIT_TITLE_MAX;
    title.required = true;
    title.value = editing.title;
    title.addEventListener('input', () => { if (editing) editing.title = title.value; });
    titleField.append(title);

    const detailField = el('label', 'auto-refine-field');
    detailField.append(el('span', '', '补充说明（选填：课程、章节、题号、提交形式）'));
    const details = el('textarea', 'auto-refine-input');
    details.rows = 2;
    details.maxLength = EDIT_DETAIL_MAX;
    details.placeholder = '例如：第 3 章习题 3.1–3.5，重点是曲面积分，周五前交到雨课堂';
    details.value = editing.details || '';
    details.addEventListener('input', () => { if (editing) editing.details = details.value; });
    detailField.append(details);

    const hint = el('p', 'auto-refine-hint',
      '例：把「完成数学作业」改成「完成《高等数学》第 3 章习题 3.1–3.5」。');
    const actions = el('div', 'auto-refine-actions');
    const save = el('button', 'auto-refine-save', '保存并重新整理');
    save.type = 'submit';
    const cancel = el('button', 'auto-refine-cancel', '取消');
    cancel.type = 'button';
    cancel.onclick = () => { editing = null; paint(); };
    actions.append(save, cancel);
    form.append(titleField, detailField, hint, actions);
    form.onsubmit = event => {
      event.preventDefault();
      saveEdit(task);
    };
    return form;
  }

  function startEdit(task) {
    editing = { key: keyOf(task), title: task.title, details: task.details || '' };
    paint();
    const input = listEl && listEl.querySelector('.auto-refine-item.is-editing textarea');
    if (input) { input.focus(); input.select(); }
  }

  async function saveEdit(task) {
    if (!editing) return;
    if (running) {
      limitToast('正在整理其他任务，等几秒再保存');
      return;
    }
    const title = clip(editing.title, EDIT_TITLE_MAX);
    if (!title) {
      limitToast('任务内容不能为空');
      return;
    }
    const details = clip(editing.details, EDIT_DETAIL_MAX);
    const oldKey = keyOf(task);
    const refined = { ...task, title, details };

    overrides[oldKey] = { title, details, at: Date.now() };
    prune(overrides, 80);
    writeMap(OVERRIDE_KEY, overrides);

    const calendarTask = findCalendarTask(task);
    if (calendarTask) {
      calendarTask.title = title;
      calendarTask.details = details;
      try {
        if (window.persist) window.persist();
        if (window.render) window.render();
      } catch {}
    }
    if (task.site) {
      const signature = [task.site, task.date, norm(task.title)].join('|').toLowerCase();
      seen[signature] = Date.now();
      prune(seen, 300);
      writeMap(SEEN_KEY, seen);
    }

    delete cache[oldKey];
    delete fails[oldKey];
    writeMap(CACHE_KEY, cache);
    writeMap(FAIL_KEY, fails);

    editing = null;
    running = true;
    setState('正在按补充后的描述重新整理…');
    paint();
    let result = null;
    try { result = await organizeOne(refined); }
    finally { running = false; paint(); }
    if (!result) return;
    if (result.ok && result.data && result.data.specific) {
      limitToast('补充好了，已经整理到上面');
      const newKey = keyOf(refined);
      const target = [...listEl.querySelectorAll('.auto-card')]
        .find(node => node.dataset.key === newKey);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (result.ok) {
      limitToast('还是有点笼统：' +
        clip((result.data && result.data.reason) || '再补一句课程或章节', 50));
    } else {
      limitToast('整理失败：' +
        clip(result.error && result.error.message || '稍后重试', 50));
    }
  }

  function findCalendarTask(task) {
    if (typeof tasks === 'undefined' || !tasks) return null;
    const list = tasks[task.date];
    if (!Array.isArray(list)) return null;
    return list.find(item => !item.done && norm(item.title) === norm(task.title)) || null;
  }

  function failedBox(failed) {
    const details = el('details', 'auto-skipped auto-failed');
    details.append(el('summary', '', '有 ' + failed.length + ' 条暂时没整理成功，稍后自动重试'));
    const ul = el('ul', 'auto-skip-list');
    failed.forEach(({ task, message }) => {
      const li = el('li');
      li.append(el('b', '', clip(task.title, 60)), el('span', '', ' · ' + message));
      ul.append(li);
    });
    details.append(ul);
    return details;
  }

  function paint() {
    if (!listEl) return;
    refreshDay();
    pruneInactive();
    const all = mergedTasks();
    const cards = [], skipped = [], failed = [], pending = [];
    all.forEach(task => {
      const key = keyOf(task);
      const hit = cache[key];
      if (hit && hit.data) {
        if (hit.data.specific) cards.push({ task, data: hit.data, at: hit.at });
        else skipped.push({ task, reason: hit.data.reason || '任务描述不够具体' });
        return;
      }
      if (activeFail(key)) { failed.push({ task, message: fails[key].message || '整理失败' }); return; }
      pending.push(task);
    });

    listEl.replaceChildren();
    cards.forEach(({ task, data, at }) => listEl.append(card(task, data, at)));
    if (loadingKey) {
      listEl.append(loadingCard(all.find(task => keyOf(task) === loadingKey)));
    }
    if (skipped.length) listEl.append(refineSection(skipped));
    if (!cards.length && !loadingKey && !pending.length && !failed.length && !skipped.length) {
      listEl.append(note(all.length
        ? '近期任务里还没有足够具体的条目。补上学科、课程或知识领域后会自动整理。'
        : '日历和云端扫描里还没有近两周的学习任务。', 'auto-empty'));
    }
    if (pending.length) listEl.append(note('还有 ' + pending.length + ' 条可整理任务，稍后自动继续。'));
    if (failed.length) listEl.append(failedBox(failed));

    const bits = [];
    if (cards.length) bits.push('已整理 ' + cards.length + ' 条');
    if (pending.length || loadingKey) bits.push('待整理 ' + (pending.length + (loadingKey ? 1 : 0)) + ' 条');
    if (skipped.length) bits.push('待补充 ' + skipped.length + ' 条');
    if (loadingKey) setState('正在整理中…');
    else if (budget.count >= AUTO_BUDGET) {
      setState((bits.join(' · ') || '今天还没有任务') + ' · 今日自动额度 ' + budget.count + '/' + AUTO_BUDGET + '，可手动重新整理');
    } else setState(bits.join(' · ') || '还没有可整理的任务');
    if (feedError) listEl.append(note('云端情报读取失败：' + feedError + '（日历任务仍会整理）', 'auto-warn'));
  }

  function mountStyles() {
    const tag = document.currentScript || document.querySelector('script[src*="auto-organize.js"]');
    if (!tag || document.querySelector('link[data-auto-style]')) return;
    const link = el('link');
    link.rel = 'stylesheet';
    link.href = tag.src.replace(/auto-organize\.js(\?.*)?$/, 'auto-organize.css$1');
    link.dataset.autoStyle = '1';
    document.head.append(link);
  }

  function buildPanel() {
    if ($('#autoPanel')) return;
    const work = $('.workarea');
    if (!work) return;
    const panel = el('section', 'learning-panel auto-panel');
    panel.id = 'autoPanel';
    panel.hidden = true;
    panel.setAttribute('aria-label', '自动整理学习任务');

    const head = el('div', 'hub-heading auto-heading');
    head.append(
      el('span', 'eyebrow', 'STUDY PATH ATELIER'),
      el('h2', '', '把任务，铺成一条能走的路。'),
      el('p', '', '自动读取日历与云端扫描待办，只整理学生本人可以参加的任务；教职工与领导类活动会跳过。描述笼统的会列在下面，补充课程、章节或主题后立刻重新整理。')
    );
    const orbit = el('div', 'connection-orbit auto-orbit');
    orbit.setAttribute('aria-hidden', 'true');
    orbit.append(el('i'), el('i'), el('span', 'seed-face', '✎'), el('b', '', '✦'), el('em', '', '✧'));

    const bar = el('div', 'auto-bar');
    stateEl = el('span', 'auto-state', '正在读取任务…');
    stateEl.id = 'autoState';
    stateEl.setAttribute('role', 'status');
    const refresh = el('button', 'auto-btn', '重新检测');
    refresh.type = 'button';
    refresh.onclick = () => { feedError = ''; fetchFeed(true); run(); paint(); };
    bar.append(stateEl, refresh);

    listEl = el('div', 'auto-list');
    listEl.id = 'autoList';
    panel.append(head, orbit, bar, listEl,
      el('p', 'auto-foot', '只整理能确定学习对象的任务；资料只给类型与检索方向，不编造链接。'));
    work.insertBefore(panel, $('.desk-footer') || null);
  }

  function limitToast(text) {
    if (typeof window.toast === 'function') { window.toast(text); return; }
    if (stateEl) setState(text);
  }

  function renderLimits() {
    if (!limitsWrap) return;
    if (limitsCount) limitsCount.textContent = limits.length + ' 条';
    if (limitsToggle) {
      limitsToggle.setAttribute('aria-label', limits.length
        ? '查看全部 ' + limits.length + ' 条 AI 限制' : '查看 AI 限制');
    }
    if (!limitsList) return;
    limitsList.replaceChildren();
    if (!limits.length) {
      limitsList.append(el('p', 'ai-limits-empty',
        '还没有限制。比如可以写：慕课只看 SPOC 课程，其他课程都不学。'));
      return;
    }
    limits.forEach((text, index) => {
      const item = el('div', 'ai-limits-item');
      item.append(el('span', 'ai-limits-index', pad(index + 1)));
      item.append(el('p', 'ai-limits-text', text));
      const remove = el('button', 'ai-limits-del', '移除');
      remove.type = 'button';
      remove.setAttribute('aria-label', '移除限制：' + text);
      remove.onclick = () => removeLimit(index);
      item.append(remove);
      limitsList.append(item);
    });
  }

  function setLimitsOpen(open) {
    if (!limitsWrap || !limitsToggle || !limitsDrawer) return;
    limitsDrawer.hidden = !open;
    limitsWrap.classList.toggle('is-open', open);
    limitsToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) renderLimits();
  }

  function persistLimits() {
    try { localStorage.setItem(LIMIT_KEY, JSON.stringify(limits)); } catch {}
  }

  function pushLimits() {
    const bridge = window.StarwoodIntelFeed;
    if (!bridge || !bridge.saveConstraints || !bridge.token || !bridge.token()) return;
    bridge.saveConstraints(limits).catch(() => {});
  }

  async function hydrateLimits() {
    const bridge = window.StarwoodIntelFeed;
    if (!bridge || !bridge.constraints || !bridge.token || !bridge.token()) return;
    try {
      const data = await bridge.constraints();
      const remote = Array.isArray(data.constraints) ? data.constraints : [];
      if (!limits.length && remote.length) {
        limits = remote.map(item => clip(item, LIMIT_CHARS)).filter(Boolean).slice(0, LIMIT_COUNT);
        persistLimits();
        syncLimitScope();
        renderLimits();
        paint();
        if (!document.hidden) run();
      } else if (limits.length) {
        await bridge.saveConstraints(limits);
      }
    } catch {}
  }

  function syncLimitScope() {
    const sig = JSON.stringify(limits);
    if (sig === lastLimitSig) return false;
    lastLimitSig = sig;
    limitGen += 1;
    editing = null;
    cache = {};
    writeMap(CACHE_KEY, cache);
    return true;
  }

  function limitsChanged() {
    persistLimits();
    pushLimits();
    syncLimitScope();
    renderLimits();
    paint();
    run();
  }

  function addLimit(raw) {
    const value = clip(raw, LIMIT_CHARS);
    if (!value) return false;
    if (limits.some(item => item.toLowerCase() === value.toLowerCase())) {
      limitToast('这条限制已经记下了');
      return false;
    }
    if (limits.length >= LIMIT_COUNT) {
      limitToast('最多记 ' + LIMIT_COUNT + ' 条限制，先移除一条再添加');
      return false;
    }
    limits.push(value);
    limitsChanged();
    limitToast('已记下，之后的扫描和 AI 整理都会遵守');
    return true;
  }

  function removeLimit(index) {
    if (index < 0 || index >= limits.length) return;
    limits.splice(index, 1);
    limitsChanged();
  }

  function buildLimitsBar() {
    if ($('#aiLimitsBar')) return;
    const panel = $('#calendarPanel');
    if (!panel) return;

    limitsWrap = el('section', 'ai-limits');
    limitsWrap.id = 'aiLimitsBar';
    limitsWrap.setAttribute('aria-label', 'AI 整理限制');

    const bar = el('div', 'ai-limits-bar');
    bar.append(el('span', 'ai-limits-badge', 'AI 限制'));

    limitsInput = el('input', 'ai-limits-input');
    limitsInput.type = 'text';
    limitsInput.maxLength = LIMIT_CHARS;
    limitsInput.placeholder = '写一句限制，例如：慕课只看 SPOC 课程，其他课程都不学';
    limitsInput.setAttribute('aria-label', '写下一条 AI 整理限制');
    limitsInput.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      if (addLimit(limitsInput.value)) limitsInput.value = '';
    });

    const add = el('button', 'ai-limits-add', '记下');
    add.type = 'button';
    add.onclick = () => {
      if (addLimit(limitsInput.value)) limitsInput.value = '';
      limitsInput.focus();
    };

    limitsToggle = el('button', 'ai-limits-toggle');
    limitsToggle.type = 'button';
    limitsToggle.setAttribute('aria-expanded', 'false');
    limitsCount = el('span', 'ai-limits-count', '0 条');
    limitsToggle.append(el('span', 'ai-limits-caret', '▸'), limitsCount);
    limitsToggle.onclick = () => setLimitsOpen(limitsDrawer.hidden);

    bar.append(limitsInput, add, limitsToggle);

    limitsDrawer = el('div', 'ai-limits-drawer');
    limitsDrawer.hidden = true;
    const head = el('div', 'ai-limits-drawer-head');
    head.append(
      el('span', 'ai-limits-drawer-title', 'ALL CONSTRAINTS · 所有限制'),
      el('span', 'ai-limits-drawer-note', '之后的扫描和 AI 整理都会带上这些限制')
    );
    limitsList = el('div', 'ai-limits-list');
    limitsDrawer.append(head, limitsList);
    limitsWrap.append(bar, limitsDrawer);
    panel.insertBefore(limitsWrap, panel.firstChild);
    renderLimits();
  }

  function bind() {
    const button = document.querySelector('[data-panel="auto"]');
    if (!button) return;
    button.addEventListener('click', () => {
      const engraving = $('.engraving');
      if (engraving) engraving.textContent = '自动整理台';
      const hint = document.querySelector('.outside-footer span:last-child');
      if (hint) hint.textContent = '自动入历 / 任务分诊 / 学习路径与资料';
      fetchFeed();
      run();
      paint();
    });
  }

  function watchCalendar() {
    refreshDay();
    const signature = calendarSig();
    if (signature === lastCal) return;
    lastCal = signature;
    paint();
    run();
  }

  async function fetchFeed(force = false) {
    const bridge = window.StarwoodIntelFeed;
    if (!bridge || !bridge.token()) {
      feedError = '';
      paint();
      return;
    }
    if (!force && Date.now() - lastFeed < 10000) return;
    lastFeed = Date.now();
    try {
      const data = await bridge.feed(20);
      feed = Array.isArray(data.items) ? data.items : [];
      feedError = '';
      autoAddScanned();
      paint();
      run();
    } catch (error) {
      feedError = error.message;
      paint();
    }
  }

  function start() {
    if (!/^\/starwood\//.test(location.pathname)) return;
    mountStyles();
    buildPanel();
    buildLimitsBar();
    bind();
    lastCal = calendarSig();
    paint();
    fetchFeed(true);
    hydrateLimits();
    setTimeout(() => { if (!document.hidden) run(); }, 1200);
    setInterval(watchCalendar, CAL_MS);
    setInterval(() => { if (!document.hidden) fetchFeed(); }, FEED_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      fetchFeed();
      run();
    });
    addEventListener('starwood:token-changed', () => fetchFeed(true));
    addEventListener('storage', event => {
      if (event.key === 'starwood.tasks.v1') watchCalendar();
      if (event.key !== LIMIT_KEY) return;
      limits = readLimits();
      const changed = syncLimitScope();
      renderLimits();
      if (!changed) return;
      pushLimits();
      paint();
      run();
    });
    window.StarwoodAutoOrganize = {
      refresh: () => fetchFeed(true),
      run: () => run(),
      limits: () => limits.slice(),
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
