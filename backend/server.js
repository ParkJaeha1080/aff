require("dotenv").config();
const express = require("express");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const app = express();
const PORT = Number(process.env.PORT || 8787);
const allowed = (process.env.CORS_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
app.use(cors({origin(origin, cb) {
  if (!origin || allowed.includes(origin)) return cb(null, true);
  cb(new Error("CORS origin not allowed"));
}}));
app.use(express.json({limit:"2mb"}));
app.use("/api/", rateLimit({windowMs:60000, limit:30}));
const providers = [
 {id:"gemini",name:"Google Gemini",kind:"gemini",key:()=>process.env.GEMINI_API_KEY,base:"https://generativelanguage.googleapis.com/v1beta",free:["gemini-2.5-flash","gemini-2.5-flash-lite"]},
 {id:"groq",name:"Groq",key:()=>process.env.GROQ_API_KEY,base:"https://api.groq.com/openai/v1",free:["openai/gpt-oss-120b","openai/gpt-oss-20b","llama-3.3-70b-versatile","llama-3.1-8b-instant"]},
 {id:"openrouter",name:"OpenRouter",key:()=>process.env.OPENROUTER_API_KEY,base:"https://openrouter.ai/api/v1",free:null},
 {id:"ollama",name:"Ollama (local)",base:()=>((process.env.OLLAMA_BASE_URL||"http://127.0.0.1:11434").replace(/\/$/,"")+"/v1"),free:null,local:true}
];
const base = p => typeof p.base === "function" ? p.base() : p.base;
let cache={at:0,models:[]};
async function providerModels(p) {
 if (!p.local && !p.key()) return [];
 if (p.id==="gemini") {
  const u=new URL(p.base+"/models");u.searchParams.set("key",p.key());
  const r=await fetch(u);if(!r.ok)throw Error("Gemini catalog error");
  const d=await r.json();
  const live=new Map((d.models||[]).filter(x=>(x.supportedGenerationMethods||[]).includes("generateContent")).map(x=>[x.name.replace(/^models\\//,""),x]));
  return p.free.filter(id=>live.has(id)).map(id=>({id,name:live.get(id).displayName||id}));
 }
 const headers=p.key()?{Authorization:"Bearer "+p.key()}:{};
 const r=await fetch(base(p)+"/models",{headers});if(!r.ok)throw Error(p.name+" catalog error");
 const d=await r.json(), entries=(d.data||d.models||[]).map(x=>({id:x.id||x.name,name:x.name||x.id}));
 if(p.id==="openrouter")return entries.filter(x=>x.id.endsWith(":free") || (d.data||[]).some(y=>y.id===x.id&&y.pricing&&y.pricing.prompt==="0"&&y.pricing.completion==="0"));
 if(p.local)return entries;
 return entries.filter(x=>(p.free||[]).includes(x.id));
}
async function models(force) {
 if(!force && Date.now()-cache.at<300000)return cache.models;
 const all=[];
 await Promise.all(providers.map(async p=>{try{(await providerModels(p)).forEach(m=>all.push({id:p.id+":"+m.id,name:m.name,provider:p.name,providerId:p.id,modelId:m.id}));}catch(e){console.warn(p.id,e.message);}}));
 cache={at:Date.now(),models:all};return all;
}
app.get("/api/health",(q,s)=>s.json({ok:true}));
app.get("/api/models",async(q,s)=>{try{s.json({models:await models(q.query.refresh==="1"),freeOnly:true});}catch(e){s.status(502).json({error:e.message});}});
async function chat(p,m,msgs) {
 if(p.kind==="gemini") {
  const system=msgs.filter(x=>x.role==="system").map(x=>x.content).join("\n");
  const contents=msgs.filter(x=>x.role!=="system").map(x=>({role:x.role==="assistant"?"model":"user",parts:[{text:x.content}]}));
  const body={contents,generationConfig:{temperature:0.7}};
  if(system)body.systemInstruction={parts:[{text:system}]};
  const u=base(p)+"/models/"+encodeURIComponent(m.modelId)+":generateContent?key="+encodeURIComponent(p.key());
  const r=await fetch(u,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const d=await r.json();if(!r.ok)throw Error(d.error?.message||"Gemini request failed");
  return {reply:(d.candidates?.[0]?.content?.parts||[]).map(x=>x.text||"").join(""),usage:{total_tokens:d.usageMetadata?.totalTokenCount||0}};
 }
 const headers={"Content-Type":"application/json"};
 if(p.key())headers.Authorization="Bearer "+p.key();
 if(p.id==="openrouter"){headers["HTTP-Referer"]=process.env.SITE_URL||"https://github.com/";headers["X-Title"]="AI Hub";}
 const r=await fetch(base(p)+"/chat/completions",{method:"POST",headers,body:JSON.stringify({model:m.modelId,messages:msgs,temperature:0.7})});
 const d=await r.json();if(!r.ok)throw Error(d.error?.message||"Provider request failed");
 return {reply:d.choices?.[0]?.message?.content||"",usage:d.usage||null};
}
app.post("/api/chat",async(q,s)=>{
 try{
  const all=await models(false),chosen=all.find(x=>x.id===q.body.model);
  if(!chosen)return s.status(400).json({error:"Select a listed free model."});
  const msgs=q.body.messages;
  if(!Array.isArray(msgs)||!msgs.length||msgs.length>50)throw Error("Invalid conversation length");
  const clean=msgs.map(x=>{if(!["user","assistant","system"].includes(x.role))throw Error("Invalid role");return {role:x.role,content:String(x.content||"").slice(0,50000)};});
  const p=providers.find(x=>x.id===chosen.providerId),out=await chat(p,chosen,clean);
  s.json({reply:out.reply,model:chosen.id,modelName:chosen.name,provider:chosen.provider,usage:out.usage});
 }catch(e){s.status(502).json({error:e.message});}
});
app.listen(PORT,()=>console.log("AI Hub API listening on "+PORT));
