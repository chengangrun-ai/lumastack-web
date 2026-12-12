/* 只检查 overlay/types.ts 的类型契约。
   types.ts 唯一的传递依赖是 effects/registry（为了拿 EFFECTS 的 id 和 defaults），
   把 registry 声明成一个最小接口即可 —— 那部分的实现细节与本次检查无关。

   这样做的理由：我要证明的是"我的工程 JSON 符合原版 OverlayDoc/OverlayCard 定义"，
   不是"原版 React 组件写得好不好"。把 registry 挡在外面，检查才聚焦。
   这一点如实记录。 */
declare module '*/effects/registry' {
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
  export const EFFECTS: EffectDefLike[];
  export const EFFECT_GROUPS: { title: string; effects: EffectDefLike[] }[];
}
declare const process: { exit(code?: number): never; exitCode?: number; env: Record<string, string | undefined> };
