import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { GroupBox, type BoxNode, type BoxView } from './GroupBox';
import { AgentNode, StepNode, TerminalNode } from './WorkflowNodes';
import type { WorkflowNode, WorkflowNodeData } from './nodeTypes';

const card = (data: Partial<WorkflowNodeData> & { id?: string }): NodeProps<WorkflowNode> =>
    ({
        id: data.id ?? 'QAAgent:agent',
        data: { label: '推理', detail: 'QAAgent:agent', state: 'idle', visits: 0, accent: '#0369a1', ...data },
    }) as unknown as NodeProps<WorkflowNode>;

const box = (data: Partial<BoxView>): NodeProps<BoxNode> =>
    ({
        id: data.id ?? 'DataAnalyst',
        data: { id: 'DataAnalyst', name: '数据专家', detail: 'DataAnalyst', state: 'idle', visits: 0, accent: '#7c3aed', nested: false, ...data },
    }) as unknown as NodeProps<BoxNode>;

const EVERY_KIND: Array<[string, React.ReactElement]> = [
    ['a step', <StepNode {...card({})} />],
    ['the supervisor', <AgentNode {...card({ id: 'Supervisor', label: '任务编排器', detail: 'Supervisor' })} />],
    ['a start or end marker', <TerminalNode {...card({ id: '__start__', label: '开始', detail: '__start__' })} />],
    ['an agent box', <GroupBox {...box({})} />],
];

/** A card only draws inside a flow: the connection points read the flow's store. */
const draw = (element: React.ReactElement) => render(<ReactFlowProvider>{element}</ReactFlowProvider>);

afterEach(() => cleanup());

describe('every kind of card on the canvas', () => {
    // React Flow draws a line only between nodes it found a connection point in.
    it('offers React Flow a connection point, without which no line leads to it', () => {
        for (const [kind, element] of EVERY_KIND) {
            const { container, unmount } = draw(element);

            expect(container.querySelector('.react-flow__handle'), kind).not.toBeNull();
            unmount();
        }
    });

    it('keeps the connection point out of sight', () => {
        const { container } = draw(<StepNode {...card({})} />);

        expect(container.querySelector('.workflow-handle.react-flow__handle')).not.toBeNull();
    });

    it('says how it is doing, for whoever reads the page', () => {
        for (const state of ['idle', 'running', 'done', 'error'] as const) {
            const { container, unmount } = draw(<GroupBox {...box({ state })} />);

            expect(container.querySelector('[data-box-id="DataAnalyst"]')?.getAttribute('data-state'), state).toBe(state);
            unmount();
        }
    });

    // The light running along a line is switched off by the stylesheet for the same system setting.
    it('stops the spinner of every card for whoever asked their system for less motion', () => {
        const running: Array<[string, React.ReactElement]> = [
            ['a step', <StepNode {...card({ state: 'running' })} />],
            ['the supervisor', <AgentNode {...card({ id: 'Supervisor', state: 'running' })} />],
            ['an agent box', <GroupBox {...box({ state: 'running' })} />],
        ];
        for (const [kind, element] of running) {
            const { container, unmount } = draw(element);

            const spinner = container.querySelector('.animate-spin');
            expect(spinner, kind).not.toBeNull();
            expect(spinner?.getAttribute('class'), kind).toContain('motion-reduce:animate-none');
            unmount();
        }
    });
});

describe('a step', () => {
    it('is filled with the colour of its agent while it runs, with its name in white', () => {
        draw(<StepNode {...card({ state: 'running', accent: '#7c3aed' })} />);

        const step = screen.getByText('推理').closest('[data-node-id]') as HTMLElement;
        expect(step.dataset.state).toBe('running');
        expect(step.style.background).toBe('rgb(124, 58, 237)');
        expect(step.style.color).toBe('rgb(255, 255, 255)');
    });

    it('waits on white, and goes pale grey once it is done', () => {
        const { container, unmount } = draw(<StepNode {...card({ state: 'idle' })} />);
        expect((container.firstElementChild as HTMLElement).style.backgroundColor).toBe('rgb(255, 255, 255)');
        unmount();

        const done = draw(<StepNode {...card({ state: 'done' })} />);
        expect((done.container.firstElementChild as HTMLElement).style.backgroundColor).toBe('rgb(248, 250, 252)');
    });

    it('turns red where the run failed', () => {
        draw(<StepNode {...card({ state: 'error' })} />);

        const step = screen.getByText('推理').closest('[data-node-id]') as HTMLElement;
        expect(step.style.borderColor).toBe('rgb(239, 68, 68)');
        expect(step.style.color).toBe('rgb(220, 38, 38)');
    });

    it('says how often the run came back to it, but not on a first visit', () => {
        const first = draw(<StepNode {...card({ visits: 1 })} />);
        expect(screen.queryByText(/^×/)).toBeNull();
        first.unmount();

        draw(<StepNode {...card({ visits: 3 })} />);
        expect(screen.getByText('×3')).toBeTruthy();
    });
});

describe('an agent box', () => {
    it('names the agent after what it does and keeps its id beneath the name', () => {
        draw(<GroupBox {...box({})} />);

        expect(screen.getByText('数据专家')).toBeTruthy();
        expect(screen.getByText('DataAnalyst')).toBeTruthy();
    });

    it('shows a name only for a step with steps of its own, which has room for no more', () => {
        draw(<GroupBox {...box({ id: 'DataAnalyst:executor', name: '代码执行', detail: 'DataAnalyst:executor', nested: true })} />);

        expect(screen.getByText('代码执行')).toBeTruthy();
        expect(screen.queryByText('DataAnalyst:executor')).toBeNull();
    });

    it('is outlined in the colour of its agent while the run is inside it', () => {
        draw(<GroupBox {...box({ state: 'running' })} />);

        const outline = screen.getByText('数据专家').closest('[data-box-id]') as HTMLElement;
        expect(outline.style.borderColor).toBe('rgb(124, 58, 237)');
        expect(screen.getByText('执行中')).toBeTruthy();
    });
});

describe('the supervisor card', () => {
    it('shows its name, its id and how it is doing', () => {
        draw(<AgentNode {...card({ id: 'Supervisor', label: '任务编排器', detail: 'Supervisor', state: 'running', accent: '#2563eb' })} />);

        expect(screen.getByText('任务编排器')).toBeTruthy();
        expect(screen.getByText('Supervisor')).toBeTruthy();
        expect(screen.getByText('执行中')).toBeTruthy();
        const supervisor = screen.getByText('任务编排器').closest('[data-node-id="Supervisor"]') as HTMLElement;
        expect(supervisor.dataset.state).toBe('running');
        expect(supervisor.style.backgroundColor).toBe('rgb(37, 99, 235)');
    });
});
