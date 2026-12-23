import asyncio

from mcp.types import CallToolResult, TextContent, Tool

from datation import mcp_schema


def _tool(name, properties=None, required=None):
    schema = {"type": "object", "properties": properties or {}}
    if required:
        schema["required"] = required
    return Tool(name=name, description="", inputSchema=schema)


class _ListToolsResult:
    def __init__(self, tools):
        self.tools = tools


class FakeSession:
    """Minimal stand-in for mcp ClientSession; responses mirror real server payloads."""

    def __init__(self, tools, responder):
        self._tools = tools
        self._responder = responder
        self.calls = []

    async def list_tools(self):
        return _ListToolsResult(self._tools)

    async def call_tool(self, name, arguments=None):
        args = dict(arguments or {})
        self.calls.append((name, args))
        reply = self._responder(name, args)
        if isinstance(reply, CallToolResult):
            return reply
        return CallToolResult(
            content=[TextContent(type="text", text=reply)], isError=False
        )


SQLITE_STYLE_TOOLS = [
    _tool("read-query", {"query": {"type": "string"}}, ["query"]),
    _tool("list-tables"),
    _tool("describe-table", {"table_name": {"type": "string"}}, ["table_name"]),
]

SQLITE_STYLE_LIST_OUTPUT = (
    "[{'name': 'orders'}, {'name': 'sqlite_sequence'}, {'name': 'customers'}]"
)

SQLITE_STYLE_ORDERS_COLUMNS = (
    "[{'cid': 0, 'name': 'order_id', 'type': 'INTEGER', 'notnull': 0, 'dflt_value': None, 'pk': 1}, "
    "{'cid': 1, 'name': 'customer_id', 'type': 'INTEGER', 'notnull': 1, 'dflt_value': None, 'pk': 0}, "
    "{'cid': 2, 'name': 'status', 'type': 'TEXT', 'notnull': 0, 'dflt_value': \"'completed'\", 'pk': 0}]"
)

SQLITE_STYLE_CUSTOMERS_COLUMNS = (
    "[{'cid': 0, 'name': 'customer_id', 'type': 'INTEGER', 'notnull': 0, 'dflt_value': None, 'pk': 1}]"
)


def sqlite_style_responder(name, args):
    if name == "list-tables":
        return SQLITE_STYLE_LIST_OUTPUT
    if name == "describe-table":
        if args.get("table_name") == "orders":
            return SQLITE_STYLE_ORDERS_COLUMNS
        return SQLITE_STYLE_CUSTOMERS_COLUMNS
    if name == "read-query":
        query = args.get("query", "")
        if '"orders"' in query:
            return "[{'cnt': 200}]"
        if '"customers"' in query:
            return "[{'cnt': 20}]"
    return "[]"


def test_parse_list_tables_accepts_common_shapes():
    cases = [
        ("[\"orders\", \"items\"]", ["orders", "items"]),
        ("[{\"table_name\": \"orders\"}]", ["orders"]),
        ("{\"tables\": [{\"name\": \"orders\"}]}", ["orders"]),
        ("[]", []),
        ("no structured data here", None),
    ]
    for text, expected in cases:
        assert mcp_schema.parse_list_tables(text) == expected, text


def test_parse_describe_table_normalizes_alternate_keys():
    text = (
        "[{\"column_name\": \"id\", \"data_type\": \"integer\", \"is_nullable\": \"NO\", "
        "\"primary_key\": \"YES\", \"column_default\": \"0\"}]"
    )
    assert mcp_schema.parse_describe_table(text) == [
        {
            "name": "id",
            "type": "integer",
            "nullable": False,
            "primary_key": True,
            "default": "0",
        }
    ]


def test_parse_describe_table_accepts_wrapped_and_single_column_shapes():
    expected = [
        {
            "name": "id",
            "type": "int",
            "nullable": True,
            "primary_key": False,
            "default": None,
        }
    ]

    wrapped = '{"columns": [{"name": "id", "type": "int"}]}'
    assert mcp_schema.parse_describe_table(wrapped) == expected

    single_column = '{"name": "id", "type": "int"}'
    assert mcp_schema.parse_describe_table(single_column) == expected


def test_find_schema_tools_matches_common_names():
    tools = [_tool("list_tables"), _tool("describe_table"), _tool("run_sql")]
    found = mcp_schema.find_schema_tools(tools)
    assert found["list_tables"].name == "list_tables"
    assert found["describe_table"].name == "describe_table"
    assert found["query"].name == "run_sql"

    none_found = mcp_schema.find_schema_tools([_tool("echo")])
    assert none_found["list_tables"] is None
    assert none_found["describe_table"] is None
    assert none_found["query"] is None


def test_find_schema_tools_only_treats_generic_query_tool_as_sql_when_it_says_so():
    search_tool = _tool("query", {"query": {"type": "string"}}, ["query"])
    assert mcp_schema.find_schema_tools([search_tool])["query"] is None

    sql_tool = _tool("query", {"sql_query": {"type": "string"}}, ["sql_query"])
    assert mcp_schema.find_schema_tools([sql_tool])["query"] is sql_tool


