# 架构

[返回项目首页](../README.zh-CN.md) · [开发与测试](testing.md) · [数据来源](data-sources.md)

模块化单体，单进程单 worker。React 通过 `/api` 访问 FastAPI，禁止前端连接数据库。

```text
Source -> Collector -> RawItem -> Normalizer -> Storage -> PostgreSQL
             ^                       |            |
       TaskManager / APScheduler     |        RawRecord versions
                                     v
                              Article processing status
                                     |
                              AI Pipeline / Provider
                                     |
                     persisted attempts / results / related reports
                                     |
                               API -> React
```

- `collectors/` 统一 collect(Source) -> Collection。网络与数据库无耦合。
- `network.py` 来源白名单、TLS、受限重定向、DNS 公网检查、响应大小、重试与代理。
- `normalizer.py` 可空日期、正文清洗、保留语义的 URL 规范化与 SHA-256。
- `storage.py` SQLAlchemy 事务、来源内 identity/URL/content 去重、不可变原始快照。
- `tasks.py` 持久化任务、有界并发、逐条提交、来源失败隔离与重启中断标记。
- `collectors/github_discovery.py` 官方仓库搜索、受限持续跟踪与版本发现；
  `collectors/huggingface.py` 模型发现、按提交缓存的模型卡与数据集主题轮换；HN 包含有界评论采样。
  `collectors/arxiv.py` 在原 RSS 之外提供有界专项查询，复用原规范化和存储。
- `topics.py` 统一主题、查询与采集能力目录；`discovery_state.py` 记录查询组扫描证据；
  `publishers.py` 保存已核验身份和公开依据，`model_info.py` 提取来源声明的模型元数据。
- `api.py` 查询接口；`main.py` 生命周期、Host/Origin 与写请求头校验、生产静态资源。
- `analysis.py` 规则预筛选、模型处理、输入版本保护、状态与重试；`llm.py` 最小兼容请求、
  60 秒总超时、1 MB 响应上限与严格 Pydantic 校验。密钥不会写入数据库。
- `similarity.py` 跨来源候选关联；`semantic.py` 可选 Embedding 存储与 pgvector 余弦查询。
- `queries.py` 参数化检索；`management_api.py` 收藏/已读/来源/统计；
  `settings_api.py` 非敏感本地配置与数据库分类管理。
- `read_models.py` 提供候选、列表与展示指纹的字段投影；不触发 `Article.source` 的默认连接加载，不读取 `Source.cursor`。
- `backend/alembic/` 版本化迁移。生产不调用 metadata.create_all。

来源配置是实际配置而不是新闻种子数据。新闻仅来自采集器，测试夹具只在 tests 中。
来源的发布时间缺失时 API 返回 null，排序可退回采集时间，两者不混淆。

PostgreSQL advisory lock 防止多个 worker 同时调度；重启时将未完成任务标记 interrupted。
原始记录已提交的数据不会随任务取消回滚。默认采集任务总时限 180 秒、HTTP 25 秒。
该初版不是多进程任务队列；部署需坚持 `--workers 1`。
来源 `config.automatic` 控制是否参与调度，不影响手动触发。X / Reddit 已移除当前采集器，
启动时禁用遗留来源，API 不再创建或展示其配置，不再要求凭据。
普通条件请求仅在整轮成功后推进游标；GitHub/HF 搜索的游标是轮换主题位置，允许部分失败后
继续轮换，失败查询下轮循环仍会覆盖，避免一个失败的质量核验阻塞所有其他主题。

## 数据表与边界

个人研究数据独立保存在 `research_views`、`research_collections`、`research_collection_items`、`research_annotations`、`research_tags` 与 `research_reports`。项目统一使用关联的文章 ID。专题关系、个人笔记和个人标签有独立生命周期。专题删除时报告进入全部报告列表。

