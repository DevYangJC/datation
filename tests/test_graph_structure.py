"""Tests for exporting the LangGraph workflow topology as structured JSON."""

import pytest
from fastapi import HTTPException
from typing_extensions import TypedDict

from datation.graph_structure import graph_to_structure


class _FakeNode:
    def __init__(self, name):
        self.name = name


class _FakeEdge:
    def __init__(self, source, target, data=None):
        self.source = source
        self.target = target
        self.data = data


class _FakeGraph:
    def __init__(self, nodes, edges):
        self.nodes = nodes
        self.edges = edges


def _structure_for(edges):
    ids = {e.source for e in edges} | {e.target for e in edges}
    graph = _FakeGraph({node_id: _FakeNode(node_id) for node_id in ids}, edges)
    return graph_to_structure(graph)


def test_nodes_carry_id_and_display_name():
    graph = _FakeGraph({"__start__": _FakeNode("__start__"), "Supervisor": _FakeNode("Supervisor")}, [])

    result = graph_to_structure(graph)

    assert result["nodes"] == [
        {"id": "__start__", "name": "__start__"},
        {"id": "Supervisor", "name": "Supervisor"},
    ]


def test_node_name_falls_back_to_id_when_missing():
    class _Nameless:
        pass

    result = graph_to_structure(_FakeGraph({"planner": _Nameless()}, []))

    assert result["nodes"] == [{"id": "planner", "name": "planner"}]


@pytest.mark.parametrize("data, expected", [
    (None, {"conditional": False, "label": None}),
    (False, {"conditional": False, "label": None}),
    (True, {"conditional": True, "label": None}),
    ("FINISH", {"conditional": True, "label": "FINISH"}),
    ({"conditional": False}, {"conditional": False, "label": None}),
    ({"conditional": True, "label": "replan"}, {"conditional": True, "label": "replan"}),
])
def test_edge_data_is_normalized(data, expected):
    result = _structure_for([_FakeEdge("reviewer", "__end__", data)])

    assert result["edges"] == [{"source": "reviewer", "target": "__end__", **expected}]


def test_output_is_json_serializable():
    import json

    result = _structure_for([_FakeEdge("a", "b", {"conditional": True, "label": "x"})])

    assert json.loads(json.dumps(result)) == result


# ---- Against a real compiled LangGraph ----

class _State(TypedDict, total=False):
    value: int


def _compile_graph():
    from langgraph.graph import StateGraph, START, END

    def worker(state):
        return {"value": 1}

    def top(state):
        return {"value": 2}

    sub = StateGraph(_State)
    sub.add_node("worker", worker)
    sub.add_edge(START, "worker")
    sub.add_edge("worker", END)

    graph = StateGraph(_State)
    graph.add_node("top", top)
    graph.add_node("Sub", sub.compile())
    graph.add_edge(START, "top")
    graph.add_conditional_edges("top", lambda state: "next", {"next": "Sub", "stop": END})
    graph.add_edge("Sub", "top")
    return graph.compile()


def test_nested_nodes_use_parent_colon_child_ids():
    # The frontend groups nested steps by splitting ids on ":" and taking the
    # parent as prefix, so the exported ids must keep LangGraph's convention.
    compiled = _compile_graph()

    result = graph_to_structure(compiled.get_graph(xray=True))

    node_ids = {node["id"] for node in result["nodes"]}
    assert "__start__" in node_ids
    assert "Sub:worker" in node_ids


def test_every_edge_connects_known_nodes():
    compiled = _compile_graph()

    result = graph_to_structure(compiled.get_graph(xray=True))

    node_ids = {node["id"] for node in result["nodes"]}
    assert result["edges"], "expected a non-empty topology"
    for edge in result["edges"]:
        assert edge["source"] in node_ids
        assert edge["target"] in node_ids


# ---- HTTP endpoint ----

def test_endpoint_reports_unavailable_graph_as_503(monkeypatch):
    from api import base

    monkeypatch.setattr(base.state, "agent_app", None)

    with pytest.raises(HTTPException) as exc_info:
        base.get_graph_structure()

    assert exc_info.value.status_code == 503


def test_endpoint_returns_the_xray_topology(monkeypatch):
    from api import base

    monkeypatch.setattr(base.state, "agent_app", _compile_graph())

    result = base.get_graph_structure()

    assert "Sub:worker" in {node["id"] for node in result["nodes"]}
