# 交响乐团电子分谱翻页器 · 排练谱务签领台

面向管弦乐团排练平板的本机 Web 应用：

- **分谱架**：首页只列曲目；选定声部后才按需载入「高清分谱包」；五线谱、音符、梁、弓法、小节锚点全部由 Canvas 矢量代码即时绘制，仓库内**没有任何静态乐谱大图档**。
- **十二连翻 + 提前两页预绘**：顶部节拍灯由 `requestAnimationFrame` 时间线驱动，随屏幕刷新稳跳；翻页命中有界页缓存即刻上屏；后台用 `Worker + OffscreenCanvas` 预绘后两页，主线程零绘制长任务。
- **谱务签领台**：吃进排练修订（弓法 / 小节锚点）并按版本签出新领谱单；独立校验版权演出许可锁与声部副本额；许可失效或副本耗尽即拒，其他有效声部照旧出单；历史领谱单深度冻结 + 哈希链定格可溯。

纯原生 ESM + Canvas 2D，无前端框架、无构建步骤（包构建仅生成数据档）。Node ≥ 20。

---

## 一、验收实测结果（本机真实浏览器）

实测环境：Debian 12 arm64（aarch64，8 核 / 15 GiB），Node 20.20.2，Playwright 1.49.1 驱动 Chromium 131.0.6778.33（headless，1440×900，DPR=1）。
压测乐谱为 `packages/bench/mega-violin.js`：**14 页 / 1344 小节 / 31,804 个音符**，首页单页 2,316 音符（含三十二分音流），比产品内最密的第一小提琴包（18 页 / 7,237 音符）更极端。
探针 `bench/bench.html` 在页面头部先于业务模块安装 `PerformanceObserver(longtask)` 与全量 rAF 时间戳记录。原始报告：[`reports/bench-report.json`](reports/bench-report.json)，完整流水线日志：[`reports/verify-run.log`](reports/verify-run.log)，截图：`reports/bench-*.png`、`reports/home.png`、`reports/reader.png`、`reports/desk-scenario.png`。

### 1) 连续十二翻：改进版 vs 老版同步硬画

| 指标 | 改进版 `worker`（Offscreen 预绘，原生 CPU） | 老版 `sync`（同步内联 SVG 整页构建，×8 CPU 降速模拟平板） |
|---|---:|---:|
| 测量窗口 | 598.9 ms | 4301.6 ms |
| **长任务（≥50ms）** | **0 个** | **14 个，最大 366 ms** |
| 帧间隔 P50 / **P95** / P99 / max | 16.7 / **16.7** / 16.8 / 16.8 ms | 16.7 / **366.6** / 400 / 400 ms |
| 超过 24ms 的帧 | **0** | 11（其中 10 帧 >50ms） |
| 十二翻预载命中 | **12/12** | 无缓存（对照路径） |
| 翻页 swap P95 / max | **0.1 / 0.1 ms** | 166.3 ms（每页同步阻塞中位 ≈158 ms） |
| 呈现到下一帧 P95 | 16.1 ms（单帧） | 420.8 ms |
| 十二翻后 JS 堆增量 | **+0.034 MiB（35,748 B）** | +0.018 MiB |
| 缓存终态 | `[11,12,13,14]` 页码（0 基 `[10,11,12,13]`），size=4/4，逐出 10 页 | — |
| Worker 后台渲染 14 页总耗时 | 109 ms（不占主线程） | — |
| 浏览器 / Worker 页面错误 | 0 | 0 |

验收门（`scripts/bench-browser.mjs` 自动断言，`npm run bench` 退出码 0）：

- 改进版十二连翻 **零长任务**；帧间隔 **P95 = 16.7ms ≤ 24ms**；
- 十二翻 **全部命中提前两页预载**，swap P95 ≤ 16ms（实测 0.1ms，翻页立就）；
- 十二翻结束 `performance.memory.usedJSHeapSize` 增量 **0.034 MiB ≤ 14 MiB**；缓存页数恒为 4；
- 对照路径确实复现题目所述病理：平板算力下翻页瞬间同步整页矢量硬画产生 **~140–200ms/页阻塞、300ms+ 长任务与数百毫秒帧间隔**，顶部节拍灯必然跳拍。

