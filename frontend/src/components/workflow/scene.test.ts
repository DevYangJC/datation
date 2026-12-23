import { describe, it, expect } from 'vitest';
import type { Topology, TopologyEdge } from './topology';
import { WORKFLOW } from './__fixtures__/recorded';
import {
  buildScene,
  edgeTaken,
  hopStart,
  isDrawn,
  resolveEndpoint,
  walkedEdges,
  type Scene,
  type SceneEdge,
} from './scene';

const step = (id: string) => ({ id, name: id.split(':').pop() ?? id });
const link = (source: string, target: string, label: string | null = null): TopologyEdge => ({
  source,
  target,
  conditional: label !== null,
  label,
});

/** One agent that runs through `steps`, framed by its start and end marker. */
const agent = (steps: string[], edges: TopologyEdge[]): Topology => ({
  nodes: ['X:__start__', ...steps.map(name => `X:${name}`), 'X:__end__'].map(step),
  edges,
});

const sceneOf = (topology: Topology): Scene => buildScene(topology);

const drawnIds = (scene: Scene): string[] => scene.nodes.filter(isDrawn).map(node => node.id);

const nodeOf = (scene: Scene, id: string) => {
  const node = scene.nodes.find(entry => entry.id === id);
  if (!node) throw new Error(`no node ${id}`);
  return node;
};

const lines = (scene: Scene): string[] =>
  scene.edges.map(edge => `${edge.source}${edge.twoWay ? ' <-> ' : ' -> '}${edge.target}${edge.label ? ` [${edge.label}]` : ''}`);

const lineOf = (scene: Scene, source: string, target: string): SceneEdge => {
  const edge = scene.edges.find(
    entry =>
      (entry.source === source && entry.target === target) ||
      (entry.twoWay && entry.source === target && entry.target === source),
  );
  if (!edge) throw new Error(`no line between ${source} and ${target}`);
  return edge;
};

