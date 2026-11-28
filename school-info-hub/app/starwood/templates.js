(() => {
  'use strict';

  const CATEGORY_ORDER = ['全部', '申请证明', '评优奖助', '学业事务', '实习实践', '计划总结'];
  const SEARCH_ENDPOINT = '/api/template-search';
  const SEARCH_HINTS = {
    title: '模板检索智能体',
    intro: '说出你需要的模板，我会联网查找可打开的真实来源，并把链接列在回复里。',
    placeholder: '例如：大学生入团申请书 Word 模板，或优秀寝室申请书范文',
    quick: ['入团申请书', '优秀寝室申请书', '实习证明', '转专业申请书'],
  };

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }

  function start() {
    const work = document.querySelector('.workarea');
    const rail = document.querySelector('.rail');
    if (!work || !rail || document.querySelector('#templatesPanel')) return;

    const panel = document.createElement('section');
    panel.id = 'templatesPanel';
    panel.className = 'settings-panel templates-panel';
    panel.hidden = true;
    panel.innerHTML = [
      '<header class="settings-heading templates-heading">',
      '<span class="eyebrow">READY WHEN YOU ARE</span>',
      '<h2>从一份好模板开始。</h2>',
      '<p>申请书、证明、报告和计划，下载后替换【】里的内容即可。</p>',
      '</header>',
      '<button type="button" class="template-search" id="templateSearchOpen">',
      '<span class="template-search-icon" aria-hidden="true"></span>',
      '<span class="template-search-copy"><strong>没有想要的模板？</strong><small>点击这里输入查询，让智能体去网上找</small></span>',
      '<span class="template-search-go" aria-hidden="true">↗</span>',
      '</button>',
      '<div class="template-toolbar"><div class="template-filters" id="templateFilters" aria-label="模板分类"></div><span id="templateCount" class="template-count" role="status"></span></div>',
      '<div class="template-grid" id="templateGrid" aria-live="polite"></div>',
      '<p class="template-empty" id="templateEmpty" hidden>没有找到这一类模板。</p>',
      '<p class="template-note">模板为通用示例，请按学校或单位的最新要求调整；下载后可直接用 Word 编辑。</p>',
    ].join('');
    const footer = work.querySelector('.desk-footer');
    if (footer) work.insertBefore(panel, footer); else work.append(panel);

    const button = document.createElement('button');
    button.className = 'rail-btn';
    button.dataset.panel = 'templates';
    button.innerHTML = '<span aria-hidden="true">▥</span>模板';
    const settingsButton = rail.querySelector('[data-panel=settings]');
    rail.insertBefore(button, settingsButton || rail.querySelector('.rail-line'));

    const grid = panel.querySelector('#templateGrid');
    const filters = panel.querySelector('#templateFilters');
    const count = panel.querySelector('#templateCount');
    const empty = panel.querySelector('#templateEmpty');
    let templates = [];
    let activeCategory = '全部';

    function setActive() {
      document.querySelectorAll('[data-panel]').forEach(item => item.classList.toggle('active', item === button));
      for (const child of work.children) {
        if (child.id && child.id.endsWith('Panel')) child.hidden = child !== panel;
      }
      document.body.dataset.activePanel = 'templates';
      const engraving = document.querySelector('.engraving');
      if (engraving) engraving.textContent = '模板库';
      const footerNote = document.querySelector('.outside-footer span:last-child');
      if (footerNote) footerNote.textContent = '选一份模板 / 下载填写 / 找不到就问智能体';
    }

    button.onclick = setActive;

    document.addEventListener('click', event => {
      const target = event.target.closest('.rail [data-panel]');
      if (target && target !== button) panel.hidden = true;
    });

    function makeFilter(label) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'template-filter' + (label === activeCategory ? ' active' : '');
      item.textContent = label;
      item.dataset.category = label;
      item.onclick = () => {
        activeCategory = label;
        filters.querySelectorAll('.template-filter').forEach(node => node.classList.toggle('active', node === item));
        render();
      };
      return item;
    }

    function render() {
      const visible = templates.filter(item => activeCategory === '全部' || item.category === activeCategory);
      grid.replaceChildren();
      count.textContent = visible.length ? `共 ${visible.length} 份模板` : '';
      empty.hidden = visible.length > 0;
      visible.forEach(item => {
        const card = document.createElement('a');
        card.className = 'template-card';
        card.href = 'templates/' + encodeURIComponent(item.file);
        card.download = (item.title + '模板.docx').replace(/[\\/:*?"<>|]/g, '-');
        card.setAttribute('aria-label', '下载' + item.title + '模板');
        card.style.setProperty('--accent', '#' + (item.accent || '7b8f6a'));

        const top = document.createElement('span');
        top.className = 'template-card-top';
        const icon = document.createElement('span');
        icon.className = 'template-icon';
        icon.textContent = item.icon || '文';
        icon.setAttribute('aria-hidden', 'true');
        const format = document.createElement('span');
        format.className = 'template-format';
        format.textContent = 'DOCX';
        top.append(icon, format);

        const title = document.createElement('strong');
        title.className = 'template-card-title';
        title.textContent = item.title;
        const desc = document.createElement('span');
        desc.className = 'template-card-desc';
        desc.textContent = item.desc || '';
        const foot = document.createElement('span');
        foot.className = 'template-card-foot';
        const category = document.createElement('em');
        category.textContent = item.category || '';
        const download = document.createElement('span');
        download.className = 'template-download';
        download.textContent = '下载模板';
        foot.append(category, download);

        card.append(top, title, desc, foot);
        grid.append(card);
      });
    }

    async function loadTemplates() {
      try {
        const response = await fetch('templates/manifest.json', { cache: 'no-cache' });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const data = await response.json();
        templates = Array.isArray(data.templates) ? data.templates : [];
        const categories = Array.isArray(data.categories) && data.categories.length ? data.categories : CATEGORY_ORDER;
        filters.replaceChildren(...categories.map(makeFilter));
        render();
      } catch (error) {
        empty.hidden = false;
        empty.textContent = '模板清单暂时读取失败，请刷新页面重试。';
        count.textContent = '';
      }
    }

    const dialog = document.createElement('dialog');
    dialog.className = 'template-agent-dialog';
    dialog.setAttribute('aria-labelledby', 'templateAgentTitle');
    dialog.innerHTML = [
      '<header class="template-agent-head">',
      '<div class="template-agent-title"><span class="template-agent-mark" aria-hidden="true">⌕</span><div><h2 id="templateAgentTitle">模板检索智能体</h2><span>联网查找模板与来源链接</span></div></div>',
      '<button type="button" class="template-agent-close" aria-label="关闭检索智能体">×</button>',
      '</header>',
      '<div class="template-agent-body">',
      '<p class="template-agent-intro">' + SEARCH_HINTS.intro + '</p>',
      '<div class="template-agent-log" role="log" aria-label="模板检索结果" aria-live="polite"></div>',
      '<div class="template-agent-quick">' + SEARCH_HINTS.quick.map(text => '<button type="button">' + text + '</button>').join('') + '</div>',
      '</div>',
      '<form class="template-agent-form">',
      '<label class="sr-only" for="templateAgentInput">输入要找的模板</label>',
      '<textarea id="templateAgentInput" rows="2" maxlength="300" placeholder="' + SEARCH_HINTS.placeholder + '"></textarea>',
      '<div class="template-agent-form-foot"><span class="template-agent-status" role="status">输入后按回车，或点“联网查找”</span><button type="submit" class="template-agent-send">联网查找</button></div>',
      '</form>',
    ].join('');
    document.body.append(dialog);

    const log = dialog.querySelector('.template-agent-log');
    const input = dialog.querySelector('textarea');
    const form = dialog.querySelector('form');
    const send = dialog.querySelector('.template-agent-send');
    const status = dialog.querySelector('.template-agent-status');
    let activeRequest = null;
    let returnFocus = null;

    function openDialog(prefill) {
      if (!dialog.open) {
        returnFocus = document.activeElement;
        dialog.showModal();
      }
      if (prefill) input.value = prefill;
      input.focus({ preventScroll: true });
    }

    panel.querySelector('#templateSearchOpen').onclick = () => openDialog('');

    function appendMessage(role, text) {
      const row = document.createElement('div');
      row.className = 'template-agent-message ' + role;
      const label = document.createElement('small');
      label.textContent = role === 'user' ? '你' : '检索智能体';
      const body = document.createElement('div');
      body.className = 'template-agent-text';
      if (role === 'user') body.textContent = text;
      else body.textContent = text || '正在联网查找…';
      row.append(label, body);
      log.append(row);
      log.scrollTop = log.scrollHeight;
      return body;
    }

    function cleanText(value) {
      return String(value || '')
        .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
        .replace(/\*\*([^*\n]+)\*\*/g, '$1')
        .replace(/^[ \t]*[*+-][ \t]+/gm, '• ')
        .replace(/^[ \t]*_{3,}[ \t]*$/gm, '');
    }

    function safeUrl(value) {
      try {
        const url = new URL(value, location.href);
        return /^https?:$/.test(url.protocol) ? url.href : '';
      } catch {
        return '';
      }
    }

    function appendLinkedText(target, raw) {
      const text = cleanText(raw);
      const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"]+)/g;
      let last = 0;
      let match;
      while ((match = pattern.exec(text))) {
        if (match.index > last) target.append(document.createTextNode(text.slice(last, match.index)));
        const label = match[1] || match[3];
        const rawHref = (match[2] || match[3] || '').replace(/[)\].,;:!?，。；：！？】》]+$/g, '');
        const href = safeUrl(rawHref);
        if (href) {
          const anchor = document.createElement('a');
          anchor.href = href;
          anchor.target = '_blank';
          anchor.rel = 'noopener noreferrer';
          anchor.textContent = label;
          target.append(anchor);
        } else {
          target.append(document.createTextNode(label));
        }
        last = pattern.lastIndex;
      }
      if (last < text.length) target.append(document.createTextNode(text.slice(last)));
    }

    function renderAnswer(target, text, query) {
      target.replaceChildren();
      appendLinkedText(target, text);
      const wrap = document.createElement('div');
      wrap.className = 'template-agent-fallback';
      const url = 'https://www.bing.com/search?q=' + encodeURIComponent(String(query || '').trim() || '模板') + '&setlang=zh-Hans';
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.textContent = '没有合适的链接？在浏览器中继续搜索 ↗';
      wrap.append(anchor);
      target.append(wrap);
    }

    async function submit(query) {
      if (activeRequest || !query.trim()) return;
      query = query.trim();
      const previous = input.value;
      input.value = '';
      appendMessage('user', query);
      const answer = appendMessage('assistant', '正在联网查找…');
      send.disabled = true;
      status.textContent = '正在联网查找，通常需要十几秒…';
      const controller = new AbortController();
      activeRequest = controller;
      const timer = setTimeout(() => controller.abort(), 45000);
      try {
        const response = await fetch(SEARCH_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query }),
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : '检索服务暂时不可用（' + response.status + '）');
        const result = typeof data.answer === 'string' ? data.answer.trim() : '';
        if (!result) throw new Error('这次没有检索到可用内容，可以换一个更具体的说法再试。');
        renderAnswer(answer, result, query);
        log.scrollTop = log.scrollHeight;
        status.textContent = '检索完成，链接可直接点开。';
      } catch (error) {
        const message = error.name === 'AbortError'
          ? '检索超时或已取消，可以稍后再试。'
          : error instanceof TypeError
            ? '暂时无法连接检索服务，请稍后重试。'
            : error.message;
        answer.textContent = message;
        status.textContent = message;
        input.value = previous;
      } finally {
        clearTimeout(timer);
        activeRequest = null;
        send.disabled = false;
      }
    }

    form.onsubmit = event => {
      event.preventDefault();
      submit(input.value);
    };
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit();
      }
    });
    dialog.querySelector('.template-agent-close').onclick = () => dialog.close();
    dialog.addEventListener('close', () => {
      if (activeRequest) activeRequest.abort();
      activeRequest = null;
      if (returnFocus) returnFocus.focus({ preventScroll: true });
    });
    dialog.querySelectorAll('.template-agent-quick button').forEach(item => {
      item.onclick = () => {
        input.value = item.textContent;
        form.requestSubmit();
      };
    });

    loadTemplates();
  }

  ready(start);
})();