`research_evidence.py` 批量读取所选资料的类型字段、笔记和 Stars 观测。报告提交在 PostgreSQL 可重复读事务中保存有界输入、原阅读版本和输入 SHA-256。FastAPI 管理任务状态、取消和按次用量。Node 子进程运行 `report-worker/report.mjs` 的 Mastra 步骤，读取资料，校验固定输入，整理证据，按侧重点对照字段，再编排汇编或请求模型生成带引用的结论。工作流通过本机管道与 Python 通信，模型请求复用现有服务适配器。服务重启将中断报告记录为失败，显式重试复用已保存输入。

关注任务复用列表谓词与项目候选池。`research_watches` 保存匹配基线、时区和检查时间，`research_inbox` 按资料、变化类型和版本去重。`research_editions` 固定完整正文，`research_clips` 保存 Unicode 字符位置、个人解释与立场。

工作台通过 `report-drafts` 提交 Mastra 整理任务，`research_report_reviews` 保存候选、选择和乐观锁版本。人工确认后另一次 Mastra 运行只使用被确认的输入。`research_report_revisions` 在生成和编辑事务中追加正文与引用。旧版直接生成接口继续服务既有客户端。引用检查比较所引字段或原段，采纳前核对当前指纹。历史报告自迁移时保存的正文起建立 V1。

`sources` 保存配置、条件请求游标和最近状态；`articles` 保存标准化内容与当前分析；
`raw_records` 按 payload 哈希保存版本；`task_runs` 保存任务；`analysis_attempts`
保存每次模型调用的状态、输入指纹、模型、结果与可用 token usage；`categories` 为可配置分类；
`article_links` 是候选关联；`article_embeddings` 保存模型与维度对应的向量。
新增 `repositories` 保存 GitHub 稳定 ID、元数据、质量证据、观察时间与跟踪状态，
`star_snapshots` 保存按仓库/小时唯一的实际 Stars 观测。`articles.metrics` 保存来源指标，
`technical_*` 字段保存独立规则判断；模型输出不会冒充规则结果或观测数据。
`projects.py` 负责项目快照写入与增长窗口，`technical.py` 负责技术规则，
`recommendations.py` 负责只读排序与事件压缩，`discovery_api.py` 提供项目/推荐/研究偏好 API。

`repository_tracking.py` 与 `repository_tracking` 表单独保存仓库跟踪的尝试时间、成功时间、错误阶段 / 码、HTTP 状态、连续失败及下次尝试时间。
主键为规范化仓库名，固定目录的别名合并，所以尚无原始记录的固定仓库也能进入退避。完成的跟踪结果立即持久化，后续采集取消不会丢失已记录诊断。
普通网络 / HTTP 错误从 10 分钟退避，404 从 6 小时、认证 / 权限错误从 1 小时、响应格式错误从 30 分钟起，倍增上限七天；上游更长的 Retry-After 优先。
共享限流不累计仓库失败，也不把本地冷却当成 HTTP 尝试；`workbench_state.github-cooldowns` 保留按凭据指纹和 search/core/all 区分的重置时间，重启继续执行。
跟踪候选在 SQL 中先排除冷却，再应用上限和约 70% 高频 / 30% 普通巡检配额，不增加请求预算。年轻（90 天内）、近两日明确获星活跃或固定目录仓库进入高频池；其余为普通巡检。
成功后最早间隔分别为 1 / 6 小时，实际轮换可能更久。普通项目读取不再依赖 `tracked` 采样开关，但仍保留技术资格、fork、归档等过滤；失败状态不回写 Stars 观测时间或快照。
推荐候选先应用技术资格、主题和有效来源时间，再按启用栏目的显示份额分配总计 1,000 条预算；
讨论的 12 小时新帖另有子预算，论文先限制 14 天，其余栏目先限制 30 天及未来时间容差。
每栏多查一条判断截断，`coverage.sections` 返回预算、实际读取数和截断；候选跨栏复用，不保证全库覆盖。
项目主题与文字查询先于单独的 1,000 条上限；增长判定仍来自实际快照 / 官方逐日记录。
候选只读取计分、主题、URL / 模型 ID、版本指纹字段，正文长度由 SQL 计算。静态分数与去重信息预计算，
动态主题计数仍在每轮选择后更新，不能将公平性循环替换为一次排序。
`GET /api/articles?view=list` 与 `GET /api/recommendations?view=list` 返回卡片字段及展示指标；
默认 `view=full` 保留旧结构。最终选中的卡片才读取展示字段，资讯列表先分页 ID 后投影 JSON，
完整正文、证据摘录和详细指标由 `/api/articles/{id}` 返回。

