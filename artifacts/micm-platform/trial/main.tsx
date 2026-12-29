import { createRoot } from "react-dom/client";
import { Workspace } from "../src/diagnostic/Workspace";
import { historyIntact, type Entry } from "../src/diagnostic/model";
declare const OFFLINE_RUBRIC: import("../src/diagnostic/model").Challenge[];
const key = "micm-challenge-trial-1812-v1";
const read = (): Entry[] => JSON.parse(localStorage.getItem(key) ?? "[]");
const root = createRoot(document.getElementById("root")!);
try {
  root.render(
    <Workspace
      catalogue={OFFLINE_RUBRIC}
      initial={read()}
      clearTrial={() => {
        localStorage.removeItem(key);
        location.reload();
      }}
      persist={async (entry) => {
        const entries = read();
        const previous = entries.find((e) => e.data.id === entry.data.id)?.data;
        if (
          (previous?.revision ?? 0) !== entry.data.revision ||
          !historyIntact(previous, entry.data)
        )
          throw new Error(
            "This case was updated in another window. Reload before editing.",
          );
        const data = { ...entry.data, revision: entry.data.revision + 1 };
        try {
          localStorage.setItem(
            key,
            JSON.stringify([
              { ...entry, data },
              ...entries.filter((e) => e.data.id !== data.id),
            ]),
          );
        } catch {
          throw new Error(
            "Browser storage unavailable or full. No changes saved.",
          );
        }
        return data;
      }}
    />,
  );
} catch {
  root.render(
    <p>
      Cannot read local trial data. Open this file in a browser with local
      storage enabled.
    </p>,
  );
}
