import React from 'react';
import type { Node, NodeProps } from '@xyflow/react';
import type { NodeState } from './execution';
import { HEADER_AGENT, HEADER_NESTED } from './layout';
import { tint } from './presentation';
import { NodeHandles, StateBadge, Visits } from './WorkflowNodes';

/** What a box shows besides where it stands: the agent it stands for and how its run is going. */
export interface BoxView extends Record<string, unknown> {
    /** Id of the agent, for example "DataAnalyst". */
    id: string;
    /** Name in the language of the UI. */
    name: string;
    /** The id the backend knows it by. */
    detail: string;
    state: NodeState;
    /** Times the run entered the agent during the current run. */
    visits: number;
    /** Colour of the agent. */
    accent: string;
    /** A step with steps of its own, drawn inside its agent. It has room for a name only. */
    nested: boolean;
}

export type BoxNode = Node<BoxView, 'box'>;

/**
 * The box an agent is drawn as, around every step it runs through.
 *
 * It is the parent of those steps on the canvas: React Flow keeps the steps
 * above it, and the lines that lead to a step above it as well. Lines may end
 * at the box itself.
 */
export const GroupBox: React.FC<NodeProps<BoxNode>> = ({ data }) => {
    const running = data.state === 'running';
    return (
        <div
            data-box-id={data.id}
            data-state={data.state}
            className="h-full w-full rounded-2xl border"
            style={{
                background: tint(data.accent, running ? 0.09 : 0.05),
                borderColor: data.state === 'error' ? '#f87171' : running ? data.accent : tint(data.accent, 0.24),
                boxShadow: running ? `0 0 0 3px ${tint(data.accent, 0.16, 'transparent')}` : undefined,
            }}
        >
            <NodeHandles />
            <div
                className="flex flex-col justify-center gap-px px-3"
                style={{ height: data.nested ? HEADER_NESTED : HEADER_AGENT }}
            >
                <div className="flex items-center gap-1.5">
                    <span className="h-3 w-[3px] shrink-0 rounded-full" style={{ background: data.accent }} />
                    <span className="truncate text-[13px] font-bold text-slate-800">{data.name}</span>
                    <Visits count={data.visits} />
                    <span className="ml-auto">
                        <StateBadge state={data.state} color={data.accent} />
                    </span>
                </div>
                {data.nested || (
                    <span className="truncate pl-[14px] text-[11px] leading-4 text-slate-500">{data.detail}</span>
                )}
            </div>
        </div>
    );
};
