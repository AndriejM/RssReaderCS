import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom does not implement scrollIntoView, and the headlines list scrolls the
// focused option into view when the selection moves with the keyboard (DEF-60).
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

afterEach(() => {
  cleanup();
  document.title = "RssReader";
  localStorage.clear();
});
