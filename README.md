# 会话时间线 v0.1.6

DSH 插件：在侧边栏「会话时间线 v0.1.6」入口打开一个独立页面，以紧凑列表按时间浏览全部工作区的会话。

## 安装

- 要求：DeepSeek Harness `>=0.2.2-rc.5 <0.3.0-0`（见下方「兼容性」）
- 从 npm 安装：在 DSH 的插件管理中添加插件，包名 `dsh-session-timeline-akmd`
- 本地构建安装：`npm pack` 出 tgz 后，在插件管理中作为本地包安装
- 源码与问题反馈：<https://github.com/AKMD-416/dsh-session-timeline-akmd>

## 当前能力

- 列表字段：名称 + 所属工作区 + 最近用户发言 + 状态（已归档 / 未归档）+ 操作；工作区列取 `title/path/workspaceId`，过长用省略号截断并支持悬停看全名，不属于任何工作区显示「未分组」；最近用户发言与原生 `Last updated` 同口径：`max(createdAt, lastPromptAt)`，只统计用户自己发出的 prompt/steer
- 时间字段：仅「最近用户发言」可用（「创建日期」待接入）
- 时间规则：年份必选（一次只看一年，不跨年）；年/月/日选项按当前「状态页签 + 工作区 + 搜索」条件下的会话动态生成；默认当前年 + 当月；切换年份时月份重置为全部月份；「清空筛选」回到当前年 + 当月 + 页签「全部」
- 筛选：归档状态页签（全部 / 未归档 / 已归档）、年 / 月 / 日（月、日可空）、工作区、名称搜索；切页签不清空其他条件
- 归档会话不再隐藏，参与列表与时间选项统计，并通过「状态」列显示已归档 / 未归档
- 行尾常驻「归档 / 还原」操作按钮：归档不弹确认；运行中会话归档失败时提示「此为运行中会话」；还原成功后按当前页签刷新列表
- 按月分组折叠（默认展开），月份组标题「12 月 · N 个会话」
- 最近用户发言日期是今天的会话，在日期后显示「◀ 今天」指针标记
- 分页：每页 200 条，「加载更多」每次 +200，总渲染硬上限 1600 条；筛选/搜索/切字段/切页签重置回 200
- 点击会话调用 `uiWorkspace.openSession` 打开会话

## 已知限制

- 创建日期未实现：客户端 `SessionSummary` 没有 `createdAt`，需要后续从会话头或扩展投影获取；三条候选改法与影响评估见下方「创建日期（未实现）」一节（2026-12-29 记录，等 DSH 官方动作前不实现）
- 列表排除 subagent 会话
- 不改动原生工作区 UI 与既有插件

## 创建日期（未实现）：三条候选改法与影响评估（2026-12-29 记录，等 DSH 官方动作前不实现）

现状：客户端 `SessionSummary` 没有 `createdAt`；Host 的 `dsh-api-session-controller` 摘要也没有。`SessionHeader.createdAt` 只在 Host 端（会话头）里，列表摘要的 `updatedAt` 由 `list.ts` 的 `updatedAt()` 算成 `max(header.createdAt, metadata.lastPromptAt)`，客户端拿不到原始创建时间。在官方把该字段加进列表摘要前，仅登记候选方案、不改代码；界面保留「创建日期（待接入）」禁用占位。

三条候选改法：

1. 首选：插件 Host 半边注册投影（`index.js` 目前是空 `apply()`）
   - 做法：在 `index.js` 注册 projection，`init(header)` 里取 `header.createdAt`，`wire.view` 输出；`summary` 默认为 true，进入列表摘要；客户端从 `useSessions` 的 `projectionValues` 读取。
   - 优点：不碰 DSH 安装包；禁用/卸载插件即回滚；失败范围限制在插件内。
   - 坑：旧会话的持久缓存（`%USERPROFILE%\.dsh\storages\session_projcache\sessions\<id>.json` 的 rows）没有这个新 key，而冷列表只调 `cachedSnapshot`、不现算 fold（「listing never seeds a fold」）。所以老会话要等被打开并写出新检查点，或由 Host 端补种（读全部日志，较重）。
   - 影响：受 DSH 投影扩展 API 变动影响，升级需回归。
