# 项目长期记忆 · 画柚 / infinite-canvas

> 日常流水写 `YYYY-MM-DD.md`；这里只放跨会话仍然成立的结构、约定与坑。
> **路径约定**：项目内文件相对**本项目根目录**写；兄弟项目写 `../<项目名>`（两个项目在本地始终是同级目录，别管父目录叫什么）；服务器路径 `/home/ubuntu/...` 保持绝对（与本地机器无关）；本机环境（`~/.ssh`、Go 安装目录）标注「本机」。**不要写带盘符的绝对路径**——上级目录被挪过（`E:\product\huayou` → `E:\p` → `E:\huayou`），写死一次就前功尽弃。
> 跨项目（两个前端别发串、服务器与部署入口）见 `../new-api/.workbuddy/memory/MEMORY.md`。

## 技术栈与结构

- 前端 `web/`：Vite 7 + React 19 + React Router 7 + TypeScript + Ant Design 6 + Tailwind 4 + Zustand 5，包管理用 bun。
- 不是全站 i18n：`i18n/locales/*` 只覆盖部分 UI，登录页等仍是硬编码中文；新增文案先查现有 key 再加。
- 本地 Agent `canvas-agent/`（独立 npm 包，Node + express + zod，CLI 是 `@openai/codex`）；`canvas-proxy/` 是纯转发工具；`plugins/` 是节点插件与 Codex app 插件。
- 主链路无 BFF，但**不是纯前端项目**：API Key 与画布/项目数据仍在浏览器本地（localforage / IndexedDB），图片视频生成由前端直连 OpenAI 兼容接口；而 /copy 的分析与转写、画布云存储（`/api/canvas/*`）、模型目录（`/api/user/models/catalog`）、钱包日志（`/api/log/self`）都走 new-api 服务端。
- 无 ESLint；测试只有 `canvas-agent` 的 8 个用例 + `web/tests/image-thumbnail.test.ts`；CI 里 `github-pages.yml` 只在 `v*` tag 上跑 `bun install && bun run build`（不跑 tsc/test），另有插件发布与两个 docker 镜像 workflow。

## 请求层约定（2026-11 起）

- 所有请求错误统一走 `web/src/services/api/http.ts`：`ApiError { kind, status }` + 全局 axios 拦截器。**不要再在业务模块里复制 `readApiErrorMessage` / `readAxiosError`**，直接 import。
- 业务里需要给用户提示的失败用 `reportApiError`；同一文案 2 秒去重。生成类流程不要弹 toast（节点自身展示错误）。
- 拦截器对取消请求**原样放行**（`axios.isCancel` 提前 return），否则会破坏画布 `AbortError` 的静默取消语义。改这段前先确认 `lib/canvas/canvas-generation-helpers.ts` 的取消判定。
- 依赖登录态的接口必须加 `requiresAuth: true`（模块增强字段），否则 401 不会触发续期/登出。现已标在 `auth.ts`（7 处：登录、注册、改密、兑换码、邀请码等）、`logs.ts`、`model-catalog.ts`、`canvas-cloud.ts`（含媒体 presign）。
- 登录态：access token 只有 15 分钟，new-api 用 HttpOnly cookie（`new_api_refresh`，`Path=/api/user/auth`）续期且 token 会轮转。`session.ts` 负责单飞续期（最小间隔 10s、429 退避 30s），`http.ts` 在 401 时续期并**重放一次**请求，续不上才清会话重登录；`success:false` 也要按同一套处理。跳转由 `AuthGuard` 自动完成，**不要手写 navigate**。
- **上游错误脱敏（2026-11-24 改成白名单式）**：`lib/upstream-error.ts` 的 `humanizeUpstreamError()` 按顺序判：HTML 错误页 → 图片编号超界 → **价格**（货币符号+数字、`\d+ 元/积分`、倍率/单价/计费、price/billing/credit）→ 审核 → 超时 → 繁忙 → 参数不支持 → 上游内部标记（channel #、status_code、`"detail"`、curl、上游/渠道号）或超 160 字。命中就整段替换成固定说法，**价格绝不出现在前端**；只有我们自己后端的短文案（如「用户额度不足」）原样透出。
  任务失败原因也走同一套：`http.ts` 的 `readFailureMessage(value, fallback)`，`video.ts` 里不要再直接用 `readApiErrorMessage(...) || 兜底`。节点 `errorDetails` 渲染时再兜一次。

## 模型目录与模型选择（2026-11 起）

- 模型目录 `/api/user/models/catalog`（`services/api/model-catalog.ts`）：模块级缓存 + 5min TTL，登录后 `AuthGuard` 拉一次。
  读缓存用 `catalogVariant(name)` / `catalogGroupOf(name)`，版本通知用 `modelCatalogVersion()`（`useSyncExternalStore(subscribeModelCatalog, ...)`）。
  **能力 / 展示名 / billingUnit 的唯一来源是目录**，不要凭模型名猜。
- 视频节点模型列表 = `/api/user/models`（`fetchUserModels`，不是 `fetchUserVideoModels`）再用 `isVideoModel()` 过滤（`model-picker.tsx`）：
  目录 `capabilities.modality.output` 含 `video` 才是视频；目录没拉到先保留；目录有模型但没 output（手动加的 GPT 生图渠道）退回 `guessCapability` 关键词。
  图片节点走 `selectableModelsByCapability(config, "image")`（渠道 capability 标签过滤）。
- 计价单位 = `catalogVariant(name).capabilities.billingUnit`（`second`/`request`）。不要用「1 秒和 2 秒是否同价」启发式——阶梯起步价（如 ≤5 秒一口价、之后按秒）会误判成按次。
- 展示名格式「组名 · 型号 分辨率[ 按秒]」，`model-picker-groups.ts` 按 `" · "` 切成「组标题 + 线路名」，没 ` · ` 就整串当名字。
- **模型下拉的「特惠优选」动态归组与置顶**（2026-11-27 `1a41bc5` / `cd77c85` + 2026-12-03 `a632a29`）：`model-picker-groups.ts` 已取消硬编码 `MODEL_GROUP_OVERRIDES`，改为显式 `特惠优选` 卡片（`variant_group="seedance-promo"`）+ `DYNAMIC_PROMO_PATTERN`（`^model-\d+$` 且展示名含「特惠」）统一合并去重并**固定置顶到分组第 0 位**，同时剥离条目重复的「特惠版」前缀（避免误吸老 miniKey 渠道）；组内固定「全模态旗舰 → 2.5 特惠按价升序 → 2.0 特惠按价升序」。只影响展示，取值仍是 `渠道::模型名`。
- **分档价差大的模型选中即落默认档**：`videoModelDefaultResolution(model)` 指定默认档（如特惠按秒款 480P），`applyNodeConfigPatch` / store 的 `updateConfig("videoModel")` 会把 `vquality` 与 `size` 一起落档；下拉报价也按这一档报。只在面板 effect 里落档不够——旧节点已有 `vquality` 时不会触发。

