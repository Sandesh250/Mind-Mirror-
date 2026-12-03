"""RL agent: starts from the decision matrix, never acts at random."""
from __future__ import annotations

import itertools
import json
import random

import pytest

from backend import config
from backend.engines import rl_agent

SCENARIO_3 = dict(score=64, severity="critical", blast=100, branch="hotfix/data-utils")


def _decide(score, severity, *, blast=10, weight=0, secrets=False, branch="feature/x") -> dict:
    return rl_agent.decide(
        {"risk_score": score, "severity": severity, "exposed_secrets": secrets},
        {"user_impact_pct": blast},
        {"weight": weight},
        branch=branch,
    )


def _action(*args, **kwargs) -> str:
    return _decide(*args, **kwargs)["action"]


def _fresh_table() -> None:
    rl_agent.Q_TABLE_PATH.unlink(missing_ok=True)
    rl_agent.reset()


def _saved_table() -> dict:
    return json.loads(rl_agent.Q_TABLE_PATH.read_text(encoding="utf-8"))


# What the decision matrix (the agent before Q-learning) returns for inputs
# whose state has no expert seed. A fresh table has to return the same.
@pytest.mark.parametrize(
    "score, severity, blast, weight, expected",
    [
        (64, "critical", 100, 0, "BLOCK_BUILD"),  # scenario 3
        (70, "critical", 10, 0, "BLOCK_BUILD"),
        (55, "critical", 10, 0, "ALERT_TEAM"),    # severity floor
        (55, "critical", 80, 0, "BLOCK_BUILD"),   # alert escalated by blast radius
        (82, "high", 10, 0, "BLOCK_BUILD"),
        (76, "high", 10, 0, "ALERT_TEAM"),
        (45, "high", 10, 0, "ALERT_TEAM"),
        (30, "high", 10, 0, "SUGGEST_FIX"),       # severity floor
        (36, "high", 10, 4, "ALERT_TEAM"),        # blame weight lifts it past 40
        (90, "medium", 10, 0, "BLOCK_BUILD"),     # suggestion escalated at 85+
        (80, "medium", 10, 0, "SUGGEST_FIX"),
        (60, "low", 10, 0, "PASS"),
    ],
)
def test_fresh_table_matches_the_decision_matrix(score, severity, blast, weight, expected):
    assert _action(score, severity, blast=blast, weight=weight) == expected


def test_expert_seeds_still_take_precedence():
    # Medium severity on a hotfix branch is seeded AUTO_FIX; the matrix alone
    # would say SUGGEST_FIX.
    assert _action(30, "medium", branch="hotfix/x") == "AUTO_FIX"


def test_every_never_visited_state_returns_its_prior():
    seeded = dict(rl_agent._SEED)
    for score, severity, blast, weight, secrets, branch in itertools.product(
        range(101),
        ("low", "medium", "high", "critical"),
        (10, 30, 60, 90),
        (0, 4, 8, 12),
        (False, True),
        ("feature/x", "main", "hotfix/x"),
    ):
        risk = {"risk_score": score, "severity": severity, "exposed_secrets": secrets}
        blast_report, blame = {"user_impact_pct": blast}, {"weight": weight}
        state = rl_agent._state_key(risk, blast_report, blame, branch)
        if state in seeded:
            expected = rl_agent.ACTIONS[seeded[state]]
        else:
            expected = rl_agent.rule_action(risk, blast_report, blame)

        rl_agent.reset()
        got = rl_agent.decide(risk, blast_report, blame, branch=branch)["action"]
        assert got == expected, (score, severity, blast, weight, secrets, branch)


def test_inputs_in_one_band_do_not_share_a_starting_action():
    # Scores 55 and 70 fall in the same risk band, but the matrix alerts on one
    # and blocks the other. Whichever arrives first must not decide the other.
    assert _action(55, "critical") == "ALERT_TEAM"
    assert _action(70, "critical") == "BLOCK_BUILD"
    assert _action(55, "critical") == "ALERT_TEAM"


def test_default_decisions_use_no_randomness(monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError("the RL agent drew a random number")

    for name in ("random", "choice", "randrange"):
        monkeypatch.setattr(rl_agent.random, name, forbidden)

    assert _action(**SCENARIO_3) == "BLOCK_BUILD"
    assert _action(40, "high", blast=67) == "ALERT_TEAM"        # seeded state
    assert _action(10, "low", blast=0, branch="main") == "PASS"  # unseeded state


def test_exploration_learns_without_changing_the_decision(monkeypatch):
    def learned_actions() -> int:
        (row,) = _saved_table()["q"].values()
        return sum(1 for q in row if q != 0)

    for _ in range(10):  # the table is saved every 10 visits
        assert _action(**SCENARIO_3) == "BLOCK_BUILD"
    assert learned_actions() == 1

    _fresh_table()
    monkeypatch.setattr(config, "RL_EXPLORE", True)
    monkeypatch.setattr(rl_agent, "EPS_MAX", 1.0)  # explore on every call
    monkeypatch.setattr(rl_agent, "EPS_MIN", 1.0)
    random.seed(0)
    for _ in range(300):
        assert _action(**SCENARIO_3) == "BLOCK_BUILD"
    assert learned_actions() > 1


def test_learning_away_from_the_prior_is_deterministic():
    # Low severity with a score of 50: the matrix passes it, but the reward
    # function penalises PASS there, so repeated visits move the agent off the
    # prior. It takes the smallest step up in caution, the same way every run.
    def run() -> list[str]:
        _fresh_table()
        return [_action(50, "low") for _ in range(30)]

    first = run()
    assert first == run()
    assert first[0] == "PASS"
    assert first[-1] == "STAGED_DEPLOY"


def test_table_survives_a_restart():
    for _ in range(10):
        _action(**SCENARIO_3)
    assert _saved_table()["format"] == rl_agent.TABLE_FORMAT

    rl_agent.reset()  # as if the process restarted
    decision = _decide(**SCENARIO_3)
    assert decision["action"] == "BLOCK_BUILD"
    assert "visits=11" in decision["model"]


def test_table_written_before_priors_is_ignored():
    # The earlier agent picked its first action in an unseen state at random.
    # Here it tried SUGGEST_FIX on scenario 3 and kept the small reward.
    rl_agent.Q_TABLE_PATH.write_text(
        json.dumps({"q": {"2,3,3,0,0,2": [0, 0.045, 0, 0, 0, 0]}, "visits": 7}),
        encoding="utf-8",
    )
    rl_agent.reset()
    decision = _decide(**SCENARIO_3)
    assert decision["action"] == "BLOCK_BUILD"
    assert "visits=1)" in decision["model"]
