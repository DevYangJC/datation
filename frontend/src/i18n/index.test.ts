import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { initLanguage, getLanguage, t } from './index';

// The app is Chinese-first: with no explicit preference the UI must
// come up in Chinese, while a saved preference always wins.
describe('default display language', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('falls back to Chinese when nothing has been saved', () => {
    initLanguage();
    expect(getLanguage()).toBe('zh');
  });

  it('keeps a saved English preference', () => {
    localStorage.setItem('datation_language', 'en');
    initLanguage();
    expect(getLanguage()).toBe('en');
  });

  it('keeps a saved Chinese preference', () => {
    localStorage.setItem('datation_language', 'zh');
    initLanguage();
    expect(getLanguage()).toBe('zh');
  });

  it('renders Chinese strings by default', () => {
    initLanguage();
    expect(t('settings.schema.columns')).toBe('字段');
  });
});
