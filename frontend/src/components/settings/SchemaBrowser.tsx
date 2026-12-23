import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, RefreshCw, Table2 } from 'lucide-react';
import { useTranslation } from '../../i18n/useTranslation';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:18321';

interface McpServerInfo {
  name: string;
  status: string;
  error?: string | null;
}

interface ColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  primary_key: boolean;
  default: string | number | null;
}

interface TableSchema {
  name: string;
  row_count: number | null;
  columns: ColumnInfo[];
  error: string | null;
  detail: string | null;
}

interface SchemaResponse {
  supported: boolean;
  reason: string | null;
  detail: string | null;
  raw: string | null;
  tables: TableSchema[];
}

// Reason / error codes come from the backend (datation/mcp_schema.py).
const REASON_KEYS: Record<string, string> = {
  missing_tools: 'settings.schema.reason.missing_tools',
  list_failed: 'settings.schema.reason.list_failed',
  unparsable_list: 'settings.schema.reason.unparsable_list',
};

const TABLE_ERROR_KEYS: Record<string, string> = {
  describe_failed: 'settings.schema.tableError.describe_failed',
  unparsable_columns: 'settings.schema.tableError.unparsable_columns',
};

const pickServer = (servers: McpServerInfo[], preferred: string | null): string | null => {
  if (preferred && servers.some((server) => server.name === preferred)) return preferred;
  return servers.find((server) => server.status === 'connected')?.name ?? servers[0]?.name ?? null;
};

const errorMessage = (e: unknown): string =>
  e instanceof Error ? e.message : typeof e === 'string' ? e : String(e);

