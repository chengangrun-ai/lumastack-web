/* Text limits mirror adapter.py (Chinese mode). No project mutation or I/O.
   Strict is the default: report proposed changes; clip requires explicit opt-in. */
export const BASIC_LIMITS = Object.freeze({
  keyword: 8, heading: 10, left: 8, right: 8, explanation: 42,
  conclusion: 48, summary: 10, action: 42, label: 32,
});
export const POINT_LIMITS = Object.freeze({ maxItems: 5, maxLines: 2, maxCharsPerLine: 18 });
const chars = value => Array.from(value); // Python len(str) counts code points, not UTF-16 units.

export class TextInputError extends Error {
  constructor(message, issues, adjustments = []) {
    super(message);
    this.code = 'TEXT_INPUT_INVALID';
    this.issues = issues;
    this.adjustments = adjustments;
  }
}

export function createTextNormalizer(policy = 'strict') {
  if (!['strict', 'clip'].includes(policy)) {
    throw new TextInputError('textPolicy 只接受 strict 或 clip', []);
  }
  const issues = [], adjustments = [];
  const where = location => location.sceneId
    ? `场景 ${location.sceneIndex + 1} ${location.sceneId} · ${location.field}` : location.field;
  function problem(location, message, value, code = 'invalid-value') {
    issues.push({ ...location, code, before: value ?? null, after: null, message: `${where(location)}：${message}` });
  }
  function change(location, before, after, limits, reasons) {
    const row = { ...location, code: 'text-adjustment', before, after, limits, reasons,
      message: `${where(location)}：${reasons.join('；')}` };
    // 预览始终记录：严格模式下也能给用户看「若选缩短会改成什么」。
    adjustments.push(row);
    // 严格模式下同一条记录同时作为阻塞问题；clip 模式只记录、不阻塞。
    if (policy === 'strict') issues.push(row);
  }
  function text(value, location, limits = {}) {
    if (typeof value !== 'string') {
      problem(location, '请填写文字', value);
      return '';
    }
    if (!value.trim()) {
      problem(location, '文字为空，请填写内容', value, 'empty-text');
      return value;
    }
    const reasons = [];
    let next = value.replace(/\r\n?/g, '\n');
    if (next !== value) reasons.push('统一换行格式');
    let lines = next.split('\n');
    if (limits.maxLines && lines.length > limits.maxLines) {
      lines = lines.slice(0, limits.maxLines);
      reasons.push(`最多 ${limits.maxLines} 行，保留前 ${limits.maxLines} 行`);
    }
    if (limits.maxCharsPerLine && lines.some(line => chars(line).length > limits.maxCharsPerLine)) {
      lines = lines.map(line => chars(line).slice(0, limits.maxCharsPerLine).join(''));
      reasons.push(`每行最多 ${limits.maxCharsPerLine} 字，保留每行前 ${limits.maxCharsPerLine} 字`);
    }
    next = lines.join('\n');
    if (limits.maxChars && chars(next).length > limits.maxChars) {
      next = chars(next).slice(0, limits.maxChars).join('');
      reasons.push(`最多 ${limits.maxChars} 字，保留前 ${limits.maxChars} 字`);
    }
    if (!next.trim()) {
      problem(location, '按限制处理后为空，请手动修改', value, 'empty-after-adjustment');
      return value;
    }
    if (next !== value) change(location, value, next, limits, reasons);
    return policy === 'clip' ? next : value;
  }
  function points(value, location) {
    const list = typeof value === 'string' ? value.split('|') : value;
    if (!Array.isArray(list) || !list.length) {
      problem(location, '请提供 1 到 5 条要点，数组或竖线分隔的文字均可', value);
      return [];
    }
    if (list.length > POINT_LIMITS.maxItems) {
      change(location, list, list.slice(0, POINT_LIMITS.maxItems), POINT_LIMITS,
        ['最多 5 条要点，保留前 5 条']);
    }
    return list.slice(0, POINT_LIMITS.maxItems).map((item, i) =>
      text(item, { ...location, field: location.field + '/' + i }, POINT_LIMITS));
  }
  function finish() {
    if (issues.length) {
      throw new TextInputError(`${issues[0].message}${issues.length > 1 ? `，共 ${issues.length} 项` : ''}。请修改原文，或明确选择按限制缩短后重试。`, issues, adjustments);
    }
    return { adjustments, clipped: adjustments.map(row => row.message) };
  }
  return { policy, text, points, finish };
}
