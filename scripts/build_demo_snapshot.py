#!/usr/bin/env python3
"""
GenRank.com API v2에서 받은 검증 응답(raw JSON)을 CiteMap 데모용 스냅샷으로 다듬는다.
키는 읽지도 쓰지도 않는다. raw 폴더만 입력으로 받는다.

사용:
  python3 scripts/build_demo_snapshot.py \
    --raw documents/genrank-2027/api-verification-2026-12-21/raw \
    --out projects/citemap/public/demo/snapshot.json
"""
import argparse, json, re
from pathlib import Path

def J(raw: Path, name: str):
    rec = json.loads((raw / f"{name}.json").read_text(encoding="utf-8"))
    assert rec["status"] == 200, f"{name}: HTTP {rec['status']}"
    return rec["json"]

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", default="documents/genrank-2027/api-verification-2026-12-21/raw")
    ap.add_argument("--out", default="projects/citemap/public/demo/snapshot.json")
    args = ap.parse_args()
    raw = Path(args.raw); out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)

    models = J(raw, "03-models")
    runs = J(raw, "04-runs")
    detail = J(raw, "10-category-detail-vacuums")
    rankings = J(raw, "11-category-rankings-vacuums")
    history = J(raw, "12-category-history-vacuums")
    graph = J(raw, "13-category-graph-vacuums")
    matrix = J(raw, "14-category-matrix-vacuums")
    questions = J(raw, "15-category-questions-vacuums")
    citations = J(raw, "16-category-citations-vacuums")
    overview = J(raw, "20-entity-overview-roborock")
    ent_graph = J(raw, "21-entity-graph-roborock")
    ent_detail = J(raw, "43-entity-detail-roborock")
    qres = J(raw, "24-question-results-cordless")
    dom_check = json.loads((raw / "23-entity-search-nosearch-domain.json").read_text(encoding="utf-8"))
    dom_check_json = dom_check["json"] if dom_check.get("status") == 200 else {"entities": []}

    # question results: cells_4w is a huge flat cells array (not needed for the UI demo)
    qres_trim = {k: v for k, v in qres.items() if k != "cells_4w"}
    qres_trim["question"] = qres["question"]
    qres_trim["responses"] = [
        {k: r.get(k) for k in ("model_id", "measured_at", "week_start", "route", "search_location", "response_text", "entities", "citations", "status")}
        for r in qres["responses"]
    ]

    key = detail["category"]["key"]
    snap = {
        "schema": "citemap-demo-snapshot/1",
        "attribution": "출처: GenRank.com",
        "source": "GenRank.com API v2 (https://www.genrank.com/api/v2)",
        "built_at_kst": "2026-12-21T11:15:00+09:00",
        "week_start": rankings["week_start"],
        "previous_week": rankings["previous_week"],
        "methodology_version": rankings["methodology_version"],
        "models": [
            {k: m.get(k) for k in ("model_id", "name", "provider", "weight", "web_search", "collection")}
            for m in models["models"]
        ],
        "latest_run": runs["runs"][0] if runs.get("runs") else None,
        "categories": {
            key: {
                "detail": {k: detail.get(k) for k in ("category", "ancestors", "children", "rollup")},
                "rankings": {k: rankings.get(k) for k in ("week_start", "previous_week", "methodology_version", "total", "rankings")},
                "history": {k: history.get(k) for k in ("weeks", "entities", "points")},
                "graph": graph,
                "matrix": matrix,
                "questions": {k: questions.get(k) for k in ("category", "total", "questions")},
                "citations": citations,
                "featured_question": "home-vacuums-best-cordless-stick",
                "domain_entity_check": {
                    "domain": "nosearch.com",
                    "query": "/entities/search?language=ko&domain=nosearch.com",
                    "entities": dom_check_json.get("entities", []),
                },
                "question_results": {"home-vacuums-best-cordless-stick": qres_trim},
                "featured_entity": "b1e00c62-180d-4eb2-a46b-cb26f3a29d6b",
                "entity_overview": overview,
                "entity_graph": ent_graph,
                "entity_detail": {
                    "entity": ent_detail.get("entity"),
                    "questions": ent_detail.get("questions"),
                    "peers": ent_detail.get("peers"),
                },
            }
        },
    }
    out.write_text(json.dumps(snap, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size/1024:.1f} KB)")

if __name__ == "__main__":
    main()
