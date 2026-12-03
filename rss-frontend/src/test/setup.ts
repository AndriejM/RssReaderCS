import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom does not implement scrollIntoView, and the headlines list scrolls the
// focused option into view when the selection moves with the keyboard (DEF-60).
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

// jsdom does not implement ResizeObserver, and Radix tooltips measure their
// content before showing it (DEF-16 checks the feed health tooltip).
if (!globalThis.ResizeObserver) {
  class ResizeObserverShim {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverShim as unknown as typeof ResizeObserver;
}

// jsdom implements no Pointer Capture API, and Radix Select reads
// target.hasPointerCapture on every pointer event it routes (DEF-25 tests).
if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
}

afterEach(() => {
  cleanup();
  document.title = "RssReader";
  localStorage.clear();
});
