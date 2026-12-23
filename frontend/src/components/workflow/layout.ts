/**
 * Where everything of the workflow goes on the canvas, as one picture.
 *
 * The picture reads from top to bottom. Every box lines its steps up in rows,
 * one row further down per step of the way, and centres its rows. A line
 * drops from a card to the one below it; one that turns back, or skips a row,
 * goes around on the left of the box; a loop a card makes on itself bends out
 * to the right. Every line is an SVG path with its arrowheads, laid out once
 * and for all.
 */

import type { Scene, SceneEdge, SceneNodeKind } from './scene';

/** How a line leaves its cards. */
export type EdgeRoute =
  /** From the bottom of the upper card to the top of the lower one. */
  | 'down'
  /** Out of the left side, along the left of the box, back in on the left. */
  | 'left'
  /** Out of the right side of a card, and back into the same point. */
  | 'self'
  /** Straight across a row. */
  | 'across';

export interface PlacedNode {
  id: string;
  kind: SceneNodeKind;
  /** Id of the box the node lies in; null at the top level. */
  parentId: string | null;
  /** Top-left corner on the canvas. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedEdge {
  id: string;
  /** The card the line reads from: the source, or the upper card of a line travelled both ways. */
  from: string;
  to: string;
  route: EdgeRoute;
  /** SVG path from the edge of card `from` to the edge of `to`. */
  path: string;
  /** Arrowheads: one into `to`, and for a line travelled both ways one into `from` as well. */
  heads: Arrow[];
  /** The line between its arrowheads, to show motion on; null where the cards sit too close to leave room. */
  lane: Lane | null;
  /**
   * The same stretch from `to` back to `from`. Only a line travelled both
   * ways has one: motion on it shows which way the run went.
   */
  backLane: Lane | null;
  twoWay: boolean;
  label: string | null;
  /** Where the condition is written; null when the line has none. */
  labelAt: { x: number; y: number } | null;
}

/** An arrowhead: where its tip touches the edge of a card, and which way it points in degrees — 0 to the right, 90 down. */
export interface Arrow {
  x: number;
  y: number;
  angle: number;
}

/** A stretch of a line between its arrowheads. */
export interface Lane {
  path: string;
  /** How long the stretch is. */
  length: number;
}

export interface SceneLayout {
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  /** Size of the whole picture, boxes included. */
  width: number;
  height: number;
}

export const STEP_SIZE = { width: 152, height: 40 };
export const AGENT_SIZE = { width: 184, height: 84 };
export const TERMINAL_SIZE = { width: 72, height: 36 };

/** Between a box and the steps it holds. */
const PAD = 12;
/** Room above the steps of an agent for its name and its English id. */
export const HEADER_AGENT = 46;
/** Room above the steps of a nested box for its name. */
export const HEADER_NESTED = 30;
/** Between steps stacked in a box. */
const GAP_STEP = 20;
/**
 * Between two steps joined by a line travelled both ways: room for an
 * arrowhead at each end, and for motion between them.
 */
const GAP_BOTH_WAYS = 44;
/** Between boxes side by side. */
const GAP_X = 28;
/** From the start down to the supervisor. */
const GAP_ROOT = 28;
/** From the supervisor down to the agents, with the lines that join them in between. */
const GAP_HUB = 56;
/** From the agents on to the end. */
const GAP_END = 44;
/** Beside the steps of a box, for the lines that turn back there, and as far as a loop on itself bends out. */
const LOOP_ROOM = 34;
/** How far a loop a step makes on itself reaches up and down the side it leaves. */
const LOOP_SPAN = 22;
/** Beside the whole picture, for the way from the supervisor to the end. */
const DETOUR_ROOM = 48;
/** How far the corner of a line is rounded. */
const CORNER = 10;
/** Room a line keeps behind an arrowhead, the largest one included. */
export const ARROW_ROOM = 13;
/** Room a line keeps at an end that has no arrowhead. */
const EDGE_ROOM = 2;
/** A stretch shorter than this is no place to show motion. */
const SHORTEST_LANE = 16;

