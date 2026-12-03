"""The evaluation kit (eval/): dataset, labelling page, mappings, statistics."""
from __future__ import annotations

import json
import re
import sys
import typing
from collections import Counter
from pathlib import Path

import pytest

from backend import schemas
from eval import agreement, build_dataset
from eval import common as C

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(scope="module")
def items() -> list[dict]:
    return C.load_items()


def test_dataset_is_balanced_and_independent(items):
    assert [it["id"] for it in items] == [f"MM-{i:03d}" for i in range(1, 161)]
    assert Counter(it["version"] for it in items) == {"vulnerable": 80, "fixed": 80}
    assert len({it["commit_url"] for it in items}) == len(items)          # one function per commit
    assert max(Counter(it["repo"] for it in items).values()) <= build_dataset.PER_REPO_CAP


def test_no_item_gives_its_answer_away(items):
    for it in items:
        assert not build_dataset.ADVISORY.search(it["code"]), it["id"]


def test_labelling_page_holds_no_answers(items):
    page = (ROOT / "eval" / "labelling" / "label.html").read_text(encoding="utf-8")
    data = json.loads(re.search(r'<script id="data" type="application/json">(.*?)</script>', page, re.S)
                      .group(1).replace("<\\/", "</"))
    assert {k for it in data["items"] for k in it} == {"id", "repo", "file", "lines", "code"}
    assert [it["code"] for it in data["items"]] == [it["code"] for it in items]


def test_every_system_action_has_a_class():
    actions = set(typing.get_args(schemas.Action))
    assert actions and actions == set(C.ACTION_CLASS)
    assert set(C.ACTION_CLASS.values()) == set(C.CLASSES)


def test_kappa_matches_textbook_values():
    a = ["PASS"] * 25 + ["FLAG"] * 25
    b = ["PASS"] * 20 + ["FLAG"] * 5 + ["PASS"] * 10 + ["FLAG"] * 15
    assert agreement.kappa(a, b, classes=("PASS", "FLAG")) == pytest.approx(0.4)
    same = ["PASS", "FIX", "BLOCK"] * 4
    assert agreement.kappa(same, same) == 1.0
    assert agreement.kappa(same, same, weighted=True) == 1.0


def test_mcnemar_exact():
    assert C.mcnemar_exact([False] * 5, [True] * 5)["p"] == pytest.approx(2 / 32)
    assert C.mcnemar_exact([True, False], [True, False])["p"] == 1.0


def test_no_llm_run_writes_a_summary(tmp_path, monkeypatch):
    from eval import run_eval
    monkeypatch.setattr(sys, "argv", ["run_eval", "--no-llm", "--limit", "8", "--out", str(tmp_path)])
    run_eval.main()
    summary = (tmp_path / "summary.md").read_text(encoding="utf-8")
    assert "| scanner | 8 |" in summary and "llm_scan" not in summary
