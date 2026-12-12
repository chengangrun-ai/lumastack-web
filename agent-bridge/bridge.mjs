#!/usr/bin/env node
/* 本机 Agent 桥：把 MCP 调用转成本机服务调用。
   两条后端，都是本机、都不需要联网：
   1. 开源出片服务（assets/native-render.mjs）—— 用开源模板包直接出片，不需要桌面软件。
   2. 桌面软件 Agent 接口（公子视频屋）—— 可选，需要软件在跑。
   工具名带 native- 前缀的走第一条，其余走第二条。 */
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const supported=['2025-06-18','2025-03-26','2024-11-05'];
const obj={type:'object',additionalProperties:false};
// 工程对象的结构要写清楚，否则 Agent 只能猜。
// 特别注意 id 和 sceneId 是两个不同的东西，写错会报「片段编号空白或重复」。
const project={
  type:'object',
  description:[
    '完整工程对象。',
    '结构：{ name, useDemoMedia?, textPolicy?, renderQuality?, scenes[], userMedia? }。',
    'scenes 每一项：{ id, sceneId, name, duration, params }。',
    'id 是本片段唯一编号（如 s1、s2，不能重复、不能空）；',
    'sceneId 是场景类型（B1、S03、S11 等，从 native-scenes 里选）。这两个不是同一个东西。',
    'params 填该场景的字段：B1–B4 用 basic 键（keyword、explanation、heading、points、left、right、conclusion、summary、action）；',
    '其余场景用带前缀的键，如 "content/S03.text001"。不填的字段会由服务用占位内容补齐。',
    'userMedia 是用户素材：{ 键: { data: "data:image/png;base64,..." } }，场景里用 params.mediaKey 或 params.media[媒体位名]={key:"键"} 引用。',
  ].join(' '),
};
const textPolicyProp={
  type:'string',
  enum:['strict','clip'],
  description:'文字超限时怎么办。strict（默认）只报告问题与「若缩短会变成什么」，不提交；clip 表示用户已明确同意，出片数据按限制缩短，工程原文不动。不要替用户选 clip。',
};
const useDemoMediaProp={
  type:'boolean',
  description:'缺图片视频素材时，是否用仓库自带的品牌帧补齐。补齐了会在结果里说明用了哪几个位。',
};
const mixOverlaysProp={
  type:'boolean',
  description:'是否把工程里的动效卡（overlays）也叠进成片。默认 false，只出场景。设 true 时画面和卡合成一个文件。叠卡约每帧 0.1 秒；卡都在片子时长之外或类型不认识时会跳过，并在结果的 overlaySkipped 里说明原因，不算失败。',
};
const styleProp={
  type:'object',
  description:'一次设定整支片子的统一样式，省得逐张卡改参数。accent 是 #RRGGBB 的强调色（会批量改写所有卡的 accent 参数）；ink 是 #RRGGBB 的正文色；animSpeed 是动画倍速 0.25~3；fxScale 是特效整体大小 0.5~1.6；font 是字族名（Geist / PuHuiTi / Anton）。都不写就是不改。',
  properties:{
    accent:{type:'string',description:'强调色，#RRGGBB 写法'},
    ink:{type:'string',description:'正文颜色，#RRGGBB 写法'},
    animSpeed:{type:'number',description:'动画倍速，0.25 到 3，1 是原速'},
    fxScale:{type:'number',description:'特效整体大小，0.5 到 1.6，1 是原样'},
    font:{type:'string',description:'字族名：Geist / PuHuiTi / Anton'},
  },
};
const tools=[
  // ── 开源出片服务：不需要桌面软件 ──
  {name:'native-health',description:'检查本机出片服务是否可用（模板包、python音频库、浏览器）',inputSchema:{...obj,properties:{}}},
  {name:'native-scenes',description:'列出 27 组原生场景：时长、字段数、是否需要媒体素材',inputSchema:{...obj,properties:{}}},
  {name:'native-check',description:'预检工程能否被出片引擎接受，不渲染；缺字段、缺素材、文字超限都会列出。返回 issues 时请转述给用户，不要自己改成 clip。',inputSchema:{...obj,properties:{project,useDemoMedia:useDemoMediaProp,textPolicy:textPolicyProp,mixOverlays:mixOverlaysProp,style:styleProp},required:['project']}},
  {name:'native-render',description:'提交一次出片任务，返回任务号；随后用 native-status 查询。每次调用都会真的渲染，切勿重复提交。',inputSchema:{...obj,properties:{project,useDemoMedia:useDemoMediaProp,textPolicy:textPolicyProp,mixOverlays:mixOverlaysProp,style:styleProp},required:['project']}},
  {name:'native-status',description:'查询出片任务状态与成片地址。status=done 时 url 可下载；taskGone=true 表示任务已被清理或服务重启过，需要重新提交。',inputSchema:{...obj,properties:{id:{type:'string',minLength:1,description:'native-render 返回的任务号，形如 43fd6d09-acc4-4f7e-9797-3cf41c34e427'}},required:['id']}},
  // ── 桌面软件 Agent 接口：可选 ──
  {name:'catalog',description:'读取桌面软件的资源目录（需要软件在运行）',inputSchema:{...obj,properties:{}}},
  {name:'resolve',description:'按名称或原编号查找资源',inputSchema:{...obj,properties:{query:{type:'string',minLength:1},scope:{type:'string'}},required:['query']}},
  ...['validate','prepare','render'].map(name=>({name,description:{validate:'用桌面软件校验工程',prepare:'用桌面软件准备预览',render:'用桌面软件启动一次导出；后续用 status 查询，切勿重复调用'}[name],inputSchema:{...obj,properties:{project},required:['project']}})),
  {name:'status',description:'查询桌面软件的导出任务',inputSchema:{...obj,properties:{id:{type:'string',pattern:'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'}},required:['id']}}
];
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const isObj=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
/* 本机出片服务的地址。带 --native 就自己指定，否则用默认端口。
   给了 --native 就不再要求桌面软件的连接文件，单独用开源引擎也能干活。 */
