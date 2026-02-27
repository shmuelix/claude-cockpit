import esbuild from "esbuild";

const shared = {
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  packages: "external",
  sourcemap: true,
};

await Promise.all([
  esbuild.build({
    ...shared,
    entryPoints: ["src/mcp-server.ts"],
    outfile: "build/mcp-server.js",
  }),
  esbuild.build({
    ...shared,
    entryPoints: ["src/web-server.ts"],
    outfile: "build/web-server.js",
  }),
  esbuild.build({
    ...shared,
    entryPoints: ["src/import-todo.ts"],
    outfile: "build/import-todo.js",
  }),
  esbuild.build({
    ...shared,
    entryPoints: ["src/store.ts"],
    outfile: "build/store.js",
  }),
]);

console.log("Build complete!");
