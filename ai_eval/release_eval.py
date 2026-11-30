#!/usr/bin/env python3
"""Deterministic release eval on a temporary SQLite profile; no model download required."""
import os
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def check(condition, label):
    if not condition:
        raise AssertionError(label)
    print("PASS", label)


with tempfile.TemporaryDirectory(prefix="anix-release-eval-") as directory:
    os.environ["ANIX_DB_PATH"] = str(Path(directory) / "eval.sqlite3")
    from fastapi import HTTPException
    from python_backend import app as api

    api.set_consent(api.Consent(consent=True))
    first = "date,description,amount,category,transaction_type,statement_start,statement_end,transaction_id\n2026-09-01,Salary,1000,Income,income,2026-09-01,2026-09-30,s1\n2026-09-02,Rent,-400,Housing,expense,2026-09-01,2026-09-30,r1\n2026-11-01,Salary,1200,Income,income,,,s2\n2026-11-02,Rent,-500,Housing,expense,,,r2\n2026-11-03,Refund,25,Other,refund,,,f2\n2026-11-04,Savings transfer,-50,Savings,transfer,,,t2\n"
    imported = api.import_statement(api.ImportRequest(filename="first.csv", csv=first))
    check(imported["importResult"]["periods"] == ["2026-09", "2026-11"], "import provenance and periods")
    replay = api.import_statement(api.ImportRequest(filename="first.csv", csv=first))
    check(replay["importResult"]["replayed"] and replay["analysis"]["count"] == 4, "exact replay does not duplicate rows")
    november = api.get_analysis("2026-11")
    check((november["income"], november["spending"], november["refunds"], november["transfers"], november["net"]) == ("1200.00", "500.00", "25.00", "-50.00", "725.00"), "classified cash flow")
    check(november["comparison"]["status"] == "unavailable", "missing October blocks comparison")
    check(api.get_analysis("2026-10")["coverage"]["status"] == "empty", "empty period stays empty")
    check(api.get_periods()["defaultPeriod"] == "2026-11", "latest posting month default")

    second = "date,description,amount,category,transaction_type\n2026-11-02,Rent,-500,Housing,expense\n"
    api.import_statement(api.ImportRequest(filename="overlap.csv", csv=second))
    november = api.get_analysis("2026-11")
    check(november["spending"] == "1000.00" and november["coverage"]["overlapCandidates"], "overlap warns without silent deduplication")
    row_id = november["transactions"][1]["id"]
    before = november["analysisRevision"]
    api.change_category(row_id, api.Category(category="Other"))
    corrected = api.get_analysis("2026-11")
    check(corrected["analysisRevision"] > before and any(r["corrected_at"] for r in corrected["transactions"]), "correction provenance and revision")
    try:
        api.get_evidence(f"transaction:{row_id}", "2026-11", before)
    except HTTPException as error:
        check(error.status_code == 409, "stale evidence denied")
    else:
        raise AssertionError("stale evidence was served")

    guidance = api.chat(api.Question(question="How should I budget?", period="2026-11"))
    check(guidance["supported"] and any(e["id"].startswith("guidance:") for e in guidance["evidence"]) and guidance["guidanceVersion"] == "1.0", "versioned draft guidance cited")
    unsupported = api.chat(api.Question(question="What is my account balance?", period="2026-11"))
    check(not unsupported["supported"] and not unsupported["evidence"], "unsupported balance question abstains")

    def model_stub(instruction, data, timeout=35, schema=None):
        if "Choose the single" in instruction:
            return {"evidenceId": "spending"}
        return {"supported": True, "text": "Review the recorded net cash flow in the cited evidence.", "evidenceIds": ["cash_flow"]}

    api.model_json = model_stub
    answer = api.chat(api.Question(question="What was my net cash flow?", period="2026-11"))
    check(answer["period"] == "2026-11" and answer["evidence"][0]["period"] == "2026-11", "chat stays in selected period")
    run = api.start_review(api.ReviewRequest(mode="SPENDING", period="2026-11"), idempotency_key="release-eval")
    for _ in range(50):
        result = api.get_review(run["id"])
        if result["status"] not in {"QUEUED", "RUNNING"}:
            break
        time.sleep(.02)
    check(result["status"] == "COMPLETED" and result["period"] == "2026-11" and any(e["id"].startswith("guidance:") for e in result["evidence"]), "review cites period evidence and guidance")

    api.model_json = lambda *args, **kwargs: {"invalid": True}
    fallback = api.start_review(api.ReviewRequest(mode="MONTHLY", period="2026-11"), idempotency_key="release-fallback")
    for _ in range(50):
        fallback_result = api.get_review(fallback["id"])
        if fallback_result["status"] not in {"QUEUED", "RUNNING"}:
            break
        time.sleep(.02)
    check(fallback_result["status"] == "COMPLETED" and fallback_result["proseFallback"] and len(fallback_result["sections"]) == 5, "malformed monthly prose uses cited deterministic fallback")

    def outage(*args, **kwargs):
        raise ConnectionError("model offline")

    api.model_json = outage
    try:
        api.chat(api.Question(question="What was my net cash flow?", period="2026-11"))
    except HTTPException as error:
        check(error.status_code == 503 and api.get_analysis("2026-11")["count"] > 0, "model outage leaves deterministic analysis available")
    else:
        raise AssertionError("model outage was not reported")

    api.set_consent(api.Consent(consent=False))
    try:
        api.get_review(run["id"])
    except HTTPException as error:
        check(error.status_code == 403 and api.get_state()["analysis"]["period"] is None, "withdrawal hides analysis and review")
    else:
        raise AssertionError("withdrawn review was served")
    api.delete_data()
    api.set_consent(api.Consent(consent=True))
    check(api.get_periods()["periods"] == [], "deletion removes imported periods")
    try:
        api.get_review(run["id"])
    except HTTPException as error:
        check(error.status_code == 404, "deletion removes review artifact")
    else:
        raise AssertionError("deleted review was served")
