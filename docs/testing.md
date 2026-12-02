# 开发与测试

[返回项目首页](../README.zh-CN.md) · [架构说明](architecture.md) · [历史验收记录](validation-history.md)

普通用户只需按 [安装指南](installation.md) 启动应用，不需要执行这里的验证脚本。本文面向修改代码、排查问题或验证新来源的开发者。

## 开发环境

先完成依赖安装、数据库启动和迁移。代码结构：

```text
backend/frontiersignal/   采集器、分析、存储、推荐、调度与 API
backend/alembic/          数据库迁移
frontend/src/            React 工作台
frontend/e2e/            桌面浏览器测试
tests/                   Python 测试与夹具
scripts/                 安装、运维及真实服务验证工具
docs/                    使用、架构与验收文档
```

开发前阅读 [AGENTS.md](../AGENTS.md) 和 [项目计划](../PROJECT_PLAN.md)。Python 依赖使用 `uv.lock`，前端使用 `package-lock.json`；不要在 Windows 与 WSL 之间共享虚拟环境或 Node 依赖目录。

为了避免热更新期间自动采集或产生 LLM 用量，可以在开发环境将 `FS_SCHEDULER_ENABLED=false`，调试结束后恢复。手动任务仍会执行，数据库也仍是真实数据库。

终端一，启动后端：

```text
uv run uvicorn frontiersignal.main:app --host 127.0.0.1 --port 8000 --reload
```

终端二，启动前端：

```text
npm --prefix frontend run dev
```

访问 `http://localhost:5173`。Vite 将 `/api` 转发到 8000。生产使用前执行 `npm --prefix frontend run build`，再按日常方式启动后端，访问 8000。

不要同时运行后台启动器和前台开发后端；调度要求单 worker。调整端口时还需要同步 Vite 代理与允许的 Origin。

## 按变更选择检查

`tests/test_home_catalog.py` 验证跨越 1,000 个仓库的全局排序、重叠栏目、末页、首次入库和创建时间、完整 UTC 日与净增长观测。首页端到端用例在 `frontend` 下运行 `FS_CATALOG_E2E=1 FS_E2E_BASE_URL=http://127.0.0.1:8032 npx playwright test e2e/home-catalog.spec.ts`。目标应是有多页数据的隔离测试副本，阅读及收藏用例会还原操作过的标志位。

连续阅读的浏览器用例使用受控数据。在 `frontend` 目录运行 `FS_E2E_BASE_URL=http://127.0.0.1:5173 npx playwright test e2e/forum-reading.spec.ts`，可验证分类与搜索在刷新后恢复、追加失败后的重试、跨页去重、未读列表中的上下篇以及返回后的焦点和滚动位置。

专题报告测试使用本机 Node 和 Mastra。在项目根目录运行 `npm --prefix report-worker ci --ignore-scripts`，然后运行 `uv run pytest -q tests/test_research_workspace.py`。测试执行真实工作流，AI 分支通过进程内的 HTTP 测试传输返回受控响应。设置 `FS_TEST_DATABASE_URL` 可切换到隔离 PostgreSQL 测试库。

`frontend/e2e/research-workspace.spec.ts` 会通过真实 API 写入选中资料、专题和报告。将 `FS_E2E_BASE_URL` 指向有论文和项目的测试库副本，关闭其调度和模型配置，设置 `FS_RESEARCH_E2E=1`，然后在 `frontend` 执行 `npx playwright test e2e/research-workspace.spec.ts`。其余桌面夹具无需开启此选项。

`tests/test_research_followup.py` 覆盖关注基线与去重、观测时间、长文定位、反证审阅、模型输入边界和历史修订。`e2e/research-followup.spec.ts` 使用两篇受控论文验证从收件箱到修订导出的完整流程。在相同桌面测试环境下，额外设置 `FS_E2E_FIXTURE_DATABASE_URL` 指向该测试服务使用的 `fs_test_` 数据库，执行 `npx playwright test e2e/research-followup.spec.ts`。可用 `FS_E2E_PYTHON` 指定安装项目依赖的 Python。

| 修改内容                 | 必要检查                                                |
| ------------------------ | ------------------------------------------------------- |
| 文档                     | 链接与路径、命令对应的脚本和参数、默认值、Markdown 格式 |
| 标准化、去重、窗口或推荐 | 相关 pytest 用例、Ruff；数据库行为另做集成检查          |
| 前端逻辑或视觉           | Vitest、TypeScript / Vite 构建；受影响的桌面页面或 E2E  |
| 数据模型或迁移           | PostgreSQL 隔离集成、迁移检查和必要的备份恢复演练       |
| 采集器或模型兼容性       | 可控 HTTP 夹具；另选有界真实服务验证，分别报告结果      |