> 对照说明：老版路径是「每次翻页在主线程同步构建整页内联 SVG（一图元一 DOM 节点）」的真实重负载实现（`src/render/legacy-svg.js` + `src/reader/legacy-svg-reader.js`），不做任何 `sleep`/人为等待。开发机 CPU 远快于排练平板，故对照模式通过 CDP `Emulation.setCPUThrottlingRate=8` 降速复现平板量级（报告字段 `cpuThrottleRate: 8`）；改进版验收在原生速度下进行，且其重绘全部位于 Worker。另做过「worker 同样 ×8 降速」的同条件实验（[`reports/bench-report-throttled.json`](reports/bench-report-throttled.json)）：Worker 路径仍零长任务、12/12 命中、swap P95 0.8ms。

微切片回退方案（`--all` 中的 `slice`，主线程每小节 `yield` 一次）在 mega 压力包、且实测脚本每翻都等待预绘落定的极限连压下：**长任务 0 个**、十二翻全命中、堆增 0.031 MiB；帧 max 33.4ms（偶发丢一帧，P95 33.4），远好于同步对照的 400ms。它是无 Worker/Offscreen 环境的保底路径；严格 P95≤24ms 的验收门只约束默认 Worker 路径。

### 2) 谱务签领台四项检验

- Node 单元测试 **15/15 通过**（`npm test`）：许可失效/撤销/未生效/缺失、副本耗尽、批量失败隔离、修订换版快照冻结、旧修订/旧配额滞后拒绝、幂等重放、哈希链篡改检测、缓存窗口逐出与位图 close、节拍时钟假帧序列、生成器确定性与时值守恒。
- 验收情景脚本 **17/17 检查通过**（`npm run desk:scenario`），自动跑通：
  1. **修订换版**：第二小提琴 v1 出 `ORD-0001`（第 8 小节连弓 1→6、锚点 B@12）→ 摄入 v2（连弓改 2→7、第 12 小节改上弓、新增锚点 C@16）→ `ORD-0002/0003` 绑定 v2；`ORD-0001` 深度冻结、内容不变、篡改抛 `TypeError`。
  2. **旧消费滞后**：旧 `revisionId` → `REVISION_STALE`（告知当前 v2）；旧配额视图 `expectedRemaining=4`（台账实际 3）→ `STALE_CONSUMPTION`；同一幂等键重试返回原单不重复占额；刷新后按真实余量出单。
  3. **版权失效**：第一小提琴许可 `LIC-DAWN-VLN1` 有效期至 2026-09-01，验收时钟 2026-12-10 下 → `LICENSE_EXPIRED` 拒单且不消耗副本额；同批长笛许可有效 → `ORD-0004` 照旧出单。
  4. **副本用尽**：大提琴配额 1，`ORD-0005` 出单后第二张 → `QUOTA_EXHAUSTED`；长笛随后再出 `ORD-0006` 不受牵连。
  台账 6 张单哈希链校验完整；被拒 4 次均有明确错误码。
- 真实浏览器 UI 冒烟 **10/10 步骤、0 页面错误**（`npm run smoke`，[`reports/smoke-report.json`](reports/smoke-report.json)）：首页 3 张曲目卡 → 晨曦组曲 10 个声部 → 点第一小提琴才请求 `/packages/dawn/violin1.js` → 阅读器真实按钮×3 + 键盘×1 翻到第 5 页、节拍灯 transform 逐帧变化 → 谱务台默认一提签领被 `LICENSE_EXPIRED` 拒、改长笛出 `ORD-0001`、快照详情可查、情景按钮 17 项全绿。

### 3) 初始程序体积与堆上限