## 图片生成（2026-11-24；2026-12-03 切至灵镜 5 款）

- **当前线上渠道与路由（2026-12-03）**：miniKey 7 款图片模型已下架，改走灵镜生图 5 款（`image2.6 fast` / `image2.6 pro` / `image2.6` / `image2.5` / `image2.0`，默认 `model-102055135080873991`，`use-config-store.ts` 持久化 `version: 4` 自动迁移旧 `tt-image-*`/`banana-*`）。`services/api/image.ts` 按目录 `variant.task_plugin` 动态决定 `/v1/tasks/<plugin>`（不再写死 `minikey`）。
- **参数按模型分流**：画柚只发标准 OpenAI 图片协议参数，各上游差异在 `../new-api` 插件层适配，**不要在前端按模型名拼装上游私有参数**。
- **比例与清晰度按能力动态渲染**：`image-settings-panel.tsx` 从 `catalogVariant(model).capabilities.fields` 动态读取 `ratio` 与 `1k / 2k / 4k / auto` 档位（灵镜生图支持 1K/2K/4K）。⚠️ `/image` 工作台（`pages/image/index.tsx`）传给 `ImageSettingsPanel` 时必须覆写 `config={{ ...config, model }}`（同时面板内部兜底读 `config.imageModel`），否则 `config.model` 残留视频模型名会导致清晰度只显示 `1k/自动`；`model-picker.tsx` 需将 `catalogVersion` 订阅放在 `serverOptions` 之前，并在图片估价时传入清晰度档位。
- **1k 预设要压在 150 万像素内**：`imageSizePresets["1k"]` 的 2:3 / 3:2 / 21:9 / 9:21 为 `960x1440` / `1440x960` / `1680x720` / `720x1680`，避免被上游按 2K 计费。
- **默认比例 16:9**：`defaultConfig.size = "16:9"`；`persist` 的 `migrate` 只升级旧默认值，用户显式选过的不动。已有画布图片节点的比例存在节点元数据里，不会跟着变。
- **提示词引用编号本地校验**：`lib/image-reference-prompt.ts` 的 `maxImageReferenceIndex()` 识别 `图片N` / `图N` / `Image N`（>100 当噪声），`createVideoGenerationTask` 派发前比对 `min(附件数, 模型 maxImages)`，超界直接报错——上游对越界请求回 502 并附一段 curl 教程。

## 画布交互（2026-11 中）

- **画布提示词 `@素材名` 自动引用与连线（2026-12-04）**：
  - `web/src/lib/canvas/canvas-prompt-auto-mention.ts`：仅匹配**当前画布已有素材节点**（图片/视频/音频/文本，排除自身），自动去扩展名归一化（`.png/.jpg/.mp4/.mp3` 等，写全名带后缀也可直接消歧），按最长优先扫描 `@素材名`，自动跳过邮箱 `@` 与配置节点 `@[node:...]`；
  - `web/src/components/canvas/canvas-auto-mention-bar.tsx`：接入 `canvas-node-prompt-panel.tsx`（含放大编辑弹窗）与 `canvas-config-composer.tsx`，检测到 `@素材名` 时弹出**醒目确认卡片 + 主色确认按钮**；存在画布重名素材时**高亮重名冲突块**并提供带缩略图/悬停预览/类型徽标的点选器（全部重名选定后方可确认），同时提示画布未找到的 `@名称`；
  - `web/src/pages/canvas/project.tsx`：`connectNodeReferences()` 确认时一次性把未连线素材自动连线到当前节点（若当前节点挂在 Config 节点上则连到该 Config 节点，并跳过已通过 Group 连入的节点），再单遍将 `@素材名` 替换为对应引用标签（`图片1`/`视频 1`/`音频 1` 或 `@[node:id]`）立即渲染为芯片。
- **批量拖放/上传素材网格排布与标题常显（2026-12-04）**：
  - `web/src/lib/canvas/canvas-batch-layout.ts`：`layoutBatchNodesGrid()` 按每个节点的真实宽高进行行优先网格排布（1–4 张单行，5–6 张 3 列，7–8 张 4 列，9+ 张 5 列；水平缝隙 `32px`，行间距 `56px` 为顶部 `28px` 节点标题栏留白），彻底替换旧的 `+40px` 对角线堆叠；`web/src/pages/canvas/project.tsx` 的 `importMediaFilesAtPosition` 统一接管 `handleDrop` 与 `handleImageInputChange`（并发 4 保序读取、单次原子落盘，批量 `>1` 时不自动弹 600px 提示词面板遮挡画布）；
  - `web/src/components/canvas/canvas-node.tsx`：非分组且带标题的节点常驻展示顶部名称栏（默认 `opacity-75`、悬停/选中 `opacity-100`，悬停提示完整文件名），方便直接对照名称在提示词中 `@引用`。
