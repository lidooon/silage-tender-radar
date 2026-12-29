(function () {
  'use strict';

  var CAT = {
    harvester: '自走式青饲料收获机',
    harvester_baler: '青饲料收获圆捆打捆机',
    baler_wrapper: '圆捆打捆包膜一体机',
    wrapper: '悬挂式圆捆包膜机',
    baler: '青贮/饲草打捆装备'
  };

  function catMatch(p, target) {
    if (!target) return true;
    if (target === 'baler') return p.category === 'baler_wrapper' || p.category === 'harvester_baler';
    return p.category === target;
  }

  var state = { products: [], tenders: [], activeVerification: null, tableFilter: 'all', tableQuery: '', tablePage: 1 };
  var TABLE_PAGE_SIZE = 30;

  function stripNegations(text) {
    return String(text || '').replace(/(?:不含|不包括|不涉及|未见|无青贮|无打捆|无包膜)[^。；，]{0,60}/g, ' ');
  }
  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function parseRange(value) {
    if (!value) return null;
    var m = String(value).match(/(\d+(?:\.\d+)?)\s*[～~至-]\s*(\d+(?:\.\d+)?)/);
    if (m) return [parseFloat(m[1]), parseFloat(m[2])];
    var n = String(value).match(/(\d+(?:\.\d+)?)/);
    return n ? [parseFloat(n[1]), parseFloat(n[1])] : null;
  }

  function toMM(num, unit) {
    if (unit === '米' || unit === 'm') return num < 20 ? num * 1000 : num;
    if (!unit && num < 10) return num * 1000;
    return num;
  }

  function parseText(rawText) {
    var text = stripNegations(rawText);
    var out = { width: null, power: null, baleD: null, baleL: null, national4: false, track: false, self: false, wrap: false, category: null, model: null };
    if (!text) return out;
    var m;
    m = text.match(/(?:割幅|幅宽|捡拾宽度)[^\d]{0,8}(\d+(?:\.\d+)?)\s*(mm|毫米|米|m)?/i);
    if (m) out.width = toMM(parseFloat(m[1]), m[2]);
    m = text.match(/(?:发动机[^\d]{0,6})?(?:额定)?功率[^\d]{0,8}(\d+(?:\.\d+)?)\s*(kw|千瓦|马力|ps)?/i);
    if (m) {
      var p = parseFloat(m[1]);
      out.power = (m[2] === '马力' || m[2] === 'ps') ? Math.round(p * 0.735) : p;
    }
    m = text.match(/(?:草捆直径|圆捆直径|捆径)[^\d]{0,8}(\d+(?:\.\d+)?)\s*(mm|毫米)?/i);
    if (m) out.baleD = parseFloat(m[1]);
    m = text.match(/(?:草捆长度|捆长)[^\d]{0,8}(\d+(?:\.\d+)?)\s*(mm|毫米)?/i);
    if (m) out.baleL = parseFloat(m[1]);
    out.national4 = /国四|国4/.test(text);
    out.track = /履带/.test(text);
    out.self = /自走式/.test(text);
    out.wrap = /包膜|裹包/.test(text);

    if (/收获圆捆打捆|收获打捆一体/.test(text)) out.category = 'harvester_baler';
    else if (/打捆包膜一体/.test(text)) out.category = 'baler_wrapper';
    else if (/圆捆包膜机|悬挂式.*包膜/.test(text)) out.category = 'wrapper';
    else if (/打捆机|圆捆机|压捆机|捡拾压捆/.test(text)) out.category = out.wrap ? 'baler_wrapper' : 'baler';
    else if (/青饲料收获机|青贮机|青贮收获机|青贮收割|青贮机械|饲料收获机|割台/.test(text)) out.category = 'harvester';

    state.products.forEach(function (p) {
      if (text.indexOf(p.model) !== -1) out.model = p.model;
    });
    return out;
  }

  function collectReq() {
    var text = $('textInput').value.trim();
    var parsed = parseText(text);
    var req = {
      text: text,
      category: $('categorySelect').value,
      inferred: parsed.category,
      width: $('widthInput').value ? parseFloat($('widthInput').value) : parsed.width,
      power: $('powerInput').value ? parseFloat($('powerInput').value) : parsed.power,
      baleD: $('baleDInput').value ? parseFloat($('baleDInput').value) : parsed.baleD,
      baleL: $('baleLInput').value ? parseFloat($('baleLInput').value) : parsed.baleL,
      national4: $('chkNational4').checked || parsed.national4,
      track: $('chkTrack').checked || parsed.track,
      self: $('chkSelf').checked || parsed.self,
      wrap: $('chkWrap').checked || parsed.wrap,
      model: parsed.model
    };
    req.effectiveCategory = req.category === 'auto' ? req.inferred : req.category;
    return req;
  }

  function checkRange(range, target, label, reasons, warns) {
    if (!range || !target) return 0;
    if (target >= range[0] && target <= range[1]) {
      reasons.push(label + ' ' + range[0] + (range[1] !== range[0] ? '～' + range[1] : '') + 'mm 覆盖要求 ' + target + 'mm');
      return 12;
    }
    warns.push(label + ' ' + range[0] + (range[1] !== range[0] ? '～' + range[1] : '') + 'mm 与要求 ' + target + 'mm 不符');
    return -14;
  }

  function scoreProduct(p, req) {
    var score = 20;
    var reasons = [], warns = [];
    var targetCat = req.effectiveCategory;
    if (targetCat) {
      if (catMatch(p, targetCat)) {
        score += 40;
        reasons.push('设备类型匹配：' + CAT[p.category]);
      } else {
        score -= 20;
        warns.push('设备类型为「' + CAT[p.category] + '」，与识别需求「' + CAT[targetCat] + '」不一致');
      }
    } else {
      score += 25;
    }

    if (req.width) {
      var w = p.cuttingWidth || p.pickupWidth;
      if (w) {
        if (w >= req.width) { score += 20; reasons.push('割幅/捡拾宽度 ' + w + 'mm ≥ 要求 ' + req.width + 'mm'); }
        else { score -= 25; warns.push('割幅/捡拾宽度 ' + w + 'mm 低于要求 ' + req.width + 'mm'); }
      } else {
        score -= 12;
        warns.push('非收获类机型，无割幅参数');
      }
    }

    if (req.power) {
      if (p.powerMin != null) {
        if (p.powerMin >= req.power) { score += 18; reasons.push('功率 ' + p.powerRaw + ' ≥ 要求 ' + req.power + 'kW'); }
        else { score -= 22; warns.push('功率 ' + p.powerRaw + ' 低于要求 ' + req.power + 'kW'); }
      } else {
        score -= 10;
        warns.push('规格表未列额定功率');
      }
    }

    if (req.baleD) score += checkRange(parseRange(p.baleDiameter), req.baleD, '草捆直径', reasons, warns);
    if (req.baleL) score += checkRange(parseRange(p.baleLength), req.baleL, '草捆长度', reasons, warns);

    if (req.national4) {
      if (p.powerRaw && p.powerRaw.indexOf('国四') !== -1) { score += 8; reasons.push('符合国四排放'); }
      else warns.push('规格表未标注国四');
    }
    if (req.track) {
      if (p.track) { score += 8; reasons.push('履带式行走机构'); }
      else warns.push('非履带式');
    }
    if (req.self) {
      if (p.mount.indexOf('自走') !== -1 || p.category === 'harvester_baler') { score += 8; reasons.push('自走式'); }
      else warns.push('非自走式');
    }
    if (req.wrap) {
      if (p.category === 'baler_wrapper' || p.category === 'wrapper') { score += 8; reasons.push('具备包膜/裹包功能'); }
      else warns.push('不具备包膜功能');
    }
    if (req.model && req.model === p.model) {
      score += 60;
      reasons.push('招标原文直接点名型号 ' + p.model);
    }
    var overspec = 0;
    if (req.width) {
      var w0 = p.cuttingWidth || p.pickupWidth;
      if (w0 && w0 >= req.width) overspec += (w0 - req.width) / 100;
    }
    if (req.power && p.powerMin != null && p.powerMin >= req.power) overspec += (p.powerMin - req.power) / 10;
    score = Math.max(0, Math.min(100, Math.round(score)));
    return { product: p, score: score, overspec: overspec, reasons: reasons, warns: warns };
  }

  function productCard(result, isBest) {
    var p = result.product;
    var cls = result.score >= 75 ? '' : (result.score >= 45 ? ' mid' : ' low');
    var pills = [];
    if (p.cuttingWidth) pills.push('割幅 ' + p.cuttingWidth + 'mm');
    if (p.pickupWidth) pills.push('捡拾宽度 ' + p.pickupWidth + 'mm');
    if (p.powerRaw && p.powerRaw !== '/') pills.push('功率 ' + p.powerRaw + 'kW');
    if (p.baleDiameter) pills.push('草捆直径 ' + p.baleDiameter + 'mm');
    if (p.baleLength) pills.push('草捆长度 ' + p.baleLength + 'mm');
    if (p.feedWidth) pills.push('喂入口 ' + p.feedWidth + 'mm');
    if (p.track) pills.push('履带式');
    if (p.chopLength && p.chopLength !== '/') pills.push('切段长度 ' + p.chopLength + 'mm');

    var specRows = Object.keys(p.specs).map(function (k) {
      var v = p.specs[k];
      return v && v !== '/' ? '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>' : '';
    }).join('');

    var list = result.reasons.map(function (r) { return '<li class="ok">' + esc(r) + '</li>'; })
      .concat(result.warns.map(function (w) { return '<li class="warn">' + esc(w) + '</li>'; })).join('');

    return '<article class="product-card' + (isBest ? ' best' : '') + '">' +
      '<div class="product-top"><div>' +
      (isBest ? '<span class="best-flag">首选推荐</span>' : '') +
      '<div class="product-title"><h3>' + esc(p.name) + '</h3><span class="version">' + esc(p.version) + '</span></div>' +
      '<div class="product-cat">' + esc(p.categoryLabel) + ' · ' + esc(p.mount) + ' · ' + esc(p.powerType) + '</div></div>' +
      '<div class="score-box"><div class="score-num' + cls + '">' + result.score + '%</div><div class="score-label">匹配度</div>' +
      '<div class="score-bar"><i class="' + cls.trim() + '" style="width:' + result.score + '%"></i></div></div></div>' +
      '<div class="spec-pills">' + pills.map(function (x) { return '<span>' + esc(x) + '</span>'; }).join('') + '</div>' +
      (list ? '<ul class="reasons">' + list + '</ul>' : '') +
      '<details class="spec-details"><summary>展开完整产品参数（' + Object.keys(p.specs).length + ' 项）</summary>' +
      '<table>' + specRows + '</table></details></article>';
  }

  function renderDetected(req) {
    var tags = [];
    if (req.effectiveCategory) tags.push(CAT[req.effectiveCategory]);
    if (req.width) tags.push('割幅 ≥' + req.width + 'mm');
    if (req.power) tags.push('功率 ≥' + req.power + 'kW');
    if (req.baleD) tags.push('草捆直径 ' + req.baleD + 'mm');
    if (req.baleL) tags.push('草捆长度 ' + req.baleL + 'mm');
    if (req.national4) tags.push('国四');
    if (req.track) tags.push('履带式');
    if (req.self) tags.push('自走式');
    if (req.wrap) tags.push('需包膜');
    if (req.model) tags.push('指定型号 ' + req.model);
    $('detectedReq').innerHTML = tags.length
      ? '识别到的需求：' + tags.map(function (t) { return '<span class="req-tag">' + esc(t) + '</span>'; }).join('')
      : '未识别到具体机型/参数，当前按全部 13 款展示（基础匹配度 45%）。请填写割幅、功率等条件，或换一条含青贮/打捆关键词的招标。';
  }

  function renderCatalog() {
    var rows = state.products.map(function (p) {
      return '<tr><td><b>' + esc(p.model) + '</b></td><td>' + esc(p.categoryLabel) + '</td><td>' +
        (p.cuttingWidth || p.pickupWidth || '—') + '</td><td>' + esc(p.powerRaw) + '</td><td>' +
        esc(p.baleDiameter || '—') + '</td><td>' + esc(p.baleLength || '—') + '</td><td>' + esc(p.mount) + '</td><td>' + esc(p.version) + '</td></tr>';
    }).join('');
    $('catalogTable').innerHTML = '<table><thead><tr><th>型号</th><th>类型</th><th>割幅/捡拾(mm)</th><th>功率(kW)</th><th>捆径(mm)</th><th>捆长(mm)</th><th>挂接</th><th>版本</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function runVerifiedMatch(v) {
    var eq = (v.equipment || []).filter(function (x) { return x && x.length <= 20; }).slice(0, 6);
    var top = v.matched_models || [];
    $('detectedReq').innerHTML = top.length
      ? '已核对公告正文与 ' + (v.attachments_checked || 0) + ' 份附件，识别设备：' +
        (eq.length ? eq.map(function (t) { return '<span class="req-tag">' + esc(t) + '</span>'; }).join('') : '—')
      : '已核对公告正文与 ' + (v.attachments_checked || 0) + ' 份附件：' + esc(String(v.no_match_reason || '未发现可匹配机型').replace(/^已核对公告正文(?:及附件|及\s*\d+\s*份附件)[，：:]\s*/, ''));
    $('matchCount').textContent = top.length ? '推荐 ' + top.length + ' / ' + state.products.length + ' 款' : '无匹配机型';
    if (!top.length) {
      $('matchList').innerHTML = '';
      $('matchEmpty').hidden = false;
      $('matchEmpty').querySelector('h3').textContent = '该公告与本公司机型不匹配';
      $('matchEmpty').querySelector('p').textContent = (v.no_match_reason || '公告及附件中未见青贮收获/打捆包膜设备参数') + '。如需手动匹配，请修改左侧筛选条件。';
      return;
    }
    var cards = top.map(function (r, i) {
      var p = state.products.filter(function (x) { return x.model === r.model && x.version === r.version; })[0]
        || state.products.filter(function (x) { return x.model === r.model; })[0]
        || { name: r.name, version: r.version, categoryLabel: '', mount: '', powerType: '', specs: {} };
      return productCard({
        product: p, score: r.score, overspec: 0,
        reasons: r.reasons || [], warns: []
      }, i === 0 && r.score >= 60);
    }).join('');
    $('matchList').innerHTML = cards;
    $('matchEmpty').hidden = true;
  }

  function runMatch() {
    if (state.activeVerification) {
      runVerifiedMatch(state.activeVerification);
      return;
    }
    var req = collectReq();
    var results = state.products.map(function (p) { return scoreProduct(p, req); });
    results.sort(function (a, b) { return b.score - a.score || a.overspec - b.overspec; });
    renderDetected(req);
    var shown = results.filter(function (r) { return r.score >= 30; });
    if (!shown.length) shown = results.slice(0, 3);
    $('matchCount').textContent = '推荐 ' + shown.length + ' / ' + state.products.length + ' 款';
    $('matchList').innerHTML = shown.map(function (r, i) { return productCard(r, i === 0 && r.score >= 60); }).join('');
    $('matchEmpty').hidden = shown.length !== 0;
  }

  function populateTenders() {
    var sel = $('tenderSelect');
    state.tenders.forEach(function (t, idx) {
      var opt = document.createElement('option');
      opt.value = idx;
      opt.textContent = (t.published || '') + ' · ' + (t.title || '').slice(0, 48);
      sel.appendChild(opt);
    });
  }

  function tableFiltered() {
    var q = state.tableQuery.trim().toLowerCase();
    return state.tenders.filter(function (t) {
      var v = t.verification;
      var has = v && v.matched_models && v.matched_models.length;
      if (state.tableFilter === 'matched' && !has) return false;
      if (state.tableFilter === 'none' && has) return false;
      if (q) {
        var hay = [t.title, t.region, t.source, t.summary,
          (v && v.equipment || []).join(' '),
          (has ? v.matched_models.map(function (r) { return r.model; }).join(' ') : '')].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function renderTable() {
    var all = state.tenders;
    var verified = all.filter(function (t) { return !!t.verification; }).length;
    var matched = all.filter(function (t) { return t.verification && t.verification.matched_models && t.verification.matched_models.length; }).length;
    var list = tableFiltered();
    $('tableSummary').textContent = '共 ' + all.length + ' 条公告 · 已核对正文/附件 ' + verified + ' 条 · 有推荐机型 ' + matched + ' 条 · 无匹配 ' + (all.length - matched) + ' 条 · 当前显示 ' + list.length + ' 条';
    var shown = list.slice(0, state.tablePage * TABLE_PAGE_SIZE);
    $('mappingBody').innerHTML = shown.map(function (t) {
      var v = t.verification || {};
      var models = v.matched_models || [];
      var check = v.verified_at
        ? '✓ 核对' + (v.attachments_checked ? ' + ' + v.attachments_checked + ' 附件' : '')
        : (v.no_match_reason ? '已标注' : '未核对');
      var statusCell = models.length
        ? '<span class="status-badge yes">匹配</span>'
        : '<span class="status-badge no" title="' + esc(v.no_match_reason || '未发现可匹配机型') + '">未匹配</span>';
      var md = v.match_details || { matched_params: [], unmatched_params: [] };
      var okCell = (md.matched_params || []).length
        ? md.matched_params.map(function (x) { return '<div class="param-ok">✓ ' + esc(x) + '</div>'; }).join('')
        : '<span class="param-dash">—</span>';
      var noCell = (md.unmatched_params || []).length
        ? md.unmatched_params.map(function (x) { return '<div class="param-no">✕ ' + esc(x) + '</div>'; }).join('')
        : '<span class="param-dash">—</span>';
      var modelCell = models.length
        ? models.map(function (r) { return '<span class="model-pill">' + esc(r.model) + '</span>'; }).join(' ')
        : '<span class="no-model">无</span>';
      var scoreCell = models.length
        ? models[0].score + '%' + (models.length > 1 ? ' / ' + models[1].score + '%' : '')
        : '—';
      return '<tr>' +
        '<td class="date">' + esc(t.published || '—') + '</td>' +
        '<td class="proj"><a href="' + esc(t.url || '#') + '" target="_blank" rel="noopener noreferrer">' + esc(t.title || '') + '</a>' +
        (t.summary ? '<div style="color:var(--ink-faint);font-size:11px;margin-top:3px">' + esc(t.summary.slice(0, 70)) + '</div>' : '') + '</td>' +
        '<td class="region">' + esc(t.region || '—') + '</td>' +
        '<td class="check">' + esc(check) + '</td>' +
        '<td class="status">' + statusCell + '</td>' +
        '<td class="params">' + okCell + '</td>' +
        '<td class="params">' + noCell + '</td>' +
        '<td class="models">' + modelCell + '</td>' +
        '<td class="score' + (models.length ? '' : ' none') + '">' + scoreCell + '</td>' +
        '<td class="ops"><a href="javascript:void(0)" data-detail="' + esc(t.id || '') + '">详情</a><a href="' + esc(t.url || '#') + '" target="_blank" rel="noopener noreferrer">原文 ↗</a></td>' +
        '</tr>';
    }).join('');
    $('tableMore').hidden = shown.length >= list.length;
    $('tableMore').textContent = '加载更多（剩余 ' + (list.length - shown.length) + ' 条）';
  }

  function bindTable() {
    $('tableTabs').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-filter]');
      if (!btn) return;
      state.tableFilter = btn.dataset.filter;
      state.tablePage = 1;
      document.querySelectorAll('#tableTabs button').forEach(function (b) { b.classList.toggle('active', b === btn); });
      renderTable();
    });
    $('tableSearch').addEventListener('input', function (e) {
      state.tableQuery = e.target.value;
      state.tablePage = 1;
      renderTable();
    });
    $('tableMore').addEventListener('click', function () { state.tablePage += 1; renderTable(); });
    $('mappingBody').addEventListener('click', function (e) {
      var a = e.target.closest('a[data-detail]');
      if (!a) return;
      var id = a.getAttribute('data-detail');
      var t = state.tenders.filter(function (x) { return x.id === id; })[0];
      if (!t) return;
      $('manualDetails').open = true;
      $('tenderSelect').value = String(state.tenders.indexOf(t));
      loadTender(t);
      $('manualDetails').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('exportTable').addEventListener('click', function () {
      var rows = [['发布日期', '项目名称', '地区', '核对情况', '匹配状态', '符合参数', '未符合参数', '推荐机型', '匹配度', '原文链接']];
      tableFiltered().forEach(function (t) {
        var v = t.verification || {};
        var models = v.matched_models || [];
        var md = v.match_details || {};
        rows.push([t.published || '', t.title || '', t.region || '',
          v.verified_at ? ('已核对正文+' + (v.attachments_checked || 0) + '附件') : '未核对',
          models.length ? '匹配' : '未匹配',
          (md.matched_params || []).join('；') || '—',
          (md.unmatched_params || []).join('；') || '—',
          models.length ? models.map(function (r) { return r.model; }).join(' / ') : '无',
          models.length ? models[0].score + '%' : '—', t.url || '']);
      });
      var csv = '\ufeff' + rows.map(function (r) {
        return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(',');
      }).join('\r\n');
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = '招标信息与推荐机型对照表_' + new Date().toISOString().slice(0, 10) + '.csv';
      a.click();
      URL.revokeObjectURL(a.href);
    });
  }

  function loadTender(t) {
    if (!t) return;
    state.activeVerification = t.verification || null;
    var text = (t.title || '') + '。' + ((t.verification && t.verification.verified_summary) || t.summary || '');
    $('textInput').value = text;
    $('categorySelect').value = 'auto';
    runMatch();
    var p = parseText(text);
    var box = $('tenderStatus');
    var hasReq = p.category || p.width || p.power || p.baleD || p.baleL || p.model || p.wrap || p.track || p.national4;
    box.hidden = false;
    box.className = hasReq ? 'tender-status ok' : 'tender-status';
    if (t.verification) {
      var v = t.verification;
      if (v.matched_models && v.matched_models.length) {
        box.className = 'tender-status ok';
        box.textContent = '已核对公告正文及 ' + (v.attachments_checked || 0) + ' 份附件，推荐：' +
          v.matched_models.map(function (r) { return r.model + '（' + r.score + '%）'; }).join('、');
      } else {
        var why = String(v.no_match_reason || '未发现可匹配机型').replace(/^已核对公告正文(?:及附件|及\s*\d+\s*份附件)[，：:]\s*/, '');
        box.className = 'tender-status';
        box.textContent = '已核对公告正文及 ' + (v.attachments_checked || 0) + ' 份附件：' + why;
      }
    } else if (hasReq) {
      box.textContent = '已载入该招标，并自动识别到机型/参数；可在下方「招标原文」框核对或补充。';
    } else {
      var kw = (t.keywords || []).length ? '（归类：' + t.keywords.join('、') + '）' : '';
      box.innerHTML = '已载入该招标' + esc(kw) + '，但标题与摘要中没有青贮机/打捆机或割幅、功率等具体参数，因此无法自动缩小机型范围。请点击看板中的「查看原文」核对附件，或在下方补充条件。';
    }
  }

  function bind() {
    $('runMatch').addEventListener('click', function () { state.activeVerification = null; runMatch(); });
    ['categorySelect', 'widthInput', 'powerInput', 'baleDInput', 'baleLInput', 'textInput',
     'chkNational4', 'chkTrack', 'chkSelf', 'chkWrap'].forEach(function (id) {
      $(id).addEventListener('input', function () { state.activeVerification = null; });
      $(id).addEventListener('change', function () { state.activeVerification = null; });
    });
    $('resetMatch').addEventListener('click', function () {
      state.activeVerification = null;
      $('tenderSelect').value = '';
      $('tenderStatus').hidden = true;
      $('categorySelect').value = 'auto';
      ['widthInput', 'powerInput', 'baleDInput', 'baleLInput', 'textInput'].forEach(function (id) { $(id).value = ''; });
      ['chkNational4', 'chkTrack', 'chkSelf', 'chkWrap'].forEach(function (id) { $(id).checked = false; });
      runMatch();
    });
    $('tenderSelect').addEventListener('change', function (e) {
      loadTender(state.tenders[Number(e.target.value)]);
    });
  }

  function load() {
    Promise.all([
      fetch('./data/products.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); }),
      fetch('./data/tenders.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); }).catch(function () { return { items: [] }; })
    ]).then(function (res) {
      state.products = res[0].products || [];
      state.tenders = res[1].items || [];
      renderCatalog();
      populateTenders();
      bind();
      bindTable();
      renderTable();
      var params = new URLSearchParams(window.location.search);
      var tid = params.get('tender');
      var q = params.get('q');
      if (tid) {
        var found = state.tenders.filter(function (t) { return t.id === tid; })[0];
        if (found) {
          $('manualDetails').open = true;
          $('tenderSelect').value = String(state.tenders.indexOf(found));
          loadTender(found);
        }
      } else if (q) {
        $('textInput').value = q;
        runMatch();
      }
    }).catch(function (err) {
      $('matchList').innerHTML = '<div class="empty"><h3>产品库加载失败</h3><p>' + esc(err.message) + '</p></div>';
    });
  }

  load();
})();
