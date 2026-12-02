// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { localConfigured, passcodeLocked, passcodeMissed, passcodeOk } from './local';
import { refusalFor, systemPrompt, type PromptContext } from './prompt';
import { admit, cleanMessages, DAILY, LIMITS, resetDaily } from './ask';
import { UNHINGED_LIMITS } from './limits';
import { HISTORY, UNHINGED_HISTORY } from './history';

const ctx: PromptContext = { season: '2026', lastScoredWeek: 12, managers: [], myRosterId: null };

describe('Unhinged mode', () => {
  afterEach(() => {
    delete process.env.UNHINGED_PASSCODE;
    delete process.env.LOCAL_LLM_URL;
    delete process.env.LOCAL_LLM_KEY;
  });

  it('exists only with the gatekeeper and a passcode set', () => {
    expect(localConfigured()).toBe(false);
    process.env.LOCAL_LLM_URL = 'https://pc.example.ts.net';
    process.env.LOCAL_LLM_KEY = 'k';
    process.env.UNHINGED_PASSCODE = 'Tangy';
    expect(localConfigured()).toBe(true);
  });

  it('checks the passcode, ignoring case and spaces at the ends, and locks after ten misses', () => {
    process.env.UNHINGED_PASSCODE = 'Tangy';
    expect(passcodeOk(' tangy ')).toBe(true);
    expect(passcodeOk('tang')).toBe(false);
    expect(passcodeOk(undefined)).toBe(false);
    for (let i = 0; i < 9; i++) passcodeMissed('v1');
    expect(passcodeLocked('v1')).toBe(false);
    passcodeMissed('v1');
    expect(passcodeLocked('v1')).toBe(true);
    expect(passcodeLocked('v2')).toBe(false);
  });

  it('changes only the tone: the same league-only scope, with its own refusal', () => {
    const normal = systemPrompt(ctx);
    const unhinged = systemPrompt(ctx, 'unhinged');
    expect(normal).toContain('Be friendly');
    expect(unhinged).not.toContain('Be friendly');
    // The tone itself is private, swapped in by the gatekeeper on the owner's PC
    expect(unhinged).toContain('[[UNHINGED_TONE]]');
    expect(unhinged).toContain(refusalFor('unhinged'));
    expect(unhinged).toContain('You answer only about this league');
  });

  it('has far looser limits: longer questions, more remembered, outside the site\'s daily caps', () => {
    const long = 'x'.repeat(LIMITS.questionChars + 1);
    expect(cleanMessages([{ role: 'user', content: long }])).toBeNull();
    expect(cleanMessages([{ role: 'user', content: long }], 'unhinged')).not.toBeNull();
    expect(UNHINGED_LIMITS.maxTokens).toBeGreaterThan(LIMITS.maxTokens);
    expect(UNHINGED_HISTORY.budget).toBeGreaterThan(HISTORY.budget);
    resetDaily();
    for (let i = 0; i < DAILY.perVisitor + 5; i++) expect(admit('fan', 'unhinged')).toBeNull();
    // Normal questions still have their own count, untouched by the unhinged ones
    expect(admit('fan')).toBeNull();
  });
});
