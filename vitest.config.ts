import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/reflect/__tests__/setup.ts"],
    include: ["src/reflect/__tests__/**/*.test.{ts,tsx}"],
  },
});