def test_probe_sqlite_style_server_returns_tables_columns_and_counts():
    session = FakeSession(SQLITE_STYLE_TOOLS, sqlite_style_responder)
    result = asyncio.run(mcp_schema.probe_server_schema(session))

    assert result["supported"] is True
    assert [t["name"] for t in result["tables"]] == ["orders", "customers"]
    # sqlite_sequence is an internal table and must be hidden
    assert "sqlite_sequence" not in [t["name"] for t in result["tables"]]

    orders = result["tables"][0]
    assert orders["row_count"] == 200
    assert orders["error"] is None
    assert orders["columns"] == [
        {
            "name": "order_id",
            "type": "INTEGER",
            "nullable": True,
            "primary_key": True,
            "default": None,
        },
        {
            "name": "customer_id",
            "type": "INTEGER",
            "nullable": False,
            "primary_key": False,
            "default": None,
        },
        {
            "name": "status",
            "type": "TEXT",
            "nullable": True,
            "primary_key": False,
            "default": "'completed'",
        },
    ]

    customers = result["tables"][1]
    assert customers["row_count"] == 20
    assert customers["columns"] == [
        {
            "name": "customer_id",
            "type": "INTEGER",
            "nullable": True,
            "primary_key": True,
            "default": None,
        }
    ]


def test_probe_uses_alternate_argument_names_from_schema():
    tools = [
        _tool("show_tables"),
        _tool("table_schema", {"table": {"type": "string"}}, ["table"]),
        _tool("run_sql", {"sql": {"type": "string"}}, ["sql"]),
    ]

    def responder(name, args):
        if name == "show_tables":
            return '[{"name": "events"}]'
        if name == "table_schema":
            assert args == {"table": "events"}
            return '[{"name": "id", "type": "int", "nullable": False, "primary_key": True}]'
        if name == "run_sql":
            assert args == {"sql": 'SELECT COUNT(*) AS cnt FROM "events"'}
            return '[{"cnt": 7}]'
        return "[]"

    session = FakeSession(tools, responder)
    result = asyncio.run(mcp_schema.probe_server_schema(session))

    assert result["supported"] is True
    assert result["tables"] == [
        {
            "name": "events",
            "row_count": 7,
            "columns": [
                {
                    "name": "id",
                    "type": "int",
                    "nullable": False,
                    "primary_key": True,
                    "default": None,
                }
            ],
            "error": None,
            "detail": None,
        }
    ]


def test_probe_without_schema_tools_reports_unsupported():
    session = FakeSession([_tool("echo")], lambda name, args: "ok")
    result = asyncio.run(mcp_schema.probe_server_schema(session))

    assert result["supported"] is False
    assert result["tables"] == []
    assert result["reason"]


def test_probe_skips_row_counts_when_disabled():
    session = FakeSession(SQLITE_STYLE_TOOLS, sqlite_style_responder)
    result = asyncio.run(
        mcp_schema.probe_server_schema(session, include_row_counts=False)
    )

    assert [t["row_count"] for t in result["tables"]] == [None, None]
    assert all(name != "read-query" for name, _ in session.calls)


def test_probe_records_per_table_error_when_describe_fails():
    def responder(name, args):
        if name == "list-tables":
            return SQLITE_STYLE_LIST_OUTPUT
        if name == "describe-table":
            if args.get("table_name") == "orders":
                return SQLITE_STYLE_ORDERS_COLUMNS
            return CallToolResult(
                content=[TextContent(type="text", text="no such table: customers")],
                isError=True,
            )
        if name == "read-query":
            return "[{'cnt': 5}]"
        return "[]"

    session = FakeSession(SQLITE_STYLE_TOOLS, responder)
    result = asyncio.run(mcp_schema.probe_server_schema(session))

    assert result["supported"] is True
    orders, customers = result["tables"]
    assert orders["error"] is None
    assert len(orders["columns"]) == 3
    assert customers["error"]
    assert customers["columns"] == []


def test_probe_leaves_row_count_empty_when_the_count_query_fails():
    def responder(name, args):
        if name == "list-tables":
            return SQLITE_STYLE_LIST_OUTPUT
        if name == "describe-table":
            return SQLITE_STYLE_CUSTOMERS_COLUMNS
        if name == "read-query":
            if '"orders"' in args.get("query", ""):
                return CallToolResult(
                    content=[TextContent(type="text", text="permission denied")],
                    isError=True,
                )
            return "query refused"
        return "[]"

    session = FakeSession(SQLITE_STYLE_TOOLS, responder)
    result = asyncio.run(mcp_schema.probe_server_schema(session))

    assert result["supported"] is True
    assert [(t["name"], t["row_count"], t["error"]) for t in result["tables"]] == [
        ("orders", None, None),
        ("customers", None, None),
    ]


def test_probe_reports_unsupported_when_list_output_is_unparsable():
    def responder(name, args):
        if name == "list-tables":
            return "There are some tables, trust me"
        return "[]"

    session = FakeSession(SQLITE_STYLE_TOOLS, responder)
    result = asyncio.run(mcp_schema.probe_server_schema(session))

    assert result["supported"] is False
    assert result["tables"] == []
    assert result["reason"]


def test_resolve_server_session_returns_the_connected_session():
    session = object()

    resolved = mcp_schema.resolve_server_session(
        "db", {"db": session}, {"db": {"status": "connected", "error": None}}
    )

    assert resolved == (session, None)


def test_resolve_server_session_reports_an_unconfigured_server():
    _, failure = mcp_schema.resolve_server_session("nope", {}, {})

    assert failure[0] == 404


def test_resolve_server_session_reports_a_disconnected_server_with_its_error():
    _, failure = mcp_schema.resolve_server_session(
        "db", {}, {"db": {"status": "error", "error": "boom"}}
    )

    assert failure[0] == 503
    assert "boom" in failure[1]
