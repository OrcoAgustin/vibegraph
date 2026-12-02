import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, vi } from "vitest";

beforeEach(() => {
  // Los logs de diagnóstico ([recs], [tags], [búsqueda]) ensucian la salida de los tests.
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  // Limpia el DOM solo en los tests de componentes (entorno jsdom).
  if (typeof document !== "undefined") {
    const { cleanup } = await import("@testing-library/react");
    cleanup();
  }
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