2. 次选：改 DSH 核心 `dsh-api-session-controller/src/list.ts`
   - 做法：`summaryFor`/`summarizeCold` 返回里加 `createdAt: header.createdAt`，并让客户端 `SessionSummary` 透传。
   - 优点：数据最直接，全量一次到位。
   - 风险：要改安装包 `D:\DSH\resources\app.asar` 并重新打包；DSH 升级即覆盖，不属于插件方案。正路是提上游/等官方加字段。
3. 磁盘侧取数：Host 代码直接读会话文件 `session.v4.jsonl.zstd` 首帧的 `createdAt`，或读投影缓存记录的 `identity.createdAt`
   - 优点：绕过 DSH API。
   - 风险：依赖文件布局/格式版本，格式变了会静默断，不推荐作为首选。

受影响结论：三条都受 DSH 版本影响，只是层不同——方案 1 受扩展 API，方案 2 受核心源码与升级覆盖，方案 3 受文件格式。要实现时优先方案 1，并做失败兜底（API 不可用就隐藏/禁用按钮，不拖垮整个页面）。最稳仍是等官方把 `createdAt` 加进列表摘要。

## 兼容性

- 声明版本：0.1.6（2026-12-31 包名改为 `dsh-session-timeline-akmd`，重打包为 `交付物/dsh-session-timeline-akmd-0.1.6.tgz` 并重装进 desktop profile；2026-12-31 已发布 npm `dsh-session-timeline-akmd@0.1.6`）
- 已验证环境：DSH 0.2.2-rc.5，Windows Desktop（`web` 客户端平台）
- 硬门槛：`engines.dsh = ">=0.2.2-rc.5 <0.3.0-0"`。DSH 安装/启动时用 semver 校验（`includePrerelease`），本插件起点为实际验证过的 0.2.2-rc.5，上限锁在 0.3.0 之前；升到 0.3.x（含 prerelease）会被判不兼容，需回归测试后再放宽范围。
  - 上限写成 `<0.3.0-0` 而不是 `<0.3.0`：在 `includePrerelease` 语义下后者会放行 `0.3.0-rc.x`，前者不会。
  - `dsh.compatibility` 与 `dshReleases` 是给工具/市场展示用的元数据，不参与本地放行；本地门槛只看 `engines.dsh`（本插件没有 `@deepseek-ai/dsh*` peer）。
- 豁免：临时放行用 DSH 的 exact-version 豁免（profile 的 `compatibility.json`，或 `plugin_manager` 的 `set_version_exemption`），升级后不继承，风险自负。
- 升级 DSH 的步骤：先备份 profile → 升级 → 先跑下方冒烟清单 → 若加载被拒，按 DSH 提示回退插件版本或申请豁免。

## 升级后冒烟清单（手动）

- [ ] 插件管理中本插件为启用状态，无加载报错
- [ ] 侧边栏出现「会话时间线 v0.1.6」入口，能打开独立页面
- [ ] 列表正常加载：名称、工作区（过长截断 + 悬停全名、未分组显示「未分组」）、最近用户发言、状态（已归档/未归档）、操作按钮
- [ ] 年/月/日筛选动态生成；切换年份月份重置为全部；「清空筛选」回到当前年 + 当月 + 页签「全部」
- [ ] 归档状态页签（全部/未归档/已归档）、工作区筛选、名称搜索互不干扰；切页签不清空其他条件
- [ ] 按月分组折叠/展开、今天指针「◀ 今天」正常
- [ ] 分页：初始 200 条，「加载更多」+200，上限 1600 条；换筛选/搜索/页签后重置回 200
- [ ] 点击会话能打开对应会话
- [ ] 归档/还原可用；运行中会话归档失败提示「此为运行中会话」；还原后按当前页签刷新
- [ ] 列表不出现 subagent 会话
- [ ] 浏览器控制台无与插件相关的报错

## License

MIT © 2026 AK萌德 (AKMD-416)

