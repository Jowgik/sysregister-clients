"""The membership atom in the Python SDK (design.md section 3): the member kinds read from the definitions file by name, and the bodies of a
node begun, a join and a leave. That the front and the engine accept them, a unit of a kind the node does not name is refused JG1348 and
the members are read back by kind is proved against a running front (crates/front/tests/def_membership).
"""

from __future__ import annotations

import json

import pytest

from sysregister.body import print_body
from sysregister.definitions import DefinitionsUnreadable
from sysregister.ids import issue_id
from sysregister.membership import NodeKind, begin_node_body, join_body, leave_body, member_kinds_of
from sysregister.names import attribute_of

DEFINITIONS = """{"kinds":[
  {"name":"Deal","atom":"membership","access":"open","state":"stage","first":"open","steps":[],
   "facts":[{"name":"stage","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":4,"format":["letter"],"choices":{"only":["open"]}}}],
   "membership":{"node_states":["open"],"member_states":["active"],"member_kinds":["Sale","Vehicle","Buyer"],
   "counts":[{"node_state":"open","member_state":"active","per_node":{"type":"at_most","n":3},"per_member":{"type":"any"}}],
   "pairs":"once","duplicates":"refused","direction":"flat"}},
  {"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[]}
]}"""


def test_a_kinds_member_kinds_are_read_by_name_in_the_files_order() -> None:
    assert member_kinds_of(DEFINITIONS, "Deal") == ["Sale", "Vehicle", "Buyer"]
    assert member_kinds_of(DEFINITIONS, "Note") == []
    with pytest.raises(DefinitionsUnreadable):
        member_kinds_of(DEFINITIONS, "Invoice")
    with pytest.raises(DefinitionsUnreadable):
        member_kinds_of('{"kinds":[{"name":"Deal","membership":{"member_kinds":"Sale"}}]}', "Deal")


def test_a_node_begun_a_join_and_a_leave_are_each_one_part_of_one_body() -> None:
    project, sale, vehicle, buyer, node = (issue_id() for _ in range(5))
    begun = begin_node_body(project, "begins a deal", NodeKind("Deal", 1), "stage", "open", sale, [vehicle, buyer])
    assert begun["nodes_begun"] == [
        {
            "first": {"unit": sale},
            "others": [{"unit": vehicle}, {"unit": buyer}],
            "facts": [{"attribute": attribute_of(project, "stage"), "value": {"type": "text", "value": "open"}}],
            "kind": {"name": "Deal", "version": 1},
        }
    ]
    assert begun["joins"] == [] and begun["leaves"] == [] and begun["starts"] == []
    assert join_body("joins", vehicle, node)["joins"] == [{"member": {"unit": vehicle}, "node": node}]
    assert leave_body("leaves", vehicle, node)["leaves"] == [{"member": {"unit": vehicle}, "node": node}]


def test_a_membership_holds_no_role() -> None:
    text = print_body(join_body("joins", issue_id(), issue_id()))
    assert "role" not in text
    assert json.loads(text)["joins"][0]["member"].keys() == {"unit"}