外部接口不稳定不应导致离线测试依赖真实网络。不要用夹具结果证明实际来源可用，也不要将短测当作 24 小时或 7 天观察。

## 离线检查

依赖已安装后，以下检查不需要真实来源或付费模型：

```text
uv run pytest -q
uv run ruff check backend tests scripts
npm --prefix frontend test
npm --prefix frontend run build
```

可以按受影响文件缩小 pytest 范围。测试覆盖标准化、URL、精确去重、数据库交互、模型失败重试、任务状态、推荐窗口与核心前端交互。

`tests/test_read_performance.py` 验证超过千条时的主题 / 有效时间 / 栏目候选范围、讨论新帖预算、
动态主题公平性、去重与展示状态、SQL 正文长度评分、轻量 API 与完整详情兼容，以及不返回完整正文 / 指标 / 来源游标。
`scripts/integration_db.py` 在新建随机 PostgreSQL 库验证迁移、pgvector、时间线索引升级 / 回退、旧审计保留，以及读取与失败闭环测试，结束后只移除该临时库。
安装与服务端兼容的 `pg_dump` / `pg_restore` 后，可执行 `uv run python scripts/integration_db.py --verify-backup`，额外验证新诊断、重试额度和仓库退避的备份恢复；恢复目标为本次新建随机库，随后只清理这次测试库。
每个 PostgreSQL 测试使用独立随机 schema；`FS_TEST_DATABASE_URL` 仅接受 `fs_test_` 前缀的测试数据库。
桌面 `list-responses.spec.ts` 使用真正省略正文和详细元数据的夹具，验证列表请求 `view=list`、打开详情另取正文。

`tests/test_article_reading.py` 检查轻量状态的 SQL 投影、响应体积、正文 / 摘要指纹、UTC+14 会话时区、重试资格、精简修改与旧 API 兼容，以及相同标志位不重复写库；该组同时由隔离 PostgreSQL 集成执行。
`ArticleReading.test.tsx` 验证内容固定、显式更新、读取失败、切换时取消旧请求和跨入口写入回退。
桌面 `article-reading.spec.ts` 在 1024 / 1280 / 1440 / 1920px 验证滚动不变、空闲时三十秒只请求状态、收藏失败回退、推荐不重算、关闭停止检查，以及收藏 / 未读空末页补齐。

### 桌面交互与动效回归

`ContentMotion.test.tsx` 验证明确目标、慢数据、快速覆盖、失败后后台恢复不重播、最多六条、动态减少动效与卸载取消，以及确认后图标反馈。`feedback.spec.ts` 使用同一受控 API 夹具验证四档桌面、推荐 / 项目 / 资讯筛选、分页、内部阅读过渡、标题焦点、剪贴板失败及后台版本变化。执行命令为 `FS_E2E_BASE_URL=http://127.0.0.1:5177 npx playwright test e2e/feedback.spec.ts`；应指向自己的静态预览，全部 API 必须由夹具拦截。

操作反馈批次的构建分别存入 `.runtime/feedback-before` / `.runtime/feedback-after`，比较时增加 `FS_E2E_ARTIFACT_PREFIX=feedback`，报告写入 `.runtime/feedback-performance.json`，避免覆盖上一轮 `motion-*` 的证据。对应示例：

```bash
FS_E2E_BASE_URL=http://127.0.0.1:5177 FS_E2E_BASELINE_URL=http://127.0.0.1:5178 FS_E2E_ARTIFACT_PREFIX=feedback npx playwright test e2e/interaction-performance.spec.ts
```

PowerShell 使用 `$env:FS_E2E_ARTIFACT_PREFIX = 'feedback'` 和相应的两项地址变量，再运行同一测试。所有新增 JS/CSS 分块仍递归统计；减少动效不是功能开关，开启后仍要检查请求、结果、焦点与遮罩清理。

`Interaction.test.tsx`、`ArticleReading.test.tsx` 检查快捷键保护、可选本地存储、动态减少动效 / 可见性订阅清理、旧请求取消、快照回退、复制成功依据以及通知悬停 / 焦点暂停。
`interaction.spec.ts` 与 `interaction-fixtures.ts` 拦截全部 `/api/**`，验证四档桌面侧栏、换行标签、阅读器 / 命令面板交接、历史返回、慢搜索、中文输入法、真实错误、显式任务提交及动态减少动效。页面 API 不会落到真实后端，不应将这些夹具证明为线上可用性。

