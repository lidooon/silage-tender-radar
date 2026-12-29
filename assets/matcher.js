/* 商机 → 公司机型匹配（看板与匹配页共用同一套规则） */
window.TenderMatcher = (function () {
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
  var products = [];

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

  function parseText(text) {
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

    products.forEach(function (p) {
      if (text.indexOf(p.model) !== -1) out.model = p.model;
    });
    return out;
  }

  function checkRange(range, target, reasons, warns) {
    if (!range || !target) return 0;
    if (target >= range[0] && target <= range[1]) {
      reasons.push('草捆规格 ' + range[0] + (range[1] !== range[0] ? '～' + range[1] : '') + 'mm 覆盖要求 ' + target + 'mm');
      return 12;
    }
    warns.push('草捆规格 ' + range[0] + (range[1] !== range[0] ? '～' + range[1] : '') + 'mm 与要求 ' + target + 'mm 不符');
    return -14;
  }

  function scoreProduct(p, req) {
    var score = 20, reasons = [], warns = [];
    var targetCat = req.effectiveCategory;
    if (targetCat) {
      if (catMatch(p, targetCat)) { score += 40; reasons.push('设备类型匹配：' + CAT[p.category]); }
      else { score -= 20; warns.push('设备类型不符'); }
    } else {
      score += 25;
    }
    if (req.width) {
      var w = p.cuttingWidth || p.pickupWidth;
      if (w) {
        if (w >= req.width) { score += 20; reasons.push('割幅/捡拾 ' + w + 'mm ≥ ' + req.width + 'mm'); }
        else { score -= 25; warns.push('割幅 ' + w + 'mm 不足'); }
      } else { score -= 12; }
    }
    if (req.power) {
      if (p.powerMin != null) {
        if (p.powerMin >= req.power) { score += 18; reasons.push('功率 ' + p.powerRaw + 'kW 满足'); }
        else { score -= 22; warns.push('功率 ' + p.powerRaw + 'kW 不足'); }
      } else { score -= 10; }
    }
    if (req.baleD) score += checkRange(parseRange(p.baleDiameter), req.baleD, reasons, warns);
    if (req.baleL) score += checkRange(parseRange(p.baleLength), req.baleL, reasons, warns);
    if (req.national4) {
      if (p.powerRaw && p.powerRaw.indexOf('国四') !== -1) { score += 8; reasons.push('国四'); }
      else warns.push('未标注国四');
    }
    if (req.track) { if (p.track) { score += 8; reasons.push('履带式'); } else warns.push('非履带'); }
    if (req.self) {
      if (p.mount.indexOf('自走') !== -1 || p.category === 'harvester_baler') { score += 8; reasons.push('自走式'); }
      else warns.push('非自走式');
    }
    if (req.wrap) {
      if (p.category === 'baler_wrapper' || p.category === 'wrapper') { score += 8; reasons.push('具备包膜功能'); }
      else warns.push('无包膜功能');
    }
    if (req.model && req.model === p.model) { score += 60; reasons.push('点名型号 ' + p.model); }

    var overspec = 0;
    if (req.width) {
      var w0 = p.cuttingWidth || p.pickupWidth;
      if (w0 && w0 >= req.width) overspec += (w0 - req.width) / 100;
    }
    if (req.power && p.powerMin != null && p.powerMin >= req.power) overspec += (p.powerMin - req.power) / 10;
    return {
      product: p,
      score: Math.max(0, Math.min(100, Math.round(score))),
      overspec: overspec,
      reasons: reasons,
      warns: warns
    };
  }

  function recommend(item) {
    if (item.verification) {
      var v = item.verification;
      if (v.matched_models && v.matched_models.length) {
        var vtop = v.matched_models.map(function (r) {
          return {
            product: { model: r.model, name: r.name, version: r.version },
            score: r.score, reasons: r.reasons || [], warns: []
          };
        });
        return { hasReq: true, req: {}, results: [], top: vtop, verified: true };
      }
      return { hasReq: false, req: {}, results: [], top: [], verified: true, reason: v.no_match_reason || '' };
    }
    var kw = (item.keywords || []).join(' ');
    var text = (item.title || '') + '。' + (item.summary || '') + ' ' + kw;
    if (/青贮机|青贮机械/.test(kw)) text += ' 青贮收割机械';
    if (/打捆包膜机|青贮裹包/.test(kw)) text += ' 打捆包膜一体机';
    if (/打捆机/.test(kw)) text += ' 圆捆打捆机';
    var p = parseText(text);
    var req = {
      effectiveCategory: p.category,
      width: p.width, power: p.power, baleD: p.baleD, baleL: p.baleL,
      national4: p.national4, track: p.track, self: p.self, wrap: p.wrap, model: p.model
    };
    var hasReq = !!(p.category || p.width || p.power || p.baleD || p.baleL || p.model || p.national4 || p.track || p.self || p.wrap);
    var results = products.map(function (prod) { return scoreProduct(prod, req); })
      .sort(function (a, b) { return b.score - a.score || a.overspec - b.overspec; });
    return {
      hasReq: hasReq,
      req: req,
      results: results,
      top: results.filter(function (r) { return r.score >= 55; }).slice(0, 2)
    };
  }

  return {
    init: function (list) { products = list || []; },
    CAT: CAT,
    parseText: parseText,
    scoreProduct: scoreProduct,
    recommend: recommend
  };
})();
