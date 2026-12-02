"""Choose bounded source passages before translating them on this machine."""

import re
import unicodedata
from dataclasses import dataclass

from langdetect import DetectorFactory, LangDetectException, detect

from .model_info import MODEL_TASKS

DetectorFactory.seed = 0
HAN = re.compile(r"[\u3400-\u9fff]")
OTHER_SCRIPT = re.compile(r"[\u3040-\u30ff\uac00-\ud7af\u0400-\u052f\u0600-\u06ff]")
METHOD = re.compile(
    r"\b(?:we (?:present|introduce|propose|develop)|this (?:paper|study|work) (?:presents|introduces|proposes))\b",
    re.I,
)
RESULT = re.compile(
    r"\b(?:we (?:find|show|demonstrate)|(?:experiments|results)\b[^.!?]{0,100}?\b(?:show|suggest|demonstrate|indicate))\b",
    re.I,
)
META = re.compile(
    r"^(?:topics?|language|license|tags?|arxiv|task_categories|base_model|pipeline_tag|size_categories|dataset_info|doi|模型仓库|标签|任务|许可证声明)\s*[:：]",
    re.I,
)
FREQUENT_EN = re.compile(
    r"\b(?:the|with|from|into|which|this|that|your|our|for|and|any|using|without|how|why|introducing|building|to (?:build|fix|run|make|train))\b",
    re.I,
)
SENTENCES = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9(“\"])|(?<=[。！？])")
PRODUCT_NAME = re.compile(r"\b[A-Za-z0-9]*[a-z][A-Z][a-zA-Z0-9]*\b")


def model_task_description(task, tags):
    if task != "text-generation":
        return f"模型卡声明的任务为{MODEL_TASKS.get(task, (task,))[0]}。"
    if {"byte-level", "tokenizer-free"} <= tags:
        return "按字节读取和生成文本，无需先把文字切成词元。"
    if "roleplay" in tags:
        return "用于角色扮演的文本生成模型，可按角色设定续写对话。"
    if "gguf" in tags and any(tag.startswith("base_model:quantized:") for tag in tags):
        return "文本生成模型的 GGUF 量化版本，供兼容的推理工具加载。"
    if "conversational" in tags:
        return "用于多轮对话的文本生成模型。" + ("模型卡标注为从头训练。" if "from-scratch" in tags else "")
    return "文本生成模型，可根据输入的文字继续写下去。"


@dataclass(frozen=True)
class Selection:
    kind: str
    passages: tuple[str, ...] = ()
    prepared: str | None = None


