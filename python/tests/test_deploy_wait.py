"""The deploy waits for the sealer itself: while an answer names kinds that wait and nothing is left to sign, the same call is sent again, at most
ceil(timeout / interval) times, so the count of calls reads the same on any machine."""

from __future__ import annotations

from sysregister.developer import DeployProgress, DeployTimedOut, Done, Refused
from sysregister.ids import issue_id

from .test_developer import DEFINITIONS, ENV_WALL, DeployFront, connect, deploy_answer


def test_kinds_that_wait_for_the_sealer_and_then_are_done_end_as_done_after_two_calls_and_the_progress_is_told_once() -> None:
    front = DeployFront([(200, deploy_answer(sealing=["Note"])), (200, deploy_answer(done=True))])
    told: list[DeployProgress] = []
    outcome = connect(front).deploy(DEFINITIONS, "sandbox", interval=0.001, timeout=0.05, on_progress=told.append)
    assert isinstance(outcome, Done) and outcome.calls == 2 and len(front.bodies) == 2
    assert told == [DeployProgress(("Note",))]


def test_kinds_that_wait_for_the_sealer_and_then_a_refusal_end_as_refused() -> None:
    refused = {"wall": ENV_WALL, "code": "JG0900", "transaction": issue_id(), "units": [issue_id()]}
    front = DeployFront([(200, deploy_answer(sealing=["Note"])), (409, deploy_answer(refused=refused))])
    outcome = connect(front).deploy(DEFINITIONS, "sandbox", interval=0.001, timeout=0.05)
    assert isinstance(outcome, Refused) and outcome.refusal.code == "JG0900" and outcome.calls == 2


def test_kinds_that_wait_for_the_sealer_for_ever_end_as_timed_out_after_exactly_ceil_of_timeout_over_interval_calls() -> None:
    front = DeployFront([(200, deploy_answer(sealing=["Note"])) for _ in range(50)])
    outcome = connect(front).deploy(DEFINITIONS, "sandbox", interval=0.001, timeout=0.005)
    assert isinstance(outcome, DeployTimedOut) and outcome.kinds == ("Note",) and outcome.calls == 5 and len(front.bodies) == 5
