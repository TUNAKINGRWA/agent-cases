(() => {
  let casesPromise = null;
  let viewSeq = 0;
  let likesMap = {};
  let savedSet = new Set();
  let quickFilter = 'all';
  let sortBy = 'heat';
  let query = '';
  let renderedCount = 40;
  let gapTimer = null;

  const $ = (id) => document.getElementById(id);
  const BOOKMARK_SVG = "<svg width=\"13\" height=\"13\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z\"/></svg>";
  function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
  function safeUrl(url) {
  const s = String(url || '').trim();
  return /^https?:\/\//i.test(s) ? s : '#';
}
  function renderAgentIcon(a, sizeClass = '') {
  const cls = [
    'agent-badge',
    sizeClass,
    a.dashed ? 'is-dashed' : '',
    a.bordered ? 'is-bordered' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const style = a.dashed ? '' : `background:${a.bg};color:${a.fg};`;
  return `<span class="${cls}" style="${style}" aria-hidden="true">${esc(a.abbr)}</span>`;
}
  function renderCaseRow(c, latestDate) {
  const pa = c.primaryAgent;

  return `
  <article class="case-row" data-monetizable="${c.monetizable ? '1' : '0'}">
    <div class="row-icon-col">${renderAgentIcon(pa)}</div>
    <div class="row-body">
      <h3 class="row-title">
        <a href="/agent-cases/case/${esc(c.slug)}/">${esc(c.title)}</a>
        ${c.monetizable ? '<span class="money-tag">💰 可赚钱</span>' : ''}
      </h3>
      <p class="row-summary">${esc(c.summary)}</p>
      ${
        c.monetizationPath
          ? `<p class="row-money-note"><strong>${c.monetizable ? '变现逻辑：' : '核心价值：'}</strong>${esc(c.monetizationPath)}</p>`
          : ''
      }
      <div class="row-meta">
        <span class="meta-dot" style="background:${esc(pa.dot)}" aria-hidden="true"></span>
        <a class="meta-agent" href="/agent-cases/agent/${esc(pa.id)}/">${esc(pa.label)}</a>
        ${c.addedDate === latestDate ? '<span class="meta-new">New</span>' : ''}
        <span class="meta-sep">·</span>
        <span class="meta-heat">${esc(c.heatBadge)}</span>
        <span class="meta-sep">·</span>
        <a class="meta-host" href="${esc(safeUrl(c.sourceUrl))}" target="_blank" rel="noopener noreferrer">${esc(c.sourceHost)} ↗</a>
        <span class="meta-sep">·</span>
        <span class="meta-date">${esc(c.addedDate)}</span>
      </div>
      <div class="row-actions">
        <button type="button" class="row-btn" data-open-case="${esc(c.slug)}">查看指令</button>
        <button type="button" class="row-btn" data-share-slug="${esc(c.slug)}">分享</button>
        <a class="row-btn" href="${esc(safeUrl(c.sourceUrl))}" target="_blank" rel="noopener noreferrer">全球原帖 ↗</a>
      </div>
    </div>
    <div class="row-rail">
      <button type="button" class="rail-btn upvote-btn" data-needs-api data-like-slug="${esc(c.slug)}" aria-label="赞同">
        <span class="up-tri" aria-hidden="true">▲</span>
        <span class="like-num">0</span>
      </button>
      <button type="button" class="rail-btn save-btn" data-save-slug="${esc(c.slug)}" aria-pressed="false" aria-label="收藏">
        <span class="save-ico">${BOOKMARK_SVG}</span>
        <span class="save-lbl">收藏</span>
      </button>
    </div>
  </article>`;
}
  function matchesQuery(c, q) {
  const hay = [c.title, c.summary, c.monetizationPath, c.categoryLabel, ...(c.agentLabels || []), ...(c.tags || [])]
    .join(' ')
    .toLowerCase();
  return q.toLowerCase().split(/\s+/).every((word) => hay.includes(word));
}

  const pageMeta = (() => {
    try {
      const el = $('page-data');
      return el ? JSON.parse(el.textContent) : {};
    } catch (_) {
      return {};
    }
  })();

  function loadSaved() {
    try {
      const raw = JSON.parse(localStorage.getItem('agentcases_saved') || '[]');
      if (Array.isArray(raw)) savedSet = new Set(raw.filter((x) => typeof x === 'string'));
    } catch (_) {}
    syncSaveStates();
  }

  function persistSaved() {
    try {
      localStorage.setItem('agentcases_saved', JSON.stringify(Array.from(savedSet)));
    } catch (_) {}
  }

  function syncSaveStates() {
    const cnt = $('savedCountNum');
    if (cnt) cnt.textContent = String(savedSet.size);
    document.querySelectorAll('[data-save-slug]').forEach((btn) => {
      const slug = btn.getAttribute('data-save-slug');
      const isSaved = savedSet.has(slug);
      btn.setAttribute('aria-pressed', String(isSaved));
      const lbl = btn.querySelector('.save-lbl');
      if (lbl) lbl.textContent = isSaved ? '已藏' : '收藏';
    });
  }

  function showToast(msg) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t._tid);
    t._tid = setTimeout(() => { t.hidden = true; }, 2200);
  }

  // 全页共用一次下载；失败后允许重试
  function ensureCases() {
    if (!casesPromise) {
      casesPromise = fetch('/agent-cases/search-index.json')
        .then((res) => {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then((list) => {
          // 已下架的案例从收藏里清掉，数量才对得上
          const known = new Set(list.map((c) => c.slug));
          const stale = [...savedSet].filter((slug) => !known.has(slug));
          if (stale.length) {
            stale.forEach((slug) => savedSet.delete(slug));
            persistSaved();
            syncSaveStates();
          }
          return list;
        })
        .catch((err) => {
          casesPromise = null;
          showToast('案例数据没加载出来，请检查网络后重试');
          throw err;
        });
    }
    return casesPromise;
  }

  async function loadLikes() {
    try {
      const res = await fetch('/agent-cases/api/likes');
      if (res.ok) {
        likesMap = (await res.json()) || {};
        document.documentElement.dataset.api = '1';
        syncLikeBadges();
      }
    } catch (_) {}
  }

  function syncLikeBadges() {
    document.querySelectorAll('[data-like-slug]').forEach((btn) => {
      const slug = btn.getAttribute('data-like-slug');
      const num = btn.querySelector('.like-num');
      if (num) num.textContent = String(likesMap[slug] || 0);
    });
  }

  async function renderHomeView(resetLimit = false) {
    const defFeed = $('defaultFeed');
    const fltFeed = $('filteredFeed');
    if (!defFeed || !fltFeed) return;

    // 每次操作都让之前没跑完的搜索和上报作废
    const seq = ++viewSeq;
    clearTimeout(gapTimer);
    if (resetLimit) renderedCount = 40;
    const q = query.trim();
    const isDefault = quickFilter === 'all' && !q && sortBy === 'heat';
    if (isDefault) {
      defFeed.hidden = false;
      fltFeed.hidden = true;
      return;
    }

    let list;
    try {
      list = await ensureCases();
    } catch (_) {
      return;
    }
    if (seq !== viewSeq) return;

    const matched = q ? list.filter((c) => matchesQuery(c, q)) : list;
    let filtered = matched.filter((c) => {
      if (quickFilter === 'money') return c.monetizable;
      if (quickFilter === 'latest') return c.addedDate === pageMeta.latestDate;
      if (quickFilter === 'saved') return savedSet.has(c.slug);
      return true;
    });

    if (sortBy === 'newest') {
      filtered = [...filtered].sort((a, b) => (b.addedDate || '').localeCompare(a.addedDate || '') || (b.heat || 0) - (a.heat || 0));
    } else {
      filtered = [...filtered].sort((a, b) => (b.heat || 0) - (a.heat || 0));
    }

    defFeed.hidden = true;
    fltFeed.hidden = false;

    const titleMap = {
      all: '按最新入库排序',
      latest: '最近上新（' + pageMeta.latestDate + '）',
      money: '💰 可赚钱玩法精选',
      saved: '我的收藏夹',
    };
    const heading = q ? '搜索：“' + q + '”' : titleMap[quickFilter];
    if ($('filterKicker')) $('filterKicker').textContent = q ? 'SEARCH RESULTS' : 'ACTIVE VIEW';
    if ($('filterHeading')) $('filterHeading').textContent = heading;
    if ($('resultStats')) $('resultStats').innerHTML = '匹配到 <strong>' + filtered.length + '</strong> 条经检验全球实战案例';

    const slice = filtered.slice(0, renderedCount);
    $('filteredRows').innerHTML = slice.map((c) => renderCaseRow(c, pageMeta.latestDate)).join('');
    syncSaveStates();
    syncLikeBadges();

    const remain = filtered.length - slice.length;
    if ($('loadMoreWrap') && $('loadMoreBtn')) {
      $('loadMoreWrap').hidden = remain <= 0;
      $('loadMoreBtn').textContent = '加载更多案例（剩余 ' + remain + ' 条）';
    }
    $('emptyState').hidden = filtered.length > 0;
    $('emptyText').textContent = !q && quickFilter === 'saved'
      ? '还没有收藏案例，点案例右侧的「收藏」就会出现在这里。'
      : matched.length > 0
        ? '当前筛选里没有匹配的案例，全库有 ' + matched.length + ' 条。'
        : '没搜到匹配的案例，换个词试试。';

    // 全库都没有才算搜索缺口
    if (matched.length === 0 && q.length >= 2 && document.documentElement.dataset.api) {
      gapTimer = setTimeout(() => {
        fetch('/agent-cases/api/search-gap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: q }),
        }).catch(() => {});
      }, 600);
    }
  }

  let lastFocus = null;
  function setBackgroundInert(on) {
    document.documentElement.classList.toggle('modal-open', on);
    document.querySelectorAll('.mobile-bar, .paper-shell, .sponsor-bar').forEach((el) => { el.inert = on; });
  }
  function openModal(id) {
    closeDrawer();
    lastFocus = document.activeElement;
    $(id).hidden = false;
    setBackgroundInert(true);
    $(id).querySelector('[data-close-modal]').focus();
  }

  async function openCaseModal(slug) {
    let list;
    try {
      list = await ensureCases();
    } catch (_) {
      return;
    }
    const c = list.find((x) => x.slug === slug);
    if (!c) return;
    $('modalBadges').innerHTML =
      '<span>' + esc(c.categoryLabel) + '</span>' +
      (c.monetizable ? '<span class="money-tag">💰 可赚钱玩法</span>' : '') +
      '<span>· ' + esc(c.heatBadge) + '</span>';
    $('modalTitle').textContent = c.title;
    $('modalSummary').textContent = c.summary;
    $('modalMoneyHead').textContent = c.monetizable ? '💰 变现与赚钱逻辑' : '⚡ 核心省本与提效价值';
    $('modalMoneyText').textContent = c.monetizationPath || '暂无说明';
    $('modalDid').textContent = c.whatTheyDid || '';
    $('modalWent').textContent = c.howItWent || '';
    $('modalWorth').textContent = c.worthKnowing || '';
    $('modalPrompt').textContent = c.prompt || '';
    $('modalSourceLink').href = safeUrl(c.sourceUrl);
    $('modalDetailLink').href = '/agent-cases/case/' + encodeURIComponent(c.slug) + '/';
    $('modalLikeBtn').setAttribute('data-like-slug', c.slug);
    $('modalSaveBtn').setAttribute('data-save-slug', c.slug);
    syncLikeBadges();
    syncSaveStates();
    openModal('caseModal');
  }

  function closeModals() {
    ['caseModal', 'submitModal', 'subscribeModal'].forEach((id) => {
      if ($(id)) $(id).hidden = true;
    });
    setBackgroundInert(false);
    if (lastFocus) lastFocus.focus();
    lastFocus = null;
  }

  async function copyText(txt, toastMsg = '已复制实操指令，可直接粘贴给 AI 运行') {
    try {
      await navigator.clipboard.writeText(txt);
      showToast(toastMsg);
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = txt;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      showToast(ok ? toastMsg : '没复制成功，请手动选中文字复制');
    }
  }

  // Mobile drawer
  const sidebar = $('sidebar');
  const backdrop = $('drawerBackdrop');
  const openDrawer = () => { if (sidebar) sidebar.classList.add('is-open'); if (backdrop) backdrop.hidden = false; };
  const closeDrawer = () => { if (sidebar) sidebar.classList.remove('is-open'); if (backdrop) backdrop.hidden = true; };
  if ($('drawerOpen')) $('drawerOpen').addEventListener('click', openDrawer);
  if ($('drawerClose')) $('drawerClose').addEventListener('click', closeDrawer);
  if (backdrop) backdrop.addEventListener('click', closeDrawer);

  // Expand 28 agents
  const expandBtn = $('expandAgentsBtn');
  const extraAgents = $('extraAgents');
  if (expandBtn && extraAgents) {
    expandBtn.addEventListener('click', () => {
      const expanded = expandBtn.getAttribute('aria-expanded') === 'true';
      extraAgents.hidden = expanded;
      expandBtn.setAttribute('aria-expanded', String(!expanded));
      expandBtn.textContent = expanded ? '展开全部 ' + expandBtn.dataset.total + ' 款工具' : '收起工具列表';
    });
  }

  // Sponsor bar close
  const spClose = $('sponsorClose');
  const spBar = $('sponsorBar');
  if (spBar) {
    try {
      if (sessionStorage.getItem('agentcases_sp_hidden') === '1') spBar.hidden = true;
    } catch (_) {}
  }
  if (spClose && spBar) {
    spClose.addEventListener('click', () => {
      spBar.hidden = true;
      try { sessionStorage.setItem('agentcases_sp_hidden', '1'); } catch (_) {}
    });
  }

  // Home controls
  const searchInput = $('searchInput');
  const searchClear = $('searchClear');
  if (searchInput) {
    const syncSearch = () => {
      if (query === searchInput.value) return;
      query = searchInput.value;
      if (searchClear) searchClear.hidden = !query;
      renderHomeView(true);
    };
    // 拼音还没选完字时不搜
    searchInput.addEventListener('input', (e) => { if (!e.isComposing) syncSearch(); });
    searchInput.addEventListener('compositionend', syncSearch);
    // 后退回来时浏览器会自己填回搜索词，列表跟着同步
    window.addEventListener('pageshow', syncSearch);
  }
  if (searchClear) {
    searchClear.addEventListener('click', () => {
      query = '';
      if (searchInput) searchInput.value = '';
      searchClear.hidden = true;
      renderHomeView(true);
    });
  }

  document.querySelectorAll('[data-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sortBy = btn.getAttribute('data-sort');
      document.querySelectorAll('[data-sort]').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      renderHomeView(true);
    });
  });

  document.querySelectorAll('[data-quick-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      quickFilter = btn.getAttribute('data-quick-filter');
      document.querySelectorAll('[data-quick-filter]').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      renderHomeView(true);
    });
  });

  function resetAllFilters() {
    quickFilter = 'all';
    sortBy = 'heat';
    query = '';
    if (searchInput) searchInput.value = '';
    if (searchClear) searchClear.hidden = true;
    document.querySelectorAll('[data-quick-filter]').forEach((b) => {
      const active = b.getAttribute('data-quick-filter') === 'all';
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('[data-sort]').forEach((b) => {
      const active = b.getAttribute('data-sort') === 'heat';
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    renderHomeView(true);
  }
  if ($('resetFiltersBtn')) $('resetFiltersBtn').addEventListener('click', resetAllFilters);
  if ($('emptyResetBtn')) $('emptyResetBtn').addEventListener('click', resetAllFilters);

  if ($('loadMoreBtn')) {
    $('loadMoreBtn').addEventListener('click', () => {
      renderedCount += 40;
      renderHomeView(false);
    });
  }

  // Sub-page money filter
  const localMoney = $('localMoneyFilter');
  if (localMoney) {
    localMoney.addEventListener('click', () => {
      const next = localMoney.getAttribute('aria-pressed') !== 'true';
      localMoney.setAttribute('aria-pressed', String(next));
      localMoney.classList.toggle('is-active', next);
      document.querySelectorAll('.case-row').forEach((row) => {
        row.hidden = next && row.getAttribute('data-monetizable') !== '1';
      });
    });
  }

  // Delegated click handlers
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-toggle-theme]')) {
      const cur = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
      const next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('agentcases_theme', next); } catch (_) {}
      showToast(next === 'dark' ? '已切换至深色护眼模式' : '已切换至浅色纸感模式');
      return;
    }
    const openBtn = e.target.closest('[data-open-case]');
    if (openBtn) {
      e.preventDefault();
      await openCaseModal(openBtn.getAttribute('data-open-case'));
      return;
    }
    if (e.target.closest('[data-open-submit]')) {
      e.preventDefault();
      openModal('submitModal');
      return;
    }
    if (e.target.closest('[data-open-subscribe]')) {
      e.preventDefault();
      openModal('subscribeModal');
      return;
    }
    if (e.target.closest('[data-close-modal]') || e.target.classList.contains('modal-backdrop')) {
      closeModals();
      return;
    }
    const copyBtn = e.target.closest('[data-copy-prompt]');
    if (copyBtn) {
      await copyText(copyBtn.closest('.prompt-card').querySelector('.prompt-code').textContent);
      return;
    }
    const shareBtn = e.target.closest('[data-share-slug]');
    if (shareBtn) {
      const slug = shareBtn.getAttribute('data-share-slug');
      const url = window.location.origin + '/agent-cases/case/' + encodeURIComponent(slug) + '/';
      await copyText(url, '已复制案例链接，可直接转发分享');
      return;
    }
    const saveBtn = e.target.closest('[data-save-slug]');
    if (saveBtn) {
      const slug = saveBtn.getAttribute('data-save-slug');
      if (savedSet.has(slug)) {
        savedSet.delete(slug);
        showToast('已取消收藏');
      } else {
        savedSet.add(slug);
        showToast('已加入收藏夹');
      }
      persistSaved();
      syncSaveStates();
      if (quickFilter === 'saved') renderHomeView(false);
      return;
    }
    const likeBtn = e.target.closest('[data-like-slug]');
    if (likeBtn) {
      const slug = likeBtn.getAttribute('data-like-slug');
      try {
        const res = await fetch('/agent-cases/api/likes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slug }),
        });
        if (res.ok) {
          const data = await res.json();
          likesMap[slug] = data.count;
          likeBtn.classList.add('is-liked');
          syncLikeBadges();
        }
      } catch (_) {}
    }
  });

  // Keyboard shortcuts: Cmd/Ctrl+K focuses search, Esc closes modals
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModals();
      closeDrawer();
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && searchInput && !lastFocus) {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });

  const subForm = $('subscribeForm');
  if (subForm) {
    subForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = subForm.email.value.trim();
      const msg = $('subscribeMsg');
      try {
        const res = await fetch('/agent-cases/api/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        });
        const data = await res.json();
        msg.textContent = data.message || (res.ok ? '已记入本机订阅名单' : '提交失败');
        if (res.ok) subForm.reset();
      } catch (_) {
        msg.textContent = '仅本地预览服务运行时可写入订阅';
      }
    });
  }

  const submitForm = $('submitForm');
  if (submitForm) {
    submitForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const msg = $('submitMsg');
      try {
        const res = await fetch('/agent-cases/api/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: submitForm.title.value.trim(),
            url: submitForm.url.value.trim(),
            note: submitForm.note.value.trim(),
          }),
        });
        const data = await res.json();
        msg.textContent = data.message || (res.ok ? '已提交到待审池' : '请核对输入格式');
        if (res.ok) submitForm.reset();
      } catch (_) {
        msg.textContent = '仅本地预览服务运行时可提交';
      }
    });
  }

  loadSaved();
  loadLikes();
})();
