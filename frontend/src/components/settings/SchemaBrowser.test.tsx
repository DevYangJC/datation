import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchemaBrowser } from './SchemaBrowser';

const CONNECTED = { name: 'seed_demo_db', status: 'connected', error: null };

const ORDERS = {
  name: 'orders',
  row_count: 200,
  error: null,
  detail: null,
  columns: [
    { name: 'order_id', type: 'INTEGER', nullable: true, primary_key: true, default: null },
    { name: 'status', type: 'TEXT', nullable: true, primary_key: false, default: "'completed'" },
  ],
};

const CUSTOMERS = {
  name: 'customers',
  row_count: 20,
  error: null,
  detail: null,
  columns: [
    { name: 'city', type: 'TEXT', nullable: true, primary_key: false, default: null },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

type Route = (url: string) => Response | Promise<Response>;

/** Replace only the network boundary; record every URL the component requests. */
function stubFetch(routes: { servers: Route; schema: Route }) {
  const requested: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith('/mcp/servers')) return routes.servers(url);
      if (/\/mcp\/servers\/[^/]+\/schema$/.test(url)) return routes.schema(url);
      throw new Error(`unexpected request: ${url}`);
    }),
  );
  return requested;
}

function supportedSchema(...tables: object[]) {
  return { supported: true, reason: null, detail: null, raw: null, tables };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  // vitest runs without globals, so Testing Library's automatic cleanup is off
  cleanup();
  vi.unstubAllGlobals();
});

describe('SchemaBrowser', () => {
  it('lists the tables of the first connected server with the columns of the first table', async () => {
    stubFetch({
      servers: () => jsonResponse({ servers: [CONNECTED] }),
      schema: () => jsonResponse(supportedSchema(ORDERS, CUSTOMERS)),
    });

    render(<SchemaBrowser />);

    expect(await screen.findByRole('button', { name: /orders/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /customers/ }).textContent).toMatch(/20/);
    expect(screen.getByRole('button', { name: /orders/ }).textContent).toMatch(/200/);
    expect(screen.getByText('order_id')).toBeTruthy();
    expect(screen.getByText('INTEGER')).toBeTruthy();
    expect(screen.queryByText('city')).toBeNull();
  });

  it('shows the columns of the table that is selected', async () => {
    stubFetch({
      servers: () => jsonResponse({ servers: [CONNECTED] }),
      schema: () => jsonResponse(supportedSchema(ORDERS, CUSTOMERS)),
    });

    render(<SchemaBrowser />);
    fireEvent.click(await screen.findByRole('button', { name: /customers/ }));

    expect(screen.getByText('city')).toBeTruthy();
    expect(screen.queryByText('order_id')).toBeNull();
  });

  it('explains when the server offers no schema tools instead of listing tables', async () => {
    stubFetch({
      servers: () => jsonResponse({ servers: [CONNECTED] }),
      schema: () =>
        jsonResponse({ supported: false, reason: 'missing_tools', detail: null, raw: null, tables: [] }),
    });

    render(<SchemaBrowser />);

    expect(await screen.findByText(/list-tables/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /orders/ })).toBeNull();
  });

  it('does not ask for the schema of a server that is not connected', async () => {
    const requested = stubFetch({
      servers: () =>
        jsonResponse({
          servers: [{ name: 'broken', status: 'error', error: 'Connection timeout after 5s' }],
        }),
      schema: () => {
        throw new Error('schema must not be requested');
      },
    });

    render(<SchemaBrowser />);

    expect(await screen.findByText(/Connection timeout after 5s/)).toBeTruthy();
    expect(requested.filter((url) => url.endsWith('/schema'))).toHaveLength(0);
  });

  it('shows the error the backend returns', async () => {
    stubFetch({
      servers: () => jsonResponse({ servers: [CONNECTED] }),
      schema: () => jsonResponse({ detail: 'tool list-tables timed out' }, 500),
    });

    render(<SchemaBrowser />);

    expect(await screen.findByText(/tool list-tables timed out/)).toBeTruthy();
  });

  it('keeps the schema of the server chosen last when responses arrive out of order', async () => {
    let answerFirstServer: (response: Response) => void = () => {};
    const firstServerIsSlow = new Promise<Response>((resolve) => {
      answerFirstServer = resolve;
    });
    stubFetch({
      servers: () =>
        jsonResponse({
          servers: [
            { name: 'slow', status: 'connected', error: null },
            { name: 'fast', status: 'connected', error: null },
          ],
        }),
      schema: (url) =>
        url.includes('/servers/slow/')
          ? firstServerIsSlow
          : jsonResponse(supportedSchema(CUSTOMERS)),
    });

    render(<SchemaBrowser />);
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'fast' } });
    expect(await screen.findByText('city')).toBeTruthy();

    await act(async () => {
      answerFirstServer(jsonResponse(supportedSchema(ORDERS)));
    });

    expect(screen.getByText('city')).toBeTruthy();
    expect(screen.queryByText('order_id')).toBeNull();
  });
});
