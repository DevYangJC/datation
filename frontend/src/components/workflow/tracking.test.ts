import { describe, it, expect } from 'vitest';
import { initialRun, runReducer, type NodeEvent, type RunAction, type RunState } from './tracking';
import { nodeState } from './execution';
import { describePath } from './presentation';
import { DATA_ANALYSIS_STREAM, WORKFLOW, log, node } from './__fixtures__/recorded';

const event = (streamEvent: NodeEvent): RunAction => ({ type: 'event', event: streamEvent, topology: WORKFLOW });
const replay = (events: NodeEvent[]): RunState => events.reduce((run, streamEvent) => runReducer(run, event(streamEvent)), initialRun);

const entersDataAnalyst = (): NodeEvent[] => [node('DataAnalyst', 'running', true), node('DataAnalyst', 'running')];

describe('runReducer reading stream events', () => {
  it('puts a step the backend names on its own under the agent entered last', () => {
    const run = replay([...entersDataAnalyst(), log('planner', 'llm_start')]);

    expect(run.execution.cursor).toBe('DataAnalyst:planner');
  });

  it('finds the reasoning step of a nested agent', () => {
    const run = replay([...entersDataAnalyst(), log('agent', 'llm_start')]);

    expect(run.execution.cursor).toBe('DataAnalyst:executor:agent');
  });

  it('shows a tool call in the tools step', () => {
    const run = replay([...entersDataAnalyst(), log('agent', 'llm_start'), log('agent', 'llm_end'), log('agent', 'tool_start')]);

    expect(run.execution.cursor).toBe('DataAnalyst:executor:tools');
  });

  it('returns to the agent between a finished step and the next one', () => {
    const run = replay([...entersDataAnalyst(), log('planner', 'llm_start'), node('planner', 'completed')]);

    expect(run.execution.cursor).toBe('DataAnalyst');
  });

  it('names bare steps after the agent running now, not an earlier one', () => {
    const run = replay([
      ...entersDataAnalyst(),
      node('DataAnalyst', 'completed'),
      node('QAAgent', 'running', true),
      node('QAAgent', 'running'),
      log('agent', 'tool_start'),
    ]);

    expect(run.execution.cursor).toBe('QAAgent:tools');
  });

  it('ignores streaming tokens, which only repeat the step already running', () => {
    const before = replay([...entersDataAnalyst(), log('planner', 'llm_start')]);

    expect(runReducer(before, event(log('planner', 'llm_stream')))).toBe(before);
  });

  it('ignores the user turn, which is not part of the workflow', () => {
    expect(runReducer(initialRun, event(node('User', 'completed')))).toBe(initialRun);
  });

  it('marks the run as failed where the backend reports the error', () => {
    const run = replay([...entersDataAnalyst(), log('planner', 'llm_start'), node('__error__', 'error')]);

    expect(run.execution.failedAt).toBe('DataAnalyst:planner');
  });

  it('starts over on reset, forgetting which agent was running', () => {
    const run = replay([...entersDataAnalyst(), log('planner', 'llm_start')]);

    expect(runReducer(run, { type: 'reset' })).toBe(initialRun);
  });

  it('hands the other actions to the execution', () => {
    const run = replay([node('Supervisor', 'running', true)]);

    expect(runReducer(run, { type: 'finish' }).execution.visits.__end__).toBe(1);
    expect(runReducer(run, { type: 'fail' }).execution.failedAt).toBe('Supervisor');
  });
});

describe('a recorded data analysis', () => {
  const replayed = () => {
    let run = initialRun;
    const positions: string[] = [];
    for (const streamEvent of DATA_ANALYSIS_STREAM) {
      run = runReducer(run, event(streamEvent));
      const position = run.execution.cursor ? describePath(run.execution.cursor.split(':')) : '';
      if (position && positions[positions.length - 1] !== position) positions.push(position);
    }
    return { run, positions };
  };

  it('names every position the run passes through, in order', () => {
    const { positions } = replayed();

    expect([...new Set(positions)]).toEqual([
      '任务编排器',
      '任务编排器 › 推理',
      '数据专家',
      '数据专家 › 任务规划',
      '数据专家 › 代码执行 › 推理',
      '数据专家 › 代码执行 › 工具调用',
      '数据专家 › 执行审查',
    ]);
  });

  it('counts one executor round for each time the backend reports it finishing', () => {
    const { run } = replayed();
    const rounds = DATA_ANALYSIS_STREAM.filter(e => e.node === 'executor' && e.status === 'completed').length;

    expect(rounds).toBe(5);
    expect(run.execution.visits['DataAnalyst:executor']).toBe(rounds);
    expect(run.execution.visits['DataAnalyst:reviewer']).toBe(rounds);
    expect(run.execution.visits.DataAnalyst).toBe(1);
    expect(run.execution.visits.Supervisor).toBe(2);
  });

  it('has nothing left running once the run is over, with every step done', () => {
    let run = replayed().run;
    run = runReducer(runReducer(run, { type: 'finish' }), { type: 'settle' });

    expect(run.execution.cursor).toBeNull();
    expect(nodeState(run.execution, '__end__')).toBe('done');
    expect(nodeState(run.execution, 'DataAnalyst:executor:tools')).toBe('done');
    expect(nodeState(run.execution, 'ReportGenerator')).toBe('idle');
  });
});