function nativeBase(){
  const args=process.argv.slice(2);let value;
  for(let i=0;i<args.length;i++){
    if(args[i]==='--native'&&i+1<args.length){value=args[++i];}
    else if(args[i]==='--connection'||args[i]==='--native'){/* 已在对应分支处理 */ }
    else if(!args[i].startsWith('--')&&args[i-1]!=='--connection'&&args[i-1]!=='--native'){throw Error('未知参数：'+args[i]);}
  }
  value??=process.env.LUMA_NATIVE_URL;
  if(value===undefined)return null;
  if(typeof value!=='string'||!/^http:\/\/(127\.0\.0\.1|localhost):[0-9]{1,5}$/.test(value))throw Error('出片服务地址必须是本机地址');
  return value.replace(/\/$/,'');
}
function connectionPath(){
  const args=process.argv.slice(2);let value;
  for(let i=0;i<args.length;i++){
    if(args[i]==='--connection'&&i+1<args.length&&!value){value=args[++i];}
    else if(args[i]==='--connection'){throw Error('--connection 缺少文件路径');}
    else if(args[i]!=='--native'&&!args[i].startsWith('--')&&args[i-1]!=='--native'&&args[i-1]!=='--connection'){throw Error('未知参数：'+args[i]);}
  }
  value??=process.env.GONGZI_AGENT_CONNECTION;
  if(value===undefined)return null;
  if(typeof value!=='string'||!value||!path.isAbsolute(value)||value.includes('\0'))throw Error('请指定连接文件绝对路径');
  return value;
}
async function loadConnection(file){
  let c;try{const stat=await fs.stat(file);if(!stat.isFile()||stat.size>65536)throw Error();c=JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));}catch{throw Error('连接文件读取失败或内容不是有效 JSON');}
  if(!isObj(c)||c.format!=='gongzi-agent-connection'||c.version!==1||typeof c.token!=='string'||!/^[a-f0-9]{64}$/.test(c.token)||typeof c.baseUrl!=='string')throw Error('连接文件格式或令牌不正确');
  const m=/^http:\/\/(127\.0\.0\.1|localhost):([0-9]{1,5})$/.exec(c.baseUrl);
  if(!m||Number(m[2])<1||Number(m[2])>65535)throw Error('连接地址或端口不正确');
  return {token:c.token,host:m[1],port:Number(m[2])};
}
function input(name,args){
  if(!isObj(args))throw Error('工具参数必须为对象');
  const allow={
    catalog:[],resolve:['query','scope'],validate:['project'],prepare:['project'],render:['project'],status:['id'],
    'native-health':[],'native-scenes':[],'native-check':['project','useDemoMedia','textPolicy','mixOverlays','style'],'native-render':['project','useDemoMedia','textPolicy','mixOverlays','style'],'native-status':['id'],
  }[name];
  if(!allow)throw Error('未知工具');
  if(Object.keys(args).some(k=>!allow.includes(k)))throw Error('工具参数包含未知字段');
  if(name==='resolve'&&(typeof args.query!=='string'||!args.query.trim()||(own(args,'scope')&&typeof args.scope!=='string')))throw Error('请填写资源名称或编号');
  if(['validate','prepare','render'].includes(name)&&!isObj(args.project))throw Error('请提供完整工程对象');
  if(['native-check','native-render'].includes(name)&&!isObj(args.project))throw Error('请提供完整工程对象。至少要 { name, scenes: [{ id, sceneId, duration, params }] }；scenes 里 id 是唯一编号，sceneId 是场景类型（如 B1、S03）。');
  if(['native-check','native-render'].includes(name)&&own(args,'useDemoMedia')&&typeof args.useDemoMedia!=='boolean')throw Error('useDemoMedia 只能是 true 或 false');
  if(['native-check','native-render'].includes(name)&&own(args,'textPolicy')&&!['strict','clip'].includes(args.textPolicy))throw Error('textPolicy 只能是 strict 或 clip');
  if(name==='status'&&(typeof args.id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(args.id)))throw Error('任务编号无效');
  if(name==='native-status'&&(typeof args.id!=='string'||!/^[a-zA-Z0-9-]{8,64}$/.test(args.id)))throw Error('任务编号无效。要用 native-render 返回的那个 id（形如 43fd6d09-acc4-4f7e-9797-3cf41c34e427），不能自己编。');
  // 开源出片服务的路由
  if(name==='native-health')return {native:true,route:'/api/health',method:'GET'};
  if(name==='native-scenes')return {native:true,route:'/api/scenes',method:'GET'};
  // clip 写进 project：用户/Agent 必须明确选择，服务才会改出片文字。
  const textBody = (p, extra) => {
    const project = extra.textPolicy ? { ...p, textPolicy: extra.textPolicy } : { ...p };
    // 只有明确要叠卡才开，默认保持原来的"只出场景"。
    if (extra.mixOverlays === true) project.mixOverlays = true;
    /* 全局样式：Agent 一次调用就能设好配色再出片，不用逐张改参数。
       写进 project 的顶层字段，服务端和叠卡页都会读。 */
    const st = extra.style;
    if (st && typeof st === 'object') {
      if (st.accent) {
        const hex = String(st.accent).trim();
        if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error('强调色要用 #RRGGBB 写法');
        // 按"这张卡支不支持强调色"判断，不按 params 里有没有这个字段
        (project.overlays || []).forEach(c => {
          if (c && cardSupportsAccent(c.kind)) { c.params = c.params || {}; c.params.accent = hex; }
        });
      }
      if (st.ink) {
        const hex = String(st.ink).trim();
        if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error('文字色要用 #RRGGBB 写法');
        project.inkColor = hex;
      }
      if (st.animSpeed !== undefined && st.animSpeed !== null) {
        const n = Number(st.animSpeed);
        if (!Number.isFinite(n) || n < 0.25 || n > 3) throw new Error('动画速度要在 0.25 到 3 之间');
        project.animSpeed = n;
      }
      if (st.fxScale !== undefined && st.fxScale !== null) {
        const n = Number(st.fxScale);
        if (!Number.isFinite(n) || n < 0.5 || n > 1.6) throw new Error('特效大小要在 0.5 到 1.6 之间');
        project.fxScale = n;
      }
      if (st.font) project.font = String(st.font).trim();
    }
    return { project, useDemoMedia: extra.useDemoMedia === true };
  };
  if(name==='native-check')return {native:true,route:'/api/check',method:'POST',body:textBody(args.project,args)};
  if(name==='native-render')return {native:true,route:'/api/render',method:'POST',body:textBody(args.project,args)};
  if(name==='native-status')return {native:true,route:'/api/job/'+encodeURIComponent(args.id),method:'GET'};
  if(name==='catalog')return {route:'/api/agent/catalog',method:'GET'};
  if(name==='status')return {route:'/api/merged-export/'+args.id,method:'GET'};
  return {route:'/api/agent/'+name,method:'POST',body:name==='resolve'?{query:args.query,...(own(args,'scope')?{scope:args.scope}:{})}:{project:args.project}};
}
function request(c,op){return new Promise((resolve,reject)=>{
  const body=op.body===undefined?null:Buffer.from(JSON.stringify(op.body));
  if(body&&body.length>16*1024*1024)return reject(Error('请求内容超过 16 MB'));
  const headers={'Host':`${c.host}:${c.port}`,'X-Gongzi-Agent-Token':c.token};
  if(body){headers['Content-Type']='application/json; charset=utf-8';headers['Content-Length']=body.length;}
  const req=http.request({hostname:'127.0.0.1',port:c.port,path:op.route,method:op.method,headers,timeout:120000},res=>{
    const chunks=[];let size=0;res.on('data',chunk=>{size+=chunk.length;if(size>16*1024*1024){req.destroy(Error('响应内容超过 16 MB'));return;}chunks.push(chunk);});
    res.on('error',reject);res.on('end',()=>{let text=Buffer.concat(chunks).toString('utf8').split(c.token).join('[已隐藏]');let data;try{data=JSON.parse(text);}catch{return reject(Error(`接口返回非 JSON 内容，状态 ${res.statusCode}`));}resolve({status:res.statusCode,data});});
  });req.on('timeout',()=>req.destroy(Error('接口请求超时')));req.on('error',reject);if(body)req.write(body);req.end();
});}
/* 发到本机出片服务（不需要令牌）。 */
function requestNative(base,op){return new Promise((resolve,reject)=>{
  let target;try{target=new URL(base+op.route);}catch{return reject(Error('出片服务地址不正确'));}
  const body=op.body===undefined?null:Buffer.from(JSON.stringify(op.body));
  if(body&&body.length>32*1024*1024)return reject(Error('请求内容超过 32 MB'));
  const headers={Host:target.host};
  if(body){headers['Content-Type']='application/json; charset=utf-8';headers['Content-Length']=body.length;}
  // 出片可能很久，给 30 分钟；这是等待任务状态，不是重复提交。
  const req=http.request({hostname:'127.0.0.1',port:Number(target.port),path:target.pathname,method:op.method,headers,timeout:1800000},res=>{
    const chunks=[];let size=0;res.on('data',chunk=>{size+=chunk.length;if(size>16*1024*1024){req.destroy(Error('响应内容超过 16 MB'));return;}chunks.push(chunk);});
    res.on('error',reject);res.on('end',()=>{const text=Buffer.concat(chunks).toString('utf8');let data;try{data=JSON.parse(text);}catch{return reject(Error(`出片服务返回非 JSON，状态 ${res.statusCode}`));}resolve({status:res.statusCode,data});});
  });req.on('timeout',()=>req.destroy(Error('出片服务请求超时')));req.on('error',reject);if(body)req.write(body);req.end();
});}
/* 出片服务没在跑时，把 27 组场景的可用性直接告诉 Agent，不让它瞎试。 */
const PORT_COUNTS={wall:62,feedback:10,banner:1};
const portCount=p=>PORT_COUNTS[p]||1;

