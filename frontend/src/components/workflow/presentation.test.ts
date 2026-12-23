import { describe, it, expect } from 'vitest';
import { accentOf, nodeLabel, tint } from './presentation';

const AGENTS = ['Supervisor', 'RequirementsAnalyst', 'DataAnalyst', 'ReportGenerator', 'QAAgent', 'SkillExecutor'];

/** Relative luminance of a colour, as WCAG works it out. */
const luminance = (hex: string): number => {
  const channel = (value: number): number => {
    const share = value / 255;
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  };
  const [red, green, blue] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
  return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue);
};

/** Contrast of a colour against white. */
const againstWhite = (hex: string): number => 1.05 / (luminance(hex) + 0.05);

describe('accentOf', () => {
  it('gives each agent of the workflow a colour of its own', () => {
    const colours = AGENTS.map(accentOf);

    expect(new Set(colours).size).toBe(AGENTS.length);
    for (const colour of colours) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('keeps every colour dark enough for white text to sit on it, as it does on a step that runs', () => {
    for (const agent of AGENTS) {
      expect(againstWhite(accentOf(agent)), agent).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('lets the steps of an agent share its colour, however deep they lie', () => {
    expect(accentOf('DataAnalyst:executor:tools')).toBe(accentOf('DataAnalyst'));
  });

  it('has a colour for a step it knows nothing about', () => {
    expect(accentOf('SomethingElse:step')).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('nodeLabel', () => {
  it('names a node the way the UI language does, and leaves an unknown one as it is', () => {
    expect(nodeLabel('DataAnalyst')).toBe('数据专家');
    expect(nodeLabel('__start__')).toBe('开始');
    expect(nodeLabel('QAAgent')).toBe('答疑解释');
    expect(nodeLabel('a_new_step')).toBe('a_new_step');
  });
});

describe('tint', () => {
  it('mixes a share of a colour into white', () => {
    expect(tint('#7c3aed', 0.05)).toBe('color-mix(in srgb, #7c3aed 5%, white)');
    expect(tint('#7c3aed', 1)).toBe('color-mix(in srgb, #7c3aed 100%, white)');
  });

  it('can mix into transparency instead, for a glow', () => {
    expect(tint('#7c3aed', 0.2, 'transparent')).toBe('color-mix(in srgb, #7c3aed 20%, transparent)');
  });
});