`article_reading.py` 用 `content_hash`、`analysis_hash` 与统一到 UTC 的 `analyzed_at` 生成 `reading_revision`。
详情指纹来自同一篇已读取的 Article；`GET /api/articles/{id}/state` 只投影指纹、标志位与处理状态，重试资格复用同一策略条件，未返回完整正文、指标 JSON 或来源游标。
正文变化及发布新分析改变指纹；Stars、收藏、已读和仅处理状态变化不改变指纹。关联内容与来源元数据在读者显式刷新或重新打开时读取，本批不追踪它们独立发生的变化。
前端详情按文章建立阅读快照，取消切换前的请求；处理中五秒、空闲三十秒轮询轻量状态，隐藏页面显式暂停，恢复可见时刷新，关闭详情取消请求并销毁轮询。新版本提示有固定空间，内容和展开状态保持到显式刷新。

### 桌面交互边界

`useArticlePatch` 在写入前取消有缓存的相关旧请求，保存确认态快照；待确认变更仅在 `useFlaggedQuery` 的展示层叠加。失败撤回自己的覆盖层，不把其他操作的成功写入回滚。服务端返回值校准请求涉及的标志位，正文快照不被状态轮询替换。列表 / 推荐保留上次数据，统计和来源轮询分别由壳层 / 来源页持有，避免同一缓存出现多个轮询计时器。

`WorkspaceOverlays` 用一个受控 Radix Dialog 管理命令面板和阅读器，`ArticleDetail` 页面适配器保留原页面的选中状态及回调。每次用户操作更新当前意图；任务提交的迟到回执不关闭后续打开的文章。触发元素显式记录，关闭时归还焦点，缺失时回到工作区。已关闭但仍在退出动画中的内容为 inert；动态减少动效会结束该退出边界，避免 Presence 留下遮罩或滚动锁。

`CommandPanel` 使用 query key、防抖和传到 fetch 的 AbortSignal 处理有界搜索；取消属于用户意图变化，不展示为请求错误。任务命令由持久宿主提交，组件切换不会丢失结果；最近 100 条任务记录中连续三次找不到已提交任务时，提示状态无法确认，不能推断成功。最近阅读最多八条，仅本地保存 ID / 标题，不保存正文。

`contentMotion` 只管理组件内的有限效果，不参与页面路由。筛选 / 栏目事件登记目标 URL 参数，`useResultMotion` 等到该目标的数据可用且不是占位数据后消耗一次意图；快速操作覆盖旧意图，失败、隐藏、减少动效和卸载会取消。背景刷新不登记意图。列表先批量读取几何，再对视口内最多六条播放 transform / opacity 进入，不延迟 HTTP，不修改排序。
`FeedbackButton` 等待已有 mutation 或剪贴板 Promise 成功后播放图标反馈，错误仍由原操作展示；待确认期间防止重复提交，卸载后迟到响应不能启动运动。`ReaderContent` 保持抽屉容器，文章组件按 ID 重建快照和请求；关联切换待新快照就绪后进入，显式刷新只强调实际变化的标题与摘要。关闭 / 切换使在途显式刷新的回写失效。局部效果可以在 `contentMotion` / `FeedbackButton` 中独立停用，保留数据操作和阅读行为。

