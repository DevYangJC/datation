/**
 * Turns the stream of backend events into moves of the execution cursor.
 *
 * This is about what the backend actually sends, as opposed to what the graph
 * looks like: inner steps are named without their agent ("planner"), model and
 * tool calls only arrive as log events, and some signals repeat while a node
 * runs.
 */

import { executionReducer, initialExecution, type ExecutionAction, type ExecutionState } from './execution';
import { isAgentStart, resolveEventNode, type Topology } from './topology';

/** The fields of a stream event that say where the workflow is. */
export interface NodeEvent {
  type?: string;
  node?: string;
  status?: string;
  /** Log events only: what kind of activity, such as "tool_start". */
  level?: string;
  silent?: boolean;
}

/** Where a run is, and what its bare node names mean. */
export interface RunState {
  execution: ExecutionState;
  /** Top-level agent entered last; steps named on their own belong to it. */
  agent: string | null;
}

export const initialRun: RunState = { execution: initialExecution, agent: null };

export type RunAction =
  | { type: 'event'; event: NodeEvent; topology: Topology | null }
  | Exclude<ExecutionAction, { type: 'enter' } | { type: 'exit' }>;

export function runReducer(run: RunState, action: RunAction): RunState {
  if (action.type === 'event') return trackEvent(run, action.event, action.topology);
  if (action.type === 'reset') return initialRun;
  return { ...run, execution: executionReducer(run.execution, action) };
}

function trackEvent(run: RunState, event: NodeEvent, topology: Topology | null): RunState {
  // Tokens stream thousands of times per answer and only repeat the step
  // that is already running.
  if (!event.node || (event.type === 'log' && event.level === 'llm_stream')) return run;

  const agent = isAgentStart(event.node, topology) ? event.node : run.agent;
  if (agent !== run.agent) run = { ...run, agent };
  if (event.node === '__error__') return { ...run, execution: executionReducer(run.execution, { type: 'fail' }) };

  const isToolCall = event.type === 'log' && (event.level === 'tool_start' || event.level === 'tool_end');
  const step = resolveEventNode(event.node, agent, topology, isToolCall);
  if (!step) return run;

  const move: ExecutionAction =
    event.status === 'completed'
      ? { type: 'exit', node: step }
      : event.status === 'error'
        ? { type: 'fail' }
        : { type: 'enter', node: step };
  return { ...run, execution: executionReducer(run.execution, move) };
}
