import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";

// CI and a busy laptop can be very slow (load average 100+ was seen): wait up to 15 s for the screen instead of the 1 s default. A passing test does not wait longer.
configure({ asyncUtilTimeout: 15000 });

// Some Node versions expose a half-working global sessionStorage/localStorage that shadows jsdom's; use plain in-memory ones.
for (const name of ["localStorage", "sessionStorage"]) {
  if (typeof globalThis[name]?.clear !== "function") {
    const store = new Map();
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear() },
    });
  }
}

// The Real-or-mock modal remembers a dismissal in sessionStorage; start every test with none.
afterEach(() => { try { sessionStorage.clear(); } catch { /* none */ } });

// React Flow (and the vendored diagram kit's label layer) measure the DOM with a ResizeObserver, which jsdom lacks.
class RO { observe() {} unobserve() {} disconnect() {} }
globalThis.ResizeObserver ??= RO;
globalThis.DOMMatrixReadOnly ??= class { constructor() { this.m22 = 1; } };
// Non-visual jsdom has no frame scheduler. Do not leave a fit's two-frame geometry check pending forever.
if (typeof globalThis.requestAnimationFrame !== "function") {
  globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(Date.now()), 16);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
}
Element.prototype.scrollIntoView = Element.prototype.scrollIntoView || function scrollIntoView() {};
// React Flow needs non-zero measurements to render its node buttons in jsdom.
Object.defineProperties(HTMLElement.prototype, {
  offsetWidth: { configurable: true, get() { return 200; } },
  offsetHeight: { configurable: true, get() { return 80; } },
});
