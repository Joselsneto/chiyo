import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: [
        "**/src-tauri/**",
        // Agents work there, and their files would reload the open app and close what is being written.
        // Only the ones inside this folder: it can be a worktree too, and has to see its own changes.
        `${import.meta.dirname}/.claude/worktrees/**`,
      ],
    },
  },
  test: { environment: "node", include: ["src/**/*.test.{ts,tsx}"] },
});