describe('buildScene for the real workflow', () => {
  const scene = sceneOf(WORKFLOW);

  it('draws every step of every agent, the start and the end included', () => {
    expect(drawnIds(scene)).toEqual([
      '__start__',
      'Supervisor',
      '__end__',
      'RequirementsAnalyst',
      'RequirementsAnalyst:agent',
      'RequirementsAnalyst:tools',
      'DataAnalyst',
      'DataAnalyst:planner',
      'DataAnalyst:reviewer',
      'DataAnalyst:executor',
      'DataAnalyst:executor:agent',
      'DataAnalyst:executor:tools',
      'ReportGenerator',
      'ReportGenerator:collect_files',
      'ReportGenerator:generate_outline',
      'ReportGenerator:generate_chapter',
      'ReportGenerator:merge_report',
      'ReportGenerator:convert_html',
      'QAAgent',
      'QAAgent:agent',
      'QAAgent:tools',
      'SkillExecutor',
      'SkillExecutor:agent',
      'SkillExecutor:tools',
    ]);
  });

  it('leaves out the start and end markers inside an agent, which only tell how it is entered and left', () => {
    expect(isDrawn(nodeOf(scene, 'RequirementsAnalyst:__start__'))).toBe(false);
    expect(isDrawn(nodeOf(scene, 'DataAnalyst:__end__'))).toBe(false);
    expect(isDrawn(nodeOf(scene, '__start__'))).toBe(true);
    expect(isDrawn(nodeOf(scene, '__end__'))).toBe(true);
  });

  it('tells the start, the end, the supervisor and the boxes apart from the steps', () => {
    expect(nodeOf(scene, '__start__').kind).toBe('start');
    expect(nodeOf(scene, '__end__').kind).toBe('end');
    expect(nodeOf(scene, 'Supervisor').kind).toBe('agent');
    expect(nodeOf(scene, 'RequirementsAnalyst').kind).toBe('group');
    expect(nodeOf(scene, 'DataAnalyst:planner').kind).toBe('step');
  });

  it('puts each step inside the box of the agent that owns it', () => {
    expect(nodeOf(scene, 'DataAnalyst').parentId).toBeNull();
    expect(nodeOf(scene, 'DataAnalyst:planner').parentId).toBe('DataAnalyst');
    expect(nodeOf(scene, 'DataAnalyst:executor').parentId).toBe('DataAnalyst');
    expect(nodeOf(scene, 'DataAnalyst:executor:tools').parentId).toBe('DataAnalyst:executor');
    expect(nodeOf(scene, 'ReportGenerator:convert_html').parentId).toBe('ReportGenerator');
  });

  it('draws a step that has steps of its own as a box nested in its agent', () => {
    expect(nodeOf(scene, 'DataAnalyst:executor').members).toEqual([
      'DataAnalyst:executor:agent',
      'DataAnalyst:executor:tools',
    ]);
  });

  it('lists the members of a box in the order the backend declares them', () => {
    expect(nodeOf(scene, 'DataAnalyst').members).toEqual([
      'DataAnalyst:planner',
      'DataAnalyst:reviewer',
      'DataAnalyst:executor',
    ]);
    expect(nodeOf(scene, 'ReportGenerator').members).toEqual([
      'ReportGenerator:collect_files',
      'ReportGenerator:generate_outline',
      'ReportGenerator:generate_chapter',
      'ReportGenerator:merge_report',
      'ReportGenerator:convert_html',
    ]);
  });

  it('connects the workflow as it runs, listing the lines in the order the backend does', () => {
    expect(lines(scene)).toEqual([
      'Supervisor <-> DataAnalyst',
      'Supervisor <-> QAAgent',
      'Supervisor <-> ReportGenerator',
      'Supervisor <-> RequirementsAnalyst',
      'Supervisor <-> SkillExecutor',
      'Supervisor -> __end__ [FINISH]',
      '__start__ -> Supervisor',
      'RequirementsAnalyst:agent <-> RequirementsAnalyst:tools',
      'DataAnalyst:executor -> DataAnalyst:reviewer',
      'DataAnalyst:planner -> DataAnalyst:executor',
      'DataAnalyst:reviewer -> DataAnalyst:executor [False]',
      'DataAnalyst:executor:agent <-> DataAnalyst:executor:tools',
      'ReportGenerator:collect_files -> ReportGenerator:generate_outline',
      'ReportGenerator:generate_chapter -> ReportGenerator:generate_chapter',
      'ReportGenerator:generate_chapter -> ReportGenerator:merge_report',
      'ReportGenerator:generate_outline -> ReportGenerator:generate_chapter',
      'ReportGenerator:generate_outline -> ReportGenerator:merge_report',
      'ReportGenerator:merge_report -> ReportGenerator:convert_html',
      'QAAgent:agent <-> QAAgent:tools',
      'SkillExecutor:agent <-> SkillExecutor:tools',
    ]);
  });

  it('keeps the lines an agent makes on its own inside its box', () => {
    const inside = (box: string) => scene.edges.filter(edge => edge.source.startsWith(`${box}:`) && edge.target.startsWith(`${box}:`)).length;

    expect(inside('QAAgent')).toBe(1);
    expect(inside('SkillExecutor')).toBe(1);
    expect(inside('ReportGenerator')).toBe(6);
    // Planning, executing and reviewing the data: down, on, and back for another try.
    expect(
      scene.edges.filter(edge => [edge.source, edge.target].includes('DataAnalyst:executor')),
    ).toHaveLength(3);
  });
});