type Point = { x: number; y: number };

/** Id of the box the whole picture lies in. */
const ROOT = '';

const right = (node: PlacedNode): number => node.x + node.width;
const bottom = (node: PlacedNode): number => node.y + node.height;
const centerX = (node: PlacedNode): number => node.x + node.width / 2;
const centerY = (node: PlacedNode): number => node.y + node.height / 2;

/** The point `distance` from `from` on the way to `to`; the way is straight along an axis. */
const towards = (from: Point, to: Point, distance: number): Point => ({
  x: from.x + Math.sign(to.x - from.x) * distance,
  y: from.y + Math.sign(to.y - from.y) * distance,
});

/** How long a line through `points` is. */
const lengthOf = (points: Point[]): number =>
  points.slice(1).reduce((sum, point, index) => sum + Math.abs(point.x - points[index].x) + Math.abs(point.y - points[index].y), 0);

/** Degrees of the way from `from` to `to`: 0 to the right, 90 down. */
const bearing = (from: Point, to: Point): number => Math.round((Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI) + 0;

/**
 * The row of every member of a box: one below the latest of the members that
 * lead to it. A line that turns back to a member still on the way down is a
 * loop and leaves the rows as they are.
 */
function rowsOf(members: string[], lines: SceneEdge[]): Map<string, number> {
  const leads = new Map<string, string[]>();
  for (const { source, target } of lines) {
    if (source === target) continue;
    const targets = leads.get(source) ?? [];
    if (!targets.includes(target)) targets.push(target);
    leads.set(source, targets);
  }

  const rows = new Map<string, number>();
  const loops = new Set<string>();
  // Walk down from each member in turn, giving every member a first row, and
  // take note of the lines that turn back to a member still on the way down.
  for (const start of members) {
    if (rows.has(start)) continue;
    rows.set(start, 0);
    const path = [start];
    const onTheWay = new Set<string>([start]);
    while (path.length > 0) {
      const source = path[path.length - 1];
      const targets = leads.get(source) ?? [];
      for (const target of targets) if (onTheWay.has(target)) loops.add(`${source}>${target}`);
      const next = targets.find(target => !rows.has(target));
      if (next === undefined) {
        path.pop();
        onTheWay.delete(source);
      } else {
        rows.set(next, (rows.get(source) as number) + 1);
        path.push(next);
        onTheWay.add(next);
      }
    }
  }

  // Then push every member as far down as the longest way to it requires: a
  // member met on an earlier walk may sit a row too high. Every line but the
  // loops leads down, so this comes to a standstill within a row per member.
  for (let pass = 0; pass <= members.length; pass++) {
    let pushed = false;
    for (const [source, targets] of leads) {
      for (const target of targets) {
        const row = rows.get(source) as number;
        if (loops.has(`${source}>${target}`) || (rows.get(target) as number) > row) continue;
        rows.set(target, row + 1);
        pushed = true;
      }
    }
    if (!pushed) break;
  }
  return rows;
}

function routeOf(edge: SceneEdge, rows: Map<string, number>): EdgeRoute {
  if (edge.source === edge.target) return 'self';
  const gap = (rows.get(edge.target) ?? 0) - (rows.get(edge.source) ?? 0);
  // A line travelled both ways reads from the upper card, whichever way round it was declared.
  if (edge.twoWay) return Math.abs(gap) === 1 ? 'down' : 'left';
  if (gap === 1) return 'down';
  if (gap === 0) return 'across';
  return 'left';
}

/** The corners of a line through `points`: a point a straight line runs straight through is no corner. */
function cornersOf(points: Point[]): Point[] {
  return points.filter((point, index) => {
    const before = points[index - 1];
    const after = points[index + 1];
    if (!before || !after) return true;
    return !(
      (point.x === before.x && point.x === after.x) ||
      (point.y === before.y && point.y === after.y)
    );
  });
}

/** A line through `corners`, with each corner rounded off. */
function rounded(corners: Point[]): string {
  const points = cornersOf(corners);
  const leg = (from: Point, to: Point): number => Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
  const n = (value: number): number => Math.round(value * 10) / 10;

  let path = `M ${n(points[0].x)} ${n(points[0].y)}`;
  for (let index = 1; index < points.length - 1; index++) {
    const [before, corner, after] = [points[index - 1], points[index], points[index + 1]];
    const radius = Math.min(CORNER, leg(before, corner) / 2, leg(corner, after) / 2);
    const into = towards(corner, before, radius);
    const out = towards(corner, after, radius);
    path += ` L ${n(into.x)} ${n(into.y)} Q ${n(corner.x)} ${n(corner.y)} ${n(out.x)} ${n(out.y)}`;
  }
  const last = points[points.length - 1];
  return `${path} L ${n(last.x)} ${n(last.y)}`;
}

/**
 * The line drawn back from both ends — `head` at the start and `tail` at the
 * end — so nothing runs over an arrowhead. Null when too little is left.
 */
function betweenArrowheads(corners: Point[], head: number, tail: number): Lane | null {
  const points = cornersOf(corners);
  const first = points[0];
  const last = points[points.length - 1];
  const ends = points.slice(1, -1);
  // Never further than halfway: the corner rounding needs its leg.
  const pulled = [
    towards(first, points[1], Math.min(head, lengthOf(points.slice(0, 2)) / 2)),
    ...ends,
    towards(last, points[points.length - 2], Math.min(tail, lengthOf(points.slice(-2)) / 2)),
  ];
  const length = Math.round(lengthOf(pulled) * 10) / 10;
  return length < SHORTEST_LANE ? null : { path: rounded(pulled), length };
}

function drawLine(
  edge: SceneEdge,
  route: EdgeRoute,
  source: PlacedNode,
  target: PlacedNode,
  corridor: number,
): PlacedEdge {
  const label = edge.label;
  const at = (point: Point) => (label === null ? null : point);
  // A line travelled both ways is drawn once, so it reads from the upper card.
  const [upper, lower] = source.y <= target.y ? [source, target] : [target, source];
  const drawn = (corners: Point[]): Pick<PlacedEdge, 'path' | 'heads' | 'lane' | 'backLane'> => {
    const first = corners[0];
    const last = corners[corners.length - 1];
    return {
      path: rounded(corners),
      // An arrowhead into the card the line ends at and, both ways, back into the one it sets out from.
      heads: [
        ...(edge.twoWay ? [{ x: first.x, y: first.y, angle: bearing(corners[1], first) }] : []),
        { x: last.x, y: last.y, angle: bearing(corners[corners.length - 2], last) },
      ],
      lane: betweenArrowheads(corners, edge.twoWay ? ARROW_ROOM : EDGE_ROOM, ARROW_ROOM),
      backLane: edge.twoWay ? betweenArrowheads([...corners].reverse(), ARROW_ROOM, ARROW_ROOM) : null,
    };
  };

  switch (route) {
    case 'self': {
      const x = right(source);
      const y = centerY(source);
      return {
        id: edge.id,
        from: source.id,
        to: source.id,
        route,
        // Out of the side above its middle, round in a loop, back in below it.
        ...drawn([
          { x, y: y - LOOP_SPAN / 2 },
          { x: x + LOOP_ROOM, y: y - LOOP_SPAN / 2 },
          { x: x + LOOP_ROOM, y: y + LOOP_SPAN / 2 },
          { x, y: y + LOOP_SPAN / 2 },
        ]),
        twoWay: false,
        label,
        labelAt: at({ x: x + LOOP_ROOM, y }),
      };
    }
    case 'down': {
      const middle = (bottom(upper) + lower.y) / 2;
      return {
        id: edge.id,
        from: upper.id,
        to: lower.id,
        route,
        ...drawn([
          { x: centerX(upper), y: bottom(upper) },
          { x: centerX(upper), y: middle },
          { x: centerX(lower), y: middle },
          { x: centerX(lower), y: lower.y },
        ]),
        twoWay: edge.twoWay,
        label,
        labelAt: at({ x: (centerX(upper) + centerX(lower)) / 2, y: middle }),
      };
    }
    case 'left': {
      // Out of the left side of the card the line reads from, and back in on the left of the other.
      const [start, end] = edge.twoWay ? [upper, lower] : [source, target];
      return {
        id: edge.id,
        from: start.id,
        to: end.id,
        route,
        ...drawn([
          { x: start.x, y: centerY(start) },
          { x: corridor, y: centerY(start) },
          { x: corridor, y: centerY(end) },
          { x: end.x, y: centerY(end) },
        ]),
        twoWay: edge.twoWay,
        label,
        labelAt: at({ x: corridor, y: (centerY(lower) + centerY(upper)) / 2 }),
      };
    }
    case 'across': {
      const [left, rightCard] = source.x <= target.x ? [source, target] : [target, source];
      return {
        id: edge.id,
        from: edge.twoWay ? left.id : source.id,
        to: edge.twoWay ? rightCard.id : target.id,
        route,
        ...drawn([
          { x: right(left), y: centerY(left) },
          { x: rightCard.x, y: centerY(rightCard) },
        ]),
        twoWay: edge.twoWay,
        label,
        labelAt: at({ x: (right(left) + rightCard.x) / 2, y: centerY(left) }),
      };
    }
  }
}

interface Box {
  node: PlacedNode;
  routes: Map<string, EdgeRoute>;
  /** Where the lines of the box turn back, counted from its left edge. */
  corridor: number;
}

/** Lay the whole workflow out: boxes around their steps, lines between box mates. */
export function layoutScene(scene: Scene): SceneLayout {
  const byId = new Map(scene.nodes.map(node => [node.id, node]));
  const membersOf = new Map<string, string[]>();
  const linesOf = new Map<string, SceneEdge[]>();
  for (const node of scene.nodes) {
    if (node.kind === 'marker') continue;
    const parentId = node.parentId ?? ROOT;
    membersOf.set(parentId, [...(membersOf.get(parentId) ?? []), node.id]);
  }
  for (const edge of scene.edges) {
    const parentId = byId.get(edge.source)?.parentId ?? ROOT;
    linesOf.set(parentId, [...(linesOf.get(parentId) ?? []), edge]);
  }

  const cards = new Map<string, PlacedNode>();
  const boxes = new Map<string, Box>();
  const sizeOf = (kind: SceneNodeKind): { width: number; height: number } =>
    kind === 'step' ? STEP_SIZE : kind === 'agent' ? AGENT_SIZE : TERMINAL_SIZE;

  // Boxes are measured from the inside out: a box is as large as its rows.
  const compose = (id: string): PlacedNode => {
    const card = cards.get(id);
    if (card) return card;

    const node = byId.get(id);
    const members = membersOf.get(id) ?? [];
    const lines = linesOf.get(id) ?? [];
    if (members.length === 0 && node !== undefined) {
      const placed: PlacedNode = { id, kind: node.kind, parentId: node.parentId, x: 0, y: 0, ...sizeOf(node.kind) };
      cards.set(id, placed);
      return placed;
    }

    const isRoot = id === ROOT;
    const rowsOfMembers = rowsOf(members, lines);
    // Nothing says in so many words that the end comes after the agents: the
    // supervisor may head straight for it from its own row. The picture says it.
    if (isRoot) {
      const beforeTheEnd = Math.max(
        0,
        ...members.filter(memberId => memberId !== '__end__').map(memberId => rowsOfMembers.get(memberId) ?? 0),
      );
      if (rowsOfMembers.has('__end__')) {
        rowsOfMembers.set('__end__', Math.max(beforeTheEnd + 1, rowsOfMembers.get('__end__') as number));
      }
      if (rowsOfMembers.has('__start__')) rowsOfMembers.set('__start__', 0);
    }
    const routes = new Map(lines.map(line => [line.id, routeOf(line, rowsOfMembers)]));
    const rows: PlacedNode[][] = [];
    for (const memberId of members) {
      const row = rowsOfMembers.get(memberId) ?? 0;
      (rows[row] ??= []).push(compose(memberId));
    }

    const atTop = node?.parentId === null;
    const padX = isRoot ? 0 : PAD;
    const padTop = isRoot ? 0 : (atTop ? HEADER_AGENT : HEADER_NESTED) + PAD;
    const padBottom = isRoot ? 0 : PAD;
    const roomLeft = [...routes.values()].includes('left') ? (isRoot ? DETOUR_ROOM : LOOP_ROOM) : 0;
    const roomRight = [...routes.values()].includes('self') ? LOOP_ROOM : 0;
    // A line travelled both ways has an arrowhead at each end, so the steps it joins sit further apart.
    const joinedBothWays = (row: number): boolean =>
      lines.some(line => {
        if (!line.twoWay || routes.get(line.id) !== 'down') return false;
        const ends = [rowsOfMembers.get(line.source) ?? 0, rowsOfMembers.get(line.target) ?? 0];
        return Math.min(...ends) === row;
      });
    const gapAfter = (row: number): number =>
      isRoot
        ? row === 0
          ? GAP_ROOT
          : row === rows.length - 2
            ? GAP_END
            : GAP_HUB
        : joinedBothWays(row)
          ? GAP_BOTH_WAYS
          : GAP_STEP;

    const rowWidth = (row: PlacedNode[]): number =>
      row.reduce((sum, part) => sum + part.width, 0) + GAP_X * (row.length - 1);
    const contentWidth = Math.max(0, ...rows.map(rowWidth));

    let cursorY = padTop;
    rows.forEach((row, index) => {
      let cursorX = padX + roomLeft + (contentWidth - rowWidth(row)) / 2;
      for (const part of row) {
        part.x = cursorX;
        part.y = cursorY;
        cursorX += part.width + GAP_X;
      }
      cursorY += Math.max(...row.map(part => part.height)) + gapAfter(index);
    });
    const height = rows.length === 0 ? padTop + padBottom : cursorY - gapAfter(rows.length - 1) + padBottom;

    const placed: PlacedNode = {
      id,
      kind: 'group',
      parentId: node?.parentId ?? null,
      x: 0,
      y: 0,
      width: padX * 2 + roomLeft + roomRight + contentWidth,
      height,
    };
    cards.set(id, placed);
    boxes.set(id, { node: placed, routes, corridor: padX + roomLeft / 2 });
    return placed;
  };
  compose(ROOT);

  // The boxes were placed in relation to their own box; add up the way down.
  const placed = new Map<string, PlacedNode>();
  for (const node of scene.nodes) {
    if (node.kind === 'marker') continue;
    const own = cards.get(node.id) as PlacedNode;
    const parent = node.parentId === null ? { x: 0, y: 0 } : (placed.get(node.parentId) as PlacedNode);
    placed.set(node.id, { ...own, x: own.x + parent.x, y: own.y + parent.y });
  }

  const edges = scene.edges.map(edge => {
    const boxId = byId.get(edge.source)?.parentId ?? ROOT;
    const box = boxes.get(boxId) as Box;
    const corridor = (placed.get(boxId)?.x ?? 0) + box.corridor;
    return drawLine(
      edge,
      box.routes.get(edge.id) as EdgeRoute,
      placed.get(edge.source) as PlacedNode,
      placed.get(edge.target) as PlacedNode,
      corridor,
    );
  });

  const whole = cards.get(ROOT) as PlacedNode;
  return { nodes: [...placed.values()], edges, width: whole.width, height: whole.height };
}
