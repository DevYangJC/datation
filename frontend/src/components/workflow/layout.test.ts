import { describe, it, expect } from 'vitest';
import { WORKFLOW } from './__fixtures__/recorded';
import {
    ARROW_ROOM,
    layoutScene,
    type PlacedEdge,
    type PlacedNode,
    type SceneLayout,
} from './layout';
import { buildScene, type Scene } from './scene';
import type { Topology, TopologyEdge } from './topology';

const sceneOf = (topology: Topology): Scene => buildScene(topology);
const layoutOf = (topology: Topology = WORKFLOW): SceneLayout => layoutScene(sceneOf(topology));

const nodeOf = (layout: SceneLayout, id: string): PlacedNode => {
  const node = layout.nodes.find(entry => entry.id === id);
  if (!node) throw new Error(`no node ${id} in the picture`);
  return node;
};

/** The line read from `a` to `b`; a line the backend declared the other way round counts too. */
const edgeOf = (layout: SceneLayout, a: string, b: string): PlacedEdge => {
  const both = layout.edges.filter(entry => [entry.from, entry.to].includes(a) && [entry.from, entry.to].includes(b));
  const edge = both.find(entry => entry.from === a && entry.to === b) ?? both[0];
  if (!edge) throw new Error(`no line between ${a} and ${b}`);
  return edge;
};

const right = (node: PlacedNode): number => node.x + node.width;
const bottom = (node: PlacedNode): number => node.y + node.height;
const centerX = (node: PlacedNode): number => node.x + node.width / 2;
const centerY = (node: PlacedNode): number => node.y + node.height / 2;

/** Every point a path passes through, corners included. */
const pointsOf = (path: string): { x: number; y: number }[] => {
  const numbers = (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  return numbers.flatMap((value, index) => (index % 2 === 0 ? [{ x: value, y: numbers[index + 1] }] : []));
};

const overlaps = (a: PlacedNode, b: PlacedNode): boolean =>
  a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);

const holds = (box: PlacedNode, node: PlacedNode): boolean =>
  node.x >= box.x && right(node) <= right(box) && node.y >= box.y && bottom(node) <= bottom(box);

const onBorder = (point: { x: number; y: number }, node: PlacedNode): boolean =>
  point.x >= node.x &&
  point.x <= right(node) &&
  point.y >= node.y &&
  point.y <= bottom(node) &&
  (point.x === node.x || point.x === right(node) || point.y === node.y || point.y === bottom(node));

const AGENTS = ['RequirementsAnalyst', 'DataAnalyst', 'ReportGenerator', 'QAAgent', 'SkillExecutor'];

