import { defineConfig } from "vitest/config";

export default defineConfig({
  // A few tests compare the server with the app's own files. Without this, reading those needs the
  // app's packages installed as well.
  oxc: { tsconfig: false },
  // Many tests start a real local database, which is slow on a busy or small computer.
  test: { testTimeout: 30_000, hookTimeout: 30_000 },
});
