require("dotenv").config();
const express=require("express"),cors=require("cors"),rateLimit=require("express-rate-limit");
const app=express(),PORT=Number(process.env.PORT||8787);
const origins=(process.env.CORS_ORIGINS||"").split(",").map(x=>x.trim()).filter(Boolean);
app.use(cors({origin:(o,cb)=>!o||origins.includes(o)?cb(null,true):cb(new Error("CORS origin not allowed"))}));
app.use(express.json({limit:"2mb"}));app.use("/api/",rateLimit({windowMs:60000,limit:30}));
const providers=[
{id:"gemini",name:"Google Gemini",kind:"gemini",key:()=>process.env.GEMINI_API_KEY,base:"https://generativelanguage.googleapis.com/v1beta",free:["gemini-2.5-flash","gemini-2.5-flash-lite"]},
{id:"groq",name:"Groq",key:()=>process.env.GROQ_API_KEY,base:"https://api.groq.com/openai/v1",free:["openai/gpt-oss-120b","openai/gpt-oss-20b","llama-3.3-70b-versatile","llama-3.1-8b-instant"]},
{id:"openrouter",name:"OpenRouter",key:()=>process.env.OPENROUTER_API_KEY,base:"https://openrouter.ai/api/v1"},
{id:"ollama",name:"Ollama (local)",base:()=>((process.env.OLLAMA_BASE_URL||"http://127.0.0.1:11434").replace(/\/$/,"")+"/v1"),local:true}
];
const base=p=>typeof p.base==="function"?p.base():p.base;let cache={at:0,models:[]};
async function discover(p){
 if(!p.local&&!p.key())return [];
 if(p.id==="gemini"){
  const u=new URL(p.base+"/models");u.searchParams.set("key",p.key());const r=await fetch(u);if(!r.ok)throw Error("Gemini model list unavailable");
  const d=await r.json(),live=new Map((d.models||[]).filter(x=>(x.supportedGenerationMethods||[]).includes("generateContent")).map(x=>[x.name.replace("models/",""),x]));
  return p.free.filter(id=>live.has(id)).map(id=>({id,name:live.get(id).displayName||id}));
 }
 const r=await fetch(base(p)+"/models",{headers:p.key()?{Authorization:"Bearer "+p.key()}:{}});
 if(!r.ok)throw Error(p.name+" model list unavailable");const d=await r.json(),entries=d.data||d.models||[];
 if(p.id==="openrouter")return entries.filter(x=>String(x.id).endsWith(":free")||(x.pricing&&x.pricing.prompt==="0"&&x.pricing.completion==="0")).map(x=>({id:x.id,name:x.name||x.id}));
 if(p.local)return entries.map(x=>({id:x.id||x.name,name:x.name||x.id}));
 const allow=new Set(p.free||[]);return entries.filter(x=>allow.has(x.id)).map(x=>({id:x.id,name:x.name||x.id}));
}
async function listModels(force=false){
 if(!force&&Date.now()-cache.at<300000)return cache.models;const all=[];
 await Promise.all(providers.map(async p=>{try{(await discover(p)).forEach(m=>all.push({id:p.id+":"+m.id,name:m.name,provider:p.name,providerId:p.id,modelId:m.id}));}catch(e){console.warn(p.id,e.message);}}));
 cache={at:Date.now(),models:all};return all;
}
app.get("/api/health",(q,s)=>s.json({ok:true}));
app.get("/api/models",async(q,s)=>{try{s.json({models:await listModels(q.query.refresh==="1"),freeOnly:true});}catch(e){s.status(502).json({error:e.message});}});
async function invoke(p,m,msgs){
 if(p.kind==="gemini"){
  const sys=msgs.filter(x=>x.role==="system").map(x=>x.content).join("\n"),contents=msgs.filter(x=>x.role!=="system").map(x=>({role:x.role==="assistant"?"model":"user",parts:[{text:x.content}]})),body={contents,generationConfig:{temperature:.7}};
  if(sys)body.systemInstruction={parts:[{text:sys}]};
  const u=base(p)+"/models/"+encodeURIComponent(m.modelId)+":generateContent?key="+encodeURIComponent(p.key()),r=await fetch(u,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}),d=await r.json();
  if(!r.ok)throw Error(d.error?.message||"Gemini request failed");return {reply:(d.candidates?.[0]?.content?.parts||[]).map(x=>x.text||"").join(""),usage:{total_tokens:d.usageMetadata?.totalTokenCount||0}};
 }
 const h={"Content-Type":"application/json"};if(p.key())h.Authorization="Bearer "+p.key();
 if(p.id==="openrouter"){h["HTTP-Referer"]=process.env.SITE_URL||"https://github.com/";h["X-Title"]="AI Hub";}
 const r=await fetch(base(p)+"/chat/completions",{method:"POST",headers:h,body:JSON.stringify({model:m.modelId,messages:msgs,temperature:.7})}),d=await r.json();
 if(!r.ok)throw Error(d.error?.message||"Provider request failed");return {reply:d.choices?.[0]?.message?.content||"",usage:d.usage||null};
}
app.post("/api/chat",async(q,s)=>{
 try{
  const all=await listModels(),chosen=all.find(x=>x.id===q.body.model);if(!chosen)return s.status(400).json({error:"Select a listed free model."});
  if(!Array.isArray(q.body.messages)||!q.body.messages.length||q.body.messages.length>50)throw Error("Invalid conversation length");
  const msgs=q.body.messages.map(x=>{if(!["user","assistant","system"].includes(x.role))throw Error("Invalid role");return {role:x.role,content:String(x.content||"").slice(0,50000)};});
  const ids=(process.env.FALLBACK_MODEL_IDS||"").split(",").map(x=>x.trim()).filter(Boolean),queue=[chosen];
  if(q.body.autoFallback)ids.forEach(id=>{const m=all.find(x=>x.id===id);if(m&&!queue.some(y=>y.id===m.id))queue.push(m);});
  let last;
  for(const m of queue){try{const p=providers.find(x=>x.id===m.providerId),out=await invoke(p,m,msgs);return s.json({reply:out.reply,model:m.id,modelName:m.name,provider:m.provider,usage:out.usage,fallbackFrom:m.id!==chosen.id?chosen.name:null});}catch(e){last=e;}}
  throw last||Error("All models failed");
 }catch(e){s.status(502).json({error:e.message});}
});
app.listen(PORT,()=>console.log("AI Hub API listening on "+PORT));
