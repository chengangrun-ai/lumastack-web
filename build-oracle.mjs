import * as esbuild from "./oracle-tools/node_modules/esbuild/lib/main.js";
const SRC = "./vendor/overlay-studio/motion-playground/src";
const common = {
  bundle: true, format: "esm", platform: "neutral", target: "es2022",
  loader: { ".css": "empty", ".woff2": "empty", ".ttf": "empty", ".png": "empty", ".svg": "empty" },
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
};
for (const [entry, out] of [["srt", "oracle-srt.mjs"], ["lint", "oracle-lint.mjs"]]) {
  try {
    await esbuild.build({ ...common, entryPoints: [`${SRC}/overlay/${entry}.ts`], outfile: `oracle-tools/${out}` });
    console.log(`${entry}.ts → 打包成功`);
  } catch (e) {
    console.log(`${entry}.ts → 打包失败:`, String(e.message).split("\n").slice(0,6).join(" | "));
  }
}
