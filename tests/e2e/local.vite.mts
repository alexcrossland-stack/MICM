import { resolve } from "node:path";
import ui from "../../artifacts/micm-platform/vite.config";

// Isolated build only. Never write into the deployable frontend output.
export default {
  ...ui,
  envDir: false,
  resolve: {
    ...ui.resolve,
    alias: { ...ui.resolve?.alias, "@clerk/react": resolve(import.meta.dirname, "local-clerk.ts") },
  },
  build: { outDir: resolve(import.meta.dirname, "../../.local/pilot-ui"), emptyOutDir: true },
};
