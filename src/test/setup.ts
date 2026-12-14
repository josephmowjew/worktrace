import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Testing Library only auto-registers cleanup when Vitest globals are enabled.
// This project runs without `globals`, so unmount every rendered tree here;
// otherwise DOM from one test leaks into the next file's queries.
afterEach(() => {
  cleanup();
});
