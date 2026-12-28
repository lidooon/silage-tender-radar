#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""青贮装备招标信息采集器。

仅访问无需登录的公开公告页 / 公开检索接口。
设计目标：单个来源失败不影响整体，运行结果与已有数据合并，避免站点出现空窗。
"""

from __future__ import annotations

import gzip
import hashlib
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "data" / "tenders.json"
MAX_ITEMS = 300
MAX_AGE_DAYS = 365

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
)

# 检索词：短词优先，避免多词叠加导致聚合搜索零结果
QUERIES = [
    "青贮机",
    "青贮机械",
    "青贮裹包",
    "青贮饲料",
    "青贮窖",
    "打捆机",
    "打捆包膜",
    "圆捆包膜",
    "秸秆综合利用",
    "揉丝机",
    "饲草收获机",
    "牧草机械",
    "农机采购",
    "养殖场设备",
]

RELEVANCE_TERMS = [
    "青贮", "青饲料", "饲草", "牧草", "裹包", "包膜", "缠膜", "打捆", "圆捆", "方捆",
    "草捆", "揉丝", "粉碎机", "秸秆", "还田", "割草机", "搂草机", "打草设备",
    "饲料收获机", "养殖场", "牛舍", "农机设备", "农业机械", "黑白膜", "压捆机",
]

BID_HINT = ["招标", "采购", "中标", "成交", "磋商", "询价", "意向", "公告", "项目", "比选", "招采"]

# 明显不是招标公告的资讯标题，直接排除
NOISE_TERMS = ["厂家推荐", "采购指南", "口碑好", "排行榜", "榜单", "亮相", "广交会", "专利", "完成授标", "推荐及", "品牌推荐"]

PROVINCES = [
    "北京", "天津", "上海", "重庆", "河北", "山西", "辽宁", "吉林", "黑龙江", "江苏",
    "浙江", "安徽", "福建", "江西", "山东", "河南", "湖北", "湖南", "广东", "海南",
    "四川", "贵州", "云南", "陕西", "甘肃", "青海", "台湾", "内蒙古", "广西", "西藏",
    "宁夏", "新疆",
]


def log(msg: str) -> None:
    print(f"[{datetime.now().strftime('%H:%M:%S')}] {msg}", flush=True)


def fetch(url: str, data: bytes | None = None, referer: str = "", retries: int = 1) -> str | None:
    """带重试的公开页面请求。"""
    headers = {
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-CN,zh;q=0.9",
    }
    if referer:
        headers["Referer"] = referer
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8"

    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, data=data, headers=headers)
            with urllib.request.urlopen(req, timeout=18) as resp:
                raw = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                charset = None
                m = re.search(r"charset=[\"']?([\w-]+)", resp.headers.get("Content-Type", ""), re.I)
                if m:
                    charset = m.group(1)
                for enc in ([charset] if charset else []) + ["utf-8", "gb18030"]:
                    try:
                        return raw.decode(enc)
                    except (UnicodeDecodeError, LookupError):
                        continue
                return raw.decode("utf-8", errors="ignore")
        except Exception as exc:  # noqa: BLE001 - 单源失败必须可降级
            if attempt == retries:
                log(f"  请求失败 {urllib.parse.urlparse(url).netloc}: {type(exc).__name__} {exc}")
        time.sleep(1.2 * (attempt + 1))
    return None


def clean_text(text: str) -> str:
    text = re.sub(r"<script.*?</script>|<style.*?</style>", " ", text, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = text.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
    text = text.replace("*", "")  # 百度资讯会用 * 包裹命中词
    return re.sub(r"\s+", " ", text).strip()


def parse_date(value) -> str:
    if not value:
        return ""
    if isinstance(value, datetime):
        d = value
    else:
        s = str(value).strip()
        try:
            d = parsedate_to_datetime(s)
        except Exception:
            m = re.search(r"(20\d{2})[-年/.](\d{1,2})[-月/.](\d{1,2})", s)
            if not m:
                return ""
            d = datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    if d.tzinfo:
        d = d.astimezone(timezone(timedelta(hours=8))).replace(tzinfo=None)
    return d.strftime("%Y-%m-%d")


def detect_type(title: str) -> str:
    if any(w in title for w in ("中标", "成交", "结果公告")):
        return "中标结果"
    if "意向" in title:
        return "采购意向"
    if any(w in title for w in ("更正", "变更", "澄清", "废标", "终止")):
        return "其他"
    return "招标公告"


def detect_region(text: str) -> str:
    for p in PROVINCES:
        if p in text:
            return p
    return ""


def extract_fields(text: str) -> dict:
    """从公开摘要中抽取预算、截止时间、项目编号、采购单位等补充字段。"""
    fields: dict[str, str] = {}
    m = re.search(r"预算金额(?:\(元\)|（元）)?\s*[:：]?\s*([\d,，]+(?:\.\d+)?)", text)
    if not m:
        m = re.search(r"([\d,，]+(?:\.\d+)?)\s*万元", text)
    if m:
        num = float(m.group(1).replace(",", "").replace("，", ""))
        fields["budget"] = f"{num / 10000:.2f} 万元" if num >= 10000 and "万元" not in m.group(0) else f"{num:g} 万元"
    m = re.search(
        r"(?:投标|响应|递交)?截止时间?\s*[:：]?\s*(20\d{2}[-年/.]\d{1,2}[-月/.]\d{1,2}日?(?:\s*\d{1,2}[:：]\d{2})?)",
        text,
    )
    if m:
        fields["deadline"] = m.group(1).strip()
    m = re.search(r"项目编号\s*[:：]\s*([A-Za-z0-9\-—()（）]{6,})", text)
    if m:
        fields["project_id"] = m.group(1)
    m = re.search(r"(?:采购人|招标人|采购单位)[^\n]{0,12}?名称\s*[:：]\s*([\u4e00-\u9fa5A-Za-z0-9()（）]{4,30})", text)
    if m:
        fields["buyer"] = m.group(1)
    return fields


def match_keywords(title: str, summary: str):
    text = title + " " + summary
    if not any(term in text for term in RELEVANCE_TERMS):
        return []
    if any(noise in title for noise in NOISE_TERMS):
        return []
    # 必须是标题层面明确的招标/采购/中标类信息，避免新闻资讯混入
    if not any(hint in title for hint in BID_HINT):
        return []
    groups = [
        ("青贮机", ["青贮机", "青贮收割", "青贮玉米收获", "青贮饲料收获机"]),
        ("青贮机械", ["青贮机械", "青贮设备", "青饲料收获机", "青贮收获机", "青贮打包机"]),
        ("青贮裹包", ["裹包", "包膜", "缠膜", "圆捆包膜", "黑白膜"]),
        ("打捆机", ["打捆机", "圆捆机", "方捆机", "捡拾打捆", "草捆", "压捆机"]),
        ("打捆包膜机", ["打捆包膜", "包膜一体机", "打捆包膜机", "圆草捆打捆", "青贮打包机"]),
        ("青贮", ["青贮", "青贮窖", "青贮池", "青贮塔", "青贮收储", "青贮饲料加工厂"]),
        ("饲草牧草机械", ["饲草", "牧草", "割草机", "搂草机", "搂草", "打草设备", "翻晒机", "饲草基地"]),
        ("秸秆综合利用", ["秸秆", "揉丝机", "粉碎机", "秸秆回收", "秸秆加工", "还田", "颗粒机"]),
        ("农机设备采购", ["农机设备", "拖拉机", "播种机", "旋耕机", "翻转犁", "农业机械"]),
        ("养殖配套项目", ["养殖场", "牛舍", "奶业", "畜牧", "养殖小区", "饲草贮运站"]),
    ]
    return [name for name, terms in groups if any(t in text for t in terms)]


def make_item(title: str, url: str, source: str, published: str, summary: str) -> dict | None:
    title = clean_text(title)
    full_summary = clean_text(summary)
    fields = extract_fields(full_summary)
    summary = full_summary[:220]
    if len(title) < 8 or not url.startswith("http"):
        return None
    keywords = match_keywords(title, summary)
    if not keywords:
        return None
    if published:
        try:
            d = datetime.strptime(published, "%Y-%m-%d")
            if (datetime.now() - d).days > MAX_AGE_DAYS or (d - datetime.now()).days > 30:
                return None
        except ValueError:
            published = ""
    uid = hashlib.sha1(re.sub(r"[?&](utm_|from=).*$", "", url).encode("utf-8")).hexdigest()[:16]
    return {
        "id": uid,
        "title": title,
        "url": url,
        "source": source,
        "published": published,
        "region": detect_region(title + summary),
        "type": detect_type(title),
        "keywords": keywords,
        "summary": summary,
        **fields,
    }


def from_rss(query: str) -> list[dict]:
    """公开搜索结果 RSS（Bing / Google 新闻 / 百度资讯），覆盖聚合站点收录的公告。"""
    out: list[dict] = []
    encoded = urllib.parse.quote(query)
    feeds = [
        ("Bing", f"https://www.bing.com/news/search?q={encoded}%20%E6%8B%9B%E6%A0%87&format=rss"),
        ("Google 新闻", f"https://news.google.com/rss/search?q={encoded}%20%E6%8B%9B%E6%A0%87&hl=zh-CN&gl=CN&ceid=CN:zh-Hans"),
        ("百度资讯", f"https://news.baidu.com/ns?word={encoded}%20%E6%8B%9B%E6%A0%87&tn=newsrss&rn=50&ct=0&sr=1"),
    ]
    for name, url in feeds:
        body = fetch(url)
        if not body:
            log(f"  {name}: 本轮不可用")
            continue
        try:
            root = ET.fromstring(body.encode("utf-8"))
        except ET.ParseError:
            log(f"  {name}: 非 RSS 响应（可能触发验证页）")
            continue
        before = len(out)
        for node in root.iter("item"):
            title = node.findtext("title", "")
            link = node.findtext("link", "")
            desc = node.findtext("description", "")
            date = parse_date(node.findtext("pubDate", ""))
            item = make_item(title, link, name, date, desc)
            if item:
                out.append(item)
        log(f"  {name}: {len(out) - before} 条有效候选")
        time.sleep(0.8)
    return out


def from_ccgp(query: str) -> list[dict]:
    """中国政府采购网公开检索页。"""
    keyword = query.split()[0]
    params = urllib.parse.urlencode({
        "searchtype": 1, "page_index": 1, "bidSort": 0, "buyerName": "", "projectId": "",
        "pinMu": 0, "bidType": 0, "dbselect": "bidx", "kw": keyword,
        "start_time": "", "end_time": "", "timeType": 6, "displayZone": "",
        "zoneId": "", "pppStatus": 0, "agentName": "",
    })
    url = "http://search.ccgp.gov.cn/bxsearch?" + params
    body = fetch(url, referer="http://www.ccgp.gov.cn/")
    if not body or "频繁访问" in body:
        log("  中国政府采购网: 本轮不可用（限流或网络限制）")
        return []
    out = []
    for block in re.findall(r"<li[^>]*class=\"[^\"]*vT-srch-result-list-bid[^\"]*\".*?</li>", body, re.S):
        a = re.search(r"<a[^>]+href=\"([^\"]+)\"[^>]*>(.*?)</a>", block, re.S)
        if not a:
            continue
        date = parse_date(re.search(r"(20\d{2}[年/-]\d{1,2}[月/-]\d{1,2})", block).group(1)) if re.search(r"(20\d{2}[年/-]\d{1,2}[月/-]\d{1,2})", block) else ""
        item = make_item(a.group(2), a.group(1), "中国政府采购网", date, clean_text(block)[:200])
        if item:
            out.append(item)
    log(f"  中国政府采购网: {len(out)} 条候选")
    return out


def from_ggzy(query: str) -> list[dict]:
    """全国公共资源交易平台公开交易检索接口。"""
    keyword = query.split()[0]
    payload = urllib.parse.urlencode({
        "TIMEBEGIN": "", "TIMEEND": "", "DEAL_SORT": 1, "NUM": 30, "PAGE": 0,
        "isSortDesc": "true", "keyWord": keyword,
    }).encode("utf-8")
    body = fetch(
        "http://deal.ggzy.gov.cn/ds/deal/dealList_find.jsp",
        data=payload,
        referer="https://www.ggzy.gov.cn/",
    )
    if not body:
        log("  全国公共资源交易平台: 本轮不可用")
        return []
    try:
        payload_json = json.loads(body)
    except json.JSONDecodeError:
        log("  全国公共资源交易平台: 返回非 JSON，跳过")
        return []
    rows = payload_json.get("data") or payload_json.get("records") or []
    if isinstance(rows, dict):
        rows = rows.get("rows") or rows.get("list") or []
    out = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        title = row.get("TITLE") or row.get("title") or row.get("dealName") or ""
        url = row.get("URL") or row.get("url") or row.get("link") or ""
        if url and url.startswith("/"):
            url = "https://www.ggzy.gov.cn" + url
        date = parse_date(row.get("SHOWTIME") or row.get("time") or row.get("dealTime") or row.get("createTime"))
        item = make_item(title, url, "全国公共资源交易平台", date, clean_text(str(row.get("CONTENT") or row.get("content") or "")))
        if item:
            out.append(item)
    log(f"  全国公共资源交易平台: {len(out)} 条候选")
    return out


def load_existing() -> list[dict]:
    if not DATA_FILE.exists():
        return []
    try:
        data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        return data.get("items", []) if isinstance(data, dict) else []
    except Exception as exc:  # noqa: BLE001
        log(f"已有数据读取失败，将从空数据开始: {exc}")
        return []


def main() -> int:
    log("开始采集青贮装备招标信息")
    collected: list[dict] = []
    for idx, query in enumerate(QUERIES):
        log(f"检索：{query}")
        collectors = (from_rss, from_ccgp, from_ggzy) if idx < 3 else (from_rss,)
        for collector in collectors:
            try:
                collected.extend(collector(query))
            except Exception as exc:  # noqa: BLE001
                log(f"  采集器异常 {collector.__name__}: {exc}")
            time.sleep(0.6)

    # 历史数据同样用新规则复核，清掉此前混入的资讯类条目
    existing = [
        i for i in load_existing()
        if match_keywords(i.get("title", ""), i.get("summary", ""))
    ]
    merged: dict[str, dict] = {}
    seen_titles: dict[str, tuple[str, str]] = {}
    for item in existing + collected:
        key = item.get("id") or hashlib.sha1(item.get("url", "").encode()).hexdigest()[:16]
        tkey = re.sub(r"[\s\W_]+", "", item.get("title", "")).lower()
        if tkey in seen_titles:
            old_key, old_source = seen_titles[tkey]
            search_sources = ("Bing", "Google 新闻", "百度资讯")
            is_search = item.get("source") in search_sources
            old_is_search = old_source in search_sources
            if old_is_search and not is_search:
                merged.pop(old_key, None)
            else:
                continue
        seen_titles[tkey] = (key, item.get("source", ""))
        if key not in merged or (item.get("published") or "") > (merged[key].get("published") or ""):
            merged[key] = item

    items = sorted(merged.values(), key=lambda x: x.get("published") or "", reverse=True)[:MAX_ITEMS]
    now = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
    payload = {
        "updated_at": now,
        "keywords": [
            "青贮机", "青贮机械", "青贮裹包", "打捆机", "打捆包膜机",
            "青贮", "饲草牧草机械", "秸秆综合利用", "农机设备采购", "养殖配套项目",
        ],
        "sources": sorted({i.get("source", "") for i in items if i.get("source")}),
        "count": len(items),
        "items": items,
    }
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    DATA_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    new_count = len({i["id"] for i in collected})
    log(f"完成：本轮新增/更新 {new_count} 条，累计 {len(items)} 条 → {DATA_FILE}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
