import React from 'react';
import type { Edge, EdgeProps } from '@xyflow/react';
import type { Arrow, Lane } from './layout';

export interface WorkflowEdgeData extends Record<string, unknown> {
    /** The line as laid out, from the edge of one card to the edge of the other. */
    path: string;
    /** Arrowheads at the ends of the line, pointing into the cards. */
    heads: Arrow[];
    /** The stretch of the line between its arrowheads, to show motion on; null on a line too short for it. */
    lane: Lane | null;
    /** Condition on the line; null when it has none. */
    label: string | null;
    /** Where the condition is written; null when the line has none. */
    labelAt: { x: number; y: number } | null;
    /** The run is on this line right now: light runs along it towards where the run is. */
    moving: boolean;
}

export type WorkflowEdge = Edge<WorkflowEdgeData, 'workflow'>;

/** How far an arrowhead juts out from its tip, and how wide it is at the back. */
const HEAD = { length: 9, width: 11 };
/** The arrowheads of the line the run is on, a shade larger as the line itself is thicker. */
const HEAD_ON_THE_MOVE = { length: 11, width: 13 };

/** What runs along a line is a dash a third of the stretch long, within these bounds. */
const LONGEST_DASH = 10;
const SHORTEST_DASH = 4;

/**
 * A line of the workflow. Its course, its arrowheads and the stretch motion is
 * shown on are all laid out before it is drawn, so React Flow is told nothing
 * but where to put it.
 */
export const WorkflowLine: React.FC<EdgeProps<WorkflowEdge>> = ({ data, style }) => {
    if (!data) return null;
    const colour = typeof style?.stroke === 'string' ? style.stroke : '#94a3b8';
    const head = data.moving ? HEAD_ON_THE_MOVE : HEAD;
    const shape = `M 0 0 L ${-head.length} ${-head.width / 2} L ${-head.length} ${head.width / 2} Z`;
    // A line too short for a stretch shows nothing running on it: there is no room between its arrowheads.
    const dash = data.moving && data.lane ? Math.max(SHORTEST_DASH, Math.min(LONGEST_DASH, data.lane.length / 3)) : null;
    return (
        <>
            <path d={data.path} style={style} className="react-flow__edge-path" />
            {dash !== null && data.lane && (
                // One dash every 28 pixels, as far as the keyframes in workflow.css carry it.
                <path d={data.lane.path} className="workflow-line-flow" style={{ strokeDasharray: `${Math.round(dash * 10) / 10} ${Math.round((28 - dash) * 10) / 10}` }} />
            )}
            {data.heads.map((arrow: Arrow, index: number) => (
                <path
                    key={index}
                    d={shape}
                    transform={`translate(${arrow.x} ${arrow.y}) rotate(${arrow.angle})`}
                    fill={colour}
                    className="workflow-line-head"
                />
            ))}
            {data.label !== null && data.labelAt !== null && (
                <text
                    x={data.labelAt.x}
                    y={data.labelAt.y}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className="workflow-line-label"
                >
                    {data.label}
                </text>
            )}
        </>
    );
};
