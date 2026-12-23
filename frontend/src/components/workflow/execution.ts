/**
 * Tracks where the workflow execution is, as a single cursor.
 *
 * The backend runs one node at a time and reports each node it enters and
 * leaves. A node path such as "DataAnalyst:executor:tools" therefore says
 * that the tools step is running, inside the executor, inside DataAnalyst —
 * every node on that path counts as running.
 */

export type NodeState = 'idle' | 'running' | 'done' | 'error';

export interface ExecutionState {
  /** Full path of the node running right now; null when nothing runs. */
  cursor: string | null;
  /**
   * Node the cursor set out from, to highlight the connection just taken.
   * It survives the cursor moving up or down the same branch: between two
   * steps the cursor always passes through their parent.
   */
  previous: string | null;
  /** How many times each node path was entered during the current run. */
  visits: Record<string, number>;
  /**
   * How many times the run travelled each connection, keyed "from>to" with
   * the ids the events carried. Only connections actually taken appear, so
   * a retry or skip that never happened leaves no trace here.
   */
  hops: Record<string, number>;
  /** The connection taken last, in the same form as a key of `hops`. */
  lastHop: string | null;
  /** Node that was running when the run failed; null otherwise. */
  failedAt: string | null;
}

export type ExecutionAction =
  | { type: 'enter'; node: string }
  | { type: 'exit'; node: string }
  | { type: 'fail' }
  /** The workflow ran through to its end. */
  | { type: 'finish' }
  | { type: 'settle' }
  | { type: 'reset' };

export const initialExecution: ExecutionState = {
  cursor: null,
  previous: null,
  visits: {},
  hops: {},
  lastHop: null,
  failedAt: null,
};

const counted = (counts: Record<string, number>, key: string): Record<string, number> => ({
  ...counts,
  [key]: (counts[key] ?? 0) + 1,
});

/** State after the run travelled the connection `from > to`. */
const travelled = (state: ExecutionState, from: string, to: string): ExecutionState => {
  const lastHop = `${from}>${to}`;
  return { ...state, hops: counted(state.hops, lastHop), lastHop };
};

/** True when `path` is `ancestor` itself or lies inside it. */
const isWithin = (path: string, ancestor: string): boolean =>
  path === ancestor || path.startsWith(`${ancestor}:`);

const parentOf = (id: string): string | null => {
  const cut = id.lastIndexOf(':');
  return cut === -1 ? null : id.slice(0, cut);
};

/** Every node on the way down to `id`, outermost first. */
const pathOf = (id: string): string[] => {
  const path: string[] = [];
  let cut = id.indexOf(':');
  while (cut !== -1) {
    path.push(id.slice(0, cut));
    cut = id.indexOf(':', cut + 1);
  }
  path.push(id);
  return path;
};

export function executionReducer(state: ExecutionState, action: ExecutionAction): ExecutionState {
  switch (action.type) {
    case 'reset':
      return initialExecution;

    case 'enter': {
      // Signals repeat while a node runs (start, model call, tool call);
      // they are heartbeats, not new visits.
      if (state.cursor === action.node) return state;
      const from = state.cursor;
      // Nodes the cursor is already inside were entered earlier and must
      // not be counted again when the execution moves on within them.
      const entered = pathOf(action.node).filter(id => !(from && isWithin(from, id)));
      // Going deeper or climbing back up the same branch takes no connection.
      const alongBranch = from !== null && (isWithin(action.node, from) || isWithin(from, action.node));
      // The connection taken leads either from the node that has just
      // finished (the cursor is back at its parent) or from the node the
      // cursor stood on when it jumped to another branch.
      const justFinished = state.previous !== null && from === parentOf(state.previous);
      const origin = justFinished
        ? state.previous
        : from !== null && !alongBranch
          ? from
          : null;
      const next: ExecutionState = {
        ...state,
        visits: entered.length === 0
          ? state.visits
          : {
              ...state.visits,
              ...Object.fromEntries(entered.map(id => [id, (state.visits[id] ?? 0) + 1])),
            },
        previous: from !== null && !alongBranch ? from : state.previous,
        cursor: action.node,
        failedAt: null,
      };
      return origin === null ? next : travelled(next, origin, action.node);
    }

    case 'exit': {
      // A node finishing only matters if the cursor is still inside it;
      // anything else is a late or unrelated signal.
      if (!state.cursor || !isWithin(state.cursor, action.node)) return state;
      // Whatever runs next sets out from the node that just finished.
      return { ...state, cursor: parentOf(action.node), previous: action.node };
    }

    case 'fail':
      return { ...state, failedAt: state.cursor };

    case 'finish': {
      // A run that failed stopped short of the end.
      if (state.failedAt !== null) return state;
      // The last line leads out of the node the execution stands on, or the
      // one it has just left.
      const from = state.cursor ?? state.previous;
      const ended: ExecutionState = {
        ...state,
        cursor: null,
        previous: null,
        visits: counted(state.visits, '__end__'),
      };
      return from === null ? ended : travelled(ended, from, '__end__');
    }

    case 'settle':
      return { ...state, cursor: null, previous: null };
  }
}

export function nodeState(state: ExecutionState, id: string): NodeState {
  if (state.failedAt && isWithin(state.failedAt, id)) return 'error';
  if (state.cursor && isWithin(state.cursor, id)) return 'running';
  return (state.visits[id] ?? 0) > 0 ? 'done' : 'idle';
}

/**
 * True while the run has just come along a connection and has not gone to
 * work inside the node it led to: that connection is the one in use. The node
 * the cursor stands on says so, as no signal tells when the run is between
 * two nodes.
 */
export function isTravelling(state: ExecutionState): boolean {
  const cut = state.lastHop?.indexOf('>') ?? -1;
  if (state.cursor === null || state.lastHop === null || cut === -1) return false;
  // Back at a node after a step inside it finished: nothing is on its way there.
  const cameOutOf = state.previous !== null && isWithin(state.previous, state.cursor);
  return !cameOutOf && state.lastHop.slice(cut + 1) === state.cursor;
}