- **新建节点菜单**：右键空白画布触发（`preventCanvasContextMenu` 里 `setNodeCreatePosition`）；双击空白只关菜单。选择参考图模式下右键不弹。
- **拖入图片**：节点统一成视频比例（横 16:9 / 竖 9:16，`nodeSizeFromRatio`），内容 `object-contain`；不再按图片原始宽高比浮动。
- **云存储前端、省流缓存与 CDN 回放**（`7d8acf6` / `1fec19f` + `../new-api` `a02313984`）：
  - `canvas-cloud.ts`：按 `userId` 隔离的签名 URL 内存缓存 + `50ms` 微批量合并；`canvas-cloud-sync.ts`：`3s` 防抖 + payload 哈希跳过无变更 PUT + 按 `revision` 跳过重复 GET（冲突以服务端为准）。
  - **云端图片本机持久缓存（`1fec19f`）**：`image-storage.ts` 新增 IndexedDB `cloud_image_cache`（上限 `300 张 / 250MB` 自动 LRU 淘汰，与本地 `image_files` 隔离）+ `768px` WebP 缩略图；上传/补传成功顺手写入 `media/...` 缓存；画布可视区域 `canvas-node.tsx` 单次 `fetch` 落盘防 `<img>` + `fetch` 双倍流量，失败回退签名 URL；`cleanupUnusedImages` 保护仍在 `cloud_image_cache` 内的缩略图。跨 6h 签名窗口或跨天重开画布，图片 0 流量。
  - **按需加载与零偷跑**：全站远程 `<video>` / `<audio>` 一律 `preload="none"`（本地 `blob:` 保留 `metadata`）；`/canvas` 封面 `pickProjectCover` 优先图片节点、`resolveVideoPreview` 默认 `allowRemote=false`（远程视频无本地首帧缓存显示静态占位图标，禁止列表页拉流）；侧边栏与引用栏 `<img>` 均加 `loading="lazy" decoding="async"`。
  - **产物直存、图床鉴权与 CDN**：`video.ts` 优先走 `/v1/videos/:id/content?format=json` COS 内网直存；仅对同源 `/imgbed/upload` 附带 `Authorization: Bearer` 供 Nginx `auth_request` 校验（不向第三方图床泄露）；`imgbed/server.js` 支持 SHA-256 去重、`immutable` 缓存、`ALLOWED_TYPES` + 魔数校验、非 root `USER node`；云端媒体下载/回放已切至腾讯云 CDN **`https://media.huayou.cloud`**（Type D 防盗链 + 30 天边缘缓存 + CORS `https://huayou.cloud`），上传 `PUT` 继续直连 COS 源站。
- **认证与静态资源**（`543bd80` / `7d8acf6`）：`services/api/auth.ts` + `pages/auth/index.tsx` 已接入 Cloudflare Turnstile 人机校验；`logo.png` / `logo-mark.png` / `favicon.png` 已压缩瘦身，Nginx 对 `logo*` 设 7 天缓存。

## 画布渲染约定

- `InfiniteCanvas` 的 children 全在 `translate(x,y) scale(k)` 世界层里。**跟随视口的状态提示、浮层必须作为它的兄弟节点渲染**，写进 children 会被带偏压窄（曾出现提示跑到原点并变成竖排）。
- 视口层参照的是 `<section class="relative">`，顶栏 `h-16`，提示类浮层常用 `top-[72px]`。

## 已知问题（暂未修）

- `npx tsc --noEmit` 有 2 个历史错误：`components/layout/model-script-editor.tsx:58`（Modal styles 类型）、`stores/use-user-store.ts:37`（persist storage 转换）。改动这两个文件时注意别被误认为新引入。
- `/api/user/models` 会返回能力表未登记的模型（如 qr-v024/025/026/027/028/032/038），列表显示裸名，且生成会 fallback 到 OpenAI 协议。等后端确认返回策略，**不要凭空补 `videoModelCapabilities`**（价格/能力编错会直接生成失败）。

## 开发陷阱

- **接口地址不要写死**：`use-config-store.ts` 的默认 baseUrl 是 `siteOrigin()`（跟随当前站点），启动时 `normalizeBaseUrl()` 会把「同机不同端口/本机地址/http-IP 遇 https 站点」的历史配置改成当前 origin。不要再把服务器 IP 写回默认值；外部域名地址必须保留，Gemini 官方和第三方中转本来就要跨域。
- **非安全上下文**：`crypto.subtle`、`navigator.clipboard`、`crypto.randomUUID` 只在 HTTPS 或 localhost 可用；用 `http://` + 局域网/公网 IP 访问时它们都是 undefined。哈希统一用 `lib/hash.ts` 的 `sha256Hex()`（内部回退 `@noble/hashes`），不要直接调 `crypto.subtle`。
- 本机没有 bun（`bun: command not found`），装包用 `npm install <pkg> --legacy-peer-deps`：`@ant-design/pro-components@3.0.0-beta.3` 的 peer 要 antd 5，项目是 antd 6，不加这个参数会 ERESOLVE 失败。装完 `bun.lock` 不会更新，需要用户自己跑一次 `bun install` 同步。
- `prettier --write` 前先确认目标文件在 HEAD 是否 prettier-clean（对比 `git show HEAD:web/<path>`），不 clean 就不要整体格式化，否则 diff 全是噪音。`auth.ts` 踩过。
- 仓库 `core.autocrlf=true`，工作区里一部分文件本身就是 CRLF（`canvas-top-bar.tsx`、`canvas-node.tsx` 等），对这些文件跑 `prettier --check` 会整篇报格式错误，这是环境问题不是代码问题。判断有没有引入格式问题看 `git diff --numstat` 行数，别顺手 `--write`（会把整份文件换行都改掉）。
- 同一个文件别分两次改「调用点」和「import」：HMR 会把中间态推给浏览器，表现为 `xxx is not defined`。一次编辑写完两者。
- Vite 样式/模块不更新：`rm -rf node_modules/.vite` 后重启 + 强制刷新。
- 改了 `VERSION` / `CHANGELOG.md` 会被 `vite.config.ts` 读进 `__APP_VERSION__` / `__APP_RELEASES__`，需要重启 dev。

## 校验

```
cd web && npx tsc --noEmit          # 类型（允许上述 2 个历史错误）
cd web && npx prettier --check <file>
```

## 发布（单机，2026-11-14 补）

- 部署脚本在 **`/home/ubuntu/new-api/`**（不在 `~`）：`./deploy-huayou.sh <dist目录|tgz>`、`./rollback.sh web`。
- `:443` 与 `:80` 由 nginx 指到 `/home/ubuntu/dist` → 软链 `/home/ubuntu/releases/web/<时间戳>/`；
  脚本切软链后自检首页，只保留最近 5 个版本。
