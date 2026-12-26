import type { PipelineMessage } from './requestPipeline';

export type ProviderProtocol = 'openai' | 'responses' | 'gemini' | 'anthropic';
export interface ProviderRequestInput {
  protocol: ProviderProtocol; baseUrl: string; apiKey: string; model: string;
  messages: PipelineMessage[]; temperature: number; maxTokens: number;
  reasoningEffort?: string; jsonMode?: boolean;
}
export interface ProviderRequest {
  endpoint: string; headers: Record<string,string>; body: Record<string,unknown>;
}
function trimBase(value:string):string{return value.trim().replace(/\/+$/,'');}
function endpoint(base:string,path:string):string {
  const clean=trimBase(base);
  if(clean.endsWith(path))return clean;
  if(clean.endsWith('/v1')||clean.endsWith('/v1beta'))return clean+path.replace(/^\/v1|^\/v1beta/,'');
  return clean+path;
}
function textOf(value:unknown):string {
  if(typeof value==='string')return value;
  if(!Array.isArray(value))return '';
  return value.map(part=>{
    if(!part||typeof part!=='object')return '';
    const p=part as Record<string,unknown>;
    return typeof p.text==='string'?p.text:'';
  }).filter(Boolean).join('');
}
function geminiParts(content:unknown):Record<string,unknown>[] {
  if(typeof content==='string')return [{text:content}];
  if(!Array.isArray(content))return [{text:''}];
  const parts:Record<string,unknown>[]=[];
  for(const raw of content){
    if(!raw||typeof raw!=='object')continue;
    const p=raw as Record<string,unknown>;
    if(typeof p.text==='string'){parts.push({text:p.text});continue;}
    if(p.type==='image_url'&&p.image_url&&typeof p.image_url==='object'){
      const url=(p.image_url as Record<string,unknown>).url;
      if(typeof url==='string'){
        const match=url.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
        if(match)parts.push({inlineData:{mimeType:match[1],data:match[2]}});
      }
    }
  }
  return parts;
}
function anthropicContent(content:unknown):unknown {
  if(typeof content==='string')return content;
  if(!Array.isArray(content))return '';
  return content.flatMap(raw=>{
    if(!raw||typeof raw!=='object')return [];
    const p=raw as Record<string,unknown>;
    if(typeof p.text==='string')return [{type:'text',text:p.text}];
    if(p.type==='image_url'&&p.image_url&&typeof p.image_url==='object'){
      const url=(p.image_url as Record<string,unknown>).url;
      if(typeof url==='string'){
        const m=url.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
        if(m)return [{type:'image',source:{type:'base64',media_type:m[1],data:m[2]}}];
      }
    }
    return [];
  });
}
function bearer(apiKey:string):Record<string,string>{
  return apiKey.trim()?{Authorization:'Bearer '+apiKey.trim().replace(/^Bearer\s+/i,'')}:{};
}
export function buildProviderRequest(input:ProviderRequestInput):ProviderRequest {
  const {protocol,baseUrl,apiKey,model,messages,temperature,maxTokens,reasoningEffort,jsonMode}=input;
  const base=trimBase(baseUrl);
  if(protocol==='openai'){
    const url=base.endsWith('/chat/completions')?base:base.endsWith('/v1')?base+'/chat/completions':base+'/v1/chat/completions';
    const body:Record<string,unknown>={model,messages,temperature,max_tokens:maxTokens,stream:false};
    if(reasoningEffort)body.reasoning_effort=reasoningEffort;
    if(jsonMode)body.response_format={type:'json_object'};
    return {endpoint:url,headers:{'Content-Type':'application/json',...bearer(apiKey)},body};
  }
  if(protocol==='responses'){
    const url=base.endsWith('/responses')?base:base.endsWith('/v1')?base+'/responses':base+'/v1/responses';
    const body:Record<string,unknown>={model,input:messages.map(m=>({role:m.role,content:typeof m.content==='string'?m.content:textOf(m.content)})),max_output_tokens:maxTokens,temperature};
    if(reasoningEffort)body.reasoning={effort:reasoningEffort};
    if(jsonMode)body.text={format:{type:'json_object'}};
    return {endpoint:url,headers:{'Content-Type':'application/json',...bearer(apiKey)},body};
  }
  if(protocol==='anthropic'){
    const system=messages.filter(m=>m.role==='system'||m.role==='developer').map(m=>textOf(m.content)).filter(Boolean).join('\n\n');
    const chat=messages.filter(m=>m.role==='user'||m.role==='assistant').map(m=>({role:m.role,content:anthropicContent(m.content)}));
    const body:Record<string,unknown>={model,max_tokens:maxTokens,messages:chat,temperature};
    if(system)body.system=system;
    if(reasoningEffort)body.metadata={...((body.metadata as object)||{}),user_id:'yuedu'};
    return {endpoint:endpoint(base,'/v1/messages'),headers:{'Content-Type':'application/json','anthropic-version':'2023-06-01',...(apiKey.trim()?{'x-api-key':apiKey.trim()}:{})},body};
  }
  const system=messages.filter(m=>m.role==='system'||m.role==='developer').map(m=>textOf(m.content)).filter(Boolean).join('\n\n');
  const contents=messages.filter(m=>m.role!=='system'&&m.role!=='developer').map(m=>({
    role:m.role==='assistant'?'model':'user',
    parts:geminiParts(m.content),
  }));
  const body:Record<string,unknown>={contents,generationConfig:{temperature,maxOutputTokens:maxTokens}};
  if(system)body.systemInstruction={parts:[{text:system}]};
  if(jsonMode)(body.generationConfig as Record<string,unknown>).responseMimeType='application/json';
  const url=base.includes(':generateContent')?base:base.endsWith('/v1beta')?base+'/models/'+encodeURIComponent(model)+':generateContent':base+'/v1beta/models/'+encodeURIComponent(model)+':generateContent';
  return {endpoint:url,headers:{'Content-Type':'application/json',...(apiKey.trim()?{'x-goog-api-key':apiKey.trim()}:{})},body};
}
