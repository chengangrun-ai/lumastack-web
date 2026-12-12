/* 给 tsc 用的 React 类型桩。
   本地没有 @types/react，网络也不通（npm 报代理错误）。
   这个桩只为让 tsc 能编译通过原版 effects 里的 .tsx 文件——
   它们只是 types.ts 的传递依赖（types.ts 里 import { EFFECTS } from "../effects/registry"）。

   它不是"放过类型错误"：这次检查的对象是 overlay/types.ts 的 OverlayDoc/OverlayCard，
   effect 组件内部的 JSX 类型对不对，和这个检查无关。
   桩把 React 相关类型声明成 any，恰好等价于"不检查 JSX 内部"。
   这一点必须如实说明，不能含糊过去。 */
declare module 'react' {
  export type ReactNode = any;
  export type ComponentType<P = any> = (props: P) => any;
  export const createContext: any;
  export const useContext: any;
  export const useLayoutEffect: any;
  export const useRef: any;
  export const useState: any;
  export const useEffect: any;
  export const useMemo: any;
  export const useCallback: any;
  export const useId: any;
  const React: any;
  export default React;
}
declare module 'react/jsx-runtime' {
  export const jsx: any;
  export const jsxs: any;
  export const Fragment: any;
}
declare module 'react-dom' {
  const x: any;
  export default x;
}
declare namespace JSX {
  interface IntrinsicElements { [key: string]: any; }
  interface Element { [key: string]: any; }
}
declare const process: { exitCode?: number; env: Record<string, string | undefined> };