- `npm run check:budget`：`index.html` + `styles.css` + 入口静态 import 闭包（`main.js → ui/home.js → music/catalog.js`）合计 **26,801 字节（26.17 KiB）≤ 131,072 字节（128 KiB）**；谱务台、阅读器、渲染器、Worker、全部声部包均为动态加载，不计入。
- 十二翻堆涨 **0.034 MiB ≪ 14 MiB**；缓存硬上限 4 页，逐出时 `ImageBitmap.close()`，`PageCache` 单测验证远页位图均被关闭。
- 应用 `src/`、`bench/` 与根目录无任何 png/jpg/webp 等位图资产（预算脚本自动扫描）；`reports/*.png` 仅为实测截图证据。

---

## 二、快速开始

```bash
node -v   # 需要 Node >= 20
npm install

npm run build:packages   # 由确定性生成器产出 packages/**/*.js 分谱包（22 个，约 3.8 MiB）
npm start                # 零依赖静态服务 http://127.0.0.1:8123
#   分谱架：http://127.0.0.1:8123/#/
#   谱务台：http://127.0.0.1:8123/#/desk
#   实测页：http://127.0.0.1:8123/bench/bench.html?mode=worker&turns=12
```

一键全量验收（建包 → 128KiB 预算 → 15 个单测 → 谱务情景 → 浏览器十二翻）：

```bash
npm run verify
```

单独运行：

| 命令 | 作用 |
|---|---|
| `npm test` | Node 内置 test runner，15 个领域/调度/生成器测试 |
| `npm run check:budget` | 初始程序 131072 字节预算 + 静态大图扫描 |
| `npm run desk:scenario` | 谱务台四项验收情景（CLI，失败退出码 1） |
| `npm run bench` | Playwright 十二翻：worker 验收 + sync 对照，写 `reports/bench-report.json` 与截图 |
| `npm run bench:all` | 再加 `slice` 微切片方案（三引擎） |
| `npm run smoke` | 真实点击全链路 UI 冒烟，写 `reports/smoke-report.json` 与截图 |
| `npm run build:packages` | 重新生成全部按需分谱包与 `packages/manifest.json` |

### 浏览器依赖与本沙箱备注

`npm i -D playwright@1.49.1` 后通常执行 `npx playwright install chromium`（Debian 还需 `npx playwright install-deps chromium`，要 root）。
本环境无 root 且 `playwright.azureedge.net` 被代理重置，实际做法（`scripts/browser-env.mjs` 已自动探测，无需配置）：

1. 从 `https://cdn.playwright.dev/dbazure/download/playwright/builds/chromium/1148/chromium-linux-arm64.zip` 跟随重定向下载，解压到 `~/.cache/ms-playwright/chromium-1148/`；
2. 用自定义 apt 索引 `apt-get download` 拉取 `libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libatspi2.0-0 libcups2 libdbus-1-3 libdrm2 libgbm1 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libasound2 libwayland-server0 libxi6 libavahi-client3 libavahi-common3` 的 bookworm arm64 deb，`dpkg-deb -x` 解到 `~/local-libs`；
3. `scripts/browser-env.mjs` 会把 `~/local-libs/usr/lib/aarch64-linux-gnu` 与 `~/local-libs/lib/aarch64-linux-gnu` 追加到 `LD_LIBRARY_PATH`，并优先使用上述 Chromium；也可用环境变量 `CHROME_BIN=/path/to/chrome` 指定。
4. 另把 Noto Sans CJK 装入 `~/.fonts` 并 `fc-cache`，保证 DOM 中文与截图正常（Canvas 内音乐符号全部矢量绘制，不依赖音乐字体）。

在有完整系统库的常规机器上，以上特殊处理均不需要。

---

## 三、架构

### 3.1 按需加载与 128 KiB 初始程序

```
index.html (内联 favicon data-URI, 引用 styles.css + src/main.js)
└─ src/main.js            哈希路由（44 行，静态 import home）
   └─ src/ui/home.js     曲目列表 / 声部选择（静态 import music/catalog.js）
      └─ src/music/catalog.js   3 部虚构曲目 / 21 个声部元数据 + packageUrl()
   动态 import（不进初始图）：
   ├─ src/ui/desk-ui.js        → src/desk/desk.js + seed.js + scenario.js
   └─ src/ui/reader-view.js    → src/reader/reader.js + beat-clock.js + beat-strip.js
                                 → src/render/render-page.js
                                 → new Worker(src/worker/render-worker.js)
                                 → import('packages/<piece>/<part>.js')  ← 高清分谱包
```

