/**
 * Shapes of the workflow topology the backend exports, and the logic to place
 * the bare step names its events carry.
 *
 * LangGraph addresses nested steps as "DataAnalyst:executor:tools".
 */

export interface TopologyNode {
  id: string;
  name: string;
}

export interface TopologyEdge {
  source: string;
  target: string;
  conditional?: boolean;
  label?: string | null;
}

export interface Topology {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
}

const isStartOrEnd = (id: string): boolean => id === '__start__' || id === '__end__';

// Agents only exist in the topology through their steps ("DataAnalyst:planner"),
// so a top-level node is whatever the steps name first.
const isRootNode = (id: string, topology: Topology): boolean =>
  !id.includes(':') && topology.nodes.some(node => node.id.split(':')[0] === id);

/** Shallowest step below `agent` called `name`; the first listed when several are equally shallow. */
function findStep(topology: Topology, agent: string, name: string): string | null {
  const prefix = `${agent}:`;
  const below = topology.nodes
    .filter(node => node.id.startsWith(prefix))
    .map(node => node.id.slice(prefix.length))
    // The agent itself is no step of its own.
    .filter(rest => rest.length > 0 && rest.split(':').pop() === name);
  if (below.length === 0) return null;
  const shallowest = below.sort((a, b) => a.split(':').length - b.split(':').length)[0];
  return `${prefix}${shallowest}`;
}

/** Tools run in their own step next to the reasoning step, when there is one. */
const toToolsStep = (nodeId: string, topology: Topology | null): string | null => {
  if (!nodeId || !nodeId.endsWith(':agent')) return nodeId;
  const toolsId = nodeId.slice(0, -':agent'.length) + ':tools';
  return topology?.nodes.some(node => node.id === toolsId) ? toolsId : nodeId;
};

/**
 * Translate the node name an SSE event carries into a full graph node id.
 *
 * The backend reports inner steps as bare names ("planner", "agent"), so they
 * are looked up under the agent that was entered last. Returns null for
 * events that do not belong to a graph node, such as the user turn.
 */
export function resolveEventNode(
  rawNode: string,
  lastAgent: string | null,
  topology: Topology | null,
  isToolCall: boolean = false,
): string | null {
  if (!rawNode || rawNode === 'User' || rawNode === '__error__') return null;

  let resolved: string;
  if (rawNode.includes(':')) {
    resolved = rawNode;
  } else if (topology && isRootNode(rawNode, topology)) {
    resolved = rawNode;
  } else if (lastAgent) {
    resolved = (topology && findStep(topology, lastAgent, rawNode)) || `${lastAgent}:${rawNode}`;
  } else {
    return null;
  }
  return isToolCall ? toToolsStep(resolved, topology) : resolved;
}

/** True when an event announces a top-level agent, which frames its inner steps. */
export function isAgentStart(rawNode: string, topology: Topology | null): boolean {
  return topology !== null && isRootNode(rawNode, topology) && !isStartOrEnd(rawNode);
}