- 走 tgz 时包内可以裹一层目录，脚本会自己找 `index.html` 所在层提上来；找不到就中止且不动线上。
- 校验线上 assets 必须带 `-A 'Mozilla/5.0'`：nginx 对空 UA 返 403，会误判成发布失败。
- 线上健康检查须走 HTTPS：`http://127.0.0.1/<路由>` 会被 Nginx `301` 跳转，校验请用 `curl -fsSIkL -A 'Mozilla/5.0' https://127.0.0.1/<路由>`。
- 2026-11-23 实测：`VERSION` 仍停在 `v0.20.1`（此后只切 `releases/web/<时间戳>`、没再升版本号），线上指向 `releases/web/20261121-131023`，首页 `<title>画柚</title>`、主包 `index-DnYTZ0o7.js`。

## 爆款转绘 /copy（2026-11-18）

- **入口**：侧栏「复刻视频」（`slug: "copy"`，`constant/navigation-tools.ts`）+ 路由 `/copy`。
  **2026-11-19 起线上常显**：去掉了 `import.meta.env.DEV` 过滤，侧栏与移动抽屉直接 `navigationTools.map`。
- **流程**（`pages/copy/index.tsx` + `services/api/copy-video.ts`），2026-11-26 起是**两段式**：
  1. 上传视频（≤150MB，**≤10 分钟**，超时直接拒绝）
  2. `extractSceneFrames`：纯 canvas 场景检测——采样步长 ≤60s **0.2s** / ≤5min 0.5s / 其余 1s；切点 =
     16 档直方图差分 + 逐像素差分（硬切 `pixel≥0.1 || hist≥0.3`，叠化看连续 ≥3 个软信号）；
     **选帧 = 每秒一帧 + 末帧 + 每个切点首帧**，上限 **60 帧**（每帧 640 长边）
  3. `buildFrameGrid`：按视频真实比例排版（1400×1568 预算内选单格面积最大的列数），标 `#序号 时间`
  4. `extractAudioWav`：`AudioContext.decodeAudioData` + `OfflineAudioContext` 重采样 16kHz 单声道、手写 WAV 编码
     （**不装 ffmpeg**；HEVC/AC3 等浏览器不认的编码返回 null 降级）
  5. `transcribeAudio` → `parseTranscript` / `spreadTranscript`：拿带时间戳台词，见下面「台词时间戳」
  6. **第一步** `analyzeOverview`：抽稀 24 帧的全片宫格 + 整段台词 → 资产表（角色带 `voice` 声线）+ 分镜大纲 + 全片 style
  7. **第二步** `analyzeShotsWindow`：`groupFramesIntoWindows(frames, 12)` 按时长切窗（12 秒一窗、窗内抽稀 16 格），
     每窗带「已锁定资产 / 本窗切点 / 本窗台词 / previousEndState / previousDialogue」，串行执行；产出经 `clampWindowShots` 归一
  8. 两个接口都是异步任务：`POST /api/user/copy/analyze` 只收 `{model, prompt, image}`（**不收 apiKey / baseUrl**），
     返回 jobId 后每 2s 轮询 `GET /api/user/copy/analyze/:id`；令牌由服务端从 `tokens` 表取、地址固定 loopback
- **分镜 = 生成单元**（对齐即刻）：一条分镜是**一次视频生成任务出片的 5~15 秒片段**，不是原片的每个切点。
  `videoPrompt` 字段是出片的权威提示词（`【0-10秒】` + `0-4秒：在 @场景 中…` 逐节拍），`shotPrompt()` 直接用它，
  不再由景别/画面/表演字段拼接；单元数量 ≈ 总时长 ÷ 10。
- **模型调用必须走 `resolveModelRequestConfig`**：登录模式顶层 `config.apiKey` 是空的，真正可用的 relay key 在渠道上
  （启动时 `resolveRelayApiKey` 用 session token 换好）。直接读顶层 apiKey 会 401「无效的令牌」。
- **图片节点的模型回显**（2026-11-18 修）：`resolveModelForCapability` 只在本地 `config.channels` 里匹配，服务器目录里的图片模型
  不在其中，会被判不可用退回默认——表现是「选了不回显、生成还是旧模型」。已在 `stores/use-config-store.ts` 对 `capability === "image"`
  放行 `currentModel`，并让 `buildNodeConfig` / 图片 ModelPicker 的 value 优先用 `node.metadata.model`。
- **隐藏的入口**（2026-11-18）：「配置」全链路下线——侧栏/移动端抽屉入口移除、`/config` 重定向首页、
  `app-top-nav` 不再渲染 `AppConfigModal`、SSO 导入后不再弹配置、首页灵感空态的「去配置」按钮移除。
  `pages/config` 文件保留（恢复只需改回路由）。
- **灵感广场已移除**：首页不再拉 `fetchPrompts`，只保留创作入口（标题+输入框+模式切换+建议词）。

## 复刻视频生图与台词（2026-11-26）

- **台词时间戳**：腾讯 ASR（`ResTextFormat=1`）返回 `[0:0.000,0:30.080]  整段台词…`——秒位只有一位、**整段可能只是一句**。
  `parseTranscript` 时间码放宽到 1~2 位；`splitBySentence` 按标点拆句并按字数比例分摊时间；无时间戳时 `spreadTranscript` 按句均分；
  `transcriptForWindow` **按句首时间唯一归属**（原来「区间重叠就带上」导致相邻分镜重复同一段台词）；`dropRepeatedDialogue` 兜底。
  诊断字段写好进历史记录 `source`：`transcriptChars / transcriptSegments / transcriptHead / transcriptError`。
- **生图约束**集中在 `config/character-styles.ts`：`NO_TEXT_RULE`（所有图禁文字）、`SCENE_RULE`（场景不许有人物/手/动物）、
  `ITEM_RULE`（物品只出本体）；`shotImagePrompt` 追加 `SIX_GRID_RULE`（3 列 × 2 行六宫格）。
- **默认生图模型** `preferredImageModel()` 优先 `tt-image-2`，没有才退回全局默认。
- **原视频分镜图 = 整段多帧拼图**：按单元时间范围取帧（最多 9 格）用 `buildFrameGrid` 拼成一张。
- **分镜生成历史**：`shotImageHistory / shotVideoHistory`（每镜最多 12 条），弹窗「使用此结果」切换，随 doc 保存；
  生成的角色图/分镜图自动 `useAssetStore.addAsset` 进「我的素材」，卡片可从素材库选图。