路由保留 HashRouter 与原七个页面。`useRouteEffects` 是唯一页面动画入口，只在 pathname 变化时对 `.page-content` 使用 WAAPI 进入转场，POP 使用中性方向。离场直接提交新路由，不保留旧页面或等待网络；不启用 View Transition，不拆分 / 懒加载页面。按 history key 保存最多 50 个滚动位置，等待内容具备恢复条件，并让用户的新滚动意图优先。动画、观察器、事件监听在依赖变化和卸载时清理；不支持 WAAPI 或开启减少动态效果时即时导航。

回退边界按数据与视图区分：缓存 / 阅读快照在 `articleFlags`、`hooks`、`ArticleDetail`；壳层在 `Workspace`；浮层交接在 `WorkspaceOverlays` / `CommandPanel`；页面效果在 `routeEffects`；局部指示器在 `interaction`。关闭运动能力仍保留缓存、焦点和滚动逻辑。`motion.css` 也包含抽屉和面板布局，不能整文件删除作为禁用动画的方式；需要降低运动时使用减少动态效果分支，布局继续生效。
`PATCH /api/articles/{id}?view=flags` 投影读取标志位，仅在值变化时更新指定字段并返回 `id/is_read/is_favorite`；默认完整响应兼容。
`articleFlags.ts` 将未确认操作作为显示覆盖层，跨入口串行写入，成功仅更新相关标志位缓存，失败移除覆盖层，不恢复整份过时内容。
成功后取消可能覆盖新标志位的在途列表请求；只有受影响的 `favorite/read` 筛选和统计重新请求，其余已有推荐、列表和项目缓存保持顺序。尚未取得数据而被取消的首次查询单独重新发起。
`useAction` 按操作资源指定失效查询，摘要重试只刷新状态与队列，不自动替换阅读正文。

`momentum.py` 负责短期速度、相对规模、加速与真实仓库年龄；默认增长榜排除没有异动证据的老项目。
官方逐日获星保存为 `repositories.star_history`，原始响应保存到原始版本；不写入历史累计快照。
迁移 `8ac491d20e63` 只增加可空 JSON 字段。项目 API 默认 `pool=rising`，另提供 new / all。
迁移 `4f6a329b8102` 是增量新增；`scripts/backfill_technical.py` 重算规则、旧 HN 指标及模型元数据，
默认事务回滚仅预览，明确 `--apply` 才提交；有界分页、重复运行幂等，不访问网络或调用 LLM。

`articles.title_zh` 保存模型生成的中文标题，`title` 与 `body` 始终保存来源原文。
分析提示词版本 `analysis-6-technical-expansion` 要求中文标题、摘要和证据说明，覆盖模型、工具链与科学应用，区分规格宣称、示例与实测；缺少中文标题的
响应不能被标记为成功。前端优先显示中文内容，原文可展开，查询包含两种标题。
迁移 `e62bc8c7a103` 只增加可空字段并重建全文索引，不批量覆盖原文或生成假翻译。
默认技术预筛选模式按资讯页的时间排序优先处理较新的内容；未配置向量模型时不会发送向量请求。

`chinese_summaries.py` 在已有 `workbench_state` 保存显式全量摘要开关，默认关闭，提供只读覆盖统计。
开启后 `AnalysisPipeline` 选择所有缺少中文标题 / 摘要、已到期且未超过重试次数的记录，包含补采及筛除内容；
收藏与实际展示优先，每批预留旧记录名额。给已筛除 / 已分析内容补摘要时保持原状态和分类判断，技术规则仍独立保存。
相同完整请求指纹的有效成功结果可复用，出处记入 `metrics.chinese_summary_reuse`，不新增模型调用行或 token usage。
`/api/chinese-summaries` 读取进度 / 显式保存范围，`/api/chinese-summaries/retry` 每次有界重排队失败记录；
重排队任务种类为 `summary_retry`，更新数表示恢复处理资格的记录数，不保证进入下一批，也不表示中文摘要已经生成。
调度、覆盖统计和重试共用资格条件；默认排除 `filtered/analyzed`、当前版本补采暂缓、正在处理、已有完整摘要的记录，重试同时遵守到期时间。
`analysis_attempts` 是当前版本累计处理轮次，`analysis_retry_limit` 初始为 3，显式重排队只增加一轮，不清空历史计数。非重试类错误提前耗尽额度。
每轮至多发出 `1 + FS_LLM_MAX_RETRIES` 次请求，每次分别记录审计；原子设置 `analysis_in_progress` 领取任务，成功、失败或重启中断时释放。
先提取合法的实际 usage，再做结构 / 中文 / 分类校验；失败审计保存 `error_code`、`http_status`、`retryable` 和仅含字段路径 / 验证器码的 `validation_errors`，不保存校验失败原始响应。
缺失 usage 为 null，合法零保留；旧失败没有 usage 或诊断的记录保持未知。新增这些字段及仓库退避表使用迁移 `a7c92e10b641`，不修改或删除旧原文、快照与审计。

