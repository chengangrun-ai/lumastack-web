const m = await import("./oracle-tools/oracle-lint.mjs");
console.log("导出:", Object.keys(m).join(", "));
const doc = {
  version: 1,
  cards: [
    { id: "c1", kind: "blur-text", start: 0, end: 10, params: { text: "占位文案" } },
  ],
};
try {
  const r = m.lint(doc, null, { duration: 8 });
  console.log("lint 结果:", JSON.stringify(r, null, 1).slice(0, 700));
} catch (e) {
  console.log("调用失败:", String(e.message).slice(0, 300));
}