预算检查器解析 `index.html` 的直接引用与入口模块的**静态** `import` 闭包（正则只匹配 `import ... from '...'`，不跟踪 `import()` 与 `new URL(...)`），因此动态加载的谱务台/阅读器/分谱包都不计入 131072 字节。

### 3.2 分谱器：三种渲染路径共用同一套矢量绘制

- `src/music/generate.mjs`：mulberry32 确定性生成乐谱模型（音级/变音/时值/束组/奏法/弓法/锚点），同 seed 永久同谱；密度档 `sparse/light/normal/dense/ultra/mega`。
- `src/render/render-page.js`（621 行）：纯 Canvas 2D 矢量排版与绘制——A4 比例设计坐标系、按谱号换算音高、内容自适应度量避免十六分音符重叠、矢量谱号（G/C/F，不依赖音乐字体）、加线/变音/符头/符干/单梁双梁三梁/符尾/各类休止/断奏点/重音/连弓弧线/上下弓记号/方框小节锚点与引线/页眉页脚；支持 `opts.revision` 叠加弓法与锚点。
- 三条执行路径：
  1. **`worker`（默认，验收对象）**：`src/worker/render-worker.js` 在 `OffscreenCanvas` 上整页绘制 → `createImageBitmap` → 转移回主线程入缓存；主线程只做一次 `drawImage`。
  2. **`slice`（回退）**：`src/reader/render-client.js` 的 `renderPageSlicedToBitmap` 在离屏 canvas 上逐小节绘制，每小节 `await yieldToMain()`（优先 `scheduler.yield()`，否则 MessageChannel 宏任务），单片远低于 50ms 长任务阈值。
  3. **`sync`（老版对照）**：`src/render/legacy-svg.js` + `legacy-svg-reader.js`，翻页瞬间同步构建整页内联 SVG DOM，无切片/预绘/缓存，用于量化旧架构掉帧。
- `src/reader/page-cache.js`：`PageCache(4)` + `windowFor(i,n)={i-1,i,i+1,i+2}`；`put` 时优先逐出窗口外最久未用页，硬容量兜底全局 LRU；逐出/`clear` 时 `ImageBitmap.close()`。
- `src/reader/reader.js`：`ScoreReader` 状态机。`mount` 现画第 0 页并调度 1/2 页预绘；`goTo` 先查缓存（命中即贴，记录 `swapMs`），未命中才生产（Worker 失败自动降级切片并计数）；预绘请求按页去重（`inflight`），完成时按**当前**页窗口放缓存；`whenIdle/whenWindowReady` 供实测确定性等待；`on('shown'|'prefetched')` 驱动 UI。
- `src/reader/beat-clock.js` + `src/ui/beat-strip.js`：节拍时钟以 `performance.now()` 时间线 + rAF 计算拍位/相位/指数脉冲（可注入假 raf/now 做单测）；四盏拍灯（首拍红色）每帧只写 `transform/--pulse/opacity`，只走合成器属性，不触发布局。
- `src/ui/reader-view.js`：节拍灯面板（sticky）、工具栏、引擎徽标、缓存页指示、加载遮罩、键盘 ←/→/Space、触摸滑动；路由离开时停止时钟、移除监听、销毁 Reader（终止 Worker、清缓存）。

### 3.3 谱务签领台：独立双锁 + 不可变台账

`src/desk/desk.js`（纯 ESM，浏览器/Node 同构）：

