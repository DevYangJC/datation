import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { EdgeProps } from '@xyflow/react';
import { ARROW_ROOM, type Arrow } from './layout';
import { WorkflowLine, type WorkflowEdge, type WorkflowEdgeData } from './WorkflowEdge';

const draw = (data: WorkflowEdgeData) => {
    const moving = data.moving;
    const props = {
        id: 'edge-0',
        source: 'Supervisor',
        target: 'DataAnalyst',
        sourceX: 0,
        sourceY: 0,
        targetX: 0,
        targetY: 0,
        sourcePosition: 'bottom',
        targetPosition: 'top',
        data,
        style: { stroke: '#7c3aed', strokeWidth: moving ? 2.5 : 1.5 },
    } as unknown as EdgeProps<WorkflowEdge>;
    const { container } = render(<WorkflowLine {...props} />);
    return container;
};

/** The way from the supervisor down to the data analyst: back up into the supervisor, down into the data analyst. */
const ARROWS: Arrow[] = [
    { x: 607, y: 148, angle: -90 },
    { x: 369, y: 204, angle: 90 },
];

const LINE: WorkflowEdgeData = {
    path: 'M 607 148 L 607 176 Q 607 176 597 176 L 379 176 Q 369 176 369 186 L 369 204',
    heads: ARROWS,
    lane: { path: 'M 607 161 L 607 176 L 369 176 L 369 191', length: 268 },
    label: null,
    labelAt: null,
    moving: false,
};

/** How far an arrowhead juts out from its tip, and how wide, read off its shape. */
const sizeOf = (head: Element): { length: number; width: number } => {
    const numbers = (head.getAttribute('d') ?? '').match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
    return { length: -numbers[2], width: numbers[5] - numbers[3] };
};

afterEach(() => cleanup());

describe('WorkflowLine', () => {
    it('draws the line exactly where it was laid out, in the colour and thickness given', () => {
        const path = draw(LINE).querySelector('.react-flow__edge-path') as SVGPathElement;

        expect(path?.getAttribute('d')).toBe(LINE.path);
        // jsdom spells the colour out: #7c3aed is the data expert's colour.
        expect(path?.style.stroke).toBe('rgb(124, 58, 237)');
        expect(path?.style.strokeWidth).toBe('1.5');
    });

    it('puts an arrowhead where each arrow of the layout points, in the colour of the line', () => {
        const heads = [...draw(LINE).querySelectorAll('.workflow-line-head')];

        expect(heads.map(head => head.getAttribute('transform'))).toEqual(['translate(607 148) rotate(-90)', 'translate(369 204) rotate(90)']);
        expect(heads.map(head => head.getAttribute('fill'))).toEqual(['#7c3aed', '#7c3aed']);
        // The tip is the point the arrow names.
        expect(heads[0]?.getAttribute('d')?.startsWith('M 0 0 ')).toBe(true);
    });

    it('draws no arrowhead where the layout gives none', () => {
        expect(draw({ ...LINE, heads: [] }).querySelector('.workflow-line-head')).toBeNull();
    });

    it('keeps every arrowhead within the room the layout leaves behind it', () => {
        const atRest = sizeOf(draw(LINE).querySelector('.workflow-line-head') as Element);
        const onTheMove = sizeOf(draw({ ...LINE, moving: true }).querySelector('.workflow-line-head') as Element);

        expect(atRest.length).toBeLessThanOrEqual(ARROW_ROOM - 1);
        expect(onTheMove.length).toBeLessThanOrEqual(ARROW_ROOM - 1);
        // Larger on the line the run is on, as the line itself is thicker.
        expect(onTheMove.length).toBeGreaterThan(atRest.length);
        expect(onTheMove.width).toBeGreaterThan(atRest.width);
    });

    it('runs light along the stretch between the arrowheads while the run is on the line, and only then', () => {
        expect(draw(LINE).querySelector('.workflow-line-flow')).toBeNull();

        const flow = draw({ ...LINE, moving: true }).querySelector('.workflow-line-flow');
        expect(flow?.getAttribute('d')).toBe(LINE.lane?.path);
    });

    it('shows nothing running on a line too short for a stretch, even while the run is on it', () => {
        const short = { ...LINE, lane: null, moving: true };

        expect(draw(short).querySelector('.workflow-line-flow')).toBeNull();
        expect(draw(short).querySelectorAll('.workflow-line-head')).toHaveLength(2);
    });

    it('sizes what runs along the line to the stretch it has: long dashes spaced out on a long line, short ones close together on a short one', () => {
        const dashes = (length: number): string | undefined =>
            draw({ ...LINE, lane: { path: 'M 0 0 L 0 100', length }, moving: true })
                .querySelector<SVGPathElement>('.workflow-line-flow')
                ?.style.strokeDasharray;

        // A third of the stretch, between 4 and 10, and one dash a stretch at the least.
        expect(dashes(268)).toBe('10 18');
        expect(dashes(18)).toBe('6 22');
    });

    it('draws the arrowheads over what runs along the line, and the arrowheads over the line', () => {
        const order = [...draw({ ...LINE, moving: true }).children].map(child => child.getAttribute('class'));

        expect(order.slice(0, 4)).toEqual(['react-flow__edge-path', 'workflow-line-flow', 'workflow-line-head', 'workflow-line-head']);
    });

    it('writes the condition where the line runs alone, and nothing when there is none', () => {
        expect(draw(LINE).querySelector('text')).toBeNull();

        const label = draw({ ...LINE, label: 'False', labelAt: { x: 281, y: 465.5 } }).querySelector('text');
        expect(label?.textContent).toBe('False');
        expect(label?.getAttribute('x')).toBe('281');
        expect(label?.getAttribute('y')).toBe('465.5');
    });

    it('leaves nothing to click or drag on the line', () => {
        // React Flow would otherwise add an invisible strip along the line to catch the pointer.
        expect(draw({ ...LINE, moving: true }).querySelector('.react-flow__edge-interaction')).toBeNull();
    });
});
