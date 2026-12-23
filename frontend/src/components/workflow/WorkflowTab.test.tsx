import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { WorkflowTab } from './WorkflowTab';
import { executionReducer, initialExecution, type ExecutionAction } from './execution';
import { layoutScene, type PlacedEdge } from './layout';
import { buildScene } from './scene';
import { WORKFLOW } from './__fixtures__/recorded';

// React Flow cannot measure nodes in jsdom. Render each card through its real
// component instead, so what a card shows is still the production code. The
// lines it would draw are listed.
vi.mock('@xyflow/react', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@xyflow/react')>();
    type Line = {
        id: string;
        source: string;
        target: string;
        style?: { stroke?: string; strokeWidth?: number };
        data?: Record<string, unknown>;
    };
    type FlowProps = {
        nodes: Array<{ id: string; type?: string; data?: Record<string, unknown> }>;
        edges?: Line[];
        nodeTypes?: Record<string, React.ComponentType<{ id: string; data: Record<string, unknown> }>>;
        children?: React.ReactNode;
    };
    return {
        ...actual,
        ReactFlow: ({ nodes, edges = [], nodeTypes, children }: FlowProps) => {
            // As React Flow does: a line is drawn only between two nodes the canvas has.
            const known = new Set(nodes.map(node => node.id));
            const drawn = edges.filter(edge => known.has(edge.source) && known.has(edge.target));
            const lane = (edge: Line): string | null => (edge.data?.lane as { path: string } | null | undefined)?.path ?? null;
            return (
                <div
                    data-testid="react-flow"
                    data-connections={JSON.stringify(
                        drawn.map(edge => ({
                            id: edge.id,
                            from: edge.source,
                            to: edge.target,
                            color: edge.style?.stroke,
                            width: edge.style?.strokeWidth,
                            arrowheads: Array.isArray(edge.data?.heads) ? edge.data.heads.length : 0,
                            moving: Boolean(edge.data?.moving),
                            // The stretch anything runs along; null while nothing runs, or where there is none.
                            lane: lane(edge),
                            path: edge.data?.path,
                            label: edge.data?.label,
                        })),
                    )}
                >
                    {nodes.map(node => {
                        const Component = node.type ? nodeTypes?.[node.type] : undefined;
                        return Component ? <Component key={node.id} id={node.id} data={node.data ?? {}} /> : null;
                    })}
                    {children}
                </div>
            );
        },
        Panel: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
        Handle: () => null,
        Background: () => null,
    };
});

/** A line as the canvas draws it. */
type Line = {
    id: string;
    from: string;
    to: string;
    color?: string;
    width?: number;
    /** How many arrowheads it has: one, or two on a line travelled both ways. */
    arrowheads: number;
    /** The run is on this line right now. */
    moving: boolean;
    /** The stretch light runs along while the run is on the line; null where the line has none. */
    lane?: string | null;
    /** The SVG path drawn. */
    path?: string;
    label?: string | null;
};
const connections = (): Line[] => JSON.parse(screen.getByTestId('react-flow').dataset.connections ?? '[]');
/** The line joining two cards, whichever way it reads. */
const lineBetween = (a: string, b: string): Line | undefined =>
    connections().find(line => [a, b].includes(line.from) && [a, b].includes(line.to));

const card = (id: string): HTMLElement | null => document.querySelector(`[data-node-id="${id}"]`);
const box = (id: string): HTMLElement | null => document.querySelector(`[data-box-id="${id}"]`);
const cardIds = (): string[] => [...document.querySelectorAll('[data-node-id]')].map(el => el.getAttribute('data-node-id') ?? '');
const boxIds = (): string[] => [...document.querySelectorAll('[data-box-id]')].map(el => el.getAttribute('data-box-id') ?? '');

// jsdom has no ResizeObserver; the canvas asks one to watch its size.
vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
});

const SCENE = buildScene(WORKFLOW);
const PICTURE = layoutScene(SCENE);
const laidOut = (id: string): PlacedEdge => {
    const edge = PICTURE.edges.find(entry => entry.id === id);
    if (!edge) throw new Error(`no line ${id} in the picture`);
    return edge;
};

const executionOf = (...actions: ExecutionAction[]) => actions.reduce(executionReducer, initialExecution);
const enter = (node: string): ExecutionAction => ({ type: 'enter', node });
const exit = (node: string): ExecutionAction => ({ type: 'exit', node });
const settle: ExecutionAction = { type: 'settle' };
const finish: ExecutionAction = { type: 'finish' };