在 `frontend` 目录，先构建并启动只绑定回环地址的前端预览，再指定该预览地址执行：

```bash
FS_E2E_BASE_URL=http://127.0.0.1:5175 npx playwright test e2e/interaction.spec.ts e2e/article-reading.spec.ts e2e/sections.spec.ts e2e/chinese-summaries.spec.ts e2e/failure-recovery.spec.ts e2e/list-responses.spec.ts
```

Windows PowerShell 先用 `$env:FS_E2E_BASE_URL = 'http://127.0.0.1:5175'` 设置环境，再执行同一 `npx playwright test` 命令。本轮不运行需要真实业务实例的 `workbench.spec.ts` / `discovery.spec.ts`，不手动触发真实采集和模型分析。

可选的 `interaction-performance.spec.ts` 需要同机两个静态构建预览：变更前产物存于 `.runtime/motion-before`，变更后存于 `.runtime/motion-after`。每次重建自己的目标目录使用 `--emptyOutDir`，避免残留旧 chunk 混入统计。它使用同样 20 行紧凑列表夹具，分别测新浏览器上下文冷加载、同上下文查询缓存返回；API 路由拦截会禁用浏览器 HTTP 缓存，不能称为 HTTP 热缓存测量。

```bash
FS_E2E_BASE_URL=http://127.0.0.1:5175 FS_E2E_BASELINE_URL=http://127.0.0.1:5176 npx playwright test e2e/interaction-performance.spec.ts
```

未提供 `FS_E2E_BASELINE_URL` 时此项明确跳过。报告 `.runtime/motion-performance.json` 记录 Node / Chromium / OS / CPU、每档三次样本、超过 50ms 的长任务、侧栏十次即时切换的布局累计指标，以及递归统计所有发出的 JS/CSS chunk 的 gzip 字节。体积目标为新增小于 8KB；不能只比较入口 JS。测量包含自动化和布局读取开销，不对任意设备承诺零长任务。

启动关闭调度和模型的独立快照预览后，可比较同五篇资讯的完整详情、状态检查、默认修改与精简修改响应：

```text
uv run python scripts/benchmark_reading.py --base-url http://127.0.0.1:8013 --output .runtime/reading-api-comparison.json
```

每个接口默认重复五次，记录中位耗时和未压缩字节；修改请求重复提交原有收藏值，比较的是无状态变化的写入口，不代表实际改变标志位的磁盘写入耗时。脚本只接受本机独立预览端口且检查调度 / 模型关闭，不能在原业务实例上运行。

读取性能比较使用同一份 `scripts/backup.py --output <备份路径>` 快照，
以 `--restore <备份路径> --new-database fs_read_<唯一名称>` 恢复到独立数据库，再运行：

```text
uv run python scripts/benchmark_reads.py --database fs_read_<唯一名称> --at <带时区的固定ISO时间> --output <报告路径>
uv run python scripts/benchmark_reads.py --database fs_read_<唯一名称> --at <同一固定时间> --view list --output <另一报告路径>
```

脚本不启动应用生命周期、调度或模型处理；使用进程内 ASGI 请求，记录一次预热后默认三次请求的中位数、未压缩响应字节、返回 ID / 分数 / 展示状态与时间线 `EXPLAIN (ANALYZE, BUFFERS)`。
前后版本必须使用同一快照、研究偏好、固定时间和筛选；索引前后比较只在这个独立库迁移，不改运行库。
报告和快照放在忽略的本地目录。对比完毕后按明确的数据库名清理测试库，保留可恢复备份；不要将夹具或快照读取当作新增实时采集。

`tests/test_network.py` 还覆盖 GitHub 限流冷却、搜索 / 仓库额度隔离、凭据隔离、到期恢复、
`Retry-After` 和无效重置时间；使用可控响应与时钟，不消耗真实 API 额度。

`tests/test_chinese_summaries.py` 覆盖显式全量范围、默认补采暂缓、筛除资格保留、重复请求复用及原文独立保存、
模型 / 内容 / 分类变更与无效缓存不复用、展示优先和历史名额、失败次数限制、覆盖统计和有界重排队。
`ChineseSummaries.test.tsx` 与 `lib/chineseSummary.test.ts` 检查真实进度字段、显式开关 / 重试请求及缺摘要状态文案。

