import asyncio
import json
from datetime import timedelta

import httpx
import pytest
from frontiersignal.llm import LLMProvider
from frontiersignal.models import Article, Repository, Source, StarSnapshot, now
from pydantic import SecretStr

ROOT = "/api/research"


@pytest.fixture
async def materials(client, database):
    db, _ = database
    age = now() - timedelta(days=15)
    async with db.sessions() as session:
        session.add_all(
            Source(id=k, name=k, kind=k, url="https://example.org")
            for k in ("arxiv", "github_discovery", "hf_models")
        )
        await session.flush()
        session.add_all(
            [
                Article(
                    id="paper",
                    source_id="arxiv",
                    identity_key="p",
                    title="Audio evidence",
                    content_hash="p1",
                    body="We study audio. We propose a method.",
                    technical_eligible=True,
                    technical_topics=["audio"],
                    summary_zh="已有摘要",
                    tags=["系统分析标签"],
                    metrics={
                        "kind": "paper",
                        "research": {"quotes": [{"kind": "claim", "text": "We propose a method."}]},
                    },
                ),
                Article(
                    id="model",
                    source_id="hf_models",
                    identity_key="m",
                    title="A model",
                    content_hash="m1",
                    technical_eligible=True,
                    summary_zh="模型解读",
                    metrics={
                        "kind": "model",
                        "model": {
                            "task": "asr",
                            "modalities": {"inputs": ["audio"], "outputs": ["text"]},
                            "access": "gated_weights",
                        },
                    },
                ),
                Article(
                    id="project",
                    source_id="github_discovery",
                    identity_key="r",
                    title="A project",
                    content_hash="r1",
                    technical_eligible=True,
                    is_favorite=True,
                    published_at=age,
                ),
            ]
        )
        await session.flush()
        session.add(
            Repository(
                id="repo",
                article_id="project",
                full_name="research/demo",
                description="An observed purpose",
                url="https://example.org/repo",
                license="MIT",
                language="Python",
                stars=20,
                observed_at=age,
            )
        )
        await session.flush()
        for days in (1, 0):
            at = age - timedelta(days=days)
            session.add(
                StarSnapshot(
                    repository_id="repo",
                    observed_at=at,
                    hour_bucket=at.replace(minute=0, second=0, microsecond=0),
                    stars=20,
                    forks=0,
                )
            )
        await session.commit()


async def collection(client, name="专题", ids=("paper", "model")):
    created = await client.post(f"{ROOT}/collections", json={"name": name})
    assert created.status_code == 201, created.text
    key = created.json()["id"]
    response = await client.post(
        f"{ROOT}/batch", json={"action": "add", "collection_id": key, "ids": list(ids)}
    )
    assert set(response.json()["changed"]) == set(ids)
    return key


async def test_saved_views_filters_and_exact_batch(client, materials):
    url = f"{ROOT}/views"
    view = {
        "scope": "feed",
        "name": "近七天论文",
        "filters": {"days": "7", "content_type": "papers", "has_summary": "true"},
    }
    created = await client.post(url, json=view)
    assert created.status_code == 201
    assert (await client.post(url, json=view)).status_code == 409
    path = f"{url}/{created.json()['id']}"
    assert (await client.patch(path, json={"name": "新名称"})).json()["name"] == "新名称"
    saved = (await client.get(url, params={"scope": "feed"})).json()[0]
    assert saved["filters"] == view["filters"]
    assert [
        a["id"]
        for a in (await client.get("/api/articles", params=saved["filters"])).json()["items"]
    ] == ["paper"]
    assert (await client.get(url, params={"scope": "projects"})).json() == []
    assert (await client.post(url, json={**view, "scope": "projects"})).status_code == 422
    assert (await client.delete(path)).status_code == 200
    projects = "/api/projects?pool=all&favorite=true&read=false"
    assert (await client.get(projects)).json()["total"] == 1
    result = await client.post(
        f"{ROOT}/batch", json={"ids": ["paper", "project", "gone"], "action": "favorite"}
    )
    assert result.json() == {"changed": ["paper"], "unchanged": ["project"], "missing": ["gone"]}
    await client.post(f"{ROOT}/batch", json={"ids": ["project"], "action": "read"})
    assert (await client.get(projects)).json()["total"] == 0
    assert not (await client.get("/api/articles/model/state")).json()["is_favorite"]


