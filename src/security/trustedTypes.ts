/**
 * Trusted Types default policy (CSP: `require-trusted-types-for 'script'; trusted-types default`).
 *
 * The app never builds HTML or script from strings, so createHTML/createScript always throw.
 * The only script-URL sink is the engine Worker; we allow same-origin JavaScript URLs only.
 * Must be imported before anything constructs a Worker.
 */
interface TTFactory {
  createPolicy(name: string, rules: {
    createHTML?: (s: string) => string;
    createScript?: (s: string) => string;
    createScriptURL?: (s: string) => string;
  }): unknown;
}

const tt = (globalThis as unknown as { trustedTypes?: TTFactory }).trustedTypes;

export function isAllowedScriptUrl(raw: string, origin: string): boolean {
  try {
    const u = new URL(raw, origin);
    return u.origin === origin && /\.(?:js|ts)$/.test(u.pathname) && !u.search && !u.hash;
  } catch {
    return false;
  }
}

if (tt) {
  tt.createPolicy('default', {
    createHTML: () => { throw new TypeError('HTML string sinks are disabled in ZeroPoint.'); },
    createScript: () => { throw new TypeError('Script string sinks are disabled in ZeroPoint.'); },
    createScriptURL: (s: string) => {
      if (isAllowedScriptUrl(s, location.origin)) return s;
      throw new TypeError(`Blocked script URL: ${s}`);
    },
  });
}
