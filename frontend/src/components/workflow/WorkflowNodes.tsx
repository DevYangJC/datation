import React from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { AlertCircle, Check, Loader2 } from 'lucide-react';
import { useTranslation } from '../../i18n/useTranslation';
import type { NodeState } from './execution';
import { AGENT_SIZE, STEP_SIZE, TERMINAL_SIZE } from './layout';
import type { WorkflowNode } from './nodeTypes';
import { tint } from './presentation';
import './workflow.css';

const SIDES: Position[] = [Position.Top, Position.Right, Position.Bottom, Position.Left];

/**
 * React Flow draws a line only between cards it found a connection point in.
 * The lines here are laid out by hand, so the points only need to exist: nobody
 * draws lines on this canvas, and the points stay out of sight.
 */
export const NodeHandles: React.FC = () => (
    <>
        {SIDES.map(side => (
            <React.Fragment key={side}>
                <Handle type="source" position={side} id={`source-${side}`} className="workflow-handle" />
                <Handle type="target" position={side} id={`target-${side}`} className="workflow-handle" />
            </React.Fragment>
        ))}
    </>
);

/** How the run is doing, in words. Nothing is said while a card waits for its turn. */
export const StateBadge: React.FC<{ state: NodeState; color: string }> = ({ state, color }) => {
    const { t } = useTranslation();
    if (state === 'running') {
        return (
            <span className="flex shrink-0 items-center gap-1 text-[11px] font-semibold text-slate-800">
                <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" style={{ color }} />
                {t('workflow.state.running')}
            </span>
        );
    }
    if (state === 'done') {
        return (
            <span className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-emerald-700">
                <Check className="h-3 w-3" strokeWidth={3} />
                {t('workflow.state.done')}
            </span>
        );
    }
    if (state === 'error') {
        return (
            <span className="flex shrink-0 items-center gap-1 text-[11px] font-semibold text-red-600">
                <AlertCircle className="h-3 w-3" />
                {t('workflow.state.error')}
            </span>
        );
    }
    return null;
};

/** How often the run came back, once it did. */
export const Visits: React.FC<{ count: number; light?: boolean }> = ({ count, light }) => {
    if (count <= 1) return null;
    return (
        <span
            className={`shrink-0 rounded-full px-1.5 text-[10px] font-bold leading-4 ${
                light ? 'bg-white/25 text-white' : 'bg-slate-500/10 text-slate-500'
            }`}
        >
            ×{count}
        </span>
    );
};

/** The mark before the name of a step: hollow while it waits, turning while it runs, ticked once it is done. */
const StateMark: React.FC<{ state: NodeState }> = ({ state }) => {
    if (state === 'running') return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none" />;
    if (state === 'done') return <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" strokeWidth={3} />;
    if (state === 'error') return <AlertCircle className="h-3.5 w-3.5 shrink-0" />;
    return <span className="h-3 w-3 shrink-0 rounded-full border-[1.5px] border-slate-300" />;
};

/** Fill, border and glow of a card in a state. A card that runs is filled with the colour of its agent. */
const cardLook = (state: NodeState, accent: string): React.CSSProperties => {
    switch (state) {
        case 'running':
            return {
                background: accent,
                borderColor: accent,
                color: '#fff',
                boxShadow: `0 0 0 3px ${tint(accent, 0.22, 'transparent')}, 0 2px 10px ${tint(accent, 0.35, 'transparent')}`,
            };
        case 'error':
            return { background: '#fef2f2', borderColor: '#ef4444', color: '#dc2626' };
        case 'done':
            return { background: '#f8fafc', borderColor: '#e2e8f0', color: '#64748b' };
        default:
            return { background: '#fff', borderColor: '#d5dde7', color: '#334155' };
    }
};

/** A step inside an agent. One line: how it is doing, its name, and how often the run came back. */
export const StepNode: React.FC<NodeProps<WorkflowNode>> = ({ id, data }) => (
    <div
        data-node-id={id}
        data-state={data.state}
        title={data.detail}
        className="flex items-center gap-2 rounded-lg border pl-2.5 pr-2"
        style={{ width: STEP_SIZE.width, height: STEP_SIZE.height, ...cardLook(data.state, data.accent) }}
    >
        <NodeHandles />
        <StateMark state={data.state} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{data.label}</span>
        <Visits count={data.visits} light={data.state === 'running'} />
    </div>
);

/** An agent that has no steps of its own, such as the supervisor. Its name, its id, and how it is doing. */
export const AgentNode: React.FC<NodeProps<WorkflowNode>> = ({ id, data }) => {
    const filled = data.state === 'running';
    return (
        <div
            data-node-id={id}
            data-state={data.state}
            title={data.detail}
            className="relative flex flex-col justify-center rounded-xl border pl-3.5 pr-3"
            style={{ width: AGENT_SIZE.width, height: AGENT_SIZE.height, ...cardLook(data.state, data.accent) }}
        >
            <NodeHandles />
            <span
                className="absolute inset-y-3 left-0 w-1 rounded-full"
                style={{ background: filled ? 'rgba(255, 255, 255, 0.6)' : data.accent }}
            />
            <div className="flex items-center gap-1.5">
                <span className="truncate text-[15px] font-bold">{data.label}</span>
                <Visits count={data.visits} light={filled} />
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-2">
                <span className={`truncate text-[11px] ${data.state === 'done' ? 'text-slate-400' : 'opacity-70'}`}>
                    {data.detail}
                </span>
                <StateBadge state={data.state} color={filled ? '#fff' : data.accent} />
            </div>
        </div>
    );
};

/** The start or the end of the workflow. It fills in once the run has passed it. */
export const TerminalNode: React.FC<NodeProps<WorkflowNode>> = ({ id, data }) => (
    <div
        data-node-id={id}
        data-state={data.state}
        title={data.detail}
        className="flex items-center justify-center rounded-full border text-[12px] font-semibold"
        style={{
            width: TERMINAL_SIZE.width,
            height: TERMINAL_SIZE.height,
            ...(data.state === 'done'
                ? { background: '#059669', borderColor: '#059669', color: '#fff' }
                : { background: '#fff', borderColor: '#cbd5e1', color: '#64748b' }),
        }}
    >
        <NodeHandles />
        {data.label}
    </div>
);
