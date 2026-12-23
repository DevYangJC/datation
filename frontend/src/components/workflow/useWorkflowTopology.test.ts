import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useWorkflowTopology, RETRY_DELAY_MS, MAX_ATTEMPTS } from './useWorkflowTopology';

const PAYLOAD = { nodes: [{ id: '__start__', name: '__start__' }], edges: [] };

const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('useWorkflowTopology', () => {
    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('loads the topology from the backend', async () => {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(PAYLOAD));
        vi.stubGlobal('fetch', fetchMock);

        const { result } = renderHook(() => useWorkflowTopology());
        await flush();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0][0]).toMatch(/\/graph\/structure$/);
        expect(result.current.topology).toEqual(PAYLOAD);
        expect(result.current.error).toBeNull();
        expect(result.current.loading).toBe(false);
    });

    it('keeps retrying while the backend is still starting', async () => {
        vi.useFakeTimers();
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ detail: '系统正在启动' }, 503))
            .mockResolvedValueOnce(jsonResponse({ detail: '系统正在启动' }, 503))
            .mockResolvedValueOnce(jsonResponse(PAYLOAD));
        vi.stubGlobal('fetch', fetchMock);

        const { result } = renderHook(() => useWorkflowTopology());
        await flush();

        // Still booting: nothing to show yet, and no error to bother the user with.
        expect(result.current.topology).toBeNull();
        expect(result.current.error).toBeNull();

        await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS); });
        await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS); });

        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(result.current.topology).toEqual(PAYLOAD);
    });

    it('reports the error once the backend stays unavailable', async () => {
        vi.useFakeTimers();
        // A response body can be read once, so every attempt needs its own response.
        const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ detail: '系统正在启动' }, 503));
        vi.stubGlobal('fetch', fetchMock);

        const { result } = renderHook(() => useWorkflowTopology());
        await flush();
        for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
            await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS); });
        }

        expect(fetchMock).toHaveBeenCalledTimes(MAX_ATTEMPTS);
        expect(result.current.error).toBe('系统正在启动');
        expect(result.current.loading).toBe(false);
        expect(result.current.topology).toBeNull();

        // It stops retrying on its own after that.
        await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS * 3); });
        expect(fetchMock).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    });

    it('reloads on request', async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse(PAYLOAD))
            .mockResolvedValueOnce(jsonResponse({ nodes: [], edges: [] }));
        vi.stubGlobal('fetch', fetchMock);
        const { result } = renderHook(() => useWorkflowTopology());
        await flush();
        expect(result.current.topology).toEqual(PAYLOAD);

        act(() => { result.current.reload(); });
        await flush();

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(result.current.topology).toEqual({ nodes: [], edges: [] });
    });
});