const renderTab = (execution = initialExecution, overrides: Partial<Parameters<typeof WorkflowTab>[0]> = {}) => {
    const reload = vi.fn();
    render(
        <WorkflowTab topology={WORKFLOW} loading={false} error={null} reload={reload} execution={execution} isActive {...overrides} />,
    );
    return { reload };
};

afterEach(() => cleanup());

describe('WorkflowTab as one picture', () => {
    it('draws every line of the workflow, each between two things the canvas knows', () => {
        renderTab();

        // A box has to be a node of the canvas itself, or the lines that end at it are not drawn.
        expect(connections().map(line => line.id)).toEqual(SCENE.edges.map(edge => edge.id));
        expect(lineBetween('Supervisor', 'DataAnalyst')).toMatchObject({ from: 'Supervisor', to: 'DataAnalyst' });
    });

    it('shows the whole workflow at once, without a click: 18 cards in 6 boxes', () => {
        renderTab();

        expect(cardIds().sort()).toEqual(
            SCENE.nodes.filter(node => node.kind !== 'marker' && node.kind !== 'group').map(node => node.id).sort(),
        );
        expect(cardIds()).toHaveLength(18);
        expect(boxIds().sort()).toEqual(
            SCENE.nodes.filter(node => node.kind === 'group').map(node => node.id).sort(),
        );
        expect(boxIds()).toHaveLength(6);
    });

    it('shows the steps of an agent beside its box, and the steps of a step inside that', () => {
        // A box lies in a layer of its own under the cards, so it is not their parent in the page.
        renderTab();

        expect(box('DataAnalyst')).not.toBeNull();
        expect(screen.getByText('任务规划')).toBeTruthy();
        expect(screen.getByText('执行审查')).toBeTruthy();
        expect(screen.getByText('合并报告')).toBeTruthy();
        expect(within(box('DataAnalyst:executor') as HTMLElement).getByText('代码执行')).toBeTruthy();
        // The one step that is a box of its own is not drawn as a card as well.
        expect(card('DataAnalyst:executor')).toBeNull();
    });

    it('names each agent box after what it does and keeps its id beside the name', () => {
        renderTab();

        const analyst = box('DataAnalyst') as HTMLElement;
        expect(within(analyst).getByText('数据专家')).toBeTruthy();
        expect(within(analyst).getByText('DataAnalyst')).toBeTruthy();
        expect(within(box('ReportGenerator') as HTMLElement).getByText('报告生成')).toBeTruthy();
        expect(within(box('ReportGenerator') as HTMLElement).getByText('ReportGenerator')).toBeTruthy();
    });

    it('tells whoever rests on a card the id the backend knows it by', () => {
        renderTab();

        expect(card('DataAnalyst:planner')?.getAttribute('title')).toBe('DataAnalyst:planner');
        expect(card('DataAnalyst:executor:tools')?.getAttribute('title')).toBe('DataAnalyst:executor:tools');
    });

    it('leaves nothing on the canvas to click: no buttons on the cards, no breadcrumb', () => {
        renderTab();

        expect(screen.getByText('数据专家').closest('button')).toBeNull();
        expect(screen.getByText('任务规划').closest('button')).toBeNull();
        expect(screen.queryByLabelText('breadcrumb')).toBeNull();
        expect(screen.queryByText('点击查看内部步骤')).toBeNull();
        expect(screen.queryByText('总览')).toBeNull();
    });

    it('says in the subtitle that the whole workflow is in view', () => {
        renderTab();

        expect(screen.getByText('一张图看完整个工作流，执行到哪里就亮到哪里。')).toBeTruthy();
    });
});