`tests/test_local_briefs.py` 检查原句选择、已有摘要优先、并发改版、失败后重试及数据库读取。已安装语言包并有论文译摘的独立预览可运行 `FS_LOCAL_BRIEFS_E2E=1 FS_E2E_BASE_URL=http://127.0.0.1:8034 npx playwright test e2e/local-briefs.spec.ts`，工作目录为 `frontend`。
`tests/test_failure_recovery.py` 验证资格 / 冷却一致、每次手动仅一轮、并发领取、字段诊断及失败 usage，`tests/test_repository_tracking.py` 验证千条冷却前置过滤、固定仓库首次失败 / 别名、取消后的诊断保留、跨重启共享额度隔离、普通项目可见性及真实快照不变。
`FailureRecovery.test.tsx` 与 `failure-recovery.spec.ts` 检查字段诊断、已报告的零词元、单次重试、冷却按钮和仓库状态；桌面宽度为 1024 / 1440 / 1920px，不调用真实模型或 GitHub。
`chinese-summaries.spec.ts` 使用浏览器夹具验证三个桌面宽度、持久化摘要显示和配置操作，不调用真实模型或写入实际策略。

`tests/test_bounded_discovery.py` 覆盖 UTC 日期、有限分页与失败页续采、逐页原始保留、去重、补采 `partial`、
自动分析排除、共享 arXiv 三秒门、固定仓库 ETag / 缓存边界、独立常用排序、显式预算与覆盖空态。
`BoundedDiscovery.test.tsx` 检查预览与提交范围一致、修改范围后重新预览、预算草稿不自动保存，以及无覆盖不能被补采状态掩盖。
桌面验证须检查常用项目累计依据、增长榜隔离、来源覆盖和预算；不点击真实补采 / 采集按钮来测试普通页面布局。

真实补采须先预览并显式 `--apply`，根据 [补采指南](discovery-coverage.md) 限定来源、日期和页数；失败、部分成功及窗口外返回项如实记录。
不要用离线夹具代替真实窗口，补采也不能倒填停机期间的 Stars。

## GitHub Actions

配置文件为 [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)，工作流名称为 `CI`。

- 推送到 `main`、向 `main` 创建或更新 PR 时自动运行，也支持手动运行。
- `Backend checks`：Python 3.11、uv 0.12.5，按 `uv.lock` 安装依赖，执行 Ruff、pytest，并使用 PostgreSQL 18 / pgvector 服务运行隔离数据库集成。
- `Frontend tests and build`：Node.js 22，执行 `npm ci`、Vitest 和 TypeScript / Vite 生产构建。
- 两个任务并行运行，单个任务最长 15 分钟；同一分支的新运行会取消尚未结束的旧运行。
- 第三方 Actions 固定到完整提交 SHA；仓库权限仅为读取，checkout 不保留认证凭据。

在 GitHub 仓库点击 **Actions → CI**，选择一次运行，再点击对应任务和步骤查看日志。绿色表示通过，红色表示失败。手动运行时，在 CI 页面选择 **Run workflow → 分支 → Run workflow**。

不需要添加 API Key、GitHub Token 或其他 Secrets。运行环境不创建私有 `.env`，后端关闭自动调度，现有单元测试使用临时 SQLite 和 HTTP 夹具；安装依赖和缓存仍需要网络。

这个工作流不启动日常采集服务，不执行付费 LLM、真实外网采集、PostgreSQL 集成或依赖真实资讯的 Playwright 测试，也不自动部署。CI 通过表示上述代码检查通过，不等于来源始终可用或 Windows 原生环境已验收。

## PostgreSQL 集成

```text
uv run python scripts/integration_db.py
```

需要可连接的 PostgreSQL、pgvector 和创建数据库权限。脚本创建随机名称的独立数据库，验证迁移及数据库行为，仅清理自己创建的测试库。它不替代主库备份。

## 浏览器验证

先安装 Chromium，启动 8000 端口的应用并准备已采集数据：

```text
npm --prefix frontend exec -- playwright install chromium
npm --prefix frontend run test:e2e
```

按需运行单个测试文件：

```text
npm --prefix frontend run test:e2e -- discovery.spec.ts
```

测试读取实际 API，部分用例会修改并恢复收藏、已读、偏好、来源或设置。它们不是只读检查，空库可能不满足用例前提。只保留桌面测试，默认视口为 1440 × 1000；失败截图与追踪在被忽略的测试输出目录。