同源平台 ID / URL / 足够长的正文哈希用于精确去重。HF 模型/数据集按资源 ID/URL 去重，
不因不同资源简介相同而合并；明确不同的模型 ID 不建立文本相似关联，也不在首页合并。
不同来源不共享文章行。
HN 使用讨论 URL 作为身份 URL，原文链接独立保留；同一外链的两场讨论不会互相覆盖，
同源或跨源均可建立候选关联。首页以精确原文 URL、内容或高置信标题关联压缩重复展示。
URL/文本/标题相似仅产生候选关联，不能证明同一事实已被多个独立来源验证。
标题/SimHash 候选窗口为最近 200 条跨源记录，精确 URL/哈希最多 30 条；非全历史聚类。
pgvector 按模型及维度隔离，默认关闭；当前使用精确余弦查询，未引入 ANN 索引。

标准化与原始快照在采集事务中写入，再进行独立 AI 处理。无法建立有效身份的畸形条目
记入任务失败计数；本版不提供畸形输入的单独收件箱。AI 失败不回滚采集事务。
原文修改使分析待处理；旧输出保留在调用审计，进行中的旧版本结果会被标记 stale。

英文/拉丁查询采用 PostgreSQL `simple` 全文向量和 GIN 索引；中文采用参数化字面查询，
没有中文分词扩展，长历史中文查询尚未针对大数据量压测。时间线使用
`coalesce(published_at, source_updated_at, collected_at) DESC, id`，迁移 `f3a87d9c1240` 的表达式索引与之对齐。
该迁移在事务内创建新索引后替换旧索引；大库部署需安排写入锁等待窗口，并先验证备份。
持久化日期有时区，客户端显示本地时间；原始来源日期字段保留在 raw JSON。

## 主题与模型扩展（B1–B8）

本批复用 `sources.config/cursor`、`articles.metrics/technical_topics`、原始记录与关联表，
B1–B7 复用 JSON，B8 当前 schema 为 `7bd38f1a90c2`。30 个主题保留旧八个 ID，
偏好上限取目录长度；`discovery_ready` / `collectors` 标明专项查询能力，不代表已有样本。
`/api/topics`、`/api/publishers` 为前端唯一目录来源；`/api/discovery/coverage` 投影实际扫描游标。

研究偏好存在本地配置，影响推荐；来源 `config.discovery_topics` 独立决定查询范围。
字段缺失表示当前采集器默认范围，空列表非法，PATCH null 恢复默认，其他来源设置保持不变。
每组游标记录最后扫描/成功时间、结果数和错误，旧版整源成功不伪造各组已扫描状态。
缩小采集范围时保留所有仍在目录内的历史扫描组，恢复范围不会擦掉旧证据。
HF 轮换有界，每轮默认 6×5 查询名额、最多 30 个去重候选、6 份 README。同轮重复请求复用，
每 12 个名额分为全站 1、主题 5、常规组织 2、重点账号 4；重点账号先轮换新建/更新，其余保留热门排序补充。
当前 GLM / Meta 三个重点账号在两轮默认预算内覆盖；没有适用重点账号时名额回到主题。
任务按主题先轮换再轮换其子查询；组织只查 author 并按声明的组织方向及用户范围过滤。
模型卡预算优先服务重点账号、常规组织与任务候选，避免全站热门列表一直占用正文预算。TaskManager 注入至多 2000 条
近期模型卡缓存元数据，采集器仍不依赖数据库；正文解析上限为 30,000 字符，截断单独标记。

