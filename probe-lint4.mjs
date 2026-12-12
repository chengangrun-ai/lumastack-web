const m = await import("./oracle-tools/oracle-lint.mjs");
const doc = { version: 1, cards: [
  { id: "c1", kind: "blur-text", start: 0, end: 10, params: { text: "占位文案" } },
  { id: "c2", kind: "stat-proof", start: 5, end: 5.2, params: { label: "16.2%" } },
]};
for (const [label, args] of [
  ["不带 config 和 duration", [doc]],
  ["带 duration:8", [doc, null, { duration: 8 }]],
]) {
  try {
    const r = m.lintOverlay(...args);
    console.log(label + " → " + r.length + " 条: " + r.map(x => x.rule + "/" + x.level).join(", "));
  } catch (e) { console.log(label + " → 失败: " + String(e.message).slice(0, 200)); }
}
console.log("\n=== LINT_DEFAULTS ===");
console.log(JSON.stringify(m.LINT_DEFAULTS, null, 1).slice(0, 600));
