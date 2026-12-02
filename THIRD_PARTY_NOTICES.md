# 第三方声明

[返回项目首页](README.zh-CN.md) · [上游复用评估](REUSE_ASSESSMENT.md)

本文件说明实际复用的代码、组件和来源标识。各项原始许可证保留原文，不因中文说明而改变。
FrontierSignal 的项目代码与文档采用 [MIT 许可证](LICENSE)。第三方代码和依赖仍保留各自的版权与许可；项目许可证不重新授权采集内容或第三方商标。

## 离线英译中

本地预读使用 Argos Translate 的 `translate-en_zh` 1.9 包。原始 OPUS-MT 模型由 Jörg Tiedemann 和 Santhosh Thottingal 开发，采用 CC BY 4.0。安装器保留包内的原始 README。工作台通过 CTranslate2 4.6.3 和 SentencePiece 0.2.1 在本机运行该模型，并使用 langdetect 1.0.9 辅助识别来源语种。[Argos 软件包目录](https://github.com/argosopentech/argospm-index) · [OPUS-MT](https://github.com/Helsinki-NLP/Opus-MT) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## AI News Brief

`backend/frontiersignal/collectors/rss.py` 的订阅条目解析和
`backend/frontiersignal/similarity.py` 的部分 SimHash 逻辑适配自 AI News Brief。

- 作者与版权：frankzch，Copyright (c) 2026 frankzch。
- 仓库：[frankzch/ai-news-brief](https://github.com/frankzch/ai-news-brief)。
- 复用版本：`3b3e182384b27461ebed8512c9e506c7a2fbb002`。
- 原始文件：`src/rss_fetcher.py`、`src/lsh_dedup.py`。
- 许可证：[MIT 原文](licenses/ai-news-brief-MIT.txt)。
- 适配内容：拆分网络与解析职责、支持缺失日期、统一类型记录、限制正文长度、修正有符号 64 位距离计算，并将跨来源去重改为保留记录的关联。

其余五个已审计仓库的源码未被复制进本项目。运行与开发依赖保留各自分发包中的许可证。

## shadcn/ui

`frontend/src/components/ui/` 中的五个组件于 2026-10-22 使用 shadcn CLI 4.22.1 从官方 registry 生成。
Copyright (c) 2023 shadcn；[MIT 原文](licenses/shadcn-ui-MIT.txt) 已保留。

## 报告工作流与 Markdown

专题报告使用 `@mastra/core` 1.85.0 的 Apache-2.0 工作流模块，以及 Zod 4.6.7（MIT）。Mastra 分发包的 `LICENSE.md` 单列了企业目录和第三方组件的许可。报告阅读使用 `react-markdown` 10.1.0（MIT）。具体依赖版本见 `report-worker/package-lock.json` 和 `frontend/package-lock.json`。

## 来源标识

`frontend/public/sources/` 中三个 64 × 64 PNG 用于标识对应发布者，于 2026-10-22 获取：

- `https://github.com/huggingface.png?size=64`
- `https://github.com/openai.png?size=64`
- `https://github.com/google-deepmind.png?size=64`

相关商标归各自权利人所有，不包含在上述代码 MIT 声明中。
