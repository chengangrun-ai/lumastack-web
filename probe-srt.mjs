import { parseSrt } from "./vendor/overlay-studio/motion-playground/src/overlay/srt.ts";
const sample = ["1","00:00:01,000 --> 00:00:03,000","第一句","","2","00:00:10,000 --> 00:00:12,000","第三句","","3","00:00:05,000 --> 00:00:07,000","第二句",""].join("\n");
const out = parseSrt(sample);
console.log(JSON.stringify(out, null, 1));
