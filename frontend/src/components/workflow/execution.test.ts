import { describe, it, expect } from 'vitest';
import { executionReducer, initialExecution, isTravelling, nodeState, type ExecutionAction } from './execution';

const run = (actions: ExecutionAction[]) => actions.reduce(executionReducer, initialExecution);
const enter = (node: string): ExecutionAction => ({ type: 'enter', node });
const exit = (node: string): ExecutionAction => ({ type: 'exit', node });

describe('executionReducer entering nodes', () => {
  it('records every node on the way down to the entered step', () => {
    const state = run([enter('DataAnalyst:executor:tools')]);

    expect(state.visits).toEqual({
      DataAnalyst: 1,
      'DataAnalyst:executor': 1,
      'DataAnalyst:executor:tools': 1,
    });
    expect(state.cursor).toBe('DataAnalyst:executor:tools');
  });

  it('does not count repeated signals for the same node as new visits', () => {
    const state = run([enter('DataAnalyst:planner'), enter('DataAnalyst:planner'), enter('DataAnalyst:planner')]);

    expect(state.visits).toEqual({ DataAnalyst: 1, 'DataAnalyst:planner': 1 });
  });

  it('does not recount the agent when moving between its steps', () => {
    const state = run([enter('DataAnalyst:reviewer'), enter('DataAnalyst:executor')]);

    expect(state.visits).toEqual({
      DataAnalyst: 1,
      'DataAnalyst:reviewer': 1,
      'DataAnalyst:executor': 1,
    });
  });

  it('counts each round of a plan-execute-review loop', () => {
    const state = run([
      enter('DataAnalyst:reviewer'),
      enter('DataAnalyst:executor:agent'),
      enter('DataAnalyst:reviewer'),
      enter('DataAnalyst:executor:agent'),
    ]);

    expect(state.visits['DataAnalyst:reviewer']).toBe(2);
    expect(state.visits['DataAnalyst:executor:agent']).toBe(2);
    expect(state.visits.DataAnalyst).toBe(1);
  });

  it('counts a new visit when the supervisor hands work to the same agent again', () => {
    const state = run([
      enter('Supervisor'),
      enter('DataAnalyst'),
      enter('DataAnalyst:planner'),
      enter('Supervisor'),
      enter('DataAnalyst'),
    ]);

    expect(state.visits.DataAnalyst).toBe(2);
    expect(state.visits.Supervisor).toBe(2);
  });

  it('remembers where the cursor came from, to highlight the edge just taken', () => {
    const state = run([enter('Supervisor'), enter('DataAnalyst')]);

    expect(state.previous).toBe('Supervisor');
    expect(state.cursor).toBe('DataAnalyst');
  });

  it('keeps the finished step as the origin while the cursor moves on inside the agent', () => {
    const state = run([
      enter('DataAnalyst'),
      enter('DataAnalyst:planner'),
      exit('DataAnalyst:planner'),
      enter('DataAnalyst:executor:agent'),
    ]);

    expect(state.previous).toBe('DataAnalyst:planner');
  });

  it('keeps the origin when the cursor only moves deeper along the same branch', () => {
    const state = run([
      enter('Supervisor'),
      exit('Supervisor'),
      enter('DataAnalyst'),
      enter('DataAnalyst:planner'),
    ]);

    expect(state.previous).toBe('Supervisor');
  });
});

describe('executionReducer leaving nodes', () => {
  it('moves the cursor up to the parent when a step finishes', () => {
    const state = run([enter('DataAnalyst'), enter('DataAnalyst:planner'), exit('DataAnalyst:planner')]);

    expect(state.cursor).toBe('DataAnalyst');
  });

  it('clears the cursor when a top-level node finishes', () => {
    const state = run([enter('Supervisor'), exit('Supervisor')]);

    expect(state.cursor).toBeNull();
  });

  it('leaves the whole agent when the agent itself finishes', () => {
    const state = run([
      enter('DataAnalyst'),
      enter('DataAnalyst:executor:tools'),
      exit('DataAnalyst'),
    ]);

    expect(state.cursor).toBeNull();
  });

  it('ignores a finish event from a step that is not running', () => {
    const state = run([enter('DataAnalyst:planner'), exit('DataAnalyst:reviewer')]);

    expect(state.cursor).toBe('DataAnalyst:planner');
  });

  it('takes the node that finished as the origin of whatever runs next', () => {
    const state = run([enter('DataAnalyst'), enter('DataAnalyst:reviewer'), exit('DataAnalyst')]);
    const next = executionReducer(state, enter('Supervisor'));

    expect(state.cursor).toBeNull();
    expect(next.previous).toBe('DataAnalyst');
  });
});

