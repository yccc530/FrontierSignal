"""Compare full and compact reading APIs on an explicit disposable local preview."""

import argparse
import json
import statistics
import time
from pathlib import Path
from urllib.parse import urlsplit

import httpx


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--samples", type=int, default=5)
    args = parser.parse_args()
    url = urlsplit(args.base_url)
    if url.hostname not in {"localhost", "127.0.0.1", "::1"} or url.port == 8000:
        parser.error("Use a separate loopback preview, not the original application on port 8000")
    if not 1 <= args.samples <= 20:
        parser.error("samples must be between 1 and 20")
    reports = []
    with httpx.Client(
        base_url=args.base_url, headers={"X-FrontierSignal": "1"}, trust_env=False, timeout=30
    ) as client:
        health = client.get("/api/health")
        health.raise_for_status()
        if health.json()["scheduler"] or health.json()["llm_configured"]:
            parser.error("Preview must have scheduling and model calls disabled")
        listing = client.get(
            "/api/articles",
            params={"view": "list", "technical": "true", "page_size": 5, "sort": "published"},
        )
        listing.raise_for_status()
        for article in listing.json()["items"]:
            path = f"/api/articles/{article['id']}"
            report = {"id": article["id"], "results": {}}
            for name, method, endpoint in [
                ("full_detail", "GET", path),
                ("reading_state", "GET", path + "/state"),
                ("full_patch", "PATCH", path),
                ("flags_patch", "PATCH", path + "?view=flags"),
            ]:
                timings, sizes = [], []
                for _ in range(args.samples):
                    start = time.perf_counter()
                    # A no-op write exercises the response contract without changing flags.
                    response = client.request(
                        method,
                        endpoint,
                        **(
                            {"json": {"is_favorite": article["is_favorite"]}}
                            if method == "PATCH"
                            else {}
                        ),
                    )
                    response.raise_for_status()
                    timings.append((time.perf_counter() - start) * 1000)
                    sizes.append(len(response.content))
                    if method == "GET":
                        revision = response.json()["reading_revision"]
                        if "revision" in report:
                            assert report["revision"] == revision
                        report["revision"] = revision
                report["results"][name] = {
                    "median_ms": round(statistics.median(timings), 2),
                    "bytes": sizes[0],
                    "samples": args.samples,
                }
            reports.append(report)
    args.output.write_text(json.dumps({"articles": reports}, indent=2) + "\n")
    print(json.dumps({"articles": reports}, indent=2))


if __name__ == "__main__":
    main()
