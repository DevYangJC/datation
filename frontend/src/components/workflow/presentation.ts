/**
 * How workflow nodes are named and coloured. Kept apart from the graph logic
 * so both stay easy to reason about.
 */

import { t } from '../../i18n';

/**
 * Colour that identifies each agent. Deep enough for white text to sit on it:
 * a step that runs is filled with the colour of its agent, and the line the
 * run is on is drawn in it.
 */
const AGENT_ACCENTS: Record<string, string> = {
    Supervisor: '#2563eb',
    RequirementsAnalyst: '#047857',
    DataAnalyst: '#7c3aed',
    ReportGenerator: '#b45309',
    QAAgent: '#0369a1',
    SkillExecutor: '#be185d',
};

const UNKNOWN_ACCENT = '#475569';

/** Node names whose label key cannot be derived from the name itself. */
const LABEL_KEYS: Record<string, string> = { __start__: 'start', __end__: 'end', QAAgent: 'qaAgent' };

const labelKey = (name: string): string => LABEL_KEYS[name] ?? name.charAt(0).toLowerCase() + name.slice(1);

/** Human name of a node in the UI language; its raw name when there is none. */
export function nodeLabel(name: string): string {
    const key = `workflow.node.${labelKey(name)}`;
    const text = t(key);
    return text === key ? name : text;
}

export const STEP_SEPARATOR = ' › ';

/** Join node names into one readable path, such as "数据专家 › 代码执行 › 工具调用". */
export const describePath = (names: string[]): string => names.map(nodeLabel).join(STEP_SEPARATOR);

/** Colour of the agent a node belongs to; steps inherit their agent's colour. */
export function accentOf(nodeId: string): string {
    return AGENT_ACCENTS[nodeId.split(':')[0]] ?? UNKNOWN_ACCENT;
}

/** A colour thinned out: `share` of it mixed into white, or into transparency for a glow. */
export const tint = (color: string, share: number, base: 'white' | 'transparent' = 'white'): string =>
    `color-mix(in srgb, ${color} ${Math.round(share * 100)}%, ${base})`;