describe('executionReducer run lifecycle', () => {
  it('marks the end of the workflow as reached when the run completes', () => {
    const state = run([enter('Supervisor'), exit('Supervisor'), { type: 'finish' }]);

    expect(state.cursor).toBeNull();
    expect(state.previous).toBeNull();
    expect(state.visits).toEqual({ Supervisor: 1, __end__: 1 });
  });

  it('does not mark the end as reached when the run failed before it', () => {
    const state = run([enter('DataAnalyst:planner'), { type: 'fail' }, { type: 'finish' }]);

    expect(state.visits.__end__).toBeUndefined();
    expect(state.failedAt).toBe('DataAnalyst:planner');
  });
  it('remembers where the run failed', () => {
    const state = run([enter('DataAnalyst:planner'), { type: 'fail' }]);

    expect(state.failedAt).toBe('DataAnalyst:planner');
  });

  it('forgets an earlier failure once execution continues', () => {
    const state = run([enter('DataAnalyst:planner'), { type: 'fail' }, enter('DataAnalyst:reviewer')]);

    expect(state.failedAt).toBeNull();
  });

  it('stops showing anything as running once the stream ends, but keeps the visits', () => {
    const state = run([enter('DataAnalyst:planner'), { type: 'settle' }]);

    expect(state.cursor).toBeNull();
    expect(state.previous).toBeNull();
    expect(state.visits).toEqual({ DataAnalyst: 1, 'DataAnalyst:planner': 1 });
  });

  it('starts over on reset', () => {
    const state = run([enter('DataAnalyst:planner'), { type: 'fail' }, { type: 'reset' }]);

    expect(state).toEqual(initialExecution);
  });
});

describe('executionReducer remembering the way', () => {
  it('remembers each connection the execution takes', () => {
    const state = run([enter('Supervisor'), enter('DataAnalyst'), enter('DataAnalyst:planner')]);

    expect(state.hops).toEqual({ 'Supervisor>DataAnalyst': 1 });
  });

  it('counts a loop every time it goes round', () => {
    const state = run([
      enter('DataAnalyst:reviewer'),
      enter('DataAnalyst:executor'),
      enter('DataAnalyst:reviewer'),
      enter('DataAnalyst:executor'),
    ]);

    expect(state.hops['DataAnalyst:reviewer>DataAnalyst:executor']).toBe(2);
    expect(state.hops['DataAnalyst:executor>DataAnalyst:reviewer']).toBe(1);
  });

  it('takes the step that just finished as the start of the way to the next one', () => {
    const state = run([enter('DataAnalyst:planner'), exit('DataAnalyst:planner'), enter('DataAnalyst:reviewer')]);

    expect(Object.keys(state.hops)).toEqual(['DataAnalyst:planner>DataAnalyst:reviewer']);
  });

  it('remembers the way back to the supervisor once an agent is done', () => {
    const state = run([enter('Supervisor'), enter('DataAnalyst'), exit('DataAnalyst'), enter('Supervisor')]);

    expect(state.hops['DataAnalyst>Supervisor']).toBe(1);
  });

  it('remembers the way to the end of the workflow when the run completes', () => {
    const state = run([enter('Supervisor'), exit('Supervisor'), { type: 'finish' }]);

    expect(state.hops['Supervisor>__end__']).toBe(1);
  });

  it('remembers the way to the end when no signal says the supervisor finished', () => {
    const state = run([enter('Supervisor'), { type: 'finish' }]);

    expect(state.hops).toEqual({ 'Supervisor>__end__': 1 });
  });

  it('remembers no way while the execution only runs in place', () => {
    const state = run([enter('DataAnalyst'), enter('DataAnalyst'), enter('DataAnalyst:planner')]);

    expect(state.hops).toEqual({});
  });

  it('keeps pointing at the connection taken last', () => {
    const running = run([enter('Supervisor'), enter('DataAnalyst'), enter('DataAnalyst:planner')]);
    const back = run([enter('Supervisor'), enter('DataAnalyst'), exit('DataAnalyst'), enter('Supervisor')]);
    const ended = run([enter('Supervisor'), enter('DataAnalyst'), { type: 'finish' }, { type: 'settle' }]);

    expect(running.lastHop).toBe('Supervisor>DataAnalyst');
    expect(back.lastHop).toBe('DataAnalyst>Supervisor');
    expect(ended.lastHop).toBe('DataAnalyst>__end__');
  });

  it('has no connection taken while the execution has not left its first node', () => {
    const state = run([enter('DataAnalyst:planner'), exit('DataAnalyst:planner'), { type: 'reset' }]);

    expect(run([enter('DataAnalyst:planner'), exit('DataAnalyst:planner')]).lastHop).toBeNull();
    expect(state.lastHop).toBeNull();
  });

  it('forgets the way when the run starts over', () => {
    const state = run([enter('Supervisor'), enter('DataAnalyst'), { type: 'finish' }, { type: 'reset' }]);

    expect(state).toEqual(initialExecution);
  });
});

