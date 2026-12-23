"""Read-only schema discovery for MCP data sources.

MCP servers expose table listings through ordinary tools whose names and
payload formats vary between implementations. This module recognises the
common conventions (``list-tables`` / ``describe-table`` / ``read-query``
and their variants) and normalises their text payloads into one shape.

Nothing here writes to the data source: the only statement ever executed
is a ``SELECT COUNT(*)``.
"""

import ast
import asyncio
import json
import re

# Normalised tool names (lower-case, separators removed), most specific first.
LIST_TABLES_TOOL_NAMES = ("listtables", "showtables", "gettables")
DESCRIBE_TABLE_TOOL_NAMES = (
    "describetable",
    "describetables",
    "tableschema",
    "gettableschema",
)
QUERY_TOOL_NAMES = (
    "readquery",
    "readonlyquery",
    "selectquery",
    "sqlquery",
    "runsql",
    "executesql",
    "query",
    "runquery",
    "executequery",
)
# Names generic enough that only a tool which mentions SQL may be used.
GENERIC_QUERY_TOOL_NAMES = frozenset({"query", "runquery", "executequery"})

HIDDEN_TABLE_PREFIXES = ("sqlite_",)

_NAME_KEYS = ("name", "table_name", "tablename", "table")
_COLUMN_NAME_KEYS = ("name", "column_name", "columnname", "column", "field")
_TYPE_KEYS = ("type", "data_type", "datatype", "column_type", "udt_name")
_PRIMARY_KEY_KEYS = ("pk", "primary_key", "is_primary_key")
_DEFAULT_KEYS = ("dflt_value", "default", "column_default", "default_value")
_TABLE_ARG_KEYS = ("table_name", "tablename", "table", "name")
_QUERY_ARG_KEYS = ("query", "sql", "sql_query", "statement")

_REASON_MISSING_TOOLS = "missing_tools"
_REASON_LIST_FAILED = "list_failed"
_REASON_UNPARSABLE_LIST = "unparsable_list"

_ERROR_DESCRIBE_FAILED = "describe_failed"
_ERROR_UNPARSABLE_COLUMNS = "unparsable_columns"


def _normalize(name):
    return re.sub(r"[^a-z0-9]", "", (name or "").lower())


def _first_value(mapping, keys):
    for key in keys:
        if key in mapping:
            return mapping[key]
    return None


def _truthy(value):
    if isinstance(value, str):
        return value.strip().lower() in ("yes", "true", "1", "on", "t")
    return bool(value)


def _load_structured(text):
    """Parse JSON or a Python-literal payload (many servers ``repr()`` their rows)."""
    if text is None:
        return None
    stripped = text.strip()
    fence = re.search(r"```(?:json|python)?\s*(.*?)```", stripped, flags=re.S)
    if fence:
        stripped = fence.group(1).strip()
    for loader in (json.loads, ast.literal_eval):
        try:
            return loader(stripped)
        except (ValueError, SyntaxError, TypeError, MemoryError, RecursionError):
            continue
    return None


def parse_list_tables(text):
    """Return the table names in a list-tables payload, or None when unreadable."""
    data = _load_structured(text)
    if isinstance(data, dict):
        data = data.get("tables")
    if not isinstance(data, list):
        return None

    names = []
    for item in data:
        if isinstance(item, str):
            name = item
        elif isinstance(item, dict):
            name = _first_value(item, _NAME_KEYS)
        else:
            name = None
        if isinstance(name, str) and name and name not in names:
            names.append(name)
    return names


def _nullable_of(column):
    for key in ("nullable", "is_nullable"):
        if key in column:
            return _truthy(column[key])
    for key in ("notnull", "not_null", "is_not_null"):
        if key in column:
            return not _truthy(column[key])
    return True


def parse_describe_table(text):
    """Normalise a describe-table payload to columns, or None when unreadable."""
    data = _load_structured(text)
    if isinstance(data, dict):
        if isinstance(data.get("columns"), list):
            data = data["columns"]
        elif _first_value(data, _COLUMN_NAME_KEYS):
            data = [data]
    if not isinstance(data, list):
        return None

    columns = []
    for item in data:
        if not isinstance(item, dict):
            continue
        name = _first_value(item, _COLUMN_NAME_KEYS)
        if not isinstance(name, str) or not name:
            continue
        column_type = _first_value(item, _TYPE_KEYS)
        columns.append(
            {
                "name": name,
                "type": "" if column_type is None else str(column_type),
                "nullable": _nullable_of(item),
                "primary_key": _truthy(_first_value(item, _PRIMARY_KEY_KEYS)),
                "default": _first_value(item, _DEFAULT_KEYS),
            }
        )
    return columns or None


def parse_row_count(text):
    """Read a single integer out of a ``SELECT COUNT(*)`` payload."""
    data = _load_structured(text)
    if isinstance(data, list) and data and isinstance(data[0], dict):
        row = data[0]
        value = _first_value(row, ("cnt", "count", "COUNT(*)", "total"))
        if value is None:
            value = next(iter(row.values()), None)
    elif isinstance(data, dict):
        value = next(iter(data.values()), None)
    else:
        value = data
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def find_schema_tools(tools):
    """Pick the list-tables, describe-table and read-only query tools of a server."""
    found = {"list_tables": None, "describe_table": None, "query": None}
    by_name = {}
    for tool in tools or []:
        by_name.setdefault(_normalize(getattr(tool, "name", "")), tool)

    for slot, candidates in (
        ("list_tables", LIST_TABLES_TOOL_NAMES),
        ("describe_table", DESCRIBE_TABLE_TOOL_NAMES),
    ):
        for candidate in candidates:
            if candidate in by_name:
                found[slot] = by_name[candidate]
                break

    for candidate in QUERY_TOOL_NAMES:
        tool = by_name.get(candidate)
        if tool is None:
            continue
        if candidate in GENERIC_QUERY_TOOL_NAMES and not _mentions_sql(tool):
            continue
        found["query"] = tool
        break
    return found