- **生成中文案**：视频显示「预计 5-10 分钟完成」（固定文案），图片只显示转圈。
- **坑**：Python `re.sub` 的替换串会把 `
` 解释成换行，用它改 `.join("
")` 会把源码写坏（Unterminated string literal）；
  多行 triple-quote replace 差一个字符就静默 0 命中，改前先 `grep -n` 定位。

## /copy 与云同步的坑（2026-11-20 ~ 11-21）

- **item id 必须带分区前缀**：`normalizeAnalysis` 里 `toItems` 对 roles/scenes/items 各调一次，
  用 `item-<stamp>-<index>` 会让三个分区的第 0 项同 id → 一张图同时显示在三处、批量生图互相覆盖。
  现为 `${section}-${stamp}-${index}`；老历史记录载入时走 `sanitizeItemIds()` 重写 + 素材键迁移。
- **云端保存有两个静默失败点**：`pushProjectToCloud` 的 `catch {}` 吞掉所有错误（现在写 `useCanvasSyncStore`，
  画布右下角显示「未同步到云端 · 重试」）；1.5s 防抖会被视频任务轮询（1~2 秒一次节点更新）无限重置
  （现在 `lastCloudPushAtRef` 兜底，10 秒必推一次）。
- **保存 effect 不能看 `historyPausedRef`**：那是撤销历史的标记，拖拽没收尾会永久 true，导致保存全程 no-op。
- **导入画布要补传素材**：zip 里只有本地键，`importCanvas` 必须 `uploadImportedAssets()` → `importProject()`
  → `pushProjectToCloud()`，顺序不能反（serializeDoc 要先拿得到 object_key）。
- **mediaPending 文案曾撒谎**：`videoMediaPending` 写着「稍后自动重试」但没有重试代码，
  现在每 12 秒扫一次、指数退避最多 5 次，耗尽后改提示让用户手点「查询进度」。
- 生成比例默认 **16:9**（图片/视频都是），分析完不再用原片比例覆盖。

## 图片任务化（2026-11-25）

- 图片生成已改成「网关任务」：`POST /v1/tasks/minikey` 提交拿 `task_id`，`GET /api/task/self?task_id=` 查状态，`GET /api/task/{id}/artifacts` 取图。**不要用 `/v1/tasks/{id}`**——它走 TokenAuth，页面里没有 sk- 令牌，会一直 401，表现为「上游成功但界面一直生成中」。
- task id 的落法照抄视频：写进节点 `metadata.imageTaskId` + `forceCloudPushRef` 立刻落盘 + 骨架里 10 秒兜底扫描续查。**不要**再把 id 存在队列或观察者里（都试过，会因为找不到目标节点而失效）。
- 参考图内联成 Base64 Data URL 传 `params.images`；上游 `banana` 分组临时下线时会 100% 失败，与代码无关。
- 构建自检：改了源码后先在 `dist/assets/index-*.js` 里 grep 新增字符串；hash 不变 = 改动没编进去。

## 资产库云同步与客服入口（2026-12-02）

- 我的素材已上云并按账号隔离：`web/src/services/asset-cloud.ts` + `web/src/services/asset-cloud-sync.ts` + `web/src/stores/use-asset-store.ts`，对接 `../new-api` 的 `user_assets` 表与 `/api/user/assets`（`GET` / `PUT /:id` / `POST /batch` / `DELETE /:id`）。
- 支持跨标签页同步；`web/src/components/canvas/asset-picker-modal.tsx` 在添加素材后实时刷新（无需刷新页面）并支持 `defaultTab`；云端资产引用的媒体在后端钉选保护，避免被 15 天 `canvas_gc` 清理。
- 客服按钮 `web/src/components/layout/support-contact-button.tsx` 直接展示微信二维码（`web/src/assets/support-wechat-qr.jpg`）。

## 特惠模型排序与视频上传大小对齐（2026-12-03）

- **特惠模型顺序与置顶红线**（`web/src/lib/model-picker-groups.ts`、`web/src/components/model-picker.tsx`）：
  - 新上架的 DD Seedance 2.5（`seedance_v2.5` / `seedance_v2.5_full`）通过 `PINNED_TOP_VIDEO_MODELS` 归入「特惠优选」并固定排在最顶部（第 1、2 位，且判定优先于 `isExplicitVariantGroup`，防止后台改分组或同步把它冲出「特惠优选」）；
  - 其余条目严格保持原有排序：**全模态旗舰排第一 → 2.5 特惠按价升序 → 2.0 特惠按价升序 → 其他按价升序**。
  - ⚠️ **排序比较器 `NaN` 坑（2026-12-03 踩坑修复）**：`pinnedVideoOrder()` 与 `priceDiff` 严禁对未命中项返回 `Infinity` 后直接用 `diff !== 0` 短路——`Infinity - Infinity === NaN` 且 `NaN !== 0` 为 `true`，会把后面所有排序规则整段跳过！现 `pinnedVideoOrder()` 未命中返回有限值 `PINNED_TOP_VIDEO_MODELS.length`，`priceDiff` 须经 `Number.isFinite(priceDiff) && priceDiff !== 0` 保护。