`metrics.model` 包含稳定 Hub ID、发布者/核验依据、任务、声明版本/许可证、开放方式、
实际链接、Hub 创建/更新时间、官方发布日期、提交 SHA 和模型卡读取状态。
Hub 记录 `published_at=null`；列表按发布时间、来源更新或首次收录排序，逐条标记实际时间含义。
模型推荐时效使用 Hub 更新时间，缺失时使用创建时间；仍无有效来源日期时不进入近期推荐。
优先使用规范化的 `source_updated_at`，历史记录回退解析 JSON 日期；无时区值按 UTC 解释，不接受相对时间作为来源日期。
指标观测时间不为旧模型刷新热度。
下载数/喜欢数只展示，不参与跨来源模型评分，不设 Stars 门槛。

相同 SHA 的模型卡复用正文；只拿到元数据时使用 `preserve_existing_content` 保留历史正文和分析。
新正文成功获取且内容确实改变才使旧分析失效。原始 API 与已读取模型卡保存在版本记录，
旧分析仍在调用审计；调整技术标签或提示词版本本身不重跑历史模型结果。
官方 RSS 只有明确模型与发布动作的标题进入模型流，更新日期缺失发布依据时不标为发布日期。

明确 Hub 链接可建立 `model_reference` 候选关联，模型 ID 在首页压缩重复展示；
公告、论文、模型仍是独立记录，关联不等于独立证据或精确版本一致。
前端复用资讯库与详情，添加模型/主题/发布者过滤、模型元数据和首页「模型发布与更新」。
来源页可保存/恢复采集范围、读取扫描证据；所有界面都读取后端 API，不提供演示模型数据。

B3 的 `metrics.model.task_label/modalities` 基于明确 Hub 任务，记录输入/输出和依据，不是本地运行结果。
没有任务标签的已核验 Wan 等模型系列可被归类，但不填充推断的输入输出能力。

## 内容证据与推荐观察

`content_info.py` 在既有 `metrics` 中保存资源类型、作者开发方式声明、宿主/依赖/授权原文、
科研主张/实验/基准/复现线索及明确引用。GitHub 每轮最多两份 README，不获取或执行第三方代码。
正文按 push 时间和 blob SHA 缓存，暂时无法读取时保留原文与分析；README 证据 URL 指向原始 blob。
一般数学、生物或材料内容须有 AI 方法上下文；科学论文元数据不会自动变成独立复现证明。

`identity_refs/reference_refs` 使用明确模型/论文/仓库/数据集 URL；只有直接引用对方身份才能建立
`paper_reference/resource_reference`，两个作品共同依赖某库不能因此合并。既有模型引用规则继续保留。
模型/论文链接可在首页压缩相关重复展示，详情保留独立记录；这是有界证据关联，不是全历史语义事件聚类。

`recommendation_state.py` 保存栏目条数、主题权重、重复观察小时数。推荐 GET 保持只读，前端通过
IntersectionObserver 对至少一半进入视口的卡片提交展示指纹。指纹包含内容哈希与实际模型/README 版本，
不包含 Stars、下载数、采样时间或中文翻译。近期未变内容排在未展示或已更新候选之后，不隐藏有效增长榜。
多主题按已配置方向权重分配；无候选时保留空态，不用其他主题凑齐。条数设为 0 隐藏对应栏目。

