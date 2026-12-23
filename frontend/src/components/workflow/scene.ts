/**
 * The workflow as one picture: every agent is a box around the steps it runs
 * through, and lines join box mates only.
 *
 * LangGraph addresses nested steps as "DataAnalyst:executor:tools", so the
 * boxes are simply the prefixes of the node ids. Each agent also carries a
 * start and an end marker ("QAAgent:__start__"); they are plumbing, not work,
 * so its box absorbs them and the lines that touched them are led around.
 */

import type { Topology } from './topology';

export type SceneNodeKind = 'start' | 'end' | 'agent' | 'group' | 'step' | 'marker';

export interface SceneNode {
  id: string;
  /** Own segment of the id, for example "tools". */
  name: string;
  kind: SceneNodeKind;
  /** Id of the box the node is drawn in; null at the top level. */
  parentId: string | null;
  /** Steps and nested boxes drawn inside, in the order the backend lists them. */
  members: string[];
}

export interface SceneEdge {
  id: string;
  source: string;
  target: string;
  /** Condition on the way from source to target; null when the line has none. */
  label: string | null;
  /** The connection exists in both directions, so the line has two arrowheads. */
  twoWay: boolean;
}

export interface Scene {
  nodes: SceneNode[];
  edges: SceneEdge[];
}

/** False only for the start and end markers inside an agent. */
export const isDrawn = (node: SceneNode): boolean => node.kind !== 'marker';

const ownName = (id: string): string => id.slice(id.lastIndexOf(':') + 1);

const parentOf = (id: string): string | null => {
  const cut = id.lastIndexOf(':');
  return cut === -1 ? null : id.slice(0, cut);
};

const depthOf = (id: string): number => id.split(':').length - 1;

/**
 * Where a node stands in relation to another one: itself while both lie in
 * the same box, otherwise the box that holds it, and so on until both share
 * one. "DataAnalyst:executor:tools" is the executor box next to the reviewer,
 * and the data analyst next to the supervisor.
 */
export function resolveEndpoint(id: string, other: string): string {
  let node = id;
  let otherEnd = other;
  while (parentOf(node) !== parentOf(otherEnd)) {
    if (depthOf(node) >= depthOf(otherEnd)) node = parentOf(node) as string;
    else otherEnd = parentOf(otherEnd) as string;
  }
  return node;
}

export function buildScene(topology: Topology): Scene {
  const nodes = new Map<string, SceneNode>();

  const register = (id: string): void => {
    if (!nodes.has(id)) {
      nodes.set(id, { id, name: ownName(id), kind: 'step', parentId: parentOf(id), members: [] });
    }
    const parentId = parentOf(id);
    const box = parentId === null ? undefined : nodes.get(parentId);
    if (box && !box.members.includes(id)) box.members.push(id);
  };

  for (const { id } of topology.nodes) {
    // A box exists only through its steps, so it is created on the way down.
    for (let cut = id.indexOf(':'); cut !== -1; cut = id.indexOf(':', cut + 1)) register(id.slice(0, cut));
    register(id);
  }

  for (const node of nodes.values()) {
    if (node.members.length > 0) node.kind = 'group';
    else if (node.name === '__start__') node.kind = node.parentId === null ? 'start' : 'marker';
    else if (node.name === '__end__') node.kind = node.parentId === null ? 'end' : 'marker';
    else if (node.parentId === null) node.kind = 'agent';
  }
  const isMarker = (id: string): boolean => nodes.get(id)?.kind === 'marker';
  for (const node of nodes.values()) node.members = node.members.filter(id => !isMarker(id));

  const order = new Map([...nodes.keys()].map((id, index) => [id, index]));
  const listedFirst = (a: string, b: string): boolean => (order.get(a) ?? 0) < (order.get(b) ?? 0);
  const edges: SceneEdge[] = [];
  const byKey = new Map<string, SceneEdge>();

  const add = (source: string, target: string, label: string | null, index: number): void => {
    if (byKey.has(`${source}>${target}`)) return;
    const otherWay = byKey.get(`${target}>${source}`);
    // A line that merely goes back is drawn as the same line with a second
    // arrowhead. A condition on either way means the two ways mean different
    // things — "go on" and "try again" — so those stay two lines.
    const merges = otherWay !== undefined && label === null && otherWay.label === null;
    let edge: SceneEdge;
    if (otherWay === undefined || !merges) {
      edge = { id: `edge-${index}`, source, target, label, twoWay: false };
      edges.push(edge);
    } else if (listedFirst(source, target)) {
      edge = { ...otherWay, source, target, twoWay: true };
      edges[edges.indexOf(otherWay)] = edge;
    } else {
      edge = { ...otherWay, twoWay: true };
      edges[edges.indexOf(otherWay)] = edge;
    }
    byKey.set(`${edge.source}>${edge.target}`, edge);
    if (edge.twoWay) byKey.set(`${edge.target}>${edge.source}`, edge);
  };

  topology.edges.forEach((edge, index) => {
    const seen = new Set<string>();
    const walk = (source: string, target: string, label: string | null): void => {
      const from = resolveEndpoint(source, target);
      const to = resolveEndpoint(target, source);
      const key = `${from}>${to}`;
      if (seen.has(key)) return;
      seen.add(key);
      // A line that leaves the start of a box goes on from whatever steps lead
      // into it; one that reaches its end goes on to whatever follows it. Such
      // a line describes no decision of its own, so it loses its condition.
      if (isMarker(from)) {
        for (const lead of topology.edges) if (lead.target === from) walk(lead.source, target, null);
        return;
      }
      if (isMarker(to)) {
        for (const next of topology.edges) if (next.source === to) walk(source, next.target, null);
        return;
      }
      // A line folded onto one node says nothing, unless a step makes it on itself.
      if (from === to && edge.source !== edge.target) return;
      add(from, to, label, index);
    };
    walk(edge.source, edge.target, edge.label ?? null);
  });

  return { nodes: [...nodes.values()], edges };
}

const lineIndexes = new WeakMap<Scene, Map<string, SceneEdge>>();

const linesOf = (scene: Scene): Map<string, SceneEdge> => {
  let index = lineIndexes.get(scene);
  if (!index) {
    index = new Map();
    for (const edge of scene.edges) {
      index.set(`${edge.source}>${edge.target}`, edge);
      if (edge.twoWay) index.set(`${edge.target}>${edge.source}`, edge);
    }
    lineIndexes.set(scene, index);
  }
  return index;
};

/** Where a hop set out from, as far as the picture is concerned. A hop is a "from>to" key of `hops`. */
export function hopStart(hop: string): string {
  const cut = hop.indexOf('>');
  return resolveEndpoint(hop.slice(0, cut), hop.slice(cut + 1));
}

const lineOfHop = (scene: Scene, hop: string): SceneEdge | undefined => {
  const cut = hop.indexOf('>');
  const from = hop.slice(0, cut);
  const to = hop.slice(cut + 1);
  return linesOf(scene).get(`${resolveEndpoint(from, to)}>${resolveEndpoint(to, from)}`);
};

/** Ids of the lines the run travelled on. A hop is a "from>to" key of `hops`. */
export function walkedEdges(scene: Scene, hops: Record<string, number>): Set<string> {
  const walked = new Set<string>();
  for (const hop of Object.keys(hops)) {
    const line = lineOfHop(scene, hop);
    if (line) walked.add(line.id);
  }
  return walked;
}

/** The line a hop travelled on, or null when it followed none. */
export function edgeTaken(scene: Scene, hop: string | null): SceneEdge | null {
  return hop === null ? null : (lineOfHop(scene, hop) ?? null);
}
