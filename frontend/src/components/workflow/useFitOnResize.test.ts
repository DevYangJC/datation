import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useFitOnResize } from './useFitOnResize';

// jsdom has no ResizeObserver. Stand in one the test fires by hand.
interface Watcher {
    resized: () => void;
    disconnect: ReturnType<typeof vi.fn>;
}
let watchers: Watcher[] = [];
vi.stubGlobal('ResizeObserver', class {
    readonly disconnect = vi.fn();
    constructor(callback: () => void) {
        watchers.push({ resized: callback, disconnect: this.disconnect });
    }
    observe() {}
});

const mount = () => {
    const target = { current: document.createElement('div') };
    document.body.appendChild(target.current);
    const fit = vi.fn();
    const view = renderHook(() => useFitOnResize(target, fit));
    return { fit, target, ...view };
};

const resize = () => {
    for (const watcher of watchers) watcher.resized();
    vi.advanceTimersToNextFrame();
};

afterEach(() => {
    watchers = [];
    vi.useRealTimers();
    document.body.innerHTML = '';
});

describe('useFitOnResize', () => {
    it('fits the graph again when the canvas changes size', () => {
        vi.useFakeTimers();
        const { fit } = mount();
        expect(fit).not.toHaveBeenCalled();

        resize();

        expect(fit).toHaveBeenCalledTimes(1);
    });

    it('fits once for a burst of size changes', () => {
        vi.useFakeTimers();
        const { fit } = mount();

        for (const watcher of watchers) watcher.resized();
        for (const watcher of watchers) watcher.resized();
        vi.advanceTimersToNextFrame();

        expect(fit).toHaveBeenCalledTimes(1);
    });

    it('lets go of a canvas that is gone before the fit it was waiting for', () => {
        vi.useFakeTimers();
        const { fit, unmount } = mount();
        const watcher = watchers[0];
        watcher.resized();

        unmount();

        expect(watcher.disconnect).toHaveBeenCalledTimes(1);
        vi.advanceTimersToNextFrame();
        expect(fit).not.toHaveBeenCalled();
    });
});