- **视频 2K/4K 档位支持（2026-12-03）**：`web/src/lib/media-size.ts`、`web/src/config/video-models.ts`、`web/src/components/video-settings-panel.tsx`、`web/src/components/copy/copy-settings-panel.tsx` 与 `web/src/services/api/video.ts`（`mapVideoSize` 支持至 `2160` 并显式附带 `resolution` 表单字段）已完整支持 `2K`/`4K` 视频分辨率（适配见微灵矩 DD `seedance_v2.5` / `seedance_v2.5_full`）。
- **「剩余 xx 份」徽章排查口诀**（`ModelStockBadge` → `catalogVariantStock(name)`）：前端只渲染 `/api/user/models/catalog` 下发的 `variants[].stock.remaining`，前端不会主动隐藏。若徽章消失先查两处：① 后端 `../new-api` CH#11 的 `setting.catalog_sync.format` 是否仍为 `"lingjing_models"`（已修后台编辑渠道覆盖 Bug）；② 上游 `https://ai.ljvideo.cn/api/models` 是否把对应限量模型（如 `model-383098755454392198` 全模态旗舰）标为 `MAINTENANCE` 被 `catalog_sync` 软下线（若需单条豁免，可在后端对其设 `sync_blocked=1`）。
- **媒体/视频上传大小上限单一权威来源**：`web/src/lib/media-upload-limits.ts`——参考素材单文件与视频请求总包上限 **`50MB`**（`MAX_REFERENCE_MEDIA_MB` / `MAX_VIDEO_REQUEST_TOTAL_MB`，对齐 `../new-api` `mediaHostMaxFileBytes = 50 << 20`、imgbed `MAX_BYTES=50` 与 Nginx `/etc/nginx/snippets/imgbed-proxy.conf` `client_max_body_size 55m`）；画布云端媒体上限 **`200MB`**（`MAX_CANVAS_MEDIA_MB`）。
- **上传原则：快失败、少兜底**——超限直接明确提示体积上限，不做隐式压缩或冗余降级；`web/src/services/api/http.ts` 与 `web/src/lib/upstream-error.ts` 透传 `413` / `415` 明确提示。
- **图床停用与参考图转存迁移（2026-12-04 / 12-09）**：`../new-api` 任务插件参考图已切至腾讯云 COS（`media/ephemeral-refs/`）+ CDN（`https://media.huayou.cloud`，2026-12-09 已修 `cos.go` `public, max-age=86400` 并在 CDN 开启 30 天强制缓存与合并回源）；画布/短剧/素材库展示 0 依赖 `imgbed`，2026-12-09 已彻底移除服务器 `imgbed` 容器、镜像与 `/home/ubuntu/imgbed` 目录。若未来重开火山直连（CH#12），需先将 `web/src/services/api/video.ts` 的 `/imgbed/upload` 改为 COS 预签名直传。

## 画布本地 Agent 与插件（2026-12-03）

- 顶栏 Agent 状态入口已在 `web/src/components/canvas/canvas-top-bar.tsx` 放开（移除 `SHOW_AGENT_STATUS = false`）。
- 全站面向用户的 Agent 交互文案已泛化为 **Agent**（`Agent 已连接` / `Agent 未连接` / `方式一：使用 Agent 插件 / MCP` / `Agent 插件提醒` / 助手消息标题 `Agent` 等，不再限定 `Codex`），连接面板 `web/src/components/agent/agent-connect-view.tsx` 提供 Codex（插件源/插件/MCP）与 Claude Code（MCP）一键复制安装与移除命令；保留 `web/src/components/agent/local-agent-panel.tsx` 中匹配本地服务错误文案 `Codex 正在运行` 的兼容判断。
- **插件源必须使用本仓库 `zzcWantEverything/infinite-canvas`，不能换回上游 `basketikun/infinite-canvas`**：上游已升级为 `@basketikun/infinite-canvas@1.0.0` 并明确不再支持在线网页 MCP；本仓库 `plugins/infinite-canvas/`（插件名 `infinite-canvas`）仍对接协议 `v6` 的 `@basketikun/canvas-agent@latest`（npm `0.6.0`）且 `skills/open-canvas/SKILL.md` 打开 `https://huayou.cloud/canvas?mode=new...`。注意 `zzcWantEverything/infinite-canvas` 需保持 Public，若日后转 Private 需单独拆公开仓库托管 `.agents/plugins/marketplace.json` + `plugins/infinite-canvas/`。
- **Windows 本地 Agent 坑（本机）**：新版 `@openai/codex` 不认 `--stdio`（须传 `--listen stdio://`），且部分 bundled `codex.exe`（如 `0.146.0`）在 Windows 会 `0xC0000142` 崩溃；`canvas-agent/src/agent/codex-client.ts` 已新增 `selectAppServerArgs` 与 `resolveCodexAppServerSpawn` 自动选择最高可用版本。注意 npm 上 `@basketikun/canvas-agent@0.6.0` 未包含该修复，外部 Windows 用户如遇该问题需发布自有 npm 包替换。

## Windows 构建与发布补充陷阱（本机，2026-12-03）

- PowerShell 5.1 管道会损坏二进制流，**不要用 `tar -czf - | ssh ...`**；应先落临时 `.tgz` → `scp` 到服务器 `/tmp/` → 远端解压并 `ln -sfn` 切 `/home/ubuntu/dist` → 清理本地与远端临时包。
- `vite build` 遇到 Windows `esbuild` 临时文件锁时，将 `$env:TEMP` / `$env:TMP` 指向项目内 `web/node_modules/.esbuild-tmp`（构建完清理）也可稳定编译。
- 多会话并发修改工作区时（如 `zh-CN.ts` / `en-US.ts`、`drama/*` 存在未提交 WIP），**严禁 `git add -A` / `git add .`**；仅精确 `git add -- <files>`，对同文件并存未提交 hunk 可用 `git hash-object -w` + `git update-index --cacheinfo` 只暂存目标 hunk。

## 短剧项目 /drama 与实时 @资产芯片编辑器（2026-12-02）