迁移新增 `workbench_state`、`recommendation_views`、`runtime_samples` 三表，以及任务来源/创建时间索引。
`observability.py` 每五分钟保存真实运行采样。24 小时覆盖必须具有真实跨度且最大间隔不超过十分钟，
采集失败和模型用量另列；覆盖一个时间窗口不等于零故障或全部查询成功。7 天增长继续按实际快照逐项目检查。
观察数据可跨重启保留；休眠/停止造成的缺口不补造采样。
`specifications` 从最多 30,000 字符正文中提取六类有界原文，保存 text/source_url/revision，
不解析成最大时长、最低显存等数值承诺。排除 YAML 与代码块；前端按原文、URL、提交合并重复展示。
缓存/暂时读取失败时保留历史规格及其原提交；历史重算可以重新提取这些字段，不重跑模型分析。
通用图片编辑、娱乐作品和素材合集不因提到创作词汇自动成为技术模型资讯；真实创作模型无需 LLM 关键词。

## 厂商资讯与引用排序

厂商扩展复用 `publishers.py`、HF 采集器与既有 JSON 元数据；定向团队任务只选择已经核验的组织，
沿用来源并发锁、单轮预算、原始入库和错误处理，不改写全局轮换位置。27 个登记可对应多个 Hub 账号。
官方页面适配器固定入口与路径，先通过 Protego 检查 robots，再在每轮四篇预算内解析 HTML / JSON-LD；
真实发布日期与目录更新分开。失败按现有任务管道记录，旧正文和独立来源不删除。

`citations.py` 负责 OpenAlex 精确 ID 查询与一天缓存，`metrics.citations` 保存计数、来源、观测时间和失败状态。
论文引用排序限定 arXiv，Hub/HN 热度排序各限定自身来源，缺失指标排在已知指标之后。
引用或热度刷新不参与 `revision_hash`，不会单独触发 AI 重分析或使旧文章重新作为内容更新推荐。
资讯筛选保持 URL 参数和后端分页，前端仅把厂商、主题与分类选择呈现为统一的多列面板。
迁移 `b7c4e291d603` 增加可空的 `articles.source_updated_at`，仅从既有 Hub 时间证据回填，
解析失败保持未知，不覆盖 `published_at`。采集时标准化为 UTC；时间筛选与排序共用
`published_at → source_updated_at → collected_at`，最近收录单独按 `collected_at`。

## 有界补采与常用项目

迁移 `d6b2a7019f44` 仅新增可空 `task_runs.details`，旧任务保持未知审计数据。
`backfill.py` 校验有限 UTC 日期、已接入主题与分页，每页先产出结果，任务层复用原始入库并逐条提交；
不推进日常来源游标，也不把已执行分页作为完整窗口。`network.py` 在共享客户端中串行限制 arXiv API，重试同样至少相隔三秒。
`metrics.analysis_deferred_hash` 将新增 / 更新的补采版本排除于默认处理；单条重试也不清除此指纹。显式全量摘要策略允许处理并保留指纹，真正新正文与原指纹不同则恢复原队列规则。

`github_catalog.py` 保存固定仓库、别名与逐账号官网身份依据；成熟 / 组织查询共享总查询预算，固定轮换共享跟踪预算。
Repo / Releases ETag 缓存在来源游标内，固定项优先，64 条 / 约 2 MB 上限；304 使用旧表示，不生成假版本或旧 Stars 时间点。
`discovery_budget.py` 校验至少一组增长查询，独立保存 `workbench_state`，启动和后续任务读取同一预算，不按 Token 自动升级。
常用项目标记保存在既有指标 JSON，独立累计排序；仅常用通道候选不进入增长榜。官网身份不改变模型判断或技术质量分。

`coverage_audit.py` 按来源聚合七天任务、UTC 活动缺口和查询证据，补采记录独立展示，不把缺口“修复”为完整覆盖；明细超限显式截断。
接口在现有 `/api` 下增量提供，七个导航及旧 API 保留，桌面操作与边界见 [补采指南](discovery-coverage.md)。

## 历史迁移兼容性

采集流量统计已于 2026-10-24 移除。已发布迁移 `a291c7e84f60` 保留，
以兼容已有数据库版本；其可空 `task_runs.network_usage` 列不再由应用读写或通过 API 返回。
无需删除数据库或重置迁移。任务状态、错误与运行观察仍正常记录。