describe('layoutScene for the real workflow', () => {
  const layout = layoutOf();
  const scene = sceneOf(WORKFLOW);

  it('places every box and every step it holds', () => {
    expect(layout.nodes.map(node => node.id).sort()).toEqual(
      scene.nodes.filter(node => node.kind !== 'marker').map(node => node.id).sort(),
    );
  });

  it('reads from top to bottom: start, supervisor, the agents, the end', () => {
    expect(bottom(nodeOf(layout, '__start__'))).toBeLessThan(nodeOf(layout, 'Supervisor').y);
    for (const agent of AGENTS) {
      expect(nodeOf(layout, agent).y).toBeGreaterThan(bottom(nodeOf(layout, 'Supervisor')));
      expect(nodeOf(layout, '__end__').y).toBeGreaterThan(bottom(nodeOf(layout, agent)));
    }
  });

  it('lines the agents up on one row, in the order the backend lists them', () => {
    const boxes = AGENTS.map(agent => nodeOf(layout, agent));

    expect(new Set(boxes.map(box => box.y)).size).toBe(1);
    expect(boxes.map(box => box.x)).toEqual([...boxes.map(box => box.x)].sort((a, b) => a - b));
  });

  it('runs an axis through the start, the supervisor and the end, in the middle of the agents', () => {
    const agents = AGENTS.map(agent => nodeOf(layout, agent));
    const middle = (Math.min(...agents.map(box => box.x)) + Math.max(...agents.map(right))) / 2;

    expect(centerX(nodeOf(layout, '__start__'))).toBeCloseTo(middle, 5);
    expect(centerX(nodeOf(layout, 'Supervisor'))).toBeCloseTo(middle, 5);
    expect(centerX(nodeOf(layout, '__end__'))).toBeCloseTo(middle, 5);
  });

  it('stacks the steps of an agent from top to bottom in the order they run', () => {
    const chain = ['collect_files', 'generate_outline', 'generate_chapter', 'merge_report', 'convert_html'];
    chain.slice(1).forEach((step, index) => {
      expect(nodeOf(layout, `ReportGenerator:${step}`).y).toBeGreaterThan(
        bottom(nodeOf(layout, `ReportGenerator:${chain[index]}`)),
      );
    });
    expect(nodeOf(layout, 'DataAnalyst:executor').y).toBeGreaterThan(bottom(nodeOf(layout, 'DataAnalyst:planner')));
    expect(nodeOf(layout, 'DataAnalyst:reviewer').y).toBeGreaterThan(bottom(nodeOf(layout, 'DataAnalyst:executor')));
    expect(nodeOf(layout, 'DataAnalyst:executor:tools').y).toBeGreaterThan(
      bottom(nodeOf(layout, 'DataAnalyst:executor:agent')),
    );
  });

  it('says which box each thing lies in, so the canvas can nest them the same way', () => {
    expect(nodeOf(layout, 'DataAnalyst:planner').parentId).toBe('DataAnalyst');
    expect(nodeOf(layout, 'DataAnalyst:executor:tools').parentId).toBe('DataAnalyst:executor');
    expect(nodeOf(layout, 'DataAnalyst:executor').parentId).toBe('DataAnalyst');
    for (const id of ['__start__', 'Supervisor', '__end__', 'DataAnalyst', 'QAAgent']) {
      expect(nodeOf(layout, id).parentId, `${id} lies at the top`).toBeNull();
    }
    // A parent is always part of the picture itself, and drawn as a box.
    for (const node of layout.nodes) {
      if (node.parentId === null) continue;
      expect(nodeOf(layout, node.parentId).kind, `${node.id} lies in ${node.parentId}`).toBe('group');
    }
  });

  it('draws each box around the steps it holds', () => {
    for (const box of scene.nodes.filter(node => node.kind === 'group')) {
      for (const memberId of box.members) {
        expect(holds(nodeOf(layout, box.id), nodeOf(layout, memberId)), `${memberId} outside ${box.id}`).toBe(true);
      }
    }
  });

  it('keeps every card clear of the others, except for the box that holds it', () => {
    const ancestorsOf = (id: string): string[] => {
      const parentId = scene.nodes.find(node => node.id === id)?.parentId;
      return parentId ? [parentId, ...ancestorsOf(parentId)] : [];
    };

    for (const [index, a] of layout.nodes.entries()) {
      for (const b of layout.nodes.slice(index + 1)) {
        if (ancestorsOf(b.id).includes(a.id)) continue;
        expect(overlaps(a, b), `${a.id} overlaps ${b.id}`).toBe(false);
      }
    }
  });

  it('fills exactly the picture: nothing sticks out, and nothing is left out', () => {
    for (const node of layout.nodes) {
      expect(node.x, `${node.id} sticks out on the left`).toBeGreaterThanOrEqual(0);
      expect(node.y, `${node.id} sticks out at the top`).toBeGreaterThanOrEqual(0);
      expect(right(node), `${node.id} sticks out on the right`).toBeLessThanOrEqual(layout.width);
      expect(bottom(node), `${node.id} sticks out at the bottom`).toBeLessThanOrEqual(layout.height);
    }
    expect(Math.min(...layout.nodes.map(node => node.y))).toBe(0);
    expect(Math.max(...layout.nodes.map(right))).toBe(layout.width);
    expect(Math.max(...layout.nodes.map(bottom))).toBe(layout.height);
  });

  it('gives the same picture every time', () => {
    expect(layoutOf()).toEqual(layout);
  });
});

