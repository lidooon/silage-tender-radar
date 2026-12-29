# 青贮机械招标雷达

一个跑在 GitHub Pages 上的静态看板，自动聚合青贮机械、青贮裹包、青贮机、打捆机、打捆包膜机等装备相关的公开招标与项目信息。

## 目录结构

```
index.html                  站点首页
assets/                     样式与前端交互（零依赖）
data/tenders.json           商机数据，由定时任务更新
scraper/collect.py          采集、过滤、去重与合并脚本
scraper/enrich.py           逐条核对公告正文与 PDF/Word 附件，提取设备清单并匹配公司机型
.github/workflows/update.yml 定时更新工作流（北京时间每天 08:30 + 手动触发）
.nojekyll                   保证 data/ 目录原样发布
```

## 本地预览

```bash
cd silage-tender-radar
python -m http.server 8777
```

浏览器打开 `http://127.0.0.1:8777`。手动跑一次采集：

```bash
python scraper/collect.py
```

采集器只用 Python 标准库，无需 `pip install`。

## 发布到 GitHub Pages（新建仓库，不覆盖旧站）

1. 在 GitHub 上新建一个**空仓库**，例如 `silage-tender-radar`，不要初始化 README。
2. 在本目录执行（把 `你的用户名` 换成实际账号名）：

   ```bash
   git init -b main
   git add .
   git commit -m "init: 青贮机械招标雷达"
   git remote add origin https://github.com/你的用户名/silage-tender-radar.git
   git push -u origin main
   ```

3. 进入仓库 **Settings → Pages**，Source 选择 `Deploy from a branch`，分支选 `main`、目录选 `/ (root)`，保存。
   工作流首次运行也会尝试通过接口自动开启 Pages；若权限不足，按上面步骤手动设置一次即可。
4. 在 **Actions** 页确认 `更新青贮装备招标商机` 工作流已启用。之后北京时间每天 08:30 自动采集一次（GitHub cron 按 UTC 计，已设为 `30 0 * * *`），也可以点 `Run workflow` 立即执行。
   > 另配有一条本机定时任务「青贮装备招标商机每日联网补录」，每天 08:00 用联网搜索补录国内新标并推送；两条任务错开半小时，避免同时提交。GitHub Actions 的海外节点访问中国政府采购网/公共资源交易平台常被限流，实际新标主要依靠 08:00 的联网补录通道。
5. 访问地址：`https://你的用户名.github.io/silage-tender-radar/`

## 调整监测范围

在 `scraper/collect.py` 中修改：

- `QUERIES`：检索词组
- `RELEVANCE_TERMS`：相关性词族
- `match_keywords()` 中的 `groups`：五个装备分类及其同义词

同步修改 `assets/app.js` 顶部的 `KEYWORDS`，保持前端分类与采集端一致。

## 数据来源与边界

- 只访问无需登录即可查看的公开公告页与公开检索结果：Bing / Google 新闻检索、中国政府采购网公开检索、全国公共资源交易平台公开检索。
- 单个来源被限流或不可达时会跳过，并与已有数据合并，不会清空站点。
- 搜索结果中的标题/摘要可能滞后或重复，看板按 URL 与标题去重；投标决策请以原始公告为准。
- 预算金额只在原文明确披露时写入摘要，未披露不做推测。

## 说明

本项目不包含任何账号密码。GitHub 的自动化推送依赖仓库内的 Actions 令牌，不会在代码中保存个人凭据。