describe('WorkflowTab states', () => {
    it('says nothing is running before a task starts', () => {
        renderTab();

        expect(screen.getByText('发送任务后，这里会实时显示执行位置')).toBeTruthy();
        expect(document.querySelector('[data-state="running"]')).toBeNull();
        expect(document.querySelector('[data-state="done"]')).toBeNull();
    });

    it('lights the step that runs, the box it lies in, and the agent around both', () => {
        renderTab(executionOf(enter('DataAnalyst:executor:tools')));

        expect(card('DataAnalyst:executor:tools')?.dataset.state).toBe('running');
        expect(box('DataAnalyst:executor')?.dataset.state).toBe('running');
        expect(box('DataAnalyst')?.dataset.state).toBe('running');
        // Each of the two boxes says so itself.
        expect(within(box('DataAnalyst:executor') as HTMLElement).getAllByText('执行中')).toHaveLength(1);
        expect(within(box('DataAnalyst') as HTMLElement).getAllByText('执行中')).toHaveLength(1);
    });

    it('names the position in the status line, all the way down', () => {
        renderTab(executionOf(enter('DataAnalyst:executor:tools')));

        expect(screen.getByText('正在执行')).toBeTruthy();
        expect(screen.getByTestId('workflow-position').textContent).toBe('数据专家 › 代码执行 › 工具调用');
    });

    it('marks the supervisor as done once it handed the work to the data analyst', () => {
        renderTab(executionOf(enter('Supervisor'), exit('Supervisor'), enter('DataAnalyst:executor:tools')));

        expect(card('Supervisor')?.dataset.state).toBe('done');
        expect(card('DataAnalyst:planner')?.dataset.state).toBe('idle');
        expect(box('ReportGenerator')?.dataset.state).toBe('idle');
    });

    it('marks a step it has left as done', () => {
        renderTab(executionOf(enter('DataAnalyst'), enter('DataAnalyst:planner'), exit('DataAnalyst:planner')));

        expect(card('DataAnalyst:planner')?.dataset.state).toBe('done');
        expect(box('DataAnalyst')?.dataset.state).toBe('running');
    });

    it('counts how often the run came back to a step', () => {
        renderTab(
            executionOf(
                enter('DataAnalyst:executor:agent'),
                enter('DataAnalyst:executor:tools'),
                exit('DataAnalyst:executor:tools'),
                enter('DataAnalyst:executor:agent'),
                enter('DataAnalyst:executor:tools'),
            ),
        );

        const tools = card('DataAnalyst:executor:tools') as HTMLElement;
        expect(within(tools).getByText('×2')).toBeTruthy();
        expect(within(card('DataAnalyst:planner') as HTMLElement).queryByText(/^×/)).toBeNull();
    });

    it('keeps the run going while it hands over from one node to the next', () => {
        renderTab(executionOf(enter('Supervisor'), exit('Supervisor')));

        expect(screen.getByText('正在执行')).toBeTruthy();
        expect(screen.getByTestId('workflow-position').textContent).toBe('任务编排器');
        expect(screen.queryByText('本次任务已结束')).toBeNull();
    });

    it('shows the finished state once the run ends', () => {
        renderTab(executionOf(enter('Supervisor'), settle));

        expect(screen.getByText('本次任务已结束')).toBeTruthy();
        expect(screen.queryByText('执行中')).toBeNull();
        expect(document.querySelector('[data-state="running"]')).toBeNull();
    });

    it('shows where a run failed, down to the step', () => {
        renderTab(executionOf(enter('DataAnalyst:executor:agent'), { type: 'fail' }, settle));

        expect(card('DataAnalyst:executor:agent')?.dataset.state).toBe('error');
        expect(box('DataAnalyst:executor')?.dataset.state).toBe('error');
        expect(box('DataAnalyst')?.dataset.state).toBe('error');
        expect(screen.getByText('执行出错')).toBeTruthy();
        expect(screen.getByTestId('workflow-position').textContent).toBe('数据专家 › 代码执行 › 推理');
    });
});

describe('WorkflowTab start and end', () => {
    it('keeps the start and the end unlit before the task starts', () => {
        renderTab();

        expect(card('__start__')?.dataset.state).toBe('idle');
        expect(card('__end__')?.dataset.state).toBe('idle');
    });

    it('lights the start once the workflow has started', () => {
        renderTab(executionOf(enter('Supervisor')));

        expect(card('__start__')?.dataset.state).toBe('done');
    });

    it('keeps the end unlit while the run stopped short of it', () => {
        renderTab(executionOf(enter('Supervisor'), settle));

        expect(card('__end__')?.dataset.state).toBe('idle');
    });

    it('lights the end once the run ran to its end', () => {
        renderTab(executionOf(enter('Supervisor'), exit('Supervisor'), finish, settle));

        expect(card('__end__')?.dataset.state).toBe('done');
    });
});