有界补采与常用项目可定向运行：

```text
npm --prefix frontend run test:e2e -- coverage.spec.ts
```

该文件在 1024 / 1440px 读取实际常用项目与审计，检查累计指标、日期、排序、未知扫描和只读预览。
需要已收录的 ComfyUI、llama.cpp、diffusers，以及有尚未扫描查询组的本机数据；不适用于空库 CI。
不点击真实补采或保存预算；表单修改后刷新应恢复已存值，检查没有采集 / 模型 / 配置写入请求及页面脚本错误。

已读态与指标布局修改可以只运行以下桌面回归：

```text
npm --prefix frontend run test:e2e -- discovery.spec.ts visual.spec.ts --grep "project reading state|projects search|desktop [0-9]+|recommendations expose"
```

已读用例检查打开详情、刷新持久化、恢复未读及摘要 / 指标不变淡，并在结束后恢复原记录状态。
项目用例同时验证搜索、排序、收藏和大数值在窄桌面窗口内不拆行；视觉用例检查
1024、1440、1920px 的文字对比度、三列主指标、两列展开指标、数值对齐和页面溢出。
第二批另检查标题 / 操作区对齐、表头 / 数据行 / 悬停的背景区分、图标尺寸与提示、
键盘焦点和减少动态效果；加载、空数据与错误使用浏览器请求夹具。
分类导航验收还需覆盖：技术推荐一次只渲染一个栏目、精选含项目与资讯且按资讯 ID 去重、不超过 12 条，
保留栏目份额 / 栏目内顺序 / 近期未展示优先，不以来源内分数跨栏目重排；仅有项目时不能误报无推荐。
检查 `tab` / `content_type` 刷新、浏览器前进后退、方向键循环、Home / End、焦点和标签 / 内容区关联，
以及 1024px 标签换行而不是横向隐藏。资讯库从 Hub / HN 排序切换内容标签须清理自动来源范围，保留其他筛选；
资讯分类面板默认收起，带发布团队 / 主题 / 分类深链或站内参数变化时恢复相应面板，允许手动收起。
面板收起时不渲染筛选控件，测试须先点击
「发布团队」等分类标签，再选择具体选项。
来源页包含折叠的覆盖表格，验收应选择 `.source-table`，不要把隐藏表格当成主列表。
推荐页正常展示仍会按现有逻辑保存展示记录，不触发手动采集或模型分析。

`sections.spec.ts` 使用浏览器请求夹具验证上述导航和筛选恢复，不把夹具写入数据库；除截获的曝光请求外拒绝写入。
`Discovery.test.tsx` 另检查 50% 可视阈值、同版本曝光去重及失败后切回栏目的重试。
Vitest 同时发现 `.test.ts` 和 `.test.tsx`，纯精选选择测试位于 `src/lib/featured.test.ts`。

分类直达另需检查：首页没有推荐份额数字表单，也不单独请求 / 写入推荐策略；方向入口来自后台主题目录，
点击后发送对应 `topic` 查询、保留当前栏目，并显示该方向标题与结果。目录搜索空态、非首屏方向深链、
刷新、前进 / 后退、Enter 选择、Escape 关闭及焦点恢复均需覆盖；模型资讯与项目入口保留当前方向。
`TopicNavigation.test.tsx` 检查链接、搜索和历史恢复，`RecommendationControls.test.tsx` 只用隔离 HTTP 夹具检查高级表单默认折叠及原策略 API。
`sections.spec.ts` 使用浏览器夹具覆盖三个桌面宽度下的直达与设置页位置，禁止真实配置写入。
`models.spec.ts` 的策略持久化用例已改从「系统设置 → 高级推荐设置」进入，仍属于修改后恢复的真实写入测试，
不必为普通分类导航验收运行它。
可在独立预览端口验证构建产物，保留当前运行版本（以下是 Bash / WSL 示例，两个终端分别执行）：

```bash
# 终端一：从项目根目录构建并预览；预览的 API 仍代理到现有 8000 端口服务
npm --prefix frontend run build -- --outDir ../.runtime/ui-preview-dist
cd frontend
npm exec vite preview -- --host 127.0.0.1 --port 5173 --strictPort --outDir ../.runtime/ui-preview-dist
```

