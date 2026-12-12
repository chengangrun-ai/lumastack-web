await import("./probe-register.mjs");
try {
  const m = await import("./vendor/overlay-studio/motion-playground/src/overlay/lint.ts");
  console.log("导入成功，导出:", Object.keys(m).join(", "));
} catch (e) {
  console.log("导入失败:", String(e.message).slice(0, 400));
}
