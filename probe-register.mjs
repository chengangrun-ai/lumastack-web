// 最小 ESM 解析钩子：把无扩展名的相对导入补成 .ts / .tsx / index.ts
import { register } from "node:module";
import { pathToFileURL } from "node:url";
register("./ts-resolve-hook.mjs", pathToFileURL("./"));
