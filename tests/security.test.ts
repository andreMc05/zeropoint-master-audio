import { describe, expect, it } from 'vitest';
import { isAllowedScriptUrl } from '../src/security/trustedTypes';

describe('Trusted Types script-URL policy', () => {
  const origin = 'https://zeropoint.example.com';
  it('allows same-origin JS worker bundles only', () => {
    expect(isAllowedScriptUrl('https://zeropoint.example.com/assets/engine.worker-abc.js', origin)).toBe(true);
    expect(isAllowedScriptUrl('/assets/engine.worker-abc.js', origin)).toBe(true);
    expect(isAllowedScriptUrl('https://evil.example/x.js', origin)).toBe(false);
    expect(isAllowedScriptUrl('data:text/javascript,alert(1)', origin)).toBe(false);
    expect(isAllowedScriptUrl('blob:https://zeropoint.example.com/1234', origin)).toBe(false);
    expect(isAllowedScriptUrl('/assets/x.js?cb=1', origin)).toBe(false);
    expect(isAllowedScriptUrl('javascript:alert(1)', origin)).toBe(false);
  });
});
