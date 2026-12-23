import { useEffect, type RefObject } from 'react';

/**
 * Calls `fit` whenever the element changes size.
 *
 * React Flow fits the graph once, when it is built. The canvas keeps changing
 * size after that (the log panel opens, the window is resized), so the graph
 * has to be fitted again each time.
 */
export function useFitOnResize(target: RefObject<HTMLElement | null>, fit: () => void): void {
    useEffect(() => {
        const element = target.current;
        if (!element) return;

        // Fitting waits a frame, until React Flow has taken the new size too.
        let frame = 0;
        const observer = new ResizeObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => fit());
        });
        observer.observe(element);

        return () => {
            observer.disconnect();
            cancelAnimationFrame(frame);
        };
    }, [target, fit]);
}