export const SchemaBrowser: React.FC = () => {
  const { t } = useTranslation();
  const [servers, setServers] = useState<McpServerInfo[]>([]);
  const [selectedServer, setSelectedServer] = useState<string | null>(null);
  const [schema, setSchema] = useState<SchemaResponse | null>(null);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Only the most recent schema request may update the view.
  const requestId = useRef(0);

  const loadServers = useCallback(async (): Promise<McpServerInfo[]> => {
    const res = await fetch(`${API_BASE_URL}/mcp/servers`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return data.servers || [];
  }, []);

  const loadSchema = useCallback(async (server: string) => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    setSchema(null);
    try {
      const res = await fetch(`${API_BASE_URL}/mcp/servers/${encodeURIComponent(server)}/schema`);
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.detail || `HTTP ${res.status}`);
      if (id !== requestId.current) return;
      setSchema(data as SchemaResponse);
      setSelectedTable(data.tables?.[0]?.name ?? null);
    } catch (e) {
      if (id !== requestId.current) return;
      setError(errorMessage(e));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadServers()
      .then((list) => {
        if (cancelled) return;
        setServers(list);
        setSelectedServer(pickServer(list, null));
      })
      .catch((e) => {
        if (cancelled) return;
        setServers([]);
        setError(errorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadServers]);

  const current = servers.find((server) => server.name === selectedServer) ?? null;
  const connected = current?.status === 'connected';

  useEffect(() => {
    if (selectedServer && connected) loadSchema(selectedServer);
  }, [selectedServer, connected, loadSchema]);

  const handleRefresh = useCallback(async () => {
    requestId.current += 1;
    setLoading(true);
    setError(null);

    let list: McpServerInfo[] = [];
    try {
      list = await loadServers();
      setServers(list);
    } catch (e) {
      setServers([]);
      setError(errorMessage(e));
      setLoading(false);
      return;
    }

    const target = pickServer(list, selectedServer);
    const targetConnected = list.some((server) => server.name === target && server.status === 'connected');
    if (target !== selectedServer || targetConnected !== connected) {
      // The selection effect loads the schema once this state change is rendered.
      setSelectedServer(target);
      if (!targetConnected) setLoading(false);
    } else if (target) {
      await loadSchema(target);
    } else {
      setLoading(false);
    }
  }, [loadServers, loadSchema, selectedServer, connected]);

  const tables = schema?.tables ?? [];
  const table = tables.find((item) => item.name === selectedTable) ?? null;

  const renderBody = (): React.ReactNode => {
    if (servers.length === 0) {
      if (loading) return <LoadingRow label={t('settings.schema.loading')} />;
      if (error) return <Notice>{t('settings.schema.loadFailed')}{error}</Notice>;
      return <p className="text-xs text-slate-500">{t('settings.schema.noServers')}</p>;
    }
    if (!connected) {
      return (
        <Notice>
          <span>{t('settings.schema.serverNotConnected')}</span>
          {current?.error && <span className="font-mono text-[11px] break-all">{current.error}</span>}
        </Notice>
      );
    }
    if (loading && !schema) return <LoadingRow label={t('settings.schema.loading')} />;
    if (error) return <Notice>{t('settings.schema.loadFailed')}{error}</Notice>;
    if (!schema) return null;

    if (!schema.supported) {
      return (
        <Notice>
          <span>{t(REASON_KEYS[schema.reason ?? ''] ?? 'settings.schema.reason.list_failed')}</span>
          {schema.detail && <span className="font-mono text-[11px] text-slate-500 break-all">{schema.detail}</span>}
          {schema.raw && (
            <details className="text-slate-500">
              <summary className="cursor-pointer">{t('settings.schema.rawOutput')}</summary>
              <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px]">{schema.raw}</pre>
            </details>
          )}
        </Notice>
      );
    }
    if (tables.length === 0) return <p className="text-xs text-slate-500">{t('settings.schema.noTables')}</p>;

    return (
      <div className="flex flex-col sm:flex-row gap-3 sm:h-72">
        <div className="sm:w-48 shrink-0 max-h-56 sm:max-h-none overflow-y-auto rounded-lg border border-slate-200 bg-slate-50">
          {tables.map((item) => {
            const active = item.name === selectedTable;
            return (
              <button
                key={item.name}
                onClick={() => setSelectedTable(item.name)}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left border-b border-slate-100 last:border-b-0 transition-colors ${
                  active ? 'bg-violet-50 text-violet-700' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span className="font-mono text-xs truncate">{item.name}</span>
                <span className="text-[10px] text-slate-400 tabular-nums shrink-0">{item.row_count ?? '—'}</span>
              </button>
            );
          })}
        </div>

        <div className="flex-1 min-w-0 flex flex-col max-h-72 sm:max-h-none rounded-lg border border-slate-200 overflow-hidden">
          {!table ? (
            <div className="p-4 text-xs text-slate-400">{t('settings.schema.selectTable')}</div>
          ) : (
            <>
              <div className="shrink-0 flex items-baseline justify-between gap-2 px-3 py-2 border-b border-slate-100 bg-slate-50">
                <span className="font-mono text-xs font-semibold text-slate-700 truncate">{table.name}</span>
                <span className="text-[11px] text-slate-400 shrink-0">
                  {table.row_count === null ? t('settings.schema.rowsUnknown') : `${table.row_count} ${t('settings.schema.rows')}`}
                </span>
              </div>
              {table.error ? (
                <div className="p-3 flex flex-col gap-1 text-xs text-red-600 overflow-auto">
                  <span className="flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {t(TABLE_ERROR_KEYS[table.error] ?? 'settings.schema.tableError.describe_failed')}
                  </span>
                  {table.detail && <span className="font-mono text-[11px] text-slate-500 break-all">{table.detail}</span>}
                </div>
              ) : (
                <div className="flex-1 min-h-0 overflow-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-slate-400 border-b border-slate-100">
                        <th className="px-3 py-1.5 font-medium">{t('settings.schema.columns')}</th>
                        <th className="px-3 py-1.5 font-medium">{t('settings.schema.type')}</th>
                        <th className="px-3 py-1.5 font-medium">{t('settings.schema.nullable')}</th>
                        <th className="px-3 py-1.5 font-medium">{t('settings.schema.primaryKey')}</th>
                        <th className="px-3 py-1.5 font-medium">{t('settings.schema.defaultValue')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {table.columns.map((column) => (
                        <tr key={column.name} className="border-b border-slate-50 last:border-b-0">
                          <td className="px-3 py-1.5 font-mono text-slate-700 whitespace-nowrap">{column.name}</td>
                          <td className="px-3 py-1.5 font-mono text-slate-500 whitespace-nowrap">{column.type || '—'}</td>
                          <td className="px-3 py-1.5 text-slate-500">{column.nullable ? t('settings.schema.yes') : t('settings.schema.no')}</td>
                          <td className="px-3 py-1.5 text-slate-500">
                            {column.primary_key && <span className="text-amber-500" title={t('settings.schema.primaryKey')}>●</span>}
                          </td>
                          <td className="px-3 py-1.5 font-mono text-slate-500">{column.default === null ? '—' : String(column.default)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="mb-4 rounded-xl border border-slate-200 overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-slate-100">
        <div className="flex items-center gap-2 min-w-0">
          <Table2 className="w-4 h-4 text-violet-500 shrink-0" />
          <span className="text-sm font-semibold text-slate-700">{t('settings.schema.title')}</span>
        </div>
        <div className="flex items-center gap-2">
          {current && (
            <>
              {servers.length > 1 ? (
                <select
                  value={current.name}
                  onChange={(e) => setSelectedServer(e.target.value)}
                  className="max-w-[180px] text-xs border border-slate-200 rounded-md px-2 py-1 bg-white text-slate-700"
                >
                  {servers.map((server) => (
                    <option key={server.name} value={server.name}>{server.name}</option>
                  ))}
                </select>
              ) : (
                <span className="font-mono text-xs text-slate-700 truncate max-w-[180px]">{current.name}</span>
              )}
              <span className={`flex items-center gap-1 text-[11px] ${connected ? 'text-emerald-600' : 'text-red-500'}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-red-400'}`} />
                {connected ? t('settings.schema.connected') : t('settings.schema.disconnected')}
              </span>
            </>
          )}
          <button
            onClick={handleRefresh}
            disabled={!current || loading}
            title={t('settings.schema.refresh')}
            className="text-slate-500 hover:text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed p-1.5 rounded hover:bg-slate-100 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>
      <div className="p-3">{renderBody()}</div>
    </div>
  );
};

const LoadingRow: React.FC<{ label: string }> = ({ label }) => (
  <div className="flex items-center justify-center h-20 text-slate-400 gap-2">
    <Loader2 className="w-4 h-4 animate-spin text-violet-500" />
    <span className="text-xs">{label}</span>
  </div>
);

const Notice: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex flex-col gap-1 bg-red-50 text-red-600 p-2.5 rounded-lg text-xs border border-red-200">
    {children}
  </div>
);