async def test_membership_notes_search_and_typed_compare(client, materials):
    first, second = await collection(client, "一"), await collection(client, "二")
    await client.patch(f"{ROOT}/collections/{second}", json={"name": "第二专题"})
    value = {"note": "待复核 % 结果", "tags": ["录音", "录音"]}
    assert (await client.put(f"{ROOT}/materials/paper", json=value)).json()["tags"] == ["录音"]
    for term in ("录音", "%"):
        result = (await client.get(f"{ROOT}/collections/{first}", params={"q": term})).json()
        assert [r["id"] for r in result["items"]] == ["paper"]
        assert (await client.get("/api/articles", params={"personal": term})).json()["total"] == 1
    changed = (
        await client.post(
            f"{ROOT}/batch",
            json={"action": "remove", "collection_id": first, "ids": ["paper", "project"]},
        )
    ).json()
    assert changed["changed"] == ["paper"] and changed["unchanged"] == ["project"]
    assert (await client.get(f"{ROOT}/materials/paper")).json()["collections"] == [second]
    await client.delete(f"{ROOT}/collections/{second}")
    detail = (await client.get("/api/articles/paper")).json()
    assert detail["tags"] == ["系统分析标签"] and detail["technical_topics"] == ["audio"]
    url = f"{ROOT}/compare"
    for ids in (["paper"], ["paper", "paper"], list("abcde")):
        assert (await client.post(url, json={"ids": ids})).status_code == 422
    project, paper, model = (
        await client.post(url, json={"ids": ["project", "paper", "model"]})
    ).json()
    assert project["fields"]["许可证声明"] == "MIT"
    assert (
        project["fields"]["约 24h Stars 净增"].startswith("+0")
        and project["fields"]["约 7d Stars 净增"] is None
    )
    assert (
        paper["fields"]["研究问题"] == "We study audio."
        and paper["fields"]["局限（作者声明）"] is None
    )
    assert paper["note"] == value["note"] and model["fields"]["访问条件"] == "权重需授权"


async def finished(client, key):
    async with asyncio.timeout(25):
        while True:
            state = (await client.get(f"{ROOT}/reports/{key}?view=state")).json()
            if state["status"] not in ("queued", "running"):
                return (await client.get(f"{ROOT}/reports/{key}")).json()
            await asyncio.sleep(0.06)


async def test_report_pins_compiles_edits_and_survives_collection_deletion(client, materials):
    group = await collection(client)
    url = f"{ROOT}/collections/{group}/reports"
    payload = {"ids": ["model", "paper"], "question": "技术与证据？"}
    assert (await client.post(url, json={**payload, "mode": "ai"})).status_code == 409
    assert (await client.post(url, json={**payload, "ids": ["project"]})).status_code == 422
    note_url = f"{ROOT}/materials/paper"
    await client.put(note_url, json={"note": "提交时的笔记", "tags": []})
    job = await client.post(url, json=payload)
    assert job.status_code == 202, job.text
    key = job.json()["id"]
    await client.put(note_url, json={"note": "修改后的笔记", "tags": []})
    report = await finished(client, key)
    assert report["status"] == "succeeded", report["error"]
    assert report["inputs"][1]["note"] == "提交时的笔记"
    assert "结构化资料汇编" in report["markdown"] and "[S2]" in report["markdown"]
    assert report["attempts"][0]["model"] is None
    edit = {"markdown": "修订的结论 [S1]", "expected_updated_at": report["updated_at"]}
    path = f"{ROOT}/reports/{key}"
    assert (await client.patch(path, json={**edit, "markdown": "[S5]"})).status_code == 422
    response = await client.patch(path, json=edit)
    assert response.status_code == 200, response.text
    assert (await client.patch(path, json=edit)).status_code == 409
    await client.delete(f"{ROOT}/collections/{group}")
    archived = (await client.get(path)).json()
    assert archived["markdown"] == edit["markdown"] and archived["collection_id"] is None
    exported = (await client.get(f"{path}/markdown")).text
    assert (
        f"/favorites/reports/{key}?cite=2" in exported
        and report["inputs"][1]["version"] in exported
    )


async def test_controlled_model_invalid_citation_usage_cancel_retry(client, materials):
    app = client._transport.app
    app.state.settings = app.state.settings.model_copy(
        update={
            "llm_api_key": SecretStr("fixture"),
            "llm_model": "fixture",
            "llm_base_url": "http://127.0.0.1:1",
        }
    )
    calls = []
    waiting = asyncio.Event()

    async def handle(request):
        calls.append(json.loads(request.content))
        if len(calls) == 2:
            waiting.set()
            await asyncio.Event().wait()
        content = {
            "sections": [
                {
                    "heading": "证据",
                    "statements": [{"text": "受控结论", "sources": [99 if len(calls) == 1 else 1]}],
                }
            ]
        }
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": json.dumps(content)}}],
                "usage": {"prompt_tokens": 23, "completion_tokens": 11},
            },
        )

    app.state.reports.provider_factory = lambda config: LLMProvider(
        config, httpx.MockTransport(handle)
    )
    group = await collection(client)
    result = await client.post(
        f"{ROOT}/collections/{group}/reports",
        json={"ids": ["paper"], "mode": "ai", "question": "依据？"},
    )
    key = result.json()["id"]
    one = await finished(client, key)
    assert one["status"] == "failed" and "引用" in one["error"], one["error"]
    assert one["attempts"][0]["input_tokens"] == 23
    path = f"{ROOT}/reports/{key}"
    assert (await client.post(path + "/retry")).status_code == 202
    await asyncio.wait_for(waiting.wait(), 20)
    assert (await client.post(path + "/cancel")).json()["status"] == "cancelled"
    assert (await client.post(path + "/retry")).status_code == 202
    three = await finished(client, key)
    assert three["status"] == "succeeded" and "受控结论 [S1]" in three["markdown"]
    assert len(calls) == len(three["attempts"]) == 3 and all(c["max_tokens"] == 3200 for c in calls)
    assert (
        three["attempts"][1]["output_tokens"] is None
        and three["attempts"][2]["output_tokens"] == 11
    )
    assert one["inputs"] == three["inputs"]