def _mentions_sql(tool):
    properties = (getattr(tool, "inputSchema", None) or {}).get("properties", {}) or {}
    haystack = " ".join(
        [str(getattr(tool, "description", "") or "")] + list(properties)
    ).lower()
    return "sql" in haystack or "select" in haystack


def _argument_for(tool, preferred_keys):
    """Choose the argument name a tool expects, falling back to its only/first property."""
    schema = getattr(tool, "inputSchema", None) or {}
    properties = schema.get("properties", {}) or {}
    if not properties:
        return None
    lowered = {key.lower(): key for key in properties}
    for key in preferred_keys:
        if key in lowered:
            return lowered[key]
    required = schema.get("required") or []
    if required and required[0] in properties:
        return required[0]
    return next(iter(properties))


def _result_text(result):
    parts = []
    for item in getattr(result, "content", None) or []:
        if hasattr(item, "text"):
            parts.append(str(item.text))
        else:
            parts.append(str(getattr(item, "data", item)))
    return "\n".join(parts)


async def _call_tool_text(session, tool, arguments, timeout):
    """Call a tool and return ``(text, None)`` or ``(None, error)``."""
    try:
        result = await asyncio.wait_for(
            session.call_tool(tool.name, arguments=arguments), timeout=timeout
        )
    except asyncio.TimeoutError:
        return None, f"tool {tool.name} timed out after {int(timeout)}s"
    except Exception as exc:  # the server process may die mid-call
        return None, f"tool {tool.name} failed: {type(exc).__name__}: {exc}"
    text = _result_text(result)
    if getattr(result, "isError", False):
        return None, text or f"tool {tool.name} returned an error"
    return text, None


def _unsupported(reason, detail=None, raw=None):
    return {
        "supported": False,
        "reason": reason,
        "detail": detail,
        "raw": raw,
        "tables": [],
    }


async def _row_count(session, tool, argument, table_name, timeout):
    quoted = '"{}"'.format(table_name.replace('"', '""'))
    arguments = {argument: f"SELECT COUNT(*) AS cnt FROM {quoted}"} if argument else {}
    text, error = await _call_tool_text(session, tool, arguments, timeout)
    if error:
        return None
    return parse_row_count(text)


def resolve_server_session(server_name, sessions, server_status):
    """Find a server's live session.

    Returns ``(session, None)`` when connected, otherwise ``(None, (status_code,
    message))`` describing why the schema cannot be read.
    """
    session = sessions.get(server_name)
    if session is not None:
        return session, None
    if server_name not in server_status:
        return None, (404, f"MCP server '{server_name}' is not configured")
    error = (server_status.get(server_name) or {}).get("error")
    return None, (
        503,
        f"MCP server '{server_name}' is not connected: {error or 'unknown error'}",
    )


async def probe_server_schema(session, include_row_counts=True, call_timeout=15.0):
    """Describe every table a connected MCP server exposes.

    Returns ``{"supported", "reason", "detail", "raw", "tables"}``. Each table is
    ``{"name", "row_count", "columns", "error", "detail"}``; a failure on one
    table never hides the others.
    """
    try:
        tools_response = await asyncio.wait_for(
            session.list_tools(), timeout=call_timeout
        )
    except Exception as exc:
        return _unsupported(
            _REASON_LIST_FAILED, f"list_tools failed: {type(exc).__name__}: {exc}"
        )

    schema_tools = find_schema_tools(getattr(tools_response, "tools", None))
    if schema_tools["list_tables"] is None or schema_tools["describe_table"] is None:
        return _unsupported(_REASON_MISSING_TOOLS)

    text, error = await _call_tool_text(
        session, schema_tools["list_tables"], {}, call_timeout
    )
    if error:
        return _unsupported(_REASON_LIST_FAILED, error)
    table_names = parse_list_tables(text)
    if table_names is None:
        return _unsupported(_REASON_UNPARSABLE_LIST, raw=text)

    describe_tool = schema_tools["describe_table"]
    describe_argument = _argument_for(describe_tool, _TABLE_ARG_KEYS)
    query_tool = schema_tools["query"] if include_row_counts else None
    query_argument = _argument_for(query_tool, _QUERY_ARG_KEYS) if query_tool else None

    tables = []
    for name in table_names:
        if name.startswith(HIDDEN_TABLE_PREFIXES):
            continue
        table = {
            "name": name,
            "row_count": None,
            "columns": [],
            "error": None,
            "detail": None,
        }
        arguments = {describe_argument: name} if describe_argument else {}
        columns_text, error = await _call_tool_text(
            session, describe_tool, arguments, call_timeout
        )
        if error:
            table["error"], table["detail"] = _ERROR_DESCRIBE_FAILED, error
        else:
            columns = parse_describe_table(columns_text)
            if columns is None:
                table["error"] = _ERROR_UNPARSABLE_COLUMNS
                table["detail"] = columns_text
            else:
                table["columns"] = columns
        if query_tool:
            table["row_count"] = await _row_count(
                session, query_tool, query_argument, name, call_timeout
            )
        tables.append(table)

    return {"supported": True, "reason": None, "detail": None, "raw": None, "tables": tables}
