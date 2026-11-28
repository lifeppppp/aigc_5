(() => {
  const panel = document.getElementById('notesPanel');
  if (!panel) return;
  const grid = document.getElementById('notesGrid');
  const state = document.getElementById('notesState');
  const week = document.getElementById('notesWeek');
  if (!grid || !state) return;

  const SLOTS = 10;
  const LIMIT = 30;
  const TONES = ['amber', 'mint', 'sky', 'rose', 'lilac'];
  const notes = new Array(SLOTS).fill('');
  let ready = false;
  let dirty = false;
  let saving = false;
  let timer = null;

  const apiBase = () => (window.StarwoodIntelFeed && window.StarwoodIntelFeed.api) || '';
  const currentToken = () => (window.StarwoodIntelFeed && window.StarwoodIntelFeed.token()) || '';

  function setState(text, tone) {
    state.textContent = text;
    state.dataset.tone = tone || '';
  }

  function fit(input) {
    input.style.height = 'auto';
    input.style.height = `${Math.max(86, input.scrollHeight)}px`;
  }

  function setWeek(start) {
    if (!week) return;
    const day = start ? new Date(`${start}T00:00:00`) : null;
    if (!day || Number.isNaN(day.getTime())) {
      week.textContent = '每周一页';
      return;
    }
    const end = new Date(day.getTime() + 6 * 86400000);
    const fmt = d => `${d.getMonth() + 1}.${String(d.getDate()).padStart(2, '0')}`;
    week.textContent = `本周 · ${fmt(day)} – ${fmt(end)}`;
  }

  function build() {
    grid.innerHTML = '';
    for (let i = 0; i < SLOTS; i += 1) {
      const card = document.createElement('article');
      card.className = `sticky-note tone-${TONES[i % TONES.length]}`;
      card.style.setProperty('--tilt', `${((i % 3) - 1) * 0.55}deg`);

      const index = document.createElement('span');
      index.className = 'note-index';
      index.textContent = String(i + 1).padStart(2, '0');

      const input = document.createElement('textarea');
      input.rows = 3;
      input.maxLength = LIMIT;
      input.placeholder = '写点什么…';
      input.setAttribute('aria-label', `便签 ${i + 1}`);
      input.addEventListener('input', () => {
        if (input.value.length > LIMIT) input.value = input.value.slice(0, LIMIT);
        input.value = input.value.replace(/[\r\n]+/g, ' ');
        notes[i] = input.value;
        fit(input);
        card.querySelector('.note-count').textContent = `${input.value.length}/${LIMIT}`;
        dirty = true;
        setState('待保存…', 'muted');
        schedule();
      });
      input.addEventListener('blur', flush);

      const meta = document.createElement('div');
      meta.className = 'note-meta';
      const count = document.createElement('span');
      count.className = 'note-count';
      count.textContent = `0/${LIMIT}`;
      meta.append(count);

      card.append(index, input, meta);
      grid.append(card);
    }
  }

  function apply(data) {
    const values = Array.isArray(data && data.notes) ? data.notes : [];
    for (let i = 0; i < SLOTS; i += 1) {
      const value = String(values[i] || '').slice(0, LIMIT);
      notes[i] = value;
      const input = grid.querySelectorAll('textarea')[i];
      if (!input) continue;
      input.value = value;
      fit(input);
      input.closest('.sticky-note').querySelector('.note-count').textContent = `${value.length}/${LIMIT}`;
    }
    setWeek(data && data.week_start);
    dirty = false;
    setState('已同步到服务器', 'ok');
  }

  async function load() {
    const api = apiBase();
    const token = currentToken();
    if (!api) {
      setState('连接服务不可用，刷新后再试', 'error');
      return;
    }
    if (!token) {
      setState('登录后可跨设备同步', 'muted');
      return;
    }
    setState('正在读取…', 'muted');
    try {
      const r = await fetch(`${api}/api/notes`, { headers: { 'X-Client-Token': token } });
      if (r.status === 401) {
        setState('登录已失效，请重新登录', 'error');
        return;
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      if (!dirty) apply(data);
      ready = true;
      if (dirty) schedule();
    } catch (e) {
      setState('读取失败，点击此处重试', 'error');
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(flush, 700);
  }

  async function flush() {
    clearTimeout(timer);
    if (!ready || !dirty || saving) return;
    const api = apiBase();
    const token = currentToken();
    if (!api || !token) {
      setState('登录后可跨设备同步', 'muted');
      return;
    }
    const snapshot = notes.slice(0, SLOTS);
    saving = true;
    setState('保存中…', 'muted');
    try {
      const r = await fetch(`${api}/api/notes`, {
        method: 'PUT',
        headers: { 'X-Client-Token': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: snapshot }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      if (JSON.stringify(notes.slice(0, SLOTS)) === JSON.stringify(snapshot)) {
        apply(data);
      } else {
        dirty = true;
        setState('待保存…', 'muted');
        schedule();
      }
    } catch (e) {
      setState('保存失败，点击此处重试', 'error');
    } finally {
      saving = false;
    }
  }

  state.addEventListener('click', () => {
    if (state.dataset.tone !== 'error') return;
    if (!ready) load();
    else {
      dirty = true;
      flush();
    }
  });

  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !ready && currentToken()) load();
  });

  build();
  load();
})();
