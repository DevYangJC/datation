import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    Background,
    BackgroundVariant,
    Panel,
    ReactFlow,
    ReactFlowProvider,
    useReactFlow,
    type EdgeTypes,
    type FitViewOptions,
    type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { AlertCircle, GitBranch, Loader2, Maximize2, Minimize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { useTranslation } from '../../i18n/useTranslation';
import { isTravelling, nodeState, type ExecutionState } from './execution';
import type { BoxView } from './GroupBox';
import { layoutScene, type SceneLayout } from './layout';
import { NODE_TYPES, type WorkflowNodeData } from './nodeTypes';
import { accentOf, describePath, nodeLabel } from './presentation';
import { buildScene, edgeTaken, hopStart, walkedEdges, type Scene } from './scene';
import type { Topology } from './topology';
import { useFitOnResize } from './useFitOnResize';
import { WorkflowLine, type WorkflowEdge } from './WorkflowEdge';

interface WorkflowTabProps {
    /** Nodes and edges of the compiled workflow; null until it is loaded. */
    topology: Topology | null;
    loading: boolean;
    error: string | null;
    reload: () => void;
    /** Where the current run is. */
    execution: ExecutionState;
    /**
     * Whether the tab is on screen. The app keeps it mounted but hidden while
     * another tab is shown, and a hidden canvas has no size to fit the graph
     * into, so the canvas is only built while the tab is on screen.
     */
    isActive: boolean;
}

/** Room left around the picture when it is fitted to the canvas: 5% of the canvas on each side. */
const FIT_VIEW: FitViewOptions = { padding: '5%', maxZoom: 1.3 };

const EDGE_TYPES: EdgeTypes = { workflow: WorkflowLine };

/** A line nobody has gone along yet. */
const IDLE_LINE = '#cbd5e1';
/** A line the run went along: the trail it left. */
const WALKED_LINE = '#64748b';
/** The line the run was on when it failed. */
const ERROR_COLOR = '#ef4444';

const ownName = (id: string): string => id.slice(id.lastIndexOf(':') + 1);

/**
 * Everything on the canvas, boxes and cards alike.
 *
 * A box is the parent of the steps inside it on the canvas, as it is in the
 * graph. React Flow then keeps the steps above their box, and the lines that
 * lead to a step above it too, and lines may end at a box itself.
 */
const buildNodes = (layout: SceneLayout, execution: ExecutionState): Node[] => {
    // No event announces the start of the workflow. It counts as passed once the run began.
    const began = Object.keys(execution.visits).length > 0;
    const placed = new Map(layout.nodes.map(node => [node.id, node]));
    return layout.nodes.map((node): Node => {
        const parent = node.parentId === null ? undefined : placed.get(node.parentId);
        const visits = execution.visits[node.id] ?? 0;
        const state = node.id === '__start__' && began ? 'done' : nodeState(execution, node.id);
        return {
            id: node.id,
            type: node.kind === 'group' ? 'box' : node.kind === 'step' ? 'step' : node.kind === 'agent' ? 'agent' : 'terminal',
            ...(parent ? { parentId: parent.id } : {}),
            // A step's place is told in relation to its box, and the box's in relation to the canvas.
            position: { x: node.x - (parent?.x ?? 0), y: node.y - (parent?.y ?? 0) },
            // Stated up front, so the picture can be fitted before anything is measured.
            width: node.width,
            height: node.height,
            data:
                node.kind === 'group'
                    ? ({
                          id: node.id,
                          name: nodeLabel(ownName(node.id)),
                          detail: node.id,
                          state,
                          visits,
                          accent: accentOf(node.id),
                          nested: node.parentId !== null,
                      } satisfies BoxView)
                    : ({
                          label: nodeLabel(ownName(node.id)),
                          detail: node.id,
                          state,
                          visits,
                          accent: accentOf(node.id),
                      } satisfies WorkflowNodeData),
        };
    });
};

/** What is going on at the moment, as far as the lines are concerned. */
type Phase =
    /** A node runs right now: the line that led to it is the one in use. */
    | 'moving'
    /** The run failed on a node: the line that led to it stays red. */
    | 'failed'
    /** Nothing runs: between two nodes, before the run, or after it. */
    | null;

const buildLines = (scene: Scene, layout: SceneLayout, execution: ExecutionState, phase: Phase): WorkflowEdge[] => {
    const wayIn = scene.edges.find(edge => edge.source === '__start__') ?? null;
    const walked = walkedEdges(scene, execution.hops);
    // The way in from the start is walked as soon as the run began: no event says so.
    if (Object.keys(execution.visits).length > 0 && wayIn) walked.add(wayIn.id);
    // While nothing runs, no line is in use. Otherwise it is the one the run took last — or, on
    // the first node the run comes to, the way in, as no connection leads there.
    const last = phase === null ? null : (edgeTaken(scene, execution.lastHop) ?? (execution.lastHop === null ? wayIn : null));
    const ink = accentOf(execution.cursor ?? execution.failedAt ?? '');
    // Light runs on the line in use only while the run has just come along it, not once it is at work inside the node.
    const travelling = isTravelling(execution);

    return layout.edges.map((line): WorkflowEdge => {
        const onIt = last !== null && last.id === line.id;
        const moving = onIt && phase === 'moving' && travelling;
        // A line travelled both ways is one line. While the run is on it, light runs the way the run went.
        const backward = moving && line.backLane !== null && execution.lastHop !== null && hopStart(execution.lastHop) === line.to;
        const went = walked.has(line.id);
        const color = onIt ? (phase === 'failed' ? ERROR_COLOR : ink) : went ? WALKED_LINE : IDLE_LINE;
        const size = onIt ? 2.5 : went ? 2 : 1.5;
        return {
            id: line.id,
            source: line.from,
            target: line.to,
            type: 'workflow',
            // The line the run is on lies over the others where they share a stretch.
            zIndex: onIt ? 2 : went ? 1 : 0,
            style: { stroke: color, strokeWidth: size },
            data: {
                path: line.path,
                heads: line.heads,
                lane: moving ? (backward ? line.backLane : line.lane) : null,
                label: line.label,
                labelAt: line.labelAt,
                moving,
            },
        };
    });
};

/** How the run as a whole is doing, which decides what the status line says. */
type Tone = 'idle' | 'running' | 'error' | 'done';

/** Text key of the status line for each tone. */
const STATUS_KEY: Record<Tone, string> = { idle: 'idle', running: 'running', error: 'failed', done: 'finished' };

const statusOf = (execution: ExecutionState): { tone: Tone; path: string | null; color: string } => {
    const current = execution.failedAt ?? execution.cursor;
    if (current) {
        const failed = execution.failedAt !== null;
        return {
            tone: failed ? 'error' : 'running',
            path: describePath(current.split(':')),
            color: failed ? ERROR_COLOR : accentOf(current),
        };
    }
    // Between two nodes the cursor is back at the root while the run goes on.
    // The run stays with the node that just finished until the next one starts.
    if (execution.previous) {
        return { tone: 'running', path: describePath(execution.previous.split(':')), color: accentOf(execution.previous) };
    }
    return { tone: Object.keys(execution.visits).length > 0 ? 'done' : 'idle', path: null, color: '' };
};

const DOT: Record<Tone, string> = {
    idle: 'bg-slate-300',
    running: 'bg-slate-400',
    error: 'bg-red-500',
    done: 'bg-emerald-500',
};

const StatusDot: React.FC<{ tone: Tone; color: string }> = ({ tone, color }) => (
    <span
        className={`h-2 w-2 shrink-0 rounded-full ${DOT[tone]}`}
        style={tone === 'running' ? { background: color } : undefined}
    />
);

const TOOL_BUTTON = 'rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800';

/** The canvas. Its own component because the toolbar reads the flow instance. */
const FlowCanvas: React.FC<{ nodes: Node[]; lines: WorkflowEdge[] }> = ({ nodes, lines }) => {
    const { t } = useTranslation();
    const { zoomIn, zoomOut, fitView } = useReactFlow();
    const canvas = useRef<HTMLDivElement>(null);
    const fit = useCallback(() => fitView(FIT_VIEW), [fitView]);
    // The picture is fitted again whenever the canvas changes size, such as when
    // the window is resized or the view goes full screen.
    useFitOnResize(canvas, fit);
    return (
        <div ref={canvas} className="workflow-canvas h-full w-full">
            <ReactFlow
                nodes={nodes}
                edges={lines}
                nodeTypes={NODE_TYPES}
                edgeTypes={EDGE_TYPES}
                fitView
                fitViewOptions={FIT_VIEW}
                minZoom={0.15}
                maxZoom={2.5}
                nodesDraggable={false}
                nodesConnectable={false}
                // Nothing on this canvas is picked or dragged: it is looked at.
                elementsSelectable={false}
                nodesFocusable={false}
                edgesFocusable={false}
                edgesReconnectable={false}
                selectNodesOnDrag={false}
                zoomOnDoubleClick={false}
            >
                <Background variant={BackgroundVariant.Dots} gap={24} size={1.4} color="#d5dde7" />
                {/* Above the corner React Flow keeps for its attribution. */}
                <Panel
                    position="bottom-right"
                    style={{ marginBottom: 30 }}
                    className="flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white p-1 shadow-sm"
                >
                    <button type="button" onClick={() => zoomOut()} title={t('workflow.zoomOut')} aria-label={t('workflow.zoomOut')} className={TOOL_BUTTON}>
                        <ZoomOut className="h-4 w-4" />
                    </button>
                    <button type="button" onClick={() => zoomIn()} title={t('workflow.zoomIn')} aria-label={t('workflow.zoomIn')} className={TOOL_BUTTON}>
                        <ZoomIn className="h-4 w-4" />
                    </button>
                    <button type="button" onClick={fit} title={t('workflow.resetView')} aria-label={t('workflow.resetView')} className={TOOL_BUTTON}>
                        <RotateCcw className="h-4 w-4" />
                    </button>
                </Panel>
            </ReactFlow>
        </div>
    );
};

export const WorkflowTab: React.FC<WorkflowTabProps> = ({ topology, loading, error, reload, execution, isActive }) => {
    const { t } = useTranslation();
    const [isFullScreen, setIsFullScreen] = useState(false);

    useEffect(() => {
        if (!isFullScreen) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setIsFullScreen(false);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isFullScreen]);

    const scene = useMemo(() => (topology ? buildScene(topology) : null), [topology]);
    const layout = useMemo(() => (scene ? layoutScene(scene) : null), [scene]);

    const status = statusOf(execution);
    // After a failure the cursor may be gone, but the line that led there is still the one to show.
    const phase: Phase =
        execution.failedAt !== null
            ? 'failed'
            : status.tone === 'running' && execution.cursor !== null
              ? 'moving'
              : null;
    const nodes = useMemo(() => (layout ? buildNodes(layout, execution) : []), [layout, execution]);
    const lines = useMemo(
        () => (scene && layout ? buildLines(scene, layout, execution, phase) : []),
        [scene, layout, execution, phase],
    );

    const content = (
        <div className={isFullScreen ? 'fixed inset-0 z-[9999] flex flex-col bg-white' : 'flex h-full min-h-[440px] flex-col bg-white'}>
            {/* Header: what this is, and the actions */}
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                <div className="flex min-w-0 flex-col">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
                        <GitBranch className="h-4 w-4 text-indigo-500" />
                        {t('workflow.title')}
                    </h3>
                    <span className="text-[11px] text-slate-500">{t('workflow.subtitle')}</span>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                    <button
                        type="button"
                        onClick={() => reload()}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 shadow-sm transition-colors hover:bg-slate-50"
                    >
                        <Loader2 className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-indigo-500' : 'text-slate-400'}`} />
                        {t('workflow.refresh')}
                    </button>
                    <button
                        type="button"
                        onClick={() => setIsFullScreen(current => !current)}
                        className="flex items-center gap-1.5 rounded-lg border border-indigo-100 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 shadow-sm transition-colors hover:bg-indigo-100"
                    >
                        {isFullScreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                        {isFullScreen ? t('workflow.closeFullscreen') : t('workflow.fullscreen')}
                    </button>
                </div>
            </div>

            {/* Status line: the one place that always answers "where is it?" */}
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-100 bg-white px-4 py-2">
                <div className="flex min-w-0 items-baseline gap-2">
                    <span className="relative top-0.5 shrink-0">
                        <StatusDot tone={status.tone} color={status.color} />
                    </span>
                    <span className={`shrink-0 text-xs ${status.tone === 'idle' ? 'text-slate-500' : 'font-semibold text-slate-500'}`}>
                        {t(`workflow.${STATUS_KEY[status.tone]}`)}
                    </span>
                    {status.path && (
                        <span data-testid="workflow-position" className="truncate text-base font-bold text-slate-800">
                            {status.path}
                        </span>
                    )}
                </div>
            </div>

            {/* Canvas: the whole workflow as one picture */}
            <div className="relative min-h-[240px] flex-1 bg-[#f8fafc]">
                {!topology ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
                        {error ? (
                            <>
                                <AlertCircle className="h-9 w-9 text-red-300" />
                                <p className="max-w-md text-sm text-slate-600">
                                    {t('workflow.loadFailed')}
                                    {error}
                                </p>
                                <button
                                    type="button"
                                    onClick={() => reload()}
                                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition-colors hover:bg-slate-50"
                                >
                                    {t('workflow.retry')}
                                </button>
                            </>
                        ) : loading ? (
                            <>
                                <Loader2 className="h-10 w-10 animate-spin text-indigo-300" />
                                <p className="text-sm text-slate-500">{t('workflow.loading')}</p>
                            </>
                        ) : (
                            <>
                                <GitBranch className="h-10 w-10 text-slate-200" />
                                <p className="text-sm text-slate-500">{t('workflow.waitGraph')}</p>
                            </>
                        )}
                    </div>
                ) : (
                    <>
                        {error && (
                            <div className="absolute right-3 top-3 z-10 flex items-center gap-2 rounded-full border border-red-100 bg-white/95 px-3 py-1.5 text-[11px] text-red-600 shadow-sm">
                                <AlertCircle className="h-3.5 w-3.5" />
                                {t('workflow.loadFailed')}
                                {error}
                            </div>
                        )}
                        {isActive && (
                            <ReactFlowProvider key={String(isFullScreen)}>
                                <FlowCanvas nodes={nodes} lines={lines} />
                            </ReactFlowProvider>
                        )}
                    </>
                )}
            </div>
        </div>
    );

    return isFullScreen ? createPortal(content, document.body) : content;
};