def language(text):
    if OTHER_SCRIPT.search(text):
        return None
    if len(HAN.findall(text)) >= max(3, len(text) // 12):
        return "zh"
    if not re.search(r"[a-zA-Z]{2,}\s+", text):
        return None
    if FREQUENT_EN.search(text):
        return "en"
    try:
        return "en" if detect(text) == "en" else None
    except LangDetectException:
        return None


def source_sentences(body):
    body = re.sub(r"```.*?(?:```|\Z)", "", body[:14000], flags=re.S)
    seen = set()
    for raw in body.splitlines():
        line = raw.strip().strip("*>#- ")
        if not line or META.match(line) or line.startswith(("<", "!", "[![", "|", "http")):
            continue
        line = re.sub(r"\[([^\]]+)\]\(https?://[^)]+\)", r"\1", line).replace("**", "")
        for sentence in SENTENCES.split(line):
            sentence = sentence.strip()
            if not 12 <= len(sentence) <= 550 or sentence in seen:
                continue
            if (
                sentence.count(":") > 5
                or sentence.count(",") > 12
                or re.search(
                    r"(?:^|\s)(?:--\w|\w+\(\w+=)|\{\s*\"|https?://\S+/(?:pull|compare)/", sentence
                )
            ):
                continue
            if " | " in sentence and HAN.search(sentence):
                sentence = next(part for part in sentence.split(" | ") if HAN.search(part))
            if len(sentence.split()) < 4 and len(HAN.findall(sentence)) < 6:
                continue
            seen.add(sentence)
            yield sentence


def choose_passages(title, body, source_kind, content_kind=None):
    title = (title or "").strip()
    if source_kind == "hf_models":
        facts, quotes = [], []
        tag_lines = [
            line for line in body.splitlines()
            if "," in line and all(re.fullmatch(r"[\w:./<>+-]+", tag.strip()) for tag in line.split(","))
        ]
        tags = {token.strip().lower() for line in tag_lines for token in line.split(",")}
        for match in re.finditer(r"^(任务|许可证声明)[：:]\s*([^\n]{1,120})$", body, re.M):
            key, value = match[1], match[2].strip()
            if value in {"未声明", "未知", "other", "unknown"}:
                continue
            if key == "任务":
                facts.append(model_task_description(value, tags))
            else:
                facts.append(f"来源列出的许可证为 {value}。")
            quotes.append(match[0])
        if facts:
            return Selection("facts", tuple(quotes + tag_lines), "".join(facts))
        first_line = body.split("\n", 1)[0].strip()
        if first_line in MODEL_TASKS:
            return Selection(
                "facts", (first_line,), f"来源列出的模型任务为{MODEL_TASKS[first_line][0]}。"
            )
    if source_kind == "arxiv":
        body = re.split(r"\bAbstract:\s*", body, maxsplit=1, flags=re.I)[-1]
    candidates = [s for s in source_sentences(body) if s.casefold() != title.casefold()]
    first = next((s for s in candidates if language(s)), None)
    if first:
        if source_kind == "arxiv":
            first = next((s for s in candidates if METHOD.search(s)), first)
        others = candidates[candidates.index(first) + 1 :]
        second = next((s for s in others if RESULT.search(s)), next(iter(others), None))
        selected = [first] + ([second] if second else [])
        lang = language(first)
        if lang:
            selected = tuple(s for s in selected if language(s) == lang)
            return Selection(
                "source" if lang == "zh" else "translation",
                selected,
                " ".join(selected) if lang == "zh" else None,
            )
    if source_kind in {"github", "github_discovery"} and content_kind == "release":
        version = re.fullmatch(r"([\w.-]+/[\w.-]+):\s*(.{1,100})", title)
        if version:
            return Selection("release", (title,), f"{version[1]} 的发布条目名为「{version[2]}」。")
    if source_kind == "hf_datasets":
        labels = {"format": "文件格式", "modality": "模态", "size_categories": "规模区间"}
        matches = list(
            re.finditer(
                r"(?:^|[,\s])((format|modality|size_categories):([\w<>.\-]+))(?=[,\s]|$)", body
            )
        )[:6]
        if matches:
            facts = "，".join(f"{labels[m[2]]}为 {m[3]}" for m in matches)
            return Selection("dataset", tuple(m[1] for m in matches), f"数据集卡标注的{facts}。")
    if title and len(title) <= 400:
        lang = language(title)
        if lang:
            return Selection("title", (title,), title if lang == "zh" else None)
    return Selection("unavailable")


class LocalTranslator:
    def __init__(self, directory):
        import ctranslate2
        import sentencepiece

        self.tokenizer = sentencepiece.SentencePieceProcessor(
            model_file=str(directory / "sentencepiece.model")
        )
        self.model = ctranslate2.Translator(
            str(directory / "model"), device="cpu", compute_type="int8", intra_threads=3
        )

    def __call__(self, passages):
        # Expand the technical acronym before translation to disambiguate it from the law degree.
        punctuation = str.maketrans({"‑": "-", "–": "-", "’": "'", "“": '"', "”": '"'})
        sentences = [
            re.sub(
                r"\bLLM(s?)\b",
                r"large language model\1",
                unicodedata.normalize("NFKC", text).translate(punctuation),
            )
            for text in passages
        ]
        protected, names = [], []
        for sentence in sentences:
            mapping = {}
            if "ZXQ" not in sentence:
                for i, name in enumerate(dict.fromkeys(PRODUCT_NAME.findall(sentence))):
                    mapping[f"ZXQ{i}X"] = name
            names.append(mapping)
            markers = {name: marker for marker, name in mapping.items()}
            protected.append(PRODUCT_NAME.sub(lambda m, lookup=markers: lookup.get(m[0], m[0]), sentence))
        output = self.decode(protected)
        retry = []
        for index, mapping in enumerate(names):
            if not mapping:
                continue
            value = output[index] or ""
            if any(value.count(marker) != protected[index].count(marker) for marker in mapping):
                retry.append(index)
                continue
            for marker, name in mapping.items():
                value = value.replace(marker, name)
            output[index] = value
        # Some translation models inflect placeholders. Retry the original sentence in that case.
        if retry:
            for index, value in zip(retry, self.decode([sentences[i] for i in retry]), strict=True):
                output[index] = value
        return output

    def decode(self, sentences):
        tokens = self.tokenizer.encode(sentences, out_type=str)
        results = self.model.translate_batch(
            tokens,
            beam_size=3,
            max_batch_size=16,
            max_decoding_length=196,
            repetition_penalty=1.05,
            replace_unknowns=True,
        )
        output = []
        for result in results:
            value = "".join(result.hypotheses[0]).replace("▁", " ").strip()
            value = re.sub(r"\s+([，。！？；：])", r"\1", value)
            value = re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])", "", value)
            meaningful = re.sub(r"中文\s*[（(]简体[）)]", "", value)
            output.append(value if len(HAN.findall(meaningful)) >= 2 and "<unk>" not in value else None)
        return output
