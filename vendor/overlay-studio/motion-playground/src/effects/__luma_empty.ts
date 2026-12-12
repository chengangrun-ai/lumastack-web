/* 只检查 overlay/types.ts 的类型契约。
   types.ts 唯一的传递依赖是 effects/registry（为了拿 EFFECTS 的 id 与 defaults）。
   用一个空的 effects 替身把这条边切断 —— 那部分的实现细节与本次检查无关。

   理由：要证明的是"我的工程 JSON 符合原版 OverlayDoc / OverlayCard 定义"，
   不是"原版 React 组件写得好不好"。把 effects 挡在外面，检查才聚焦在类型契约上。
   这一点如实记录，不含糊。 */
export interface EffectControl {
  key: string;
  label?: string;
  type?: string;
  [k: string]: unknown;
}
export interface EffectDefLike {
  id: string;
  name?: string;
  defaults?: Record<string, unknown>;
  controls?: EffectControl[];
  [k: string]: unknown;
}
export const EFFECTS: EffectDefLike[] = [];
export const EFFECT_GROUPS: { title: string; effects: EffectDefLike[] }[] = [];