- **路由与模块**：侧栏「短剧项目」（`slug: "drama"`，`web/src/constant/navigation-tools.ts`）→ `/drama`、`/drama/:projectId`、`/drama/:projectId/episodes/:episodeId`（`web/src/router.tsx`）；核心文件 `web/src/types/drama.ts`、`web/src/config/drama-styles.ts`、`web/src/services/api/drama.ts`、`web/src/pages/drama/*`；对接 `../new-api` 的 `/api/user/drama/projects` 与 `/api/user/drama/vault`，纯文本 LLM 分析复用 `/api/user/copy/analyze`（`req.Image` 已放宽为可选）。
- **手动分镜时长粒度（`shotUnitTarget`）**：`DramaGenSettings.shotUnitTarget` 支持手动选 `15`（10–15s / 2–3 节拍）或 `30`（20–30s / 3–5 节拍），`videoSeconds` 默认 `"auto"`；不要再在 `generateDramaStoryboard` 中将单元时长硬夹到 `Math.min(15, dur)`。
- **实时 `@资产` 芯片编辑器（`web/src/pages/copy/components/shot-prompt-editor.tsx`）**：`/drama` 与 `/copy` 共用 `ShotPromptEditor` + `ShotPromptChipInput`（`contentEditable` 原子芯片，内联编辑与 880px 放大弹窗外观与行为一致）：
  - 彩色 `@资产名` 芯片内置缩略图/图标与 `图N` 编号（无图显示虚线框）；光标定位 `@` 下拉菜单（Portal `z-[1300]`，处理 `isImeComposing` 防中文输入法误触）与共享悬停预览浮卡（Portal `z-[1350]`，压过 Antd Modal `z-index: 1000`）；
  - `onCopy` / `onCut` 必须序列化回纯文本 `@资产名`（不带出 `图N` 徽章）；资产图或 `图N` 变更走 DOM 原位刷新（`updateAssetChipElement`）保住光标位置；尾部换行依赖哨兵 `<br data-sentinel="1" />`；DOM `Range` 属性是 `range.collapsed`（不是 `isCollapsed`）。
  - `web/src/pages/drama/components/episode-step-storyboard.tsx` 的 `updateShot` 必须把提及的 `projectLibrary` 资产自动导入与分镜绑定合并进**单次** `onUpdateEpisode`，避免 React 闭包竞态覆盖。
- **参考图数量上限与排序红线**：`resolveDramaShotRefs` 直接使用模型真实 `cap.maxImages`（Seedance 2.5 为 `10`/`16`/`30`），**不要写死 `Math.min(cap.maxImages, 9)`**；`resolveDramaShotBoundAssets` 必须将正文 `@` 提及资产排在未提及的 `shot.roles/scenes/items` 之前，超上限在 UI 显式提示。（注：`/copy` 的 `web/src/pages/copy/index.tsx` 仍保留 `Math.min(cap.maxImages, 9)`，后续扩展时需留意。）
- **风格封面图与云端还原**：20 套预设风格封面位于 `web/public/drama-styles/<id>.webp`（`640×400` WebP），由 `web/src/config/drama-styles.ts` 的 `coverImage` 引用；自定义风格封面走 `generateDramaStyleCover`，云端持久化存 `coverStorageKey` 并经 `hydrateVaultDoc` 还原签名链接。
- **外部脚本调 `/v1/tasks/{id}/artifacts` 坑**：网关返回的 `content_url` 指向内部 `http://localhost:3000/v1/tasks/...`，外部脚本拉取产物时须将 origin 改写为 `https://huayou.cloud`（对齐 `web/src/services/api/image.ts` 的 `fetchImageTaskUrls`）并带 `User-Agent: Mozilla/5.0` 与 `Authorization: Bearer`。
- **工作区未提交状态提醒**：短剧首版已提交 `94a5ac2`；后续三轮迭代（`15s/30s` 手动选择、实时 `@` 芯片放大弹窗与参考图上限修复、20 套风格封面图+自定义 AI 封面）已部署验证过生产环境，但当前仍以未提交状态保留在本地工作区（`drama/*`、`shot-prompt-editor.tsx`、`drama-styles/*` 等）。

## 画布分镜导入、一键生成、封面缓存与视频开放 API（2026-12-06 ~ 12-08）

