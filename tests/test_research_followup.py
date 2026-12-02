import json
from datetime import timedelta

import httpx
from frontiersignal.llm import LLMProvider
from frontiersignal.models import Article, Repository, now
from pydantic import SecretStr
from test_research_workspace import ROOT, collection, finished, materials  # noqa: F401


async def test_watch_baseline_dedup_and_observed_metrics(client, database, materials):  # noqa: F811
    db, _ = database

    async def follow(name, scope, filters, matches):
        view = (
            await client.post(
                f"{ROOT}/views", json={"name": name, "scope": scope, "filters": filters}
            )
        ).json()
        response = await client.put(
            f"{ROOT}/views/{view['id']}/watch", json={"timezone": "Asia/Shanghai"}
        )
        assert response.status_code == 200, response.text
        assert response.json()["matched"] == matches
        return view["id"]

    view = await follow("all tech", "feed", {}, 3)
    await follow("paper", "feed", {"content_type": "papers", "days": "7"}, 1)
    await follow("repos", "projects", {"pool": "all", "favorite": "true", "read": "false"}, 1)
    await follow("bookmarks", "favorites", {}, 1)
    assert (await client.post(f"{ROOT}/inbox/scan")).json()["created"] == 0
    async with db.sessions() as s:
        paper, model, repo = (
            await s.get(Article, "paper"),
            await s.get(Article, "model"),
            await s.get(Repository, "repo"),
        )
        paper.content_hash, paper.body = "v2", "updated source"
        model.metrics = {**model.metrics, "model": {**model.metrics["model"], "license": "MIT"}}
        original_time = repo.observed_at
        repo.stars, repo.observed_at = 27, now()
        s.add(
            Article(
                id="fresh",
                source_id="arxiv",
                identity_key="fresh",
                content_hash="fresh",
                title="New paper",
                technical_eligible=True,
            )
        )
        await s.commit()
    assert (await client.post(f"{ROOT}/inbox/scan")).json()["created"] == 4
    assert (await client.post(f"{ROOT}/inbox/scan")).json()["created"] == 0
    results = (await client.get(f"{ROOT}/inbox")).json()
    items = {e["kind"]: e for e in results["items"]}
    assert set(items) == {"body", "card", "metrics", "match"}
    assert len(items["body"]["views"]) == 2 and len(items["metrics"]["views"]) == 3
    assert (
        items["metrics"]["details"]["before"]["stars"] == 20
        and items["metrics"]["details"]["after"]["stars"] == 27
    )
    assert items["metrics"]["details"]["before"]["observed_at"] == original_time.isoformat()
    await client.patch(f"{ROOT}/inbox/{items['body']['id']}", json={"status": "ignored"})
    await client.patch(f"{ROOT}/views/{view}", json={"filters": {"content_type": "models"}})
    assert (await client.post(f"{ROOT}/inbox/scan")).json()["created"] == 0
    assert (await client.get(f"{ROOT}/inbox?status=ignored")).json()["total"] == 1
    assert (await client.get("/api/articles/paper/state")).json()["is_read"] is False
    async with db.sessions() as s:
        repo = await s.get(Repository, "repo")
        repo.observed_at += timedelta(hours=1)
        await s.commit()
    assert (await client.post(f"{ROOT}/inbox/scan")).json()["created"] == 0


