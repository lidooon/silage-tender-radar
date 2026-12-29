(function () {
  'use strict';

  var KEYWORDS = [
    { name: '青贮机', icon: '🌽', desc: '自走式、牵引式青贮收获机', terms: ['青贮机', '青贮收割', '青贮玉米收获', '青贮饲料收获机'] },
    { name: '青贮机械', icon: '🌾', desc: '收获、粉碎、输送成套设备', terms: ['青贮机械', '青贮设备', '青饲料收获机', '青贮收获机', '青贮打包机'] },
    { name: '青贮裹包', icon: '🌀', desc: '裹包、包膜与缠膜作业', terms: ['裹包', '包膜', '缠膜', '圆捆包膜', '黑白膜'] },
    { name: '打捆机', icon: '📦', desc: '圆捆、方捆与捡拾打捆', terms: ['打捆机', '圆捆机', '方捆机', '捡拾打捆', '草捆', '压捆机'] },
    { name: '打捆包膜机', icon: '🧺', desc: '打捆包膜一体机及配套', terms: ['打捆包膜', '包膜一体机', '打捆包膜机', '圆草捆打捆', '青贮打包机'] },
    { name: '青贮', icon: '🏗️', desc: '青贮饲料、青贮窖池与收储项目', terms: ['青贮', '青贮窖', '青贮池', '青贮塔', '青贮收储', '青贮饲料加工厂'] },
    { name: '饲草牧草机械', icon: '🌿', desc: '割草、搂草、翻晒与饲草基地', terms: ['饲草', '牧草', '割草机', '搂草机', '搂草', '打草设备', '翻晒机', '饲草基地'] },
    { name: '秸秆综合利用', icon: '♻️', desc: '秸秆粉碎、揉丝与回收加工', terms: ['秸秆', '揉丝机', '粉碎机', '秸秆回收', '秸秆加工', '还田', '颗粒机'] },
    { name: '农机设备采购', icon: '🚜', desc: '拖拉机、播种及配套农机', terms: ['农机设备', '拖拉机', '播种机', '旋耕机', '翻转犁', '农业机械'] },
    { name: '养殖配套项目', icon: '🐄', desc: '规模化养殖场与饲草配套需求', terms: ['养殖场', '牛舍', '奶业', '畜牧', '养殖小区', '饲草贮运站'] }
  ];

  var PAGE_SIZE = 8;
  var state = { query: '', type: 'all', range: 'all', sort: 'date', keyword: '', onlyMatched: false, page: 1, items: [], all: [] };

  var $ = function (id) { return document.getElementById(id); };

  function escapeHTML(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function parseDate(value) {
    if (!value) return null;
    var d = new Date(String(value).replace('年', '-').replace('月', '-').replace('日', ''));
    return isNaN(d.getTime()) ? null : d;
  }

  function formatDate(value) {
    var d = parseDate(value);
    if (!d) return value || '—';
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function daysAgo(value) {
    var d = parseDate(value);
    if (!d) return 99999;
    return Math.floor((Date.now() - d.getTime()) / 86400000);
  }

  function relativeTime(value) {
    var n = daysAgo(value);
    if (n < 0) return '即将发布';
    if (n === 0) return '今天';
    if (n === 1) return '昨天';
    if (n < 30) return n + ' 天前';
    if (n < 365) return Math.floor(n / 30) + ' 个月前';
    return Math.floor(n / 365) + ' 年前';
  }

  function badgeClass(type) {
    if (type === '采购意向') return ' b-意向';
    if (type === '中标结果') return ' b-结果';
    if (type === '招标公告') return '';
    return ' b-其他';
  }

  function highlight(text, query) {
    var safe = escapeHTML(text);
    var terms = (query || '').trim().split(/[\s,，、]+/).filter(function (t) { return t.length > 1; });
    terms.forEach(function (term) {
      var re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      safe = safe.replace(re, function (m) { return '<mark>' + m + '</mark>'; });
    });
    return safe;
  }

  function matchesKeyword(item, keyword) {
    var group = KEYWORDS.filter(function (k) { return k.name === keyword; })[0];
    if (!group) return true;
    if (item.keywords && item.keywords.indexOf(keyword) !== -1) return true;
    var text = (item.title || '') + ' ' + (item.summary || '');
    return group.terms.some(function (t) { return text.indexOf(t) !== -1; });
  }

  function filtered() {
    var q = state.query.trim().toLowerCase();
    var list = state.all.filter(function (item) {
      if (state.type !== 'all') {
        var type = item.type || '其他';
        if (state.type === '其他' ? type !== '其他' && type !== '变更公告' : type !== state.type) return false;
      }
      if (state.range !== 'all' && daysAgo(item.published) > Number(state.range)) return false;
      if (state.keyword && !matchesKeyword(item, state.keyword)) return false;
      if (state.onlyMatched) {
        var rec = window.TenderMatcher ? window.TenderMatcher.recommend(item) : { top: [] };
        if (!rec.top || !rec.top.length) return false;
      }
      if (q) {
        var hay = [item.title, item.summary, item.source, item.region, (item.keywords || []).join(' ')].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    list.sort(function (a, b) {
      if (state.sort === 'relevance') {
        var score = function (item) {
          var t = (item.title || '') + (item.summary || '');
          return (item.keywords || []).length * 3 + (t.indexOf('青贮') !== -1 ? 2 : 0) + (t.indexOf('打捆') !== -1 ? 2 : 0);
        };
        var diff = score(b) - score(a);
        if (diff) return diff;
      }
      return (parseDate(b.published) || 0) - (parseDate(a.published) || 0);
    });
    return list;
  }

  function cardHTML(item) {
    var tags = (item.keywords || []).map(function (k) {
      return '<span class="tag">' + escapeHTML(k) + '</span>';
    }).join('');
    var rec = window.TenderMatcher ? window.TenderMatcher.recommend(item) : { top: [] };
    var matchURL = './match.html?tender=' + encodeURIComponent(item.id || '');
    var vTag = rec.verified ? '<span class="cm-verified">✓ 已核对正文/附件</span>' : '';
    var matchHTML = rec.top && rec.top.length
      ? '<div class="card-match"><span class="cm-label">推荐机型</span>' + vTag +
        rec.top.map(function (r) {
          return '<span class="cm-item"><b>' + escapeHTML(r.product.model) + '</b><em>' + r.score + '%</em>' +
            (r.reasons.length ? '<small>' + escapeHTML(r.reasons.slice(0, 2).join(' · ')) + '</small>' : '') + '</span>';
        }).join('') +
        '<a class="cm-more" href="' + matchURL + '">匹配详情 →</a></div>'
      : '<div class="card-match muted"><span class="cm-label">机型匹配</span>' + vTag +
        '<span class="cm-none">' + escapeHTML(rec.reason || '未识别到青贮/打捆具体参数，需核对原文附件') + '</span>' +
        '<a class="cm-more" href="' + matchURL + '">手动匹配 →</a></div>';
    return '<article class="card">' +
      '<div class="card-top"><h3><a href="' + escapeHTML(item.url) + '" target="_blank" rel="noopener noreferrer">' + highlight(item.title, state.query) + '</a></h3>' +
      '<span class="badge' + badgeClass(item.type) + '">' + escapeHTML(item.type || '其他') + '</span></div>' +
      (item.summary ? '<p class="card-summary">' + escapeHTML(item.summary) + '</p>' : '') +
      matchHTML +
      '<div class="card-meta">' +
        '<span>📅 ' + formatDate(item.published) + ' · ' + relativeTime(item.published) + '</span>' +
        '<span>🏛 ' + escapeHTML(item.source || '公开渠道') + '</span>' +
        (item.region ? '<span>📍 ' + escapeHTML(item.region) + '</span>' : '') +
        (item.budget ? '<span>💰 预算 ' + escapeHTML(item.budget) + '</span>' : '') +
        (item.deadline ? '<span>⏰ 截止 ' + escapeHTML(item.deadline) + '</span>' : '') +
        (item.buyer ? '<span>🏢 ' + escapeHTML(item.buyer) + '</span>' : '') +
        (item.project_id ? '<span>🔖 ' + escapeHTML(item.project_id) + '</span>' : '') +
        tags +
        '<a class="card-link" href="' + escapeHTML(item.url) + '" target="_blank" rel="noopener noreferrer">查看原文 ↗</a>' +
      '</div></article>';
  }

  function render() {
    var list = filtered();
    state.items = list;
    $('resultCount').textContent = '共找到 ' + list.length + ' 条商机' + (state.keyword ? ' · 已按「' + state.keyword + '」筛选' : '');
    var shown = list.slice(0, state.page * PAGE_SIZE);
    $('cardList').innerHTML = shown.map(cardHTML).join('');
    $('emptyState').hidden = list.length !== 0;
    $('loadMore').hidden = shown.length >= list.length;
    $('loadMore').textContent = '加载更多（剩余 ' + (list.length - shown.length) + ' 条）';
    document.querySelectorAll('.keyword-card').forEach(function (el) {
      el.classList.toggle('active', el.dataset.keyword === state.keyword);
    });
  }

  function renderKeywords(items) {
    $('keywordList').innerHTML = KEYWORDS.map(function (k) {
      var count = items.filter(function (item) { return matchesKeyword(item, k.name); }).length;
      return '<button class="keyword-card" type="button" data-keyword="' + escapeHTML(k.name) + '">' +
        '<span class="kw-count">' + count + '</span>' +
        '<span class="kw-icon">' + k.icon + '</span>' +
        '<b>' + escapeHTML(k.name) + '</b><small>' + k.desc + '</small></button>';
    }).join('');
    document.querySelectorAll('.keyword-card').forEach(function (el) {
      el.addEventListener('click', function () {
        state.keyword = state.keyword === el.dataset.keyword ? '' : el.dataset.keyword;
        state.page = 1;
        render();
        $('board').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  function renderStats(data, items) {
    $('statTotal').textContent = items.length;
    $('statWeek').textContent = items.filter(function (i) { return daysAgo(i.published) <= 7; }).length;
    $('statSources').textContent = new Set(items.map(function (i) { return i.source; })).size;
    var matched = items.filter(function (i) {
      var r = window.TenderMatcher ? window.TenderMatcher.recommend(i) : { top: [] };
      return r.top && r.top.length;
    }).length;
    $('onlyMatchedCount').textContent = '(' + matched + ')';
    var updated = data.updated_at ? data.updated_at.replace('T', ' ').slice(0, 16) : '—';
    $('statUpdated').textContent = updated;
    $('footUpdated').textContent = updated;

    var counts = {};
    items.forEach(function (i) { counts[i.source || '公开渠道'] = (counts[i.source || '公开渠道'] || 0) + 1; });
    var sources = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
    $('sourceList').innerHTML = sources.length ? sources.slice(0, 6).map(function (s) {
      return '<li><b>' + escapeHTML(s) + '</b><em>' + counts[s] + ' 条</em></li>';
    }).join('') : '<li>暂无数据</li>';
  }

  function exportCSV() {
    var rows = [['发布时间', '标题', '类型', '来源', '地区', '预算金额', '投标截止', '采购单位', '项目编号', '命中关键词', '原文链接']];
    state.items.forEach(function (i) {
      rows.push([formatDate(i.published), i.title, i.type, i.source, i.region, i.budget || '', i.deadline || '', i.buyer || '', i.project_id || '', (i.keywords || []).join('/'), i.url]);
    });
    var csv = '\ufeff' + rows.map(function (row) {
      return row.map(function (cell) { return '"' + String(cell == null ? '' : cell).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\r\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '青贮装备商机_' + new Date().toISOString().slice(0, 10) + '.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function bindEvents() {
    $('searchForm').addEventListener('submit', function (e) {
      e.preventDefault();
      state.query = $('searchInput').value;
      state.page = 1;
      render();
    });
    document.querySelectorAll('.hero-hot button').forEach(function (el) {
      el.addEventListener('click', function () {
        state.query = el.dataset.q;
        $('searchInput').value = state.query;
        state.page = 1;
        render();
        $('board').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    $('typeTabs').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-type]');
      if (!btn) return;
      state.type = btn.dataset.type;
      state.page = 1;
      document.querySelectorAll('#typeTabs button').forEach(function (b) { b.classList.toggle('active', b === btn); });
      render();
    });
    $('rangeSelect').addEventListener('change', function (e) { state.range = e.target.value; state.page = 1; render(); });
    $('sortSelect').addEventListener('change', function (e) { state.sort = e.target.value; state.page = 1; render(); });
    $('onlyMatched').addEventListener('change', function (e) { state.onlyMatched = e.target.checked; state.page = 1; render(); });
    $('loadMore').addEventListener('click', function () { state.page += 1; render(); });
    $('exportBtn').addEventListener('click', exportCSV);
    function reset() {
      state.query = ''; state.type = 'all'; state.range = 'all'; state.keyword = ''; state.onlyMatched = false; state.page = 1;
      $('searchInput').value = ''; $('rangeSelect').value = 'all'; $('sortSelect').value = 'date'; $('onlyMatched').checked = false;
      document.querySelectorAll('#typeTabs button').forEach(function (b, i) { b.classList.toggle('active', i === 0); });
      render();
    }
    $('resetAll').addEventListener('click', reset);
    $('emptyReset').addEventListener('click', reset);
  }

  function load() {
    Promise.all([
      fetch('./data/tenders.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }),
      fetch('./data/products.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); }).catch(function () { return { products: [] }; })
    ])
      .then(function (res) {
        var data = res[0];
        if (window.TenderMatcher) window.TenderMatcher.init(res[1].products || []);
        state.all = Array.isArray(data.items) ? data.items : [];
        renderKeywords(state.all);
        renderStats(data, state.all);
        render();
      })
      .catch(function (err) {
        $('resultCount').textContent = '数据加载失败：' + err.message;
        $('emptyState').hidden = false;
        $('emptyState').querySelector('h3').textContent = '数据暂不可用';
        $('emptyState').querySelector('p').textContent = '请稍后刷新，或检查 data/tenders.json 是否已生成。';
      });
  }

  $('year').textContent = new Date().getFullYear();
  bindEvents();
  load();
})();
