import { useCallback, useEffect, useRef, useState } from 'react';
import type { Topology } from './topology';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:18321';

/** How long to wait before asking a backend that is still booting again. */
export const RETRY_DELAY_MS = 1500;

/** Attempts before the workflow is reported as unavailable. */
export const MAX_ATTEMPTS = 6;

const failureDetail = async (response: Response): Promise<string> => {
    const body = await response.json().catch(() => null);
    return typeof body?.detail === 'string' ? body.detail : `HTTP ${response.status}`;
};

/**
 * Nodes and edges of the compiled workflow, fetched once for the whole app.
 *
 * The backend compiles the workflow while it boots, so early requests fail.
 * They are retried quietly instead of putting an error in front of the user.
 */
export function useWorkflowTopology() {
    const [topology, setTopology] = useState<Topology | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    // Identifies the latest request, so a superseded one stops unnoticed.
    const request = useRef(0);

    const load = useCallback(async () => {
        const id = ++request.current;
        setLoading(true);
        setError(null);
        try {
            for (let attempt = 1; ; attempt += 1) {
                let failure: unknown;
                try {
                    const response = await fetch(`${API_BASE_URL}/graph/structure`);
                    if (!response.ok) throw new Error(await failureDetail(response));
                    const data: unknown = await response.json();
                    const structure = data as Partial<Topology> | null;
                    if (!Array.isArray(structure?.nodes) || !Array.isArray(structure?.edges)) {
                        throw new Error(`Unexpected workflow format: ${JSON.stringify(data).slice(0, 80)}`);
                    }
                    if (id === request.current) setTopology(structure as Topology);
                    return;
                } catch (e) {
                    failure = e;
                }
                if (id !== request.current) return;
                if (attempt < MAX_ATTEMPTS) {
                    await new Promise<void>(resolve => setTimeout(resolve, RETRY_DELAY_MS));
                    if (id !== request.current) return;
                    continue;
                }
                setTopology(null);
                setError(failure instanceof Error ? failure.message : String(failure));
                return;
            }
        } finally {
            if (id === request.current) setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    return { topology, loading, error, reload: load };
}
