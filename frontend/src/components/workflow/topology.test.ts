import { describe, it, expect } from 'vitest';
import { resolveEventNode, isAgentStart, type Topology } from './topology';

// Mirrors the shape LangGraph exports: nested steps are addressed as
// "Parent:child" and agents re-enter the Supervisor when they finish.
const TOPOLOGY: Topology = {
  nodes: [
    { id: '__start__', name: '__start__' },
    { id: 'Supervisor', name: 'Supervisor' },
    { id: '__end__', name: '__end__' },
    { id: 'RequirementsAnalyst:__start__', name: '__start__' },
    { id: 'RequirementsAnalyst:agent', name: 'agent' },
    { id: 'RequirementsAnalyst:tools', name: 'tools' },
    { id: 'RequirementsAnalyst:__end__', name: '__end__' },
    { id: 'DataAnalyst:planner', name: 'planner' },
    { id: 'DataAnalyst:reviewer', name: 'reviewer' },
    { id: 'DataAnalyst:__end__', name: '__end__' },
    { id: 'DataAnalyst:executor:__start__', name: '__start__' },
    { id: 'DataAnalyst:executor:agent', name: 'agent' },
    { id: 'DataAnalyst:executor:tools', name: 'tools' },
    { id: 'DataAnalyst:executor:__end__', name: '__end__' },
  ],
  edges: [
    { source: '__start__', target: 'Supervisor' },
    { source: 'Supervisor', target: 'RequirementsAnalyst:__start__' },
    { source: 'Supervisor', target: 'DataAnalyst:planner' },
    { source: 'Supervisor', target: '__end__', conditional: true, label: 'FINISH' },
    { source: 'RequirementsAnalyst:__end__', target: 'Supervisor' },
    { source: 'DataAnalyst:__end__', target: 'Supervisor' },
    { source: 'RequirementsAnalyst:__start__', target: 'RequirementsAnalyst:agent' },
    { source: 'RequirementsAnalyst:agent', target: 'RequirementsAnalyst:__end__' },
    { source: 'RequirementsAnalyst:agent', target: 'RequirementsAnalyst:tools' },
    { source: 'RequirementsAnalyst:tools', target: 'RequirementsAnalyst:agent' },
    { source: 'DataAnalyst:planner', target: 'DataAnalyst:executor:__start__' },
    { source: 'DataAnalyst:executor:__end__', target: 'DataAnalyst:reviewer' },
    { source: 'DataAnalyst:reviewer', target: 'DataAnalyst:__end__', conditional: true },
    { source: 'DataAnalyst:reviewer', target: 'DataAnalyst:executor:__start__' },
    { source: 'DataAnalyst:executor:__start__', target: 'DataAnalyst:executor:agent' },
    { source: 'DataAnalyst:executor:agent', target: 'DataAnalyst:executor:__end__' },
    { source: 'DataAnalyst:executor:agent', target: 'DataAnalyst:executor:tools' },
    { source: 'DataAnalyst:executor:tools', target: 'DataAnalyst:executor:agent' },
  ],
};


// The backend reports the inner steps of an agent as bare names ("planner",
// "agent", ...), so they have to be placed under the agent entered last.
describe('resolveEventNode', () => {
  it('keeps a path the backend already qualified', () => {
    expect(resolveEventNode('DataAnalyst:executor:tools', null, TOPOLOGY)).toBe('DataAnalyst:executor:tools');
  });

  it('keeps a top-level node name', () => {
    expect(resolveEventNode('Supervisor', 'DataAnalyst', TOPOLOGY)).toBe('Supervisor');
  });

  it('drops events that are not graph nodes', () => {
    expect(resolveEventNode('User', 'DataAnalyst', TOPOLOGY)).toBeNull();
    expect(resolveEventNode('__error__', 'DataAnalyst', TOPOLOGY)).toBeNull();
    expect(resolveEventNode('', 'DataAnalyst', TOPOLOGY)).toBeNull();
  });

  it('qualifies a bare step name under the agent entered last', () => {
    expect(resolveEventNode('planner', 'DataAnalyst', TOPOLOGY)).toBe('DataAnalyst:planner');
  });

  it('finds a bare step nested deeper, such as the reasoning agent inside the executor', () => {
    expect(resolveEventNode('agent', 'DataAnalyst', TOPOLOGY)).toBe('DataAnalyst:executor:agent');
  });

  it('prefers the shallowest step when more than one has the name', () => {
    expect(resolveEventNode('agent', 'RequirementsAnalyst', TOPOLOGY)).toBe('RequirementsAnalyst:agent');
  });

  it('prefers the shallowest step even when a deeper one of the same name is listed first', () => {
    const topology: Topology = {
      nodes: [
        { id: 'Agent:inner:tools', name: 'tools' },
        { id: 'Agent:tools', name: 'tools' },
      ],
      edges: [],
    };

    expect(resolveEventNode('tools', 'Agent', topology)).toBe('Agent:tools');
  });

  it('takes the first listed of two steps equally deep with the same name', () => {
    const topology: Topology = {
      nodes: [
        { id: 'Agent:right:tools', name: 'tools' },
        { id: 'Agent:left:tools', name: 'tools' },
      ],
      edges: [],
    };

    expect(resolveEventNode('tools', 'Agent', topology)).toBe('Agent:right:tools');
  });

  it('falls back to a direct child when the topology has no such step', () => {
    expect(resolveEventNode('generate_chapter', 'ReportGenerator', TOPOLOGY)).toBe('ReportGenerator:generate_chapter');
  });

  it('cannot place a bare step before any agent was entered', () => {
    expect(resolveEventNode('planner', null, TOPOLOGY)).toBeNull();
  });

  it('qualifies a bare step even without a topology', () => {
    expect(resolveEventNode('planner', 'DataAnalyst', null)).toBe('DataAnalyst:planner');
  });

  describe('tool calls', () => {
    it('are attributed to the step that runs tools, not the reasoning step', () => {
      expect(resolveEventNode('agent', 'DataAnalyst', TOPOLOGY, true)).toBe('DataAnalyst:executor:tools');
    });

    it('stay on their step when there is no tools step next to it', () => {
      expect(resolveEventNode('Supervisor:agent', 'Supervisor', TOPOLOGY, true)).toBe('Supervisor:agent');
      expect(resolveEventNode('agent', 'DataAnalyst', null, true)).toBe('DataAnalyst:agent');
    });
  });
});

describe('isAgentStart', () => {
  it('is true for a top-level agent', () => {
    expect(isAgentStart('DataAnalyst', TOPOLOGY)).toBe(true);
  });

  it('is false for terminals, inner steps and events outside the graph', () => {
    expect(isAgentStart('__start__', TOPOLOGY)).toBe(false);
    expect(isAgentStart('__end__', TOPOLOGY)).toBe(false);
    expect(isAgentStart('planner', TOPOLOGY)).toBe(false);
    expect(isAgentStart('DataAnalyst:planner', TOPOLOGY)).toBe(false);
    expect(isAgentStart('User', TOPOLOGY)).toBe(false);
  });

  it('is false before the topology is loaded', () => {
    expect(isAgentStart('DataAnalyst', null)).toBe(false);
  });
});
