import { describe, it, expect } from 'vitest';
import { DEFAULT_CONFIG } from './config';

// The settings modal syncs the UI language from the merged app config,
// so the fallback config must also be Chinese-first.
describe('DEFAULT_CONFIG', () => {
  it('defaults the display language to Chinese', () => {
    expect(DEFAULT_CONFIG.language).toBe('zh');
  });
});
