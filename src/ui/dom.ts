/**
 * Minimal safe DOM helpers. Text is always set with textContent — this codebase never
 * uses innerHTML / insertAdjacentHTML (enforced by Trusted Types CSP in production).
 */
export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, string | boolean | undefined> = {}, ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c) el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  return el;
}

export function clear(el: Element): void { el.replaceChildren(); }

let announceTimer: ReturnType<typeof setTimeout> | null = null;
/** Polite screen-reader announcement (debounced so rapid updates don't flood). */
export function announce(msg: string): void {
  const el = document.getElementById('announcer');
  if (!el) return;
  if (announceTimer) clearTimeout(announceTimer);
  announceTimer = setTimeout(() => { el.textContent = ''; requestAnimationFrame(() => { el.textContent = msg; }); }, 150);
}
export function alertUser(msg: string): void {
  const el = document.getElementById('alert');
  if (el) { el.textContent = ''; requestAnimationFrame(() => { el.textContent = msg; }); }
}