- **许可锁**：`addLicense` 支持曲目级与「曲目+声部」精确许可（精确优先、回退曲目级）；`checkout` 用注入时钟独立判定 `active/revoked/未生效/过期/缺失`，拒绝时不触碰副本额。
- **副本额**：`setQuota(piece,part,n)`；已签发 `issued` 订单占用名额，`remaining = quota - issued`；不足返回 `QUOTA_EXHAUSTED`。
- **修订换版**：`ingestRevision` 冻结弓法/锚点快照并切换该声部当前版；签领默认绑当前版；显式旧 `revisionId` 返回 `REVISION_STALE` 并带当前版本号。新订单内嵌 `revisionSnapshot` 与 `licenseSnapshot`，之后修订再变也不影响历史单。
- **旧消费滞后**：`idempotencyKey` 重放返回原单（`replay:true`，不重复占额）；可选 `expectedRemaining` 乐观视图校验，不一致返回 `STALE_CONSUMPTION`（带 expected/actual）。
- **定格可溯**：订单 `deepFreeze`；对稳定规范化 JSON（键排序）做 FNV-1a 指纹，订单含 `prevHash` 形成哈希链，`verifyLedger()` 重算校验；白盒篡改测试验证可检出。
- **批量隔离**：`checkoutBatch` 逐条独立判定，单条被拒不回滚、不影响其他声部出单。
- `src/desk/seed.js` 用 catalog 数据播种（含一个已失效一提许可、配额 1 的大提琴等）；`src/desk/scenario.js` 的 `runAcceptanceScenario()` 是 CLI、node:test、浏览器按钮三方共用的 17 项验收剧本（固定时钟 2026-12-10 19:30 +08:00）；`src/ui/desk-ui.js` 提供签领表单、修订录入（动态弓法/锚点行）、许可与副本状态表、台账与快照 JSON 详情、情景报告。

### 3.4 仓内无静态大图

乐谱数据由 `scripts/build-packages.mjs` 调用同一确定性生成器写成 `packages/**/*.js`（ESM 数据档 + `manifest.json`），浏览器选中声部时才动态 `import`；谱面视觉全部来自运行时矢量路径。仓库应用代码中不存在乐谱图片/大图资源；`reports/` 下的 PNG 是测试截图证据。

---

## 四、目录速览

```
index.html / styles.css          应用入口与样式（初始程序 26.8 KiB 图）
src/
  main.js                        哈希路由与按需加载
  music/catalog.js               曲目/声部目录、包 URL
  music/generate.mjs             确定性乐谱模型生成器
  render/render-page.js          Canvas 矢量渲染（整页/切片共用）
  render/legacy-svg.js          老版同步 SVG 对照渲染
  worker/render-worker.js        OffscreenCanvas 后台预绘 Worker
  reader/reader.js               翻页控制器（缓存/预绘/计时/事件）
  reader/render-client.js        Worker 客户端 + 微切片/同步硬画
  reader/page-cache.js           有界 LRU 页缓存 + 预载窗口
  reader/beat-clock.js           rAF 节拍时钟
  reader/legacy-svg-reader.js    老版 SVG 翻页器（同接口对照）
  ui/home.js reader-view.js beat-strip.js desk-ui.js
  desk/desk.js seed.js scenario.js
  bench/bench-runner.js          十二翻实测运行器（三引擎）
bench/bench.html                 实测页（长任务/帧探针）
packages/<piece>/<part>.js        按需高清分谱包（生成产物，可重建）
packages/bench/mega-violin.js    实测超高密压力包
scripts/                         静态服务、建包、预算、实测/冒烟、浏览器启动助手
test/                            node:test（desk 9 项 + reader/生成器 6 项）
reports/                         实测 JSON/日志/截图证据
```

## 五、复现实验与判读

1. `npm run verify` 应全程退出码 0：预算 PASS、`# pass 15 / # fail 0`、情景 `17/17`、bench `验收门 10/10 通过`。
2. 查看 `reports/bench-report.json` 中 `results.worker`：`longTaskCount=0`、`frame.p95<=24`、`allCacheHits=true`、`heap.deltaMiB<=14`、`cache.size<=4`。
3. 手动体验：`npm start` 后打开首页，只看到曲目列表；点曲目再点声部，观察网络面板才出现 `packages/...js`；阅读器顶部节拍灯稳定跳动，连按 → 时缓存页指示始终保持 4 页窗口、翻页无白屏；`#/desk` 点「运行四项验收情景」可见 17 项绿勾。
