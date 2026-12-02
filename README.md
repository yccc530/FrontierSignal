# FrontierSignal

**English** | [简体中文](README.zh-CN.md)

[![CI](https://github.com/yccc530/FrontierSignal/actions/workflows/ci.yml/badge.svg)](https://github.com/yccc530/FrontierSignal/actions/workflows/ci.yml)

**A local AI intelligence workspace for individual technical researchers.**

Discover open-source projects gaining stars quickly, follow model releases and research papers, and organize technical news through search, bookmarks, and traceable source links.

Save filter views in the news and project libraries. Select records to bookmark them, add them to collections, or compare two to four sources side by side. Under **Favorites (我的收藏)**, organize notes and personal tags, then turn one to eight selected sources into an editable Markdown report with citations to frozen inputs. Local compilation is the default. Model synthesis requires an explicit request. See the [research workflow guide](docs/usage.md#个人研究工作流) (Chinese).

Follow a saved view to receive changes in **技术推荐 → 研究收件箱**. Highlight original passages in the reader, file them in a collection, and review supporting and conflicting evidence before generating a report. Each saved revision has its own citations and Markdown export. You can compare editions and see which conclusions cite material that has since changed.

Recommendations filter topics and source timestamps before allocating bounded candidate budgets to each section. Lists load compact card data; opening an article retrieves its full content. Existing API clients keep the full response by default.

Opened articles keep their title, original text, summary, evidence, and related content stable. A compact status check announces new content; choose **Read new version (读取新版本)** to load it. Bookmark and read-state changes update the relevant caches without recalculating recommendations, with failed writes rolled back and filtered pages refilled.

Search from the home page or choose papers, models, or another category in the left sidebar. The library and favorites load 20 more items as you scroll. Open a title to switch between the overview and original text, then move through the articles already loaded. Escape returns to your place. Ctrl/Cmd+B toggles the sidebar and Ctrl/Cmd+K opens quick find. See the [desktop interaction guide](docs/usage.md#桌面交互) (Chinese).

Confirmed bookmark, read-state, and copy actions provide brief icon feedback. Section changes, filtered results, and related-article navigation use short content transitions. Existing lists stay visible during slow requests; polling does not replay effects, and explicitly loading a new revision emphasizes only changed titles and summaries.

Failed GitHub tracking uses persistent repository backoff; frequent observation and ordinary project polling have separate intervals without removing stored projects. Summary retries follow the active processing policy, preserve call history, and report field diagnostics with any usage actually returned by the provider.

The application interface and AI-generated titles and summaries currently use Simplified Chinese. Original source content and links are preserved. This English README covers setup and the main workflows; the detailed guides linked below are currently in Chinese.

[Screenshots](#screenshots) · [Quick Start](#quick-start) · [AI Summaries](#ai-summaries) · [Maintenance](#maintenance) · [Development](#development-and-project-documents) · [Translations](#translations)

## Screenshots

These 1440 × 1000 screenshots show the running desktop application with local articles and metrics. The home page was captured on November 19, 2026, model news on November 5, and the other pages on October 23.

The home catalog combines local GitHub repositories, papers, models, and technical news in pages of 30, 50, or 100. The GitHub sidebar entry offers activity, lifetime stars, forks, stars acquired on the previous complete UTC day, and net growth from timestamped observations. Newly added projects default to repositories first cataloged in the past seven days. Switch the date filter to browse newly created repositories. Featured recommendations and research preferences are accessible from the upper right.

[![Paged home catalog with GitHub projects, category counts, and sorting](docs/images/catalog-home.png)](docs/images/catalog-home.png)

<details>
<summary>View projects, model news, article details, and source management</summary>

### Open-Source Projects

Switch between growth signals, new projects, and the complete project list. Filter by technical topic and distinguish recent star growth from total stars.

[![Open-source projects with observed star growth, growth rates, and filters](docs/images/projects.png)](docs/images/projects.png)

### Model News

Choose Models from the sidebar, then sort or filter by publisher, topic, and category. Collapsing the sidebar moves content categories above the list. The earlier screenshot below shows results sorted by Hugging Face downloads.

[![Model news with content tabs, publisher filters, and Hugging Face download sorting](docs/images/models.png)](docs/images/models.png)

### Article Details

Read summaries alongside declared modalities, licenses, and source dates. Missing release dates and incomplete model cards are explicitly identified.

[![Model details showing summaries, metadata, license declarations, and evidence limitations](docs/images/model-detail.png)](docs/images/model-detail.png)

### Source Management

Manage enabled sources, automatic collection, and intervals. Review successful runs, query coverage, and ongoing observations.

[![Source management with collection status, intervals, switches, and coverage monitoring](docs/images/sources.png)](docs/images/sources.png)

</details>

## What You Can Do

| Workflow                    | Capabilities                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Discover emerging projects  | Rank projects using observed star growth, velocity, and acceleration; distinguish growth signals, new projects, and the full archive       |
| Follow models and research  | Aggregate model cards, official blogs, and papers across language, image, video, audio, 3D, robotics, and other technical topics           |
| Read technical intelligence | Generate Chinese titles, summaries, categories, and importance scores with a configurable LLM while retaining originals and evidence links |
| Build a research library    | Search, filter, bookmark, and track read status across recommendations, projects, and articles                                             |
| Choose research topics      | Browse with topic links and content tabs; manage collection scope, research interests, and optional advanced settings separately           |
| Inspect collection activity | Review task results, errors, source coverage, star history, and model calls                                                                |

**An LLM is optional for collection, search, and reading.** Configure one to generate Chinese analysis. Failed model calls leave the original records intact and can be retried individually.

## Data Sources

The application includes **21 source configurations, 27 publisher entries, and 30 technical topics**. It uses official APIs, public RSS/Atom feeds, and reviewed public announcement pages. The xAI news-page source is disabled by default because it currently rejects requests.

| Source                   | Collected information                                                                                                   |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| GitHub                   | AI project discovery, star changes, and releases, including dedicated release tracking for vLLM and LangChain           |
| Hacker News              | AI technical posts, points, comment counts, and bounded comment samples                                                 |
| arXiv                    | `cs.AI`, `cs.LG`, `cs.CL`, `cs.CV`, and focused engineering and scientific research queries                             |
| Hugging Face             | Models, datasets, model cards, and official blog posts, with priority tracking for official GLM and Meta model accounts |
| Official technical blogs | OpenAI, Google DeepMind, Google AI, NVIDIA, Anthropic, Cohere, Amazon, and ByteDance Seed                               |

Topics include LLMs, agents, training and inference, RAG, multimodal and coding models, OCR, image/video/audio generation, 3D/CAD, world models, robotics, vibe coding, MCP/skills, development tools, and AI for science.

To browse GLM or Meta, open **Articles (资讯库)**, select the **Models (模型)** tab, and filter the publisher to **智谱 / Z.ai** or **Meta**. These accounts share the existing request budget; collection does not download model weights. Source coverage reports the latest successful scan and any collection errors for each priority account.

The publisher catalog also includes Kimi, MiniMax, StepFun, Baidu, Intern, Hunyuan, and NVIDIA model accounts. A grouped grid lets you filter teams, topics, and categories without scrolling through long dropdowns. Sort by time, importance, technical relevance, paper citations, or source-specific popularity. Citation counts come from exact arXiv lookups in OpenAlex; unavailable counts remain unknown, and observations link to their source. New papers may not yet be indexed.

GitHub rankings are derived from official API data and recorded observations; they are not GitHub Trending rankings. Growth remains unknown until sufficient history exists, and high lifetime star counts do not automatically fill the growth list. X and Reddit are not integrated. xAI's public Hub models are tracked separately from the X social platform; its news pages remain unavailable. See [data sources and limitations](docs/data-sources.md) for details.

The separate **Common infrastructure (常用基础设施)** view includes mature projects and a controlled catalog; lifetime stars never enter growth rankings. Settings expose search, tracking, and official-organization budgets.
Source coverage provides bounded date-window backfills for arXiv and GitHub plus a seven-day activity audit. Ordinary RSS cannot restore history. Backfilled content is deferred by default; all-content Chinese summaries can be enabled separately.
The catalog contains 17 repositories and 10 GitHub accounts verified through official website links. New channels require an explicit budget; identity verification is not a quality certification.
See [discovery coverage and backfills](docs/discovery-coverage.md) for operations and limits. Bounded results do not promise full recovery of an offline period.

## Quick Start

### 1. Prerequisites

| Dependency    | Requirement                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------- |
| Git           | Clone and update the repository                                                               |
| uv            | Install Python dependencies and manage the Python 3.11 environment                            |
| Node.js / npm | Node.js 22.22.2 or later in the 22.x series; install frontend dependencies from the lockfile  |
| PostgreSQL    | PostgreSQL 18 with pgvector, provided by Docker Desktop / Docker Compose in the default setup |
| Browser       | A desktop browser with a workspace at least 1024 pixels wide                                  |

On Windows, choose **WSL2** or **native PowerShell**. The complete local workflow has been verified with a user-managed PostgreSQL installation in WSL2. Docker Desktop deployment and the complete native Windows workflow have not been independently verified. The [installation guide](docs/installation.md) covers tools, existing databases, and alternative setup paths.

### 2. Clone and Start

Start Docker Desktop first. For WSL2, enable Docker Desktop's integration with your WSL distribution.

**WSL2 terminal:**

```bash
cd ~
git clone https://github.com/yccc530/FrontierSignal.git
cd FrontierSignal
bash scripts/start.sh
```

**Or Windows PowerShell:**

```powershell
git clone https://github.com/yccc530/FrontierSignal.git
cd FrontierSignal
.\scripts\Start.ps1
```

The startup script installs locked dependencies, creates a private `.env` with a random database password, starts the database, applies migrations, builds the frontend, and starts the application. Existing `.env` files are preserved. The initial setup downloads dependencies and the database image.

Open **http://localhost:8000** in your browser. Keep the terminal open; press `Ctrl+C` to stop the web service. Database contents are retained. Do not use `docker compose down -v` for routine shutdown because it deletes the database volume.

### 3. Collect Your First Articles

1. Open **Sources (信息来源)**, enable the sources you need, and select **Collect all (采集全部)**.
2. Check **Tasks (运行任务)** for completion, new records, duplicates, and errors.
3. Browse **Articles (资讯库)**. Select a title to read details or follow the original source link.
4. Open **Recommendations (技术推荐)** to review discoveries. Growth metrics in **Projects (开源项目)** accumulate as collection continues.

A fresh installation starts without demo articles. Queries rotate within a request budget, so the first run does not cover every topic. See the [usage guide](docs/usage.md) for filters and recommendation settings.

## AI Summaries

Set these values in the private `.env` at the repository root, then restart the backend:

```dotenv
FS_LLM_BASE_URL=https://your-provider.example/v1
FS_LLM_API_KEY=replace_with_your_own_key
FS_LLM_MODEL=your-model-id
```

These are placeholders. Use your provider's actual settings. The base URL must not include `/chat/completions`; the application appends that path.

Open **Settings (系统设置)** and select **Verify API (验证接口)**. Confirm success in **Tasks (运行任务)**, then select **Analyze pending (分析待处理)** in the article feed. When the scheduler is enabled and the LLM configuration is complete, pending articles are also analyzed automatically in batches, consuming provider usage.

Chinese titles and summaries are generated in the background and persisted. Reading an article reuses those results without another model call. Full-paper translation is not implemented. Original content remains available while processing; use **More filters → Processing status → Analyzed (更多筛选 → 处理状态 → 已分析)** to browse completed articles.

To summarize every record, enable **Summarize all articles (全部资讯生成中文摘要)** under **Settings → Chinese summaries (系统设置 → 中文摘要)**. This includes historical backfills and filtered records while preserving their filtering status. Completed results are skipped; identical inputs and model configurations can reuse a valid result. The panel reports actual progress and supports bounded failure retries. Enabling this option increases model usage; historical records are processed gradually.

For offline Chinese summaries, run `uv run python scripts/install_translation.py` once from the project root. The workspace stores summaries for existing and incoming records. Settings shows library coverage and links to entries summarized from listing metadata alone. The reader shows the evidence used for each local summary. [Chinese reading guide](docs/usage.md#中文内容如何准备)

Each content version initially permits up to three processing rounds. After cooldown, an explicit retry adds one round to an exhausted record, with at most `1 + FS_LLM_MAX_RETRIES` requests in that round. Single-item and bulk retries respect the same scope and backfill deferrals as scheduling; a queued count means eligibility was restored, not that processing has finished or the next batch is guaranteed.

The provider adapter supports configurable OpenAI-compatible Chat Completions services. JSON mode is disabled by default because compatible gateways can support different parameters. Credentials are read from local configuration or environment variables and are not returned in full to the browser. See [configuration](docs/configuration.md) for optional OpenCode gateway import, proxies, and request budgets.

## Maintenance

The detailed guides below are currently in Simplified Chinese.

| Task                                                      | Guide                                            |
| --------------------------------------------------------- | ------------------------------------------------ |
| Restart, run in the background, or update                 | [Installation and startup](docs/installation.md) |
| Manage sources, model cards, and recommendations          | [Usage](docs/usage.md)                           |
| Configure the LLM, GitHub token, proxy, or budgets        | [Configuration](docs/configuration.md)           |
| Back up or restore into a new database                    | [Backup and recovery](docs/backup-recovery.md)   |
| Diagnose blank pages, connection failures, or rate limits | [Troubleshooting](docs/troubleshooting.md)       |

FrontierSignal is designed for personal local use and binds to `127.0.0.1` by default. It has no remote account authentication. Data is stored in local PostgreSQL. With a cloud LLM enabled, article titles and bounded body excerpts are sent to your configured provider. Collection stops when the computer sleeps, WSL closes, or the backend stops; complete recovery of news missed during downtime is not guaranteed.

## Development and Project Documents

[GitHub Actions CI](https://github.com/yccc530/FrontierSignal/actions/workflows/ci.yml) runs Ruff, backend unit tests, frontend unit tests, and a production build on pushes to `main`, pull requests to `main`, and manual dispatches. It requires no business API secrets and does not call paid models or live collection services. See [development and testing](docs/testing.md#github-actions) for details.

The backend uses Python 3.11, FastAPI, SQLAlchemy, Alembic, and APScheduler with PostgreSQL and pgvector. The frontend uses React, TypeScript, Vite, Tailwind CSS, shadcn/ui, and TanStack Query. Collection runs in the background within a modular monolith using one application worker.

| Document                                                                | Contents                                                            |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------- |
| [Architecture](docs/architecture.md)                                    | Module boundaries, data flow, and persistence                       |
| [Development and testing](docs/testing.md)                              | Local development, relevant checks, and live-service verification   |
| [Validation history](docs/validation-history.md)                        | Dated results, verified environments, and remaining validation gaps |
| [Project plan](PROJECT_PLAN.md)                                         | Current progress and planned work                                   |
| [Collection expansion](docs/collection-expansion-plan.md)               | Implementation and verification by topic                            |
| [Reuse assessment](REUSE_ASSESSMENT.md)                                 | Upstream audits and reuse decisions                                 |
| [Contributor rules](AGENTS.md) / [Design system](docs/design-system.md) | Engineering and interface conventions                               |
| [Changelog](CHANGELOG.md)                                               | Feature and documentation changes                                   |

Use [Issues](https://github.com/yccc530/FrontierSignal/issues) to report problems. Include your operating system, startup method, reproduction steps, and redacted error messages. Do not attach `.env`, credentials, or a full database backup.

## Translations

| Language | Entry point                        |
| -------- | ---------------------------------- |
| English  | [README.md](README.md)             |
| 简体中文 | [README.zh-CN.md](README.zh-CN.md) |

`README.md` is the default English entry point. Additional languages use `README.<language-tag>.md` at the repository root. A new translation should preserve the same sections, executable commands, and documented limitations, and add its link to the language navigation in every existing README. Link only to translations that exist.

All versions share screenshots from `docs/images/`; do not duplicate images per language. Keep existing translations synchronized when features or startup instructions change. README translations do not imply that the application interface is localized. Contributions through pull requests are welcome.

## License and Acknowledgments

Parts of the RSS parsing and SimHash logic were adapted from AI News Brief, and some interface components come from shadcn/ui. Attribution and upstream licenses are retained in [third-party notices](THIRD_PARTY_NOTICES.md) and [licenses](licenses).

FrontierSignal's project code and documentation are licensed under the [MIT License](LICENSE). Preserve the copyright and license notices when using or distributing the software. It is provided as is, without warranty.

Third-party code and dependencies retain their respective licenses. The project's license does not change the rights or license terms of collected articles, papers, model cards, or publisher trademarks.