```bash
# 终端二：项目根目录；仅使用夹具的分类导航测试
FS_E2E_BASE_URL=http://127.0.0.1:5173 npm --prefix frontend run test:e2e -- sections.spec.ts
```

`FS_E2E_BASE_URL` 仅改变 Playwright 目标地址；未设置时仍使用 `http://127.0.0.1:8000`。
真实数据视觉用例仍要求已运行后端和本地采集记录；不需要为这些前端检查重跑采集或调用模型。

## 真实服务验证

运行前确认后端已启动、来源可访问，并了解脚本的写入或费用影响。需要避免自动任务干扰时，临时暂停调度并重启，结束后恢复原设置。

| 命令                                        | 行为与前提                                               |
| ------------------------------------------- | -------------------------------------------------------- |
| `uv run python scripts/probe_llm.py`        | 一次真实模型接口探测，消耗服务用量；不创建新闻           |
| `uv run python scripts/smoke_live.py`       | 触发两轮真实采集，保存内容并检查重复与 ID                |
| `uv run python scripts/check_sources.py`    | 触发来源采集并检查任务结果，写入真实资讯                 |
| `uv run python scripts/verify_discovery.py` | 检查项目发现、HN、HF 与论文链路，产生采集记录            |
| `uv run python scripts/verify_expansion.py` | 有界扩展方向验证，临时修改来源范围后恢复；默认不调用 LLM |
| `uv run python scripts/backup.py --verify`  | 生成备份并恢复到随机验证库，核对后清理该验证库           |

`verify_expansion.py --analyze-one` 会额外分析一条真实内容并产生模型用量。长轮次模型扫描还有 `verify_model_sources.py`，不是每次提交都必须执行的检查；其参数可用 `--help` 查看。

GLM / Meta 第一批的有界验证（同样适用于 WSL 与 PowerShell，服务须已启动）：

```text
uv run python scripts/verify_model_sources.py --publishers zai meta --rounds 2
```

只触发两轮 HF 任务，检查三个账号新扫描、真实模型/筛选、旧记录与阅读状态保留、重复计数，
报告保存在忽略的 `.runtime/publishers-batch1-verification.json`。此模式不主动调用 LLM；已开启的自动调度仍按原设置工作。
单元测试 `test_publishers.py` 覆盖身份冒用、模态未知、范围限制与固定预算轮换；`test_network.py` 验证 DNS 安全检查、暂时性错误重试和限流处理。
`test_collection_deadline_records_useful_error` 在采集器开始后主动触发真实超时，验证失败状态、错误原因与结束时间，
不依赖数据库在极短时间内完成操作，也不访问外部服务。

失败、部分成功、样本不足和未扫描需要如实记录。历史脚本中的轮次数只适用于当时目录和预算，不能保证当前所有主题都被覆盖。

## API 调试

第二、三批真实来源验证（服务已启动，命令兼容 WSL 与 PowerShell）：

```text
uv run python scripts/verify_publishers.py
uv run python scripts/refresh_citations.py --limit 10
```

前者按顺序触发 11 个厂商模型采集和 4 个官方资讯任务，报告在 `.runtime/publishers-batch23-verification.json`，不主动调用付费 LLM。
后者最多查询十条已入库论文，只更新引用元数据，保留阅读状态、原文和分析；未收录会明确报告 unavailable。
`test_official_citations.py` 覆盖账号归属、robots 限制、部分失败、页面缓存、日期、精确引用匹配、未知值排序与分页。
桌面 `publishers.spec.ts` 检查 1024/1440px 分类网格和真实引用排序，使用实际本地数据库，不预置业务样本。

应用启动后可访问 `http://localhost:8000/docs` 查看 OpenAPI，`/openapi.json` 为接口契约。

写入接口要求请求头 `X-FrontierSignal: 1`；只允许配置中的本机 Origin。Swagger 页面不会自动添加该自定义头，写操作调试需使用能显式设置请求头的客户端。这里的限制不是远程账户认证，不应据此公开部署。

## 验证记录

历史功能验收、真实服务调用和备份恢复证据见 [历史验收记录](validation-history.md)。2026-10-23 的 B4–B8 记录包含 138 项 pytest、10 项 Vitest、7 项选定桌面 E2E 和 13 张业务表恢复核验；这些是当次结果，并非每次文档修改都重跑的测试。

本次文档整理的检查结果另记于该文档，不刷新或冒用此前业务测试结果。Windows 原生完整部署、可选 Embedding 实际服务以及持续 24 小时 / 7 天观察仍按各自证据验收。
