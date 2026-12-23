/**
 * What a node of the workflow canvas is made of: the data it shows and the
 * component that draws it. Kept apart from the components themselves so those
 * files stay reloadable on their own.
 */

import type { Node, NodeTypes } from '@xyflow/react';
import type { NodeState } from './execution';
import { GroupBox } from './GroupBox';
import { AgentNode, StepNode, TerminalNode } from './WorkflowNodes';

export interface WorkflowNodeData extends Record<string, unknown> {
  /** Name in the language of the UI. */
  label: string;
  /** The id the backend knows the card by, for whoever knows the graph. */
  detail: string;
  state: NodeState;
  /** Times the run entered the card during the current run. */
  visits: number;
  /** Colour of the agent the card belongs to. */
  accent: string;
}

export type WorkflowNode = Node<WorkflowNodeData, 'agent' | 'step' | 'terminal'>;

export const NODE_TYPES: NodeTypes = {
  agent: AgentNode,
  step: StepNode,
  terminal: TerminalNode,
  box: GroupBox,
};