describe('buildScene when a line touches a marker inside an agent', () => {
  it('leads a line that returns to the start of a box back to the step that starts it', () => {
    const topology = agent(
      ['plan', 'check'],
      [
        link('X:__start__', 'X:plan'),
        link('X:plan', 'X:check'),
        link('X:check', 'X:__start__', 'again'),
        link('X:check', 'X:__end__'),
      ],
    );

    expect(lines(sceneOf(topology))).toEqual(['X:plan <-> X:check']);
  });

  it('leads a line out of the end of a box on from the step that finishes it', () => {
    const topology = agent(
      ['plan', 'notify'],
      [link('X:__start__', 'X:plan'), link('X:plan', 'X:__end__'), link('X:__end__', 'X:notify')],
    );

    expect(lines(sceneOf(topology))).toEqual(['X:plan -> X:notify']);
  });

  it('drops the lines that only join a box to its own markers', () => {
    const topology = agent(['plan'], [link('X:__start__', 'X:plan'), link('X:plan', 'X:__end__')]);

    expect(lines(sceneOf(topology))).toEqual([]);
  });

  it('does not get lost when a box loops from its end back to its start', () => {
    const topology = agent(
      ['plan'],
      [link('X:__start__', 'X:plan'), link('X:plan', 'X:__end__'), link('X:__end__', 'X:__start__')],
    );

    expect(lines(sceneOf(topology))).toEqual([]);
  });
});

describe('buildScene for other shapes of workflow', () => {
  it('gives an agent with a single step a box around it', () => {
    const scene = sceneOf({ nodes: [step('A:only')], edges: [] });

    expect(drawnIds(scene)).toEqual(['A', 'A:only']);
    expect(nodeOf(scene, 'A').kind).toBe('group');
    expect(nodeOf(scene, 'A').members).toEqual(['A:only']);
  });

  it('keeps a workflow without any agent as it is', () => {
    const scene = sceneOf({ nodes: [step('__start__'), step('__end__')], edges: [link('__start__', '__end__')] });

    expect(drawnIds(scene)).toEqual(['__start__', '__end__']);
    expect(lines(scene)).toEqual(['__start__ -> __end__']);
  });

  it('draws nothing for an empty workflow', () => {
    expect(drawnIds(sceneOf({ nodes: [], edges: [] }))).toEqual([]);
    expect(sceneOf({ nodes: [], edges: [] }).edges).toEqual([]);
  });

  it('keeps a line that passes an agent by, standing in for it with its first and last step', () => {
    const topology = agent(
      ['plan', 'work'],
      [
        link('X:__start__', 'X:plan'),
        link('X:plan', 'X:work'),
        link('X:work', 'X:__end__'),
        link('Outside', 'X:__start__'),
        link('X:__end__', 'Outside'),
      ],
    );
    topology.nodes.push(step('Outside'));

    expect(lines(sceneOf(topology))).toEqual(['X <-> Outside', 'X:plan -> X:work']);
  });

  it('keeps two lines apart when each way has a condition of its own', () => {
    const scene = sceneOf({
      nodes: [step('A:one'), step('A:two')],
      edges: [link('A:one', 'A:two', 'again'), link('A:two', 'A:one', 'done')],
    });

    expect(lines(scene)).toEqual(['A:one -> A:two [again]', 'A:two -> A:one [done]']);
  });

  it('keeps a retry apart from the way it goes on, since only the retry is conditional', () => {
    const scene = sceneOf({
      nodes: [step('A:work'), step('A:check')],
      edges: [link('A:work', 'A:check'), link('A:check', 'A:work', 'False')],
    });

    expect(lines(scene)).toEqual(['A:work -> A:check', 'A:check -> A:work [False]']);
  });
});

describe('resolveEndpoint', () => {
  it('keeps a node as it is when the other end lies in the same box', () => {
    expect(resolveEndpoint('DataAnalyst:planner', 'DataAnalyst:executor')).toBe('DataAnalyst:planner');
    expect(resolveEndpoint('DataAnalyst:executor:agent', 'DataAnalyst:executor:tools')).toBe('DataAnalyst:executor:agent');
  });

  it('stands a box in for its step when the other end lies outside the box', () => {
    expect(resolveEndpoint('DataAnalyst:planner', 'Supervisor')).toBe('DataAnalyst');
    expect(resolveEndpoint('DataAnalyst:executor:tools', 'Supervisor')).toBe('DataAnalyst');
  });

  it('stands a nested box in for its step when the other end lies one level up', () => {
    expect(resolveEndpoint('DataAnalyst:executor:agent', 'DataAnalyst:reviewer')).toBe('DataAnalyst:executor');
  });

  it('meets two steps of different agents at the top level', () => {
    expect(resolveEndpoint('QAAgent:agent', 'DataAnalyst:planner')).toBe('QAAgent');
  });
});