describe('WorkflowTab lines', () => {
    it('flows along the line the run took last, towards where it is', () => {
        renderTab(executionOf(enter('Supervisor'), enter('DataAnalyst:planner')));

        const spoke = lineBetween('Supervisor', 'DataAnalyst');
        expect(spoke?.moving).toBe(true);
        expect(spoke?.path).toBe(laidOut(spoke?.id ?? '').path);
        expect(spoke?.lane).toBe(laidOut(spoke?.id ?? '').lane?.path);
        expect(connections().filter(line => line.moving)).toHaveLength(1);
    });

    it('keeps the line into a box still once the run is at work inside it, lit as the way there', () => {
        // The data analyst was entered first, then it set about planning: the run is no longer on its way there.
        renderTab(executionOf(enter('Supervisor'), exit('Supervisor'), enter('DataAnalyst'), enter('DataAnalyst:planner')));

        const spoke = lineBetween('Supervisor', 'DataAnalyst');
        expect(spoke?.moving).toBe(false);
        expect(spoke?.lane).toBeNull();
        expect(spoke?.color).toBe('#7c3aed');
        expect(card('DataAnalyst:planner')?.dataset.state).toBe('running');
    });

    it('keeps it still as well when a step inside hands back to its box', () => {
        renderTab(executionOf(enter('Supervisor'), exit('Supervisor'), enter('DataAnalyst'), enter('DataAnalyst:planner'), exit('DataAnalyst:planner')));

        expect(lineBetween('Supervisor', 'DataAnalyst')?.moving).toBe(false);
        expect(box('DataAnalyst')?.dataset.state).toBe('running');
    });

    it('flows back up the same line when the run returns to the supervisor', () => {
        renderTab(executionOf(enter('Supervisor'), exit('Supervisor'), enter('DataAnalyst'), exit('DataAnalyst'), enter('Supervisor')));

        const spoke = lineBetween('Supervisor', 'DataAnalyst');
        expect(spoke?.moving).toBe(true);
        expect(spoke?.lane).toBe(laidOut(spoke?.id ?? '').backLane?.path);
        expect(spoke?.lane).not.toBe(laidOut(spoke?.id ?? '').lane?.path);
    });

    it('flows down into the step a finished one hands over to', () => {
        renderTab(
            executionOf(
                enter('DataAnalyst:planner'),
                exit('DataAnalyst:planner'),
                enter('DataAnalyst:executor:agent'),
            ),
        );

        const line = lineBetween('DataAnalyst:planner', 'DataAnalyst:executor');
        expect(line?.moving).toBe(true);
        expect(line?.path).toBe(laidOut(line?.id ?? '').path);
        // The cards sit too close for anything to run between the arrowheads: the line says it by its colour alone.
        expect(line?.lane).toBeNull();
    });

    it('flows back to the executor when the reviewer sends the work round again', () => {
        renderTab(
            executionOf(
                enter('DataAnalyst:planner'),
                exit('DataAnalyst:planner'),
                enter('DataAnalyst:executor:agent'),
                exit('DataAnalyst:executor'),
                enter('DataAnalyst:reviewer'),
                exit('DataAnalyst:reviewer'),
                enter('DataAnalyst:executor:agent'),
            ),
        );

        const retry = connections().find(line => line.label === 'False');
        expect(retry?.moving).toBe(true);
        expect(retry?.path).toBe(laidOut(retry?.id ?? '').path);
    });

    it('keeps every line still while nothing runs', () => {
        renderTab(executionOf(enter('Supervisor'), enter('DataAnalyst:planner'), exit('DataAnalyst:planner'), exit('DataAnalyst')));

        expect(screen.getByText('正在执行')).toBeTruthy();
        expect(connections().filter(line => line.moving)).toHaveLength(0);
    });

    it('paints the line that led to the failure red and keeps it still', () => {
        // The tools step handed back to the executor's reasoning, which then failed.
        renderTab(
            executionOf(
                enter('DataAnalyst:executor:tools'),
                exit('DataAnalyst:executor:tools'),
                enter('DataAnalyst:executor:agent'),
                { type: 'fail' },
                settle,
            ),
        );

        const line = lineBetween('DataAnalyst:executor:agent', 'DataAnalyst:executor:tools');
        expect(line?.color).toBe('#ef4444');
        expect(line?.moving).toBe(false);
    });

    it('inks the lines the run walked and leaves the others faint', () => {
        renderTab(executionOf(enter('Supervisor'), enter('DataAnalyst:planner'), settle));

        const walked = lineBetween('Supervisor', 'DataAnalyst');
        const untouched = lineBetween('Supervisor', 'QAAgent');
        expect(walked?.color).toBeTruthy();
        expect(walked?.color).not.toBe(untouched?.color);
        expect(walked?.width ?? 0).toBeGreaterThan(untouched?.width ?? 0);
        expect(walked?.moving).toBe(false);
    });

    it('lights the way in from the start once the workflow started', () => {
        renderTab(executionOf(enter('Supervisor'), enter('DataAnalyst:planner'), settle));

        const fromStart = lineBetween('__start__', 'Supervisor');
        const toDataAnalyst = lineBetween('Supervisor', 'DataAnalyst');
        expect(fromStart?.color).toBe(toDataAnalyst?.color);
        expect(fromStart?.color).not.toBe(lineBetween('Supervisor', 'QAAgent')?.color);
    });

    it('lights the way in from the start while the run is on the first node, which no line led to', () => {
        renderTab(executionOf(enter('Supervisor')));

        const fromStart = lineBetween('__start__', 'Supervisor');
        expect(fromStart?.color).toBe('#2563eb');
        expect(fromStart?.moving).toBe(false);
        expect(lineBetween('Supervisor', 'QAAgent')?.color).not.toBe('#2563eb');
    });

    it('leaves the way in from the start dark before the workflow starts', () => {
        renderTab();

        expect(lineBetween('__start__', 'Supervisor')?.color).toBe(lineBetween('Supervisor', 'QAAgent')?.color);
    });

    it('leaves the retry line dark until the run went round again', () => {
        // The planner has just handed over to the executor: that way is lit, the retry is not.
        renderTab(
            executionOf(enter('DataAnalyst:planner'), exit('DataAnalyst:planner'), enter('DataAnalyst:executor:agent')),
        );

        const retry = connections().find(line => line.label === 'False');
        const onward = lineBetween('DataAnalyst:planner', 'DataAnalyst:executor');
        expect(retry?.moving).toBe(false);
        expect(retry?.color).not.toBe(onward?.color);
    });

    it('lights the way to the end only once the run ran to its end', () => {
        renderTab(executionOf(enter('Supervisor'), settle));
        const stopped = lineBetween('Supervisor', '__end__');
        const faint = lineBetween('Supervisor', 'QAAgent');
        cleanup();

        renderTab(executionOf(enter('Supervisor'), exit('Supervisor'), finish, settle));
        const ended = lineBetween('Supervisor', '__end__');

        expect(stopped?.color).toBe(faint?.color);
        expect(ended?.color).not.toBe(faint?.color);
        expect(ended?.moving).toBe(false);
    });

    it('gives a line travelled both ways an arrowhead at each end, and the others one', () => {
        renderTab();

        expect(lineBetween('Supervisor', 'DataAnalyst')?.arrowheads).toBe(2);
        expect(lineBetween('RequirementsAnalyst:agent', 'RequirementsAnalyst:tools')?.arrowheads).toBe(2);
        expect(lineBetween('DataAnalyst:planner', 'DataAnalyst:executor')?.arrowheads).toBe(1);
        expect(lineBetween('__start__', 'Supervisor')?.arrowheads).toBe(1);
        expect(connections().filter(line => line.arrowheads === 2).map(line => line.id)).toEqual(
            SCENE.edges.filter(edge => edge.twoWay).map(edge => edge.id),
        );
        expect(connections().filter(line => line.arrowheads === 2)).toHaveLength(9);
    });

    it('draws nothing running on any line while no node runs', () => {
        renderTab(executionOf(enter('Supervisor'), exit('Supervisor'), enter('DataAnalyst'), settle));

        expect(connections().filter(line => line.moving)).toHaveLength(0);
        expect(connections().filter(line => line.lane != null)).toHaveLength(0);
    });

    it('names the condition of the lines that have one', () => {
        renderTab();

        expect(connections().map(line => line.label ?? null)).toEqual(SCENE.edges.map(edge => edge.label));
    });
});

describe('WorkflowTab loading', () => {
    // The app keeps the tab mounted but hidden while another tab is on
    // screen, and a hidden canvas has no size to fit the graph into.
    it('builds the canvas only while the tab is on screen', () => {
        renderTab(initialExecution, { isActive: false });
        expect(screen.queryByTestId('react-flow')).toBeNull();
        expect(card('Supervisor')).toBeNull();

        cleanup();
        renderTab();
        expect(screen.getByTestId('react-flow')).toBeTruthy();
    });

    it('shows a loading state while the topology loads', () => {
        renderTab(initialExecution, { topology: null, loading: true });

        expect(screen.getByText('加载工作流图中...')).toBeTruthy();
    });

    it('explains a failed load and lets the user retry', () => {
        const { reload } = renderTab(initialExecution, { topology: null, error: '后端未就绪' });

        expect(screen.getByText(/读取工作流结构失败/)).toBeTruthy();
        expect(screen.getByText(/后端未就绪/)).toBeTruthy();

        fireEvent.click(screen.getByText('重试'));

        expect(reload).toHaveBeenCalledTimes(1);
    });
});
