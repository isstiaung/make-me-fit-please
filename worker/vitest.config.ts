import { defineConfig } from "vitest/config";

// Many tests start a real local database, which is slow on a busy or small computer.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 30_000 } });