/* 哪些卡支持强调色 —— 桥是纯 Node 进程，没有卡片渲染器，
   只能靠 original-params.json 这份参数清单判断。
   不能"给所有卡都塞 accent"：不支持的卡会多出一个废字段，
   用户再导出工程时看着莫名其妙。
   同步读一次就够：文件很小，每个请求都读会拖慢响应。 */
let CARD_PARAMS = null;
function loadCardParams() {
  if (CARD_PARAMS) return CARD_PARAMS;
  try {
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'original-params.json');
    CARD_PARAMS = JSON.parse(readFileSync(file, 'utf8'));
  } catch { CARD_PARAMS = {}; }
  return CARD_PARAMS;
}
function cardSupportsAccent(kind) {
  const def = loadCardParams()[kind];
  if (!def || !Array.isArray(def.params)) return false;
  return def.params.some(p => p.key === 'accent');
}

async function nativeScenesFallback(){
  const file=path.join(path.dirname(fileURLToPath(import.meta.url)),'original-contract.json');
  const contract=JSON.parse(await fs.readFile(file,'utf8'));
  return contract.scenes.map(s=>{
    const ports=s.mediaPorts||[];
    return {
      id:s.id,name:s.name,duration:s.duration,fieldCount:(s.fields||[]).length,
      needsMedia:ports.length>0,mediaPorts:ports,
      mediaCounts:Object.fromEntries(ports.map(p=>[p,portCount(p)])),
      mediaTotal:ports.reduce((n,p)=>n+portCount(p),0),
      note:ports.length?('需要 '+ports.reduce((n,p)=>n+portCount(p),0)+' 个图片或视频素材，可用演示素材补齐'):'填文字即可出片',
    };
  });
}
let connectionFile=null,nativeUrl=null;
try{nativeUrl=nativeBase();}catch(e){console.error(e.message);process.exit(1);}
try{connectionFile=connectionPath();}catch(e){console.error(e.message);process.exit(1);}
if(!nativeUrl&&!connectionFile){console.error('请至少提供 --native <出片服务地址> 或 --connection <连接文件路径>');process.exit(1);}
if(connectionFile){try{await loadConnection(connectionFile);}catch(e){console.error(e.message);process.exit(1);}}
let initialized=false,nativeActive=false,desktopActive=false;
const seen=new Map();
const out=x=>process.stdout.write(JSON.stringify(x)+'\n');
const error=(id,code,message)=>({jsonrpc:'2.0',id,error:{code,message}});
const toolError=message=>({content:[{type:'text',text:message}],isError:true});
async function call(name,args){
  let op;try{op=input(name,args);}catch(e){return toolError(e.message);}
  // 出片与导出都只提交一次，防止 Agent 重试造成重复任务。
  if(op.native&&name==='native-render'){
    if(nativeActive)return toolError('已有出片请求正在提交，请先用 native-status 查询');
    nativeActive=true;
  }
  if(!op.native&&name==='render'){
    if(desktopActive)return toolError('已有导出请求正在提交，请先查询现有任务');
    desktopActive=true;
  }
  let submitted=false;
  try{
    if(op.native){
      if(!nativeUrl){
        if(name==='native-scenes')return {content:[{type:'text',text:JSON.stringify(await nativeScenesFallback())}]};
        return toolError('出片服务没有启动。请先运行：node assets/native-render.mjs --template <模板包目录> --chrome <浏览器路径>，或用 --native 指定地址');
      }
      try{
        submitted=true;
        const {status,data}=await requestNative(nativeUrl,op);
        return {content:[{type:'text',text:JSON.stringify(data)}],...(status<200||status>=300||data?.ok===false?{isError:true}:{})};
      }catch(e){
        if(name==='native-scenes')return {content:[{type:'text',text:JSON.stringify(await nativeScenesFallback())}]};
        return toolError(`出片服务调用失败：${e.message}${name==='native-render'&&submitted?'；任务可能已提交，请先用 native-status 查询，勿重复提交':''}`);
      }
    }
    if(!connectionFile)return toolError('没有配置桌面软件连接文件。这一项需要 --connection，或改用 native- 前缀的工具，它们不需要桌面软件');
    const c=await loadConnection(connectionFile);submitted=true;
    const {status,data}=await request(c,op);
    return {content:[{type:'text',text:JSON.stringify(data)}],...(status<200||status>=300||data?.ok===false?{isError:true}:{})};
  }catch(e){
    return toolError(`接口调用失败：${e.message}${name==='render'&&submitted?'；导出可能已提交，请先在程序中检查任务，勿重复启动':''}`);
  }
  finally{
    if(name==='native-render')nativeActive=false;
    if(name==='render')desktopActive=false;
  }
}
async function dispatch(msg){
  if(!isObj(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'||(own(msg,'id')&&!(typeof msg.id==='string'||typeof msg.id==='number'||msg.id===null)))return error(null,-32600,'Invalid Request');
  const hasId=own(msg,'id');if(!hasId){return;}
  const id=msg.id;
  if(msg.method==='initialize'){
    if(initialized)return error(id,-32600,'Already initialized');
    if(!isObj(msg.params)||typeof msg.params.protocolVersion!=='string'||!isObj(msg.params.capabilities)||!isObj(msg.params.clientInfo))return error(id,-32602,'Invalid params');
    initialized=true;return {jsonrpc:'2.0',id,result:{protocolVersion:supported.includes(msg.params.protocolVersion)?msg.params.protocolVersion:supported[0],capabilities:{tools:{listChanged:false}},serverInfo:{name:'gongzi-agent-bridge',version:'1.0.0'}}};
  }
  if(!initialized)return error(id,-32002,'Server not initialized');
  if(msg.method==='ping')return {jsonrpc:'2.0',id,result:{}};
  if(msg.method==='tools/list')return {jsonrpc:'2.0',id,result:{tools}};
  if(msg.method==='tools/call'){
    if(!isObj(msg.params)||typeof msg.params.name!=='string'||(own(msg.params,'arguments')&&!isObj(msg.params.arguments)))return error(id,-32602,'Invalid params');
    return {jsonrpc:'2.0',id,result:await call(msg.params.name,msg.params.arguments??{})};
  }
  return error(id,-32601,'Method not found');
}
readline.createInterface({input:process.stdin,crlfDelay:Infinity}).on('line',line=>{
  let msg;try{msg=JSON.parse(line);}catch{out(error(null,-32700,'Parse error'));return;}
  // A repeated request id never submits a second operation, including render.
  if(isObj(msg)&&own(msg,'id')&&(typeof msg.id==='string'||typeof msg.id==='number'||msg.id===null)){
    const key=typeof msg.id+':'+String(msg.id);
    if(seen.has(key)){out(error(msg.id,-32600,'Duplicate request id'));return;}
    seen.set(key,true);
  }
  Promise.resolve(dispatch(msg)).then(x=>{if(x)out(x);}).catch(()=>{if(isObj(msg)&&own(msg,'id'))out(error(msg.id,-32603,'Internal error'));});
});
