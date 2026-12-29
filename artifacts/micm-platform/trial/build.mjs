import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir } from "node:fs/promises";
const { build } = createRequire(
  new URL("../../api-server/package.json", import.meta.url),
)("esbuild");
const { catalogue } = JSON.parse(
  await readFile(
    new URL("../../../.local/challenge-rubric.json", import.meta.url),
    "utf8",
  ),
);
const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL("main.tsx", import.meta.url))],
  write: false,
  outdir: "dist",
  bundle: true,
  minify: true,
  jsx: "automatic",
  define: {
    OFFLINE_RUBRIC: JSON.stringify(catalogue),
    "process.env.NODE_ENV": '"production"',
  },
});
const contents = (ext) => outputFiles.find((f) => f.path.endsWith(ext)).text;
const dir = new URL("../dist/", import.meta.url);
await mkdir(dir, { recursive: true });
await writeFile(
  new URL("MICM Challenge Diagnostic.html", dir),
  `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><title>MICM | Challenge diagnostic trial</title><style>body{margin:0}${contents(".css")}</style></head><body><div id="root"></div><script>${contents(".js").replaceAll("</script", "<\\/script")}</script></body></html>`,
);