describe('layoutScene for other shapes of workflow', () => {
  const step = (id: string) => ({ id, name: id.split(':').pop() ?? id });
  const link = (source: string, target: string): TopologyEdge => ({ source, target });
  const workflow = (ids: string[], edges: TopologyEdge[]): Topology => ({ nodes: ids.map(step), edges });

  it('puts steps that run side by side on one row, and joins them below', () => {
    const layout = layoutOf(
      workflow(
        ['A:plan', 'A:left', 'A:right', 'A:join'],
        [link('A:plan', 'A:left'), link('A:plan', 'A:right'), link('A:left', 'A:join'), link('A:right', 'A:join')],
      ),
    );

    expect(nodeOf(layout, 'A:left').y).toBe(nodeOf(layout, 'A:right').y);
    expect(nodeOf(layout, 'A:left').x).toBeLessThan(nodeOf(layout, 'A:right').x);
    expect(nodeOf(layout, 'A:plan').y).toBeLessThan(nodeOf(layout, 'A:left').y);
    expect(nodeOf(layout, 'A:join').y).toBeGreaterThan(bottom(nodeOf(layout, 'A:left')));
  });

  it('keeps a step a line skips between the ones it joins', () => {
    const layout = layoutOf(
      workflow(
        ['A:one', 'A:two', 'A:three'],
        [link('A:one', 'A:two'), link('A:two', 'A:three'), link('A:one', 'A:three')],
      ),
    );

    expect(nodeOf(layout, 'A:two').y).toBeGreaterThan(bottom(nodeOf(layout, 'A:one')));
    expect(nodeOf(layout, 'A:three').y).toBeGreaterThan(bottom(nodeOf(layout, 'A:two')));
    expect(edgeOf(layout, 'A:one', 'A:three').route).toBe('left');
  });

  it('does not run forever on a loop that has no beginning', () => {
    const layout = layoutOf(
      workflow(['A:first', 'A:second'], [link('A:first', 'A:second'), link('A:second', 'A:first')]),
    );

    expect(layout.nodes.map(node => node.id).sort()).toEqual(['A', 'A:first', 'A:second']);
    expect(edgeOf(layout, 'A:first', 'A:second').twoWay).toBe(true);
    expect(edgeOf(layout, 'A:first', 'A:second').route).toBe('down');
  });

  it('takes the longest way down when two lines reach the same step', () => {
    const layout = layoutOf(
      workflow(
        ['A:plan', 'A:quick', 'A:slow', 'A:middle', 'A:join'],
        [
          link('A:plan', 'A:quick'),
          link('A:quick', 'A:join'),
          link('A:plan', 'A:slow'),
          link('A:slow', 'A:middle'),
          link('A:middle', 'A:join'),
        ],
      ),
    );

    expect(nodeOf(layout, 'A:join').y).toBeGreaterThan(bottom(nodeOf(layout, 'A:middle')));
    expect(nodeOf(layout, 'A:middle').y).toBeGreaterThan(bottom(nodeOf(layout, 'A:slow')));
  });

  it('gives steps nothing leads to the first row', () => {
    const layout = layoutOf(workflow(['A:first', 'A:alone'], []));

    expect(nodeOf(layout, 'A:alone').y).toBe(nodeOf(layout, 'A:first').y);
  });

  it('draws nothing for an empty workflow', () => {
    expect(layoutOf({ nodes: [], edges: [] })).toEqual({ nodes: [], edges: [], width: 0, height: 0 });
  });
});