- **画布视频节点首帧封面缓存（方案 B，`831975e`）**：视频节点启用并发 3 的可中断首帧抽取队列 + IndexedDB `video_previews` 缓存 + `IntersectionObserver` 可视区按需加载，并在本地上传/云端生成完成时预热写入，解决大画布下视频节点黑框不显示封面问题。
- **钱包页精简（`bbbaea9`）**：`web/src/pages/profile/index.tsx` 移除「总用量」卡片，仅保留「当前余额」与「API 请求」。
- **分镜 MD 批量导入（`6731794` / `f4d4db3`）**：
  - 底部工具栏 `canvas-toolbar.tsx` 新增「导入分镜 MD」按钮，弹窗 `web/src/components/canvas/canvas-storyboard-import-modal.tsx` + 解析与排布器 `web/src/lib/canvas/storyboard-markdown.ts`。
  - 按 `## 标题` + ```` ```text ```` 代码块逐段提取分镜（兼容无代码块标题与裸代码块），自动识别画幅与时长；弹窗内支持自定义分组名、导入范围、每行列数、节点命名方式，并内置「批量模型与参数」选择器（复用 `ModelPicker` + `VideoSettingsPanel`）一次性写入所有新建视频节点。
  - 自动复用 `analyzePromptAutoMentions` 匹配画布已有 `@素材名`（去扩展名、长名称优先、同名消歧、按 `[出镜角色-物品-场景]` 去噪未匹配叙述碎片），按无遮挡网格排布于现有画布右侧 `+160px`（列距 `48px`、行距 `88px`），打包为单个 `Group`（`Group` 节点排在成员之前保 z-order），自动连线并把 `@素材名` 替换为对应画布引用标签（`图片1` 等）。
  - 分组内边距调整（`694dcd3`）：`web/src/lib/canvas/canvas-node-geometry.ts` 设 `GROUP_WRAP_TOP_PADDING = 104`、`GROUP_WRAP_PADDING = 32`（`snapNodesIntoGroup` 同步使用），`canvas-node.tsx` 组标题栏 `px-3.5 pt-2`，避免组名与第一行视频节点标题重叠。
- **分组一键生成视频（`cda30c8` / `e296070` / `c8605c6`）**：
  - 分组悬浮工具栏（`canvas-node-hover-toolbar.tsx`）与右键菜单（`canvas-context-menu.tsx`）新增「一键生成」，打开二次确认弹窗 `web/src/components/canvas/canvas-group-batch-generate-modal.tsx`（确认模型、参数、待生成清单，支持跳过生成中/已完成或勾选覆盖重生成）。
  - ⚠️ **AntD `Alert` 浅色主题坑（`e296070`）**：全站样式会把浅色模式 `.ant-alert-info` 覆盖成深灰底色导致文字难读，弹窗内提示卡片应改用随 `colorTheme` 自适应的自定义圆角容器，不要直接用 `<Alert type="info" />`。
  - **防卡顿逐个串行提交（`c8605c6`）**：`project.tsx` 的 `handleBatchGenerateGroup` 改为严格 1 个接 1 个串行提交（每节点 `requestAnimationFrame` + `350ms` 间隔，仅在轮到该节点时置 `loading` 避免 200+ 同时转圈），底部显示实时悬浮进度胶囊与「停止剩余」按钮，遇到余额/额度不足自动熔断停止后续提交；后台轮询与保存视频统一走最多 3 并发信号量（首次查询先等 `VIDEO_POLL_INTERVAL + 0~4s` 抖动）。
- **个人中心「视频 API」开放门户（`c590b45` / `768d2b9` + 2026-12-08 视觉重做）**：
  - `web/src/pages/profile/index.tsx` 外层全宽滚动（避免居中悬浮滚动条），「钱包 / 视频 API」黑胶囊切换（`?tab=api`，API Tab 宽屏 `max-w-[1440px]`），`user-menu-button.tsx` 新增「视频 API 密钥」快捷入口。
  - `web/src/services/api/auth.ts` 补齐 `/api/token/` 全套 CRUD（列表 `?p=0&size=100`、新建、编辑、状态切换 `?status_only=true`、删除、明文复制 `POST /api/token/{id}/key`）。
  - `web/src/pages/profile/components/video-api-panel.tsx` 采用暗色 Studio Hero 接入概览、API Key 管理（新建默认锁定视频模型白名单）、带搜索与筛选胶囊的单行高密度 5 列模型定价表（`splitDisplayName` 将末尾括号备注拆为浅色副标、多档/按秒价逐档展示）、交互式联动 `cURL / Python` 示例与参数速查表。
- **视频模型下拉列表分组、最低档报价与默认清晰度（2026-12-08 重构）**：`web/src/lib/model-picker-groups.ts` + `web/src/components/model-picker.tsx` 在视频模式（`sortVideoItems: true`）固定按 **超快特惠官渠 · 4分钟出片（置顶，2.5 优先于 2.0，组内价格升序） → Seedance 2.5 · 按次 → Seedance 2.5 · 按秒 → Seedance 2.0 · 按次 → Seedance 2.0 · 按秒 → 其他模型 · 按次 → 其他模型 · 按秒** 分组；下拉报价 `optionResolution` 对视频始终取各模型**最低清晰度档**（`480 < 720 < 1080 < 2k < 4k`），`videoModelDefaultResolution`（`web/src/config/video-models.ts`）与初始 `vquality` 默认值（`use-config-store.ts`、分镜导入/分组一键生成弹窗、`video-settings-panel.tsx`）统一按各模型最低支持档落档（不再强制默认 720P）；图片/对话下拉框沿用原逻辑。
- **画布提示词 `@图片/视频` 同时展示原文字与缩略图、删除素材保留原文字（2026-12-09）**：
  - `web/src/lib/canvas/canvas-prompt-auto-mention.ts`（`applyAutoMentionReplacements`）与 `canvas-prompt-chip-input.tsx` / `canvas-config-composer.tsx`（手打 `@` 选素材 `insertReference`）均改为保留原文字并在其旁附带引用标签（如 `@乔宁护士C01` → `乔宁护士C01 图片1` / `乔宁护士C01 @[node:id]`），前文已紧挨同名文字时自动去重；
  - Chip 渲染（`createReferenceChip`）统一升级为带缩略图 + 文本的胶囊：图片显示缩略图 + 标签（支持悬停大图与点击灯箱），视频显示 `<video muted playsInline preload="metadata">` 缩略图/视频图标 + 标签（支持悬停播放预览）；前文已有对应素材名时显示编号（如 `图片1` / `参考视频 1`）不重复展示名字，旧提示词中孤立编号芯片则直接展示素材名 + 缩略图；
  - `web/src/lib/canvas/canvas-resource-references.ts` 的 `remapPromptReferences` 与新增 `reconcileConfigComposerReferences`（已接入 `reconcileNodePromptsOnReferenceChange`）在节点被删除或断开连线时，仅移除失效的引用标签/令牌而完整保留前文原文字；对于旧提示词中无前文文字的孤立标签，自动回退还原为去扩展名的素材名称（泛化占位标题如「图片/空图片节点」则干净清理）。
- **画布组节点批量改名（2026-12-09）**：组节点悬浮工具栏（`canvas-node-hover-toolbar.tsx`「批量改名」）与右键菜单（`canvas-context-menu.tsx`「批量编辑组内节点名称」）新增入口，弹窗 `web/src/components/canvas/canvas-group-batch-rename-modal.tsx` + 排序与编号纯函数 `web/src/lib/canvas/canvas-group-batch-rename.ts`：默认按视觉网格「从左到右·从上到下」排布生成 `分镜1` / `分镜2` / `分镜3`…，支持常用前缀一键切换（分镜/镜头/剧情/角色/场景/图/纯数字）、起始号、补零位数（`1,2,3` / `01,02` / `001`）、后缀、排序方向、混合节点按类型筛选、勾选跳过及单行微调，确认后单次原子写入 `nodes`（支持单步 Ctrl+Z 撤销与自动云同步）。
- **「我的资产」页刷新 404 修复（2026-12-09）**：Nginx `/etc/nginx/sites-available/frontend` 已添加 `location = /assets` 与 `location = /assets/` 精确路由到 `/index.html`（静态资源仍走 `/assets/` 下具体文件路径），勿删。
- **画布组节点一键批量生成扩展至图片节点（2026-12-10）**：`web/src/components/canvas/canvas-group-batch-generate-modal.tsx`、`canvas-node-hover-toolbar.tsx`、`canvas-context-menu.tsx` 与 `web/src/pages/canvas/project.tsx` 同步支持组内**图片节点与视频节点**批量生成（混合组可切换类型或分别批量触发、3 并发队列、进度胶囊、取消剩余与余额不足自动熔断）。
- **当前线上前端版本**：`releases/web/20261210-1030`。
- **服务器 Docker 打包前端要点**：本机 Windows `vite build` 若遇 esbuild 锁，可设 `$env:TEMP` / `$env:TMP` 指向 `web/node_modules/.tmp-build` 直接本地构建，或 `git archive` 传 `newapi:/tmp/` 后在 `node:22-alpine` 容器挂载仓库根目录 `-v /tmp/huayou-web-build:/repo -w /repo/web` 并加 `--registry=https://registry.npmmirror.com`。
