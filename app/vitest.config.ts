import { defineConfig } from "vitest/config";

// Only the pure state machines are tested here; they import no React Native code.
export default defineConfig({ test: { include: ["test/**/*.test.ts"] } });
