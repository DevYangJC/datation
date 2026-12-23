/**
 * The real workflow, as the backend exported and streamed it, for tests.
 *
 * WORKFLOW is the answer of GET /graph/structure. DATA_ANALYSIS_STREAM is the
 * sequence of node events of one data analysis request, reduced to the fields
 * that say where the execution is. Neither is invented: when the backend
 * changes, record a new one rather than editing these by hand.
 */

import type { Topology, TopologyEdge, TopologyNode } from '../topology';
import type { NodeEvent } from '../tracking';

const step = (id: string): TopologyNode => ({ id, name: id.split(':').pop() ?? id });

const link = (source: string, target: string, conditional = false, label: string | null = null): TopologyEdge => ({
  source,
  target,
  conditional,
  label,
});

/** An agent that reasons and calls tools, as LangGraph compiles it. */
const toolAgent = (name: string): Topology => ({
  nodes: [`${name}:__start__`, `${name}:agent`, `${name}:tools`, `${name}:__end__`].map(step),
  edges: [
    link(`${name}:__start__`, `${name}:agent`),
    link(`${name}:agent`, `${name}:__end__`),
    link(`${name}:agent`, `${name}:tools`),
    link(`${name}:tools`, `${name}:agent`),
  ],
});

const requirementsAnalyst = toolAgent('RequirementsAnalyst');
const qaAgent = toolAgent('QAAgent');
const skillExecutor = toolAgent('SkillExecutor');

export const WORKFLOW: Topology = {
  nodes: [
    step('__start__'),
    step('Supervisor'),
    step('__end__'),
    ...requirementsAnalyst.nodes,
    step('DataAnalyst:planner'),
    step('DataAnalyst:reviewer'),
    step('DataAnalyst:__end__'),
    step('DataAnalyst:executor:__start__'),
    step('DataAnalyst:executor:agent'),
    step('DataAnalyst:executor:tools'),
    step('DataAnalyst:executor:__end__'),
    step('ReportGenerator:collect_files'),
    step('ReportGenerator:generate_outline'),
    step('ReportGenerator:generate_chapter'),
    step('ReportGenerator:merge_report'),
    step('ReportGenerator:convert_html'),
    ...qaAgent.nodes,
    ...skillExecutor.nodes,
  ],
  edges: [
    link('DataAnalyst:__end__', 'Supervisor'),
    link('QAAgent:__end__', 'Supervisor'),
    link('ReportGenerator:convert_html', 'Supervisor'),
    link('RequirementsAnalyst:__end__', 'Supervisor'),
    link('SkillExecutor:__end__', 'Supervisor'),
    link('Supervisor', 'DataAnalyst:planner'),
    link('Supervisor', 'QAAgent:__start__'),
    link('Supervisor', 'ReportGenerator:collect_files'),
    link('Supervisor', 'RequirementsAnalyst:__start__'),
    link('Supervisor', 'SkillExecutor:__start__'),
    link('Supervisor', '__end__', true, 'FINISH'),
    link('__start__', 'Supervisor'),
    link('RequirementsAnalyst:__start__', 'RequirementsAnalyst:agent'),
    link('RequirementsAnalyst:agent', 'RequirementsAnalyst:__end__'),
    link('RequirementsAnalyst:agent', 'RequirementsAnalyst:tools'),
    link('RequirementsAnalyst:tools', 'RequirementsAnalyst:agent'),
    link('DataAnalyst:executor:__end__', 'DataAnalyst:reviewer'),
    link('DataAnalyst:planner', 'DataAnalyst:executor:__start__'),
    link('DataAnalyst:reviewer', 'DataAnalyst:__end__', true, 'True'),
    link('DataAnalyst:reviewer', 'DataAnalyst:executor:__start__', true, 'False'),
    link('DataAnalyst:executor:__start__', 'DataAnalyst:executor:agent'),
    link('DataAnalyst:executor:agent', 'DataAnalyst:executor:__end__'),
    link('DataAnalyst:executor:agent', 'DataAnalyst:executor:tools'),
    link('DataAnalyst:executor:tools', 'DataAnalyst:executor:agent'),
    link('ReportGenerator:collect_files', 'ReportGenerator:generate_outline'),
    link('ReportGenerator:generate_chapter', 'ReportGenerator:generate_chapter'),
    link('ReportGenerator:generate_chapter', 'ReportGenerator:merge_report'),
    link('ReportGenerator:generate_outline', 'ReportGenerator:generate_chapter'),
    link('ReportGenerator:generate_outline', 'ReportGenerator:merge_report'),
    link('ReportGenerator:merge_report', 'ReportGenerator:convert_html'),
    ...qaAgent.edges,
    ...skillExecutor.edges,
  ],
};

export const node = (name: string, status: string, silent = false): NodeEvent => ({ type: 'node', node: name, status, silent });

export const log = (name: string, level: string): NodeEvent => ({ type: 'log', node: name, level });

/** One model call: it starts and ends. */
const call = (name: string): NodeEvent[] => [log(name, 'llm_start'), log(name, 'llm_end')];

/** `count` tool calls that run side by side. */
const toolCalls = (count: number): NodeEvent[] => [
  ...Array.from({ length: count }, () => log('agent', 'tool_start')),
  ...Array.from({ length: count }, () => log('agent', 'tool_end')),
];

/** One plan-execute-review round of the data analyst. Each number is how many tools one model call used. */
const round = (...used: number[]): NodeEvent[] => [
  ...used.flatMap(count => [...call('agent'), ...toolCalls(count)]),
  node('executor', 'completed'),
  log('reviewer', 'llm_start'),
  log('reviewer', 'llm_end'),
  node('reviewer', 'completed'),
];

/** The supervisor routing one request: announced three times, thinking once, done. */
const supervisor = (): NodeEvent[] => [
  node('Supervisor', 'running', true),
  node('Supervisor', 'running'),
  node('Supervisor', 'running', true),
  node('Supervisor:agent', 'running', true),
  log('Supervisor', 'llm_start'),
  log('Supervisor', 'llm_end'),
  node('Supervisor', 'running', true),
  node('Supervisor', 'completed'),
];

/** "Analyze this CSV": routed to the data analyst, which loops five times before the supervisor wraps up. */
export const DATA_ANALYSIS_STREAM: NodeEvent[] = [
  node('User', 'completed'),
  ...supervisor(),
  node('DataAnalyst', 'running', true),
  node('DataAnalyst', 'running'),
  node('DataAnalyst', 'running', true),
  log('planner', 'llm_start'),
  log('planner', 'llm_end'),
  node('planner', 'completed'),
  ...round(2, 1, 0),
  ...round(2, 1, 2, 1, 0),
  ...round(2, 2, 1, 1, 0),
  ...round(1, 0),
  ...round(0),
  node('DataAnalyst', 'completed'),
  ...supervisor(),
];