async def test_passage_review_revision_and_impact(client, database, materials):  # noqa: F811
    db, _ = database
    app = client._transport.app
    group = await collection(client)
    prefix = "前文🧪" * 2800 + "\n独立上下文。\n"
    quote = "平均延迟为 12 ms。"
    suffix = "\n另一个独立上下文。"
    async with db.sessions() as s:
        paper = await s.get(Article, "paper")
        paper.content_hash, paper.body = "long-original", prefix + quote + suffix
        await s.commit()
    rev = (await client.get("/api/articles/paper/state")).json()["reading_revision"]
    data = {
        "collection_id": group,
        "reading_revision": rev,
        "start": len(prefix),
        "end": len(prefix + quote),
        "quote": quote,
        "stance": "反驳",
        "note": "功耗约束",
    }
    path = f"{ROOT}/materials/paper"
    assert (await client.post(path + "/edition", json={"reading_revision": rev})).status_code == 200
    assert (await client.post(path + "/clips", json={**data, "start": 5})).status_code == 422
    clip = (await client.post(path + "/clips", json=data)).json()
    assert (await client.get(f"{ROOT}/collections/{group}/clips?q=功耗")).json()["items"][0][
        "quote"
    ] == quote
    await client.put(f"{ROOT}/materials/model", json={"tags": [], "note": "OMIT-ME"})
    job = await client.post(
        f"{ROOT}/collections/{group}/report-drafts",
        json={"question": "边缘推理的限制？", "ids": ["model"]},
    )
    assert job.status_code == 202, job.text
    key = job.json()["id"]
    url = f"{ROOT}/reports/{key}"
    assert (await finished(client, key))["status"] == "review"
    review = (await client.get(url + "/review")).json()
    selection = {"chosen": [], "generation": review["generation"]}
    assert (await client.put(url + "/review", json=selection)).status_code == 200
    assert (await client.put(url + "/review", json=selection)).status_code == 409
    assert (await client.post(url + "/cancel")).json()["status"] == "cancelled"
    assert (await client.post(url + "/retry")).json()["status"] == "review"
    await app.state.reports.recover()
    review = (await client.get(url + "/review")).json()
    assert review["chosen"] == []
    review = (
        await client.post(
            url + "/review/clips", json={"clip_id": clip["id"], "generation": review["generation"]}
        )
    ).json()
    assert len(review["chosen"]) == 1
    assert (
        await client.post(
            url + "/approve",
            json={"chosen": review["chosen"], "generation": review["generation"], "mode": "ai"},
        )
    ).status_code == 409
    calls = []

    async def mock(request):
        calls.append(json.loads(request.content))
        response = {
            "sections": [
                {
                    "heading": "实验条件",
                    "statements": [{"text": "限定设备下测得延迟", "sources": [1]}],
                }
            ]
        }
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"content": json.dumps(response)}}],
                "usage": {"prompt_tokens": 79, "completion_tokens": 12},
            },
        )

    app.state.settings = app.state.settings.model_copy(
        update={
            "llm_model": "fixture",
            "llm_api_key": SecretStr("fixture"),
            "llm_base_url": "http://127.0.0.1:1",
        }
    )
    app.state.reports.provider_factory = lambda config: LLMProvider(
        config, httpx.MockTransport(mock)
    )
    assert (
        await client.post(
            url + "/approve",
            json={"chosen": review["chosen"], "generation": review["generation"], "mode": "ai"},
        )
    ).status_code == 202
    first = await finished(client, key)
    assert first["status"] == "succeeded", first["error"]
    assert (
        first["revision"] == 1
        and first["inputs"][0]["excerpt"] == quote
        and len(first["inputs"]) == 1
    )
    assert (
        len(calls) == 1
        and "OMIT-ME" not in json.dumps(calls)
        and "反驳" in json.dumps(calls, ensure_ascii=False)
    )
    assert first["attempts"][0]["input_tokens"] == 79
    async with db.sessions() as s:
        paper = await s.get(Article, "paper")
        paper.content_hash, paper.body = "long-v2", prefix + quote.replace("12", "18") + suffix
        await s.commit()
    changed = (await client.get(url + "/impacts?revision=1")).json()[0]
    assert (
        changed["before"] == quote
        and changed["after"] == quote.replace("12", "18")
        and "限定设备" in changed["conclusions"][0]
    )
    edited = {
        "markdown": "修订结论 18 ms [S1]",
        "expected_updated_at": first["updated_at"],
        "adopt": {"1": changed["version"]},
    }
    assert (await client.patch(url, json=edited)).json()["revision"] == 2
    assert (await client.patch(url, json=edited)).status_code == 409
    second = (await client.get(url + "?revision=2")).json()
    assert second["inputs"][0]["excerpt"] != quote
    assert (await client.get(url + "/differences?left=1&right=2")).json()["changed_citations"] == [
        1
    ]
    assert (await client.get(url + "/impacts?revision=2")).json() == []
    await client.delete(f"{ROOT}/collections/{group}")
    historical = (await client.get(url + "?revision=1")).json()
    assert (
        historical["markdown"] == first["markdown"] and historical["inputs"][0]["excerpt"] == quote
    )
    assert (await client.get(f"{ROOT}/editions/{clip['edition_id']}")).json()["body"][
        len(prefix) : len(prefix + quote)
    ] == quote
    exported = await client.get(url + "/markdown?revision=1")
    assert "cite=1&revision=1" in exported.text and quote in exported.text