describe('the lines of the real workflow', () => {
  const layout = layoutOf();

  it('starts every line on the edge of one card and ends it on the edge of the other', () => {
    for (const edge of layout.edges) {
      const points = pointsOf(edge.path);
      const first = points[0];
      const last = points[points.length - 1];

      expect(onBorder(first, nodeOf(layout, edge.from)), `${edge.id} starts off ${edge.from}`).toBe(true);
      expect(onBorder(last, nodeOf(layout, edge.to)), `${edge.id} ends off ${edge.to}`).toBe(true);
    }
  });

  it('joins each agent to the supervisor with one line, travelled both ways', () => {
    const spokes = layout.edges.filter(edge => edge.from === 'Supervisor' && edge.to !== '__end__');

    expect(spokes).toHaveLength(5);
    for (const spoke of spokes) {
      expect(spoke.twoWay).toBe(true);
      expect(spoke.from).toBe('Supervisor');
      expect(spoke.route).toBe('down');
    }
  });

  it('points an arrowhead into the card each line ends at, and one back into the card it starts from when travelled both ways', () => {
    for (const edge of layout.edges) {
      const points = pointsOf(edge.path);
      const first = points[0];
      const last = points[points.length - 1];

      expect(edge.heads[edge.heads.length - 1], `${edge.id} ends with an arrowhead`).toMatchObject({ x: last.x, y: last.y });
      expect(onBorder(edge.heads[edge.heads.length - 1], nodeOf(layout, edge.to)), `${edge.id} points into ${edge.to}`).toBe(true);
      if (!edge.twoWay) {
        expect(edge.heads, `${edge.id} goes one way`).toHaveLength(1);
        continue;
      }
      expect(edge.heads, `${edge.id} goes both ways`).toHaveLength(2);
      expect(edge.heads[0]).toMatchObject({ x: first.x, y: first.y });
      expect(onBorder(edge.heads[0], nodeOf(layout, edge.from)), `${edge.id} points back into ${edge.from}`).toBe(true);
    }
  });

  it('points each arrowhead the way the line runs into its card', () => {
    const angles = (a: string, b: string): number[] => edgeOf(layout, a, b).heads.map(head => head.angle);

    // Back up into the supervisor, and down into the data analyst.
    expect(angles('Supervisor', 'DataAnalyst')).toEqual([-90, 90]);
    expect(angles('__start__', 'Supervisor')).toEqual([90]);
    // Out of the reviewer's side, and back into the executor's.
    expect(angles('DataAnalyst:reviewer', 'DataAnalyst:executor')).toEqual([0]);
    // Out of the supervisor's side, along the outside of the picture, and into the end from the left.
    expect(angles('Supervisor', '__end__')).toEqual([0]);
  });

  it('keeps the stretch between the arrowheads clear of them, for motion to run along', () => {
    const spoke = edgeOf(layout, 'Supervisor', 'DataAnalyst');
    const supervisor = nodeOf(layout, 'Supervisor');
    const analyst = nodeOf(layout, 'DataAnalyst');
    const lane = pointsOf(spoke.lane?.path ?? '');

    expect(lane[0]).toEqual({ x: centerX(supervisor), y: bottom(supervisor) + ARROW_ROOM });
    expect(lane[lane.length - 1]).toEqual({ x: centerX(analyst), y: analyst.y - ARROW_ROOM });
    expect(spoke.lane?.length).toBeGreaterThan(100);
  });

  it('has no stretch to show motion on where the cards sit too close for it', () => {
    expect(edgeOf(layout, 'DataAnalyst:planner', 'DataAnalyst:executor').lane).toBeNull();
    expect(edgeOf(layout, '__start__', 'Supervisor').lane).toBeNull();
  });

  it('lays the stretch of a line travelled both ways out from either end, so motion can run back along it', () => {
    for (const edge of layout.edges) {
      if (!edge.twoWay) {
        expect(edge.backLane, `${edge.id} goes one way`).toBeNull();
        continue;
      }
      const forth = pointsOf(edge.lane?.path ?? '');
      const back = pointsOf(edge.backLane?.path ?? '');

      expect(back[0], `${edge.id} back starts where it ends`).toEqual(forth[forth.length - 1]);
      expect(back[back.length - 1], `${edge.id} back ends where it starts`).toEqual(forth[0]);
    }
  });

  it('gives a line travelled both ways more room than one going one way, so its two arrowheads stay apart', () => {
    const bothWays = edgeOf(layout, 'DataAnalyst:executor:agent', 'DataAnalyst:executor:tools');
    const oneWay = edgeOf(layout, 'DataAnalyst:planner', 'DataAnalyst:executor');
    const gap = (edge: PlacedEdge): number => nodeOf(layout, edge.to).y - bottom(nodeOf(layout, edge.from));

    expect(gap(bothWays)).toBeGreaterThan(2 * ARROW_ROOM + 12);
    expect(gap(oneWay)).toBeLessThan(gap(bothWays));
    expect(bothWays.lane?.length).toBeCloseTo(gap(bothWays) - 2 * ARROW_ROOM, 5);
    // The same line in each of the three agents that have it.
    for (const agent of ['RequirementsAnalyst', 'QAAgent', 'SkillExecutor']) {
      expect(gap(edgeOf(layout, `${agent}:agent`, `${agent}:tools`))).toBe(gap(bothWays));
    }
  });

  it('stays as flat as a full-screen canvas, so the whole picture fills it', () => {
    // A full-screen canvas is about 1.8 times as wide as it is high: past this the picture stops filling its width.
    expect(layout.height / layout.width).toBeLessThan(0.58);
  });

  it('leads the start straight down into the top of the supervisor', () => {
    const edge = edgeOf(layout, '__start__', 'Supervisor');
    const supervisor = nodeOf(layout, 'Supervisor');
    const points = pointsOf(edge.path);

    expect(edge.from).toBe('__start__');
    expect(edge.to).toBe('Supervisor');
    expect(points).toEqual([
      { x: centerX(supervisor), y: bottom(nodeOf(layout, '__start__')) },
      { x: centerX(supervisor), y: supervisor.y },
    ]);
  });

  it('drops straight down from a step to the one below it', () => {
    const edge = edgeOf(layout, 'DataAnalyst:planner', 'DataAnalyst:executor');
    const planner = nodeOf(layout, 'DataAnalyst:planner');
    const executor = nodeOf(layout, 'DataAnalyst:executor');

    expect(edge.route).toBe('down');
    expect(edge.path).toBe(`M ${centerX(planner)} ${bottom(planner)} L ${centerX(executor)} ${executor.y}`);
  });

  it('leads a line back to an earlier step around the left of it', () => {
    const retry = edgeOf(layout, 'DataAnalyst:reviewer', 'DataAnalyst:executor');
    const planner = nodeOf(layout, 'DataAnalyst:planner');
    const box = nodeOf(layout, 'DataAnalyst');

    expect(retry.from).toBe('DataAnalyst:reviewer');
    expect(retry.to).toBe('DataAnalyst:executor');
    expect(retry.route).toBe('left');
    // The two ends touch the cards; everything in between runs in the room beside them.
    for (const point of pointsOf(retry.path).slice(1, -1)) {
      expect(point.x).toBeLessThan(planner.x);
      expect(point.x).toBeGreaterThan(box.x);
    }
  });

  it('leads a line that skips a step around the left as well', () => {
    const skip = edgeOf(layout, 'ReportGenerator:generate_outline', 'ReportGenerator:merge_report');
    const steps = ['generate_outline', 'generate_chapter', 'merge_report'].map(step =>
      nodeOf(layout, `ReportGenerator:${step}`),
    );

    expect(skip.route).toBe('left');
    expect(skip.from).toBe('ReportGenerator:generate_outline');
    expect(skip.to).toBe('ReportGenerator:merge_report');
    for (const point of pointsOf(skip.path).slice(1, -1)) {
      expect(point.x).toBeLessThan(Math.min(...steps.map(step => step.x)));
    }
  });

  it('bends the loop a step makes on itself out to the right: out above the middle of its side, back in below', () => {
    const loop = edgeOf(layout, 'ReportGenerator:generate_chapter', 'ReportGenerator:generate_chapter');
    const chapter = nodeOf(layout, 'ReportGenerator:generate_chapter');
    const points = pointsOf(loop.path);
    const out = points[0];
    const back = points[points.length - 1];

    expect(loop.route).toBe('self');
    expect(loop.from).toBe('ReportGenerator:generate_chapter');
    expect(loop.to).toBe('ReportGenerator:generate_chapter');
    expect(out.x).toBe(right(chapter));
    expect(out.y).toBeLessThan(centerY(chapter));
    expect(back.x).toBe(right(chapter));
    expect(back.y).toBeGreaterThan(centerY(chapter));
    expect(Math.max(...points.map(point => point.x))).toBeGreaterThan(right(chapter));
    // Nothing of the loop cuts back through the card.
    for (const point of points.slice(1, -1)) expect(point.x).toBeGreaterThanOrEqual(right(chapter));
    expect(loop.heads).toEqual([{ x: back.x, y: back.y, angle: 180 }]);
    expect(loop.lane?.length).toBeGreaterThan(40);
  });

  it('leads the way to the end around the outside of the whole picture', () => {
    const finish = edgeOf(layout, 'Supervisor', '__end__');
    const points = pointsOf(finish.path);
    const leftmostBox = Math.min(...AGENTS.map(agent => nodeOf(layout, agent).x));

    expect(finish.route).toBe('left');
    expect(finish.from).toBe('Supervisor');
    expect(finish.to).toBe('__end__');
    expect(points[0]).toEqual({ x: nodeOf(layout, 'Supervisor').x, y: centerY(nodeOf(layout, 'Supervisor')) });
    expect(points[points.length - 1]).toEqual({ x: nodeOf(layout, '__end__').x, y: centerY(nodeOf(layout, '__end__')) });
    for (const point of points.slice(1, -1)) expect(point.x).toBeLessThan(leftmostBox);
    expect(finish.label).toBe('FINISH');
  });

  it('writes the condition of a line beside the stretch of it that runs alone', () => {
    const retry = edgeOf(layout, 'DataAnalyst:reviewer', 'DataAnalyst:executor');
    const finish = edgeOf(layout, 'Supervisor', '__end__');

    expect(retry.label).toBe('False');
    expect(retry.labelAt?.x).toBeLessThan(nodeOf(layout, 'DataAnalyst:planner').x);
    expect(retry.labelAt?.y).toBeGreaterThan(centerY(nodeOf(layout, 'DataAnalyst:executor')));
    expect(retry.labelAt?.y).toBeLessThan(centerY(nodeOf(layout, 'DataAnalyst:reviewer')));
    expect(finish.labelAt?.y).toBeGreaterThan(bottom(nodeOf(layout, 'Supervisor')));
    expect(finish.labelAt?.y).toBeLessThan(nodeOf(layout, '__end__').y);
    for (const edge of layout.edges) if (edge.label === null) expect(edge.labelAt).toBeNull();
  });

  it('lays every line out in the order the backend lists them', () => {
    expect(layout.edges.map(edge => edge.id)).toEqual(sceneOf(WORKFLOW).edges.map(edge => edge.id));
  });
});
