#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""逐条核对招标/中标公告正文与附件，并重新匹配公司产品。

仅处理公开公告页面与公开附件；结果写回 data/tenders.json。
"""
from __future__ import annotations

import gzip
import html
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "data" / "tenders.json"
PRODUCTS_FILE = ROOT / "data" / "products.json"
CACHE = Path(r"F:/2026-12-18-14-40-25/.cache/enrich")
PDF_CLI = Path(r"D:/新建文件夹 (3)/WorkBuddy/versions/5.13.2/resources/app.asar.unpacked/resources/plugins/workbuddy-builtin/skills/workbuddy-pdf/scripts/run.sh")

UA = "Mozilla/5.0"

ATTACH_RE = re.compile(r"https?://[^\s'\"<>]+?\.(?:pdf|docx?|xlsx?)(\?[^\s'\"<>]*)?", re.I)
HREF_RE = re.compile(r"<a[^>]+href=[\"']([^\"']+)[\"']", re.I | re.S)

EQUIPMENT_TERMS = [
    "自走式青饲料收获机", "青饲料收获机", "青贮饲料收获机", "青贮收获机", "青贮机", "青贮收割机",
    "青饲料收获圆捆打捆机", "青饲料圆捆打捆包膜一体机", "圆草捆打捆包膜一体机", "打捆包膜一体机",
    "圆捆包膜机", "悬挂式青饲料圆捆包膜机", "青贮打包机", "捡拾压捆机", "方捆打捆机", "圆捆打捆机",
    "打捆机", "圆捆机", "方捆机", "包膜机", "裹包机", "缠膜机", "揉丝机", "铡草机", "粉碎机",
    "割草机", "搂草机", "翻晒机", "拖拉机", "播种机", "旋耕机", "平整机", "抛秧机", "植保无人机",
    "烘干机", "搅拌机", "抓草机", "输送机", "叉车", "地磅", "青贮窖", "青贮池", "青贮堆场",
]

OUR_CATEGORY_HINT = [
    "青饲料收获", "青贮机", "青贮收割", "青贮收获", "穗茎兼收", "饲料收获机",
    "打捆", "包膜", "裹包", "捡拾压捆", "圆捆", "方捆", "草捆", "压捆",
]


def log(msg: str) -> None:
    print(f"[{datetime.now().strftime('%H:%M:%S')}] {msg}", flush=True)


def fetch(url: str, timeout: int = 18) -> tuple[bytes, str] | None:
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                return raw, r.headers.get("Content-Type", "")
        except Exception as exc:  # noqa: BLE001
            if attempt == 2:
                log(f"  urllib失败 {type(exc).__name__}，尝试 curl 回退: {url[:80]}")
            time.sleep(1.0 * (attempt + 1))
    # curl 回退（部分站点 TLS 与 Python ssl 不兼容）
    try:
        tmp = CACHE / "_curl_tmp"
        r = subprocess.run(
            ["curl", "-sSL", "--max-time", str(timeout), "-A", UA, "-o", str(tmp), "-w", "%{http_code}", url],
            capture_output=True, text=True, timeout=timeout + 10,
        )
        if r.stdout.strip() == "200" and tmp.exists():
            return tmp.read_bytes(), ""
    except Exception:  # noqa: BLE001
        pass
    log(f"  抓取失败: {url[:90]}")
    return None


def decode(raw: bytes, ctype: str = "") -> str:
    m = re.search(r"charset=[\"']?([\w-]+)", ctype, re.I)
    for enc in ([m.group(1)] if m else []) + ["utf-8", "gb18030"]:
        try:
            return raw.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
    return raw.decode("utf-8", errors="ignore")


def strip_negations(text: str) -> str:
    """去掉「不含…/未见…」等否定分句，避免把排除项误判为采购设备。"""
    return re.sub(r"(?:不含|不包括|不涉及|未见|无青贮|无打捆|无包膜)[^。；，]{0,60}", " ", text)


def html_text(s: str) -> str:
    s = re.sub(r"<script.*?</script>|<style.*?</style>", " ", s, flags=re.S | re.I)
    s = re.sub(r"<[^>]+>", " ", s)
    return re.sub(r"\s+", " ", html.unescape(s)).strip()


def docx_text(raw: bytes) -> str:
    try:
        with zipfile.ZipFile(__import__("io").BytesIO(raw)) as z:
            parts = []
            for n in z.namelist():
                if n.startswith("word/") and n.endswith(".xml") and any(k in n for k in ("document", "header", "footer")):
                    root = ET.fromstring(z.read(n))
                    parts.append(" ".join(t.text or "" for t in root.iter() if t.tag.endswith("}t")))
            return re.sub(r"\s+", " ", " ".join(parts)).strip()
    except Exception:  # noqa: BLE001
        return ""


def pdf_text(raw: bytes, workdir: Path, idx: int) -> str:
    if not PDF_CLI.exists():
        return ""
    pdf_path = workdir / f"a{idx}.pdf"
    txt_path = workdir / f"a{idx}.txt"
    pdf_path.write_bytes(raw)
    try:
        subprocess.run(
            ["sh", str(PDF_CLI), str(pdf_path), str(txt_path), "-f", "txt", "-q"],
            timeout=90, capture_output=True, check=False,
        )
        if txt_path.exists():
            return re.sub(r"\s+", " ", txt_path.read_text(encoding="utf-8", errors="ignore")).strip()
    except Exception:  # noqa: BLE001
        pass
    return ""


def attachment_urls(page_html: str, base: str) -> list[str]:
    urls: list[str] = []
    for m in HREF_RE.finditer(page_html):
        href = html.unescape(m.group(1))
        full = urllib.parse.urljoin(base, href)
        if re.search(r"\.(pdf|docx?|xlsx?)(\?|$)", full, re.I):
            urls.append(full)
    for m in ATTACH_RE.finditer(page_html):
        urls.append(html.unescape(m.group(0)))
    seen, out = set(), []
    for u in urls:
        if u not in seen:
            seen.add(u)
            out.append(u)
    return out[:5]


def parse_range(value: str):
    if not value:
        return None
    m = re.search(r"(\d+(?:\.\d+)?)\s*[～~至-]\s*(\d+(?:\.\d+)?)", value)
    if m:
        return [float(m.group(1)), float(m.group(2))]
    n = re.search(r"(\d+(?:\.\d+)?)", value)
    return [float(n.group(1)), float(n.group(1))] if n else None


def to_mm(num: float, unit: str | None) -> float:
    if unit in ("米", "m"):
        return num * 1000 if num < 20 else num
    if not unit and num < 10:
        return num * 1000
    return num


def parse_requirements(text: str, products: list[dict]) -> dict:
    out = {"width": None, "power": None, "baleD": None, "baleL": None, "national4": False,
           "track": False, "self": False, "wrap": False, "category": None, "model": None}
    m = re.search(r"(?:割幅|幅宽|捡拾宽度)[^\d]{0,8}(\d+(?:\.\d+)?)\s*(mm|毫米|米|m)?", text, re.I)
    if m:
        out["width"] = to_mm(float(m.group(1)), m.group(2))
    m = re.search(r"(?:发动机[^\d]{0,6})?(?:额定)?功率[^\d]{0,8}(\d+(?:\.\d+)?)\s*(kw|千瓦|马力|ps)?", text, re.I)
    if m:
        p = float(m.group(1))
        out["power"] = round(p * 0.735) if (m.group(2) or "").lower() in ("马力", "ps") else p
    m = re.search(r"(?:草捆直径|圆捆直径|捆径)[^\d]{0,8}(\d+(?:\.\d+)?)\s*(mm|毫米)?", text, re.I)
    if m:
        out["baleD"] = float(m.group(1))
    m = re.search(r"(?:草捆长度|捆长)[^\d]{0,8}(\d+(?:\.\d+)?)\s*(mm|毫米)?", text, re.I)
    if m:
        out["baleL"] = float(m.group(1))
    out["national4"] = bool(re.search(r"国四|国4", text))
    out["track"] = "履带" in text
    out["self"] = "自走式" in text
    out["wrap"] = ("包膜" in text or "裹包" in text)
    if re.search(r"收获圆捆打捆|收获打捆一体", text):
        out["category"] = "harvester_baler"
    elif "打捆包膜一体" in text:
        out["category"] = "baler_wrapper"
    elif re.search(r"圆捆包膜机|悬挂式.*包膜", text):
        out["category"] = "wrapper"
    elif re.search(r"打捆机|圆捆机|压捆机|捡拾压捆", text):
        out["category"] = "baler_wrapper" if out["wrap"] else "baler"
    elif re.search(r"青饲料收获机|青贮机|青贮收获机|青贮收割|青贮机械|饲料收获机|割台", text):
        out["category"] = "harvester"
    for p in products:
        if p["model"] in text:
            out["model"] = p["model"]
            break
    return out


def cat_match(cat: str, target: str) -> bool:
    if not target:
        return True
    if target == "baler":
        return cat in ("baler_wrapper", "harvester_baler")
    return cat == target


def score_products(products: list[dict], req: dict) -> list[dict]:
    results = []
    for p in products:
        score, reasons, warns = 20, [], []
        if req["effectiveCategory"]:
            if cat_match(p["category"], req["effectiveCategory"]):
                score += 40
                reasons.append(f"设备类型匹配：{p['categoryLabel']}")
            else:
                score -= 20
        else:
            score += 25
        if req["width"]:
            w = p["cuttingWidth"] or p["pickupWidth"]
            if w:
                if w >= req["width"]:
                    score += 20
                    reasons.append(f"割幅/捡拾 {int(w)}mm ≥ {req['width']:g}mm")
                else:
                    score -= 25
            else:
                score -= 12
        if req["power"] and p["powerMin"] is not None:
            if p["powerMin"] >= req["power"]:
                score += 18
                reasons.append(f"功率 {p['powerRaw']}kW 满足")
            else:
                score -= 22
        for key, rkey, label in (("baleD", "baleDiameter", "草捆直径"), ("baleL", "baleLength", "草捆长度")):
            if req[key]:
                rng = parse_range(str(p.get(rkey) or ""))
                if rng:
                    if rng[0] <= req[key] <= rng[1]:
                        score += 12
                        reasons.append(f"{label}覆盖 {req[key]:g}mm")
                    else:
                        score -= 14
        if req["national4"]:
            if "国四" in p["powerRaw"]:
                score += 8
                reasons.append("国四")
            else:
                warns.append("未标注国四")
        if req["track"]:
            if p["track"]:
                score += 8
            else:
                warns.append("非履带式")
        if req["self"]:
            if "自走" in p["mount"] or p["category"] == "harvester_baler":
                score += 8
            else:
                warns.append("非自走式")
        if req["wrap"]:
            if p["category"] in ("baler_wrapper", "wrapper"):
                score += 8
                reasons.append("具备包膜功能")
            else:
                warns.append("无包膜功能")
        if req["model"] == p["model"]:
            score += 60
            reasons.append(f"点名型号 {p['model']}")
        over = 0
        if req["width"]:
            w0 = p["cuttingWidth"] or p["pickupWidth"]
            if w0 and w0 >= req["width"]:
                over += (w0 - req["width"]) / 100
        if req["power"] and p["powerMin"] is not None and p["powerMin"] >= req["power"]:
            over += (p["powerMin"] - req["power"]) / 10
        results.append({"model": p["model"], "name": p["name"], "version": p["version"],
                        "score": max(0, min(100, round(score))), "overspec": over, "reasons": reasons})
    results.sort(key=lambda x: (-x["score"], x["overspec"]))
    return results


def build_match_details(info: dict, products: list[dict]) -> dict:
    """汇总相对于公司产品库的符合/未符合参数明细。"""
    req = info.get("requirements") or {}
    eq = info.get("our_related") or []
    models = info.get("matched_models") or []
    ok, no = [], []

    if eq:
        ok.append("设备类型：" + "、".join(eq[:3]))
    else:
        no.append("未见青贮收获/打捆包膜类设备参数")

    if req.get("width"):
        max_w = max([p.get("cuttingWidth") or p.get("pickupWidth") or 0 for p in products])
        if max_w >= req["width"]:
            ok.append(f"割幅≥{req['width']:g}mm（公司最大{max_w:g}mm）")
        else:
            no.append(f"割幅≥{req['width']:g}mm 超出公司最大{max_w:g}mm")
    if req.get("power"):
        max_p = max([p.get("powerMin") or 0 for p in products])
        if max_p >= req["power"]:
            ok.append(f"功率≥{req['power']:g}kW（公司最高{max_p:g}kW）")
        else:
            no.append(f"功率≥{req['power']:g}kW 超出公司最高{max_p:g}kW")
    if req.get("baleD"):
        rngs = [parse_range(str(p.get("baleDiameter") or "")) for p in products]
        if any(r and r[0] <= req["baleD"] <= r[1] for r in rngs):
            ok.append(f"草捆直径 {req['baleD']:g}mm 可覆盖")
        else:
            no.append(f"草捆直径 {req['baleD']:g}mm 无对应机型")
    if req.get("baleL"):
        rngs = [parse_range(str(p.get("baleLength") or "")) for p in products]
        if any(r and r[0] <= req["baleL"] <= r[1] for r in rngs):
            ok.append(f"草捆长度 {req['baleL']:g}mm 可覆盖")
        else:
            no.append(f"草捆长度 {req['baleL']:g}mm 无对应机型")
    if req.get("national4"):
        if any("国四" in p["powerRaw"] for p in products):
            ok.append("国四排放")
        else:
            no.append("国四排放")
    if req.get("track"):
        if any(p["track"] for p in products):
            ok.append("履带式")
        else:
            no.append("履带式")
    if req.get("self"):
        ok.append("自走式")
    if req.get("wrap"):
        if any(p["category"] in ("baler_wrapper", "wrapper") for p in products):
            ok.append("需包膜/裹包")
        else:
            no.append("需包膜/裹包")
    if req.get("model"):
        ok.append("指定型号 " + req["model"])

    # 相对首选推荐机型，列出仍不满足的参数
    if models:
        top = models[0]
        p = next((x for x in products if x["model"] == top.get("model") and x["version"] == top.get("version")), None)
        if p:
            if req.get("width"):
                w = p.get("cuttingWidth") or p.get("pickupWidth")
                if w is None or w < req["width"]:
                    no.append(f"首选机型割幅 {int(w) if w else '—'}mm < 要求 {req['width']:g}mm")
            if req.get("power") and (p.get("powerMin") is None or p["powerMin"] < req["power"]):
                no.append(f"首选机型功率 {p['powerRaw']} < 要求 {req['power']:g}kW")
            if req.get("effectiveCategory") and not cat_match(p["category"], req["effectiveCategory"]):
                no.append("首选机型类别与需求不完全一致")
            if req.get("national4") and "国四" not in p["powerRaw"]:
                no.append("首选机型未标注国四")
            if req.get("track") and not p["track"]:
                no.append("首选机型非履带式")
            if req.get("wrap") and p["category"] not in ("baler_wrapper", "wrapper"):
                no.append("首选机型无包膜功能")
    else:
        why = re.sub(r"^已核对公告正文(?:及附件|及\s*\d+\s*份附件)[，：:]\s*", "", str(info.get("no_match_reason") or ""))
        if why and why not in no:
            no.append(why[:80])

    if not info.get("page_ok"):
        no.append("正文/附件未能自动读取")
    return {"matched_params": ok, "unmatched_params": no}


def verify_one(item: dict, products: list[dict]) -> dict:
    uid = item.get("id") or hashlib_sha(item.get("url", ""))
    workdir = CACHE / uid
    workdir.mkdir(parents=True, exist_ok=True)
    info_path = workdir / "info.json"
    if info_path.exists() and "--force" not in sys.argv:
        return json.loads(info_path.read_text(encoding="utf-8"))

    url = item.get("url", "")
    page_text = ""
    attach_texts = []
    checked = 0
    if url.startswith("http"):
        got = fetch(url)
        if not got:
            return None
        if got:
            raw, ctype = got
            if "pdf" in ctype.lower() or url.lower().endswith(".pdf"):
                page_text = pdf_text(raw, workdir, 0)
            elif "word" in ctype.lower() or "officedocument" in ctype.lower() or re.search(r"\.docx?(\?|$)", url, re.I):
                page_text = docx_text(raw)
            elif "json" in ctype.lower():
                page_text = decode(raw, ctype)
            else:
                page_html = decode(raw, ctype)
                page_text = html_text(page_html)
                for idx, aurl in enumerate(attachment_urls(page_html, url), 1):
                    agot = fetch(aurl, timeout=25)
                    if not agot:
                        continue
                    araw, actype = agot
                    if len(araw) > 12 * 1024 * 1024:
                        continue
                    if re.search(r"\.pdf(\?|$)", aurl, re.I) or "pdf" in actype.lower():
                        t = pdf_text(araw, workdir, idx)
                    elif re.search(r"\.docx(\?|$)", aurl, re.I):
                        t = docx_text(araw)
                    else:
                        continue
                    if t:
                        checked += 1
                        attach_texts.append(t[:30000])

    combined = " ".join([item.get("title", ""), item.get("summary", ""), page_text[:40000]] + attach_texts)
    positive = strip_negations(combined)
    equipment = sorted({t for t in EQUIPMENT_TERMS if t in positive})
    req = parse_requirements(positive, products)
    req["effectiveCategory"] = req["category"]
    has_req = any(req[k] for k in ("effectiveCategory", "width", "power", "baleD", "baleL", "model", "national4", "track", "self", "wrap"))
    ranked = score_products(products, req)
    top = [r for r in ranked if r["score"] >= 55][:2]
    our_related = [t for t in equipment if any(h in t for h in OUR_CATEGORY_HINT)]

    if not has_req and not our_related:
        reason = "已核对公告正文及附件，未见青贮收获/打捆包膜类设备参数"
    elif not top:
        reason = "公告中虽涉及相关 equipment，但未匹配到具体公司机型"
    else:
        reason = ""

    info = {
        "verified_at": datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"),
        "page_ok": bool(page_text),
        "attachments_checked": checked,
        "text_len": len(combined),
        "equipment": equipment,
        "our_related": our_related,
        "requirements": {k: v for k, v in req.items() if v},
        "matched_models": top,
        "no_match_reason": reason,
        "verified_summary": "；".join(equipment[:12]) if equipment else "",
    }
    info["match_details"] = build_match_details(info, products)
    info_path.write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8")
    return info


def hashlib_sha(s: str) -> str:
    import hashlib
    return hashlib.sha1(s.encode("utf-8")).hexdigest()[:16]


def main():
    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    products = json.loads(PRODUCTS_FILE.read_text(encoding="utf-8"))["products"]
    items = data["items"]
    limit = None
    if "--limit" in sys.argv:
        limit = int(sys.argv[sys.argv.index("--limit") + 1])
    target = items[:limit] if limit else items
    log(f"开始全量核对：{len(target)} / {len(items)} 条，产品库 {len(products)} 款")
    matched_count = 0
    for idx, item in enumerate(target, 1):
        try:
            info = verify_one(item, products)
            if not info:
                log(f"第 {idx} 条正文抓取失败，保留原数据待重试：{item.get('title','')[:40]}")
                continue
            item["verification"] = info
            if info["matched_models"]:
                matched_count += 1
                detail = info["verified_summary"][:180] or "公告及附件含青贮收获/打捆包膜类设备"
                item["summary"] = "【已核对正文/附件】" + detail
            else:
                detail = info["verified_summary"][:160] or "未见青贮收获/打捆包膜类设备参数"
                item["summary"] = "【已核对正文/附件】" + detail
            if idx % 10 == 0 or idx == len(target):
                log(f"进度 {idx}/{len(target)}，已匹配 {matched_count} 条")
        except Exception as exc:  # noqa: BLE001
            log(f"第 {idx} 条异常：{type(exc).__name__} {exc}")
        DATA_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log(f"完成：核对 {len(target)} 条，匹配到公司机型 {matched_count} 条")
    return 0


if __name__ == "__main__":
    sys.exit(main())