describe('walkedEdges', () => {
  const scene = sceneOf(WORKFLOW);

  it('lights the lines the run travelled, whichever step it was reported from', () => {
    const walked = walkedEdges(scene, {
      'Supervisor>DataAnalyst': 1,
      'DataAnalyst:planner>DataAnalyst:executor:agent': 1,
      'DataAnalyst:executor:agent>DataAnalyst:executor:tools': 2,
      'DataAnalyst:__end__>Supervisor': 1,
    });

    expect(walked).toEqual(
      new Set([
        lineOf(scene, 'Supervisor', 'DataAnalyst').id,
        lineOf(scene, 'DataAnalyst:planner', 'DataAnalyst:executor').id,
        lineOf(scene, 'DataAnalyst:executor:agent', 'DataAnalyst:executor:tools').id,
      ]),
    );
  });

  it('leaves the retry line dark while the run never retried', () => {
    const walked = walkedEdges(scene, {
      'Supervisor>DataAnalyst': 1,
      'DataAnalyst:planner>DataAnalyst:executor:agent': 1,
      'DataAnalyst:executor:agent>DataAnalyst:executor:tools': 1,
      'DataAnalyst>DataAnalyst:planner': 1,
    });

    expect(walked.has(lineOf(scene, 'DataAnalyst:reviewer', 'DataAnalyst:executor').id)).toBe(false);
  });

  it('lights the retry line once the run went round again', () => {
    const walked = walkedEdges(scene, { 'DataAnalyst:reviewer>DataAnalyst:executor:__start__': 1 });

    expect(walked.has(lineOf(scene, 'DataAnalyst:reviewer', 'DataAnalyst:executor').id)).toBe(true);
    expect(walked.has(lineOf(scene, 'DataAnalyst:executor', 'DataAnalyst:reviewer').id)).toBe(false);
  });

  it('ignores hops that follow no line of the graph', () => {
    expect(walkedEdges(scene, { 'User>DataAnalyst': 1, 'DataAnalyst>DataAnalyst:planner': 1 })).toEqual(new Set());
  });

  it('lights nothing before the run took a line', () => {
    expect(walkedEdges(scene, {})).toEqual(new Set());
  });
});

describe('edgeTaken', () => {
  const scene = sceneOf(WORKFLOW);

  it('finds the line of the last hop, whichever way it was travelled', () => {
    expect(edgeTaken(scene, 'Supervisor>DataAnalyst')).toBe(lineOf(scene, 'Supervisor', 'DataAnalyst'));
    expect(edgeTaken(scene, 'DataAnalyst:__end__>Supervisor')).toBe(lineOf(scene, 'Supervisor', 'DataAnalyst'));
  });

  it('finds the line of a hop that was reported from inside a step', () => {
    expect(edgeTaken(scene, 'DataAnalyst:reviewer>DataAnalyst:executor:agent')).toBe(
      lineOf(scene, 'DataAnalyst:reviewer', 'DataAnalyst:executor'),
    );
  });

  it('has no line for a hop that follows none, or before the run took one', () => {
    expect(edgeTaken(scene, 'DataAnalyst>DataAnalyst:planner')).toBeNull();
    expect(edgeTaken(scene, null)).toBeNull();
  });
});

describe('hopStart', () => {
  it('names the card a hop set out from, as far as the picture is concerned', () => {
    expect(hopStart('Supervisor>DataAnalyst:planner')).toBe('Supervisor');
    expect(hopStart('DataAnalyst:planner>DataAnalyst:executor:agent')).toBe('DataAnalyst:planner');
    expect(hopStart('DataAnalyst:executor:tools>DataAnalyst:__end__')).toBe('DataAnalyst:executor');
  });

  it('names the box a hop left on its way back up', () => {
    expect(hopStart('DataAnalyst:__end__>Supervisor')).toBe('DataAnalyst');
  });
});