describe('isTravelling', () => {
    // The supervisor handed the work to the data analyst, which then got down to planning.
    const handedOver = [enter('Supervisor'), exit('Supervisor'), enter('DataAnalyst')];
    const planning = [...handedOver, enter('DataAnalyst:planner')];

    it('is true on the node a connection has just led to', () => {
        expect(isTravelling(run(handedOver))).toBe(true);
    });

    it('stays false while the execution has taken no connection yet', () => {
        expect(isTravelling(initialExecution)).toBe(false);
        expect(isTravelling(run([enter('Supervisor')]))).toBe(false);
    });

    it('turns false once the execution goes to work inside that node', () => {
        expect(isTravelling(run(planning))).toBe(false);
    });

    it('stays false when a step inside hands back to its box', () => {
        expect(isTravelling(run([...planning, exit('DataAnalyst:planner')]))).toBe(false);
    });

    it('is true again on the next connection taken, down to the step it leads to', () => {
        const state = run([...planning, exit('DataAnalyst:planner'), enter('DataAnalyst:executor:agent')]);

        expect(state.hops['DataAnalyst:planner>DataAnalyst:executor:agent']).toBe(1);
        expect(isTravelling(state)).toBe(true);
    });

    it('stays true while signals repeat for the node the connection led to', () => {
        expect(isTravelling(run([...handedOver, enter('DataAnalyst')]))).toBe(true);
    });
});

describe('nodeState', () => {
  it('is idle for a node that was never entered', () => {
    expect(nodeState(initialExecution, 'DataAnalyst')).toBe('idle');
  });

  it('is running for the current node and every node containing it', () => {
    const state = run([enter('Supervisor'), enter('DataAnalyst:executor:tools')]);

    expect(nodeState(state, 'DataAnalyst:executor:tools')).toBe('running');
    expect(nodeState(state, 'DataAnalyst:executor')).toBe('running');
    expect(nodeState(state, 'DataAnalyst')).toBe('running');
  });

  it('is done for nodes already left behind', () => {
    const state = run([enter('Supervisor'), enter('DataAnalyst:executor:tools')]);

    expect(nodeState(state, 'Supervisor')).toBe('done');
    expect(nodeState(state, 'QAAgent')).toBe('idle');
  });

  it('is error for the failed node, its parents, even after the stream ends', () => {
    const state = run([enter('DataAnalyst:executor:tools'), { type: 'fail' }, { type: 'settle' }]);

    expect(nodeState(state, 'DataAnalyst:executor:tools')).toBe('error');
    expect(nodeState(state, 'DataAnalyst')).toBe('error');
    expect(nodeState(state, 'Supervisor')).toBe('idle');
  });
});
