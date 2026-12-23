"""Export a compiled LangGraph workflow as structured JSON.

The workflow page renders this topology as an interactive graph, so the
shape is a stable contract with the frontend:

- nodes carry the LangGraph node ``id`` plus a display ``name``;
- nested steps keep LangGraph's ``Parent:child`` id convention, which the
  frontend relies on to group steps under their agent;
- edge metadata is normalized to a boolean ``conditional`` and an optional
  ``label``.
"""


def _edge_fields(data):
    """Normalize edge data, which LangGraph does not keep uniform.

    Depending on how an edge was declared, ``data`` is ``None``, a bare
    ``True``/``False`` branch flag, a branch label string, or a dict.
    """
    if isinstance(data, str):
        return {"conditional": True, "label": data}
    if isinstance(data, dict):
        label = data.get("label")
        return {
            "conditional": bool(data.get("conditional")),
            "label": label if isinstance(label, str) else None,
        }
    return {"conditional": bool(data), "label": None}


def graph_to_structure(graph):
    """Return ``{"nodes": [...], "edges": [...]}`` for a drawable graph.

    ``graph`` is the object returned by ``compiled.get_graph(xray=True)``.
    """
    nodes = [
        {"id": node_id, "name": getattr(node, "name", None) or node_id}
        for node_id, node in graph.nodes.items()
    ]
    edges = [
        {"source": edge.source, "target": edge.target, **_edge_fields(getattr(edge, "data", None))}
        for edge in graph.edges
    ]
    return {"nodes": nodes, "edges": edges}
