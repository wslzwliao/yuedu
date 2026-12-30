import type { PipelineMessage } from './requestPipeline.ts';

export type ProviderProtocol = 'openai' | 'responses' | 'gemini' | 'anthropic';
export interface ProviderRequestInput {
  protocol: ProviderProtocol; baseUrl: string; apiKey: string; model: string;
  messages: PipelineMessage[]; temperature: number; maxTokens: number;
  reasoningEffort?: string; jsonMode?: boolean;
  tools?: Array<Record<string, unknown>>; toolChoice?: unknown;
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
function geminiSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(geminiSchema);
  if (!value || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(source)) {
    if (key === 'additionalProperties') continue;
    result[key] = key === 'type' && typeof item === 'string' ? item.toUpperCase() : geminiSchema(item);
  }
  return result;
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
function responsesContent(content:unknown):unknown {
  if(typeof content==='string')return content;
  if(!Array.isArray(content))return '';
  const parts: Record<string,unknown>[] = [];
  for(const raw of content){
    if(!raw||typeof raw!=='object')continue;
    const p=raw as Record<string,unknown>;
    if(typeof p.text==='string'){parts.push({type:'input_text',text:p.text});continue;}
    if(p.type==='image_url'&&p.image_url&&typeof p.image_url==='object'){
      const image=p.image_url as Record<string,unknown>;
      if(typeof image.url==='string'&&(image.url.startsWith('https://')||image.url.startsWith('http://')||image.url.startsWith('data:image/'))){
        parts.push({type:'input_image',image_url:image.url,...(typeof image.detail==='string'?{detail:image.detail}:{})});
      }
    }
  }
  return parts;
}

/** Convert the provider-neutral message representation to Responses API input items. */
export function responsesInputFromMessages(messages: PipelineMessage[]): Record<string,unknown>[] {
  const inputItems: Record<string,unknown>[] = [];
  for (const message of messages) {
    if (message.role === 'tool' || message.role === 'function') {
      if (message.tool_call_id) inputItems.push({
        type:'function_call_output',
        call_id:message.tool_call_id,
        output:textOf(message.content),
      });
      continue;
    }
    const content = responsesContent(message.content);
    if (content && (typeof content === 'string' ? content.length > 0 : Array.isArray(content) && content.length > 0)) {
      inputItems.push({role:message.role,content});
    }
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      for (const rawCall of message.tool_calls) {
        if (!rawCall || typeof rawCall !== 'object') continue;
        const call = rawCall as Record<string,unknown>;
        const fn = call.function as Record<string,unknown>|undefined;
        if (typeof call.id === 'string' && typeof fn?.name === 'string' && typeof fn.arguments === 'string') {
          inputItems.push({type:'function_call',call_id:call.id,name:fn.name,arguments:fn.arguments});
        }
      }
    }
  }
  return inputItems;
}
function anthropicContent(content:unknown):unknown {
  if(typeof content==='string')return content;
  if(!Array.isArray(content))return '';
  const result: Record<string,unknown>[] = [];
  for(const raw of content){
    if(!raw||typeof raw!=='object')continue;
    const p=raw as Record<string,unknown>;
    if(typeof p.text==='string'){result.push({type:'text',text:p.text});continue;}
    if(p.type==='image_url'&&p.image_url&&typeof p.image_url==='object'){
      const url=(p.image_url as Record<string,unknown>).url;
      if(typeof url==='string'){
        const m=url.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
        if(m)result.push({type:'image',source:{type:'base64',media_type:m[1],data:m[2]}});
      }
    }
  }
  return result;
}
/** Convert provider-neutral messages back to Anthropic's native message/content-block schema. */
export function anthropicMessagesFromPipeline(messages: PipelineMessage[]): Record<string,unknown>[] {
  const chat: Array<Record<string,unknown>> = [];
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (message.role === 'tool' || message.role === 'function') {
      const results: Record<string,unknown>[] = [];
      while (index < messages.length && (messages[index].role === 'tool' || messages[index].role === 'function')) {
        const result = messages[index];
        if (result.tool_call_id) results.push({
          type:'tool_result',
          tool_use_id:result.tool_call_id,
          content:textOf(result.content),
        });
        index++;
      }
      index--;
      if (results.length) chat.push({role:'user',content:results});
      continue;
    }
    if (message.role !== 'user' && message.role !== 'assistant') continue;
    const content = anthropicContent(message.content);
    const blocks = Array.isArray(content) ? [...content] : (content ? [{type:'text',text:content}] : []);
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      for (const rawCall of message.tool_calls) {
        if (!rawCall || typeof rawCall !== 'object') continue;
        const call = rawCall as Record<string,unknown>, fn = call.function as Record<string,unknown>|undefined;
        if (typeof call.id === 'string' && typeof fn?.name === 'string') {
          let args: unknown = {};
          try { args = typeof fn.arguments === 'string' ? JSON.parse(fn.arguments) : {}; } catch { args = {}; }
          blocks.push({
            type:'tool_use',
            id:call.id,
            name:fn.name,
            input:args,
            ...(call.cache_control && typeof call.cache_control === 'object' ? {cache_control:call.cache_control} : {}),
          });
        }
      }
    }
    chat.push({role:message.role,content:blocks.length?blocks:''});
  }
  return chat;
}
export function anthropicSystemFromPipeline(messages: PipelineMessage[]): string {
  return messages
    .filter(message => message.role === 'system' || message.role === 'developer')
    .map(message => textOf(message.content))
    .filter(Boolean)
    .join('\n\n');
}
function bearer(apiKey:string):Record<string,string>{
  return apiKey.trim()?{Authorization:'Bearer '+apiKey.trim().replace(/^Bearer\s+/i,'')}:{};
}
export function buildProviderRequest(input:ProviderRequestInput):ProviderRequest {
  const {protocol,baseUrl,apiKey,model,messages,temperature,maxTokens,reasoningEffort,jsonMode,tools,toolChoice}=input;
  const base=trimBase(baseUrl);
  if(protocol==='openai'){
    const url=base.endsWith('/chat/completions')?base:base.endsWith('/v1')?base+'/chat/completions':base+'/v1/chat/completions';
    const body:Record<string,unknown>={model,messages,temperature,max_tokens:maxTokens,stream:false};
    if(reasoningEffort)body.reasoning_effort=reasoningEffort;
    if(jsonMode)body.response_format={type:'json_object'};
    if (tools?.length) body.tools = tools;
    if (toolChoice !== undefined) body.tool_choice = toolChoice;
    return {endpoint:url,headers:{'Content-Type':'application/json',...bearer(apiKey)},body};
  }
  if(protocol==='responses'){
    const url=base.endsWith('/responses')?base:base.endsWith('/v1')?base+'/responses':base+'/v1/responses';
    const inputItems = responsesInputFromMessages(messages);
    const body:Record<string,unknown>={model,input:inputItems,max_output_tokens:maxTokens,temperature};
    if(reasoningEffort)body.reasoning={effort:reasoningEffort};
    if(jsonMode)body.text={format:{type:'json_object'}};
    const responseTools = (tools || []).flatMap((raw) => {
      const fn = raw?.function as Record<string, unknown> | undefined;
      if (raw?.type !== 'function' || typeof fn?.name !== 'string') return [];
      return [{ type:'function', name:fn.name, description:fn.description, parameters:fn.parameters }];
    });
    if (responseTools.length) body.tools = responseTools;
    if (toolChoice === 'auto' || toolChoice === 'none' || toolChoice === 'required') body.tool_choice = toolChoice;
    else if (toolChoice && typeof toolChoice === 'object') {
      const choice = toolChoice as Record<string, unknown>;
      const fn = choice.function as Record<string, unknown> | undefined;
      if (typeof fn?.name === 'string') body.tool_choice = { type:'function', name:fn.name };
    }
    return {endpoint:url,headers:{'Content-Type':'application/json',...bearer(apiKey)},body};
  }
  if(protocol==='anthropic'){
    const system=anthropicSystemFromPipeline(messages);
    const chat=anthropicMessagesFromPipeline(messages);
    const body:Record<string,unknown>={model,max_tokens:maxTokens,messages:chat,temperature};
    if(system)body.system=system;
    const anthropicTools = (tools || []).flatMap((raw) => {
      const fn = raw?.function as Record<string, unknown> | undefined;
      if (raw?.type !== 'function' || typeof fn?.name !== 'string') return [];
      return [{ name:fn.name, description:fn.description, input_schema:fn.parameters }];
    });
    if (anthropicTools.length) body.tools = anthropicTools;
    if (toolChoice === 'auto') body.tool_choice = { type:'auto' };
    else if (toolChoice && typeof toolChoice === 'object') {
      const choice = toolChoice as Record<string, unknown>;
      const fn = choice.function as Record<string, unknown> | undefined;
      if (typeof fn?.name === 'string') body.tool_choice = { type:'tool', name:fn.name };
    }
    return {endpoint:endpoint(base,'/v1/messages'),headers:{'Content-Type':'application/json','anthropic-version':'2023-06-01',...(apiKey.trim()?{'x-api-key':apiKey.trim()}:{})},body};
  }
  const system=messages.filter(m=>m.role==='system'||m.role==='developer').map(m=>textOf(m.content)).filter(Boolean).join('\n\n');
  const contents: Array<Record<string,unknown>> = [];
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (message.role === 'system' || message.role === 'developer') continue;
    if (message.role === 'tool' || message.role === 'function') {
      // Gemini correlates function responses by function name, not the OpenAI call ID.
      // Consecutive tool results belong in one user turn with multiple functionResponse parts.
      const responseParts: Record<string,unknown>[] = [];
      while (index < messages.length && (messages[index].role === 'tool' || messages[index].role === 'function')) {
        const result = messages[index];
        responseParts.push({
          functionResponse:{
            name:result.name || 'tool',
            response:{result:textOf(result.content)},
          },
        });
        index++;
      }
      index--;
      if (responseParts.length) contents.push({role:'user',parts:responseParts});
      continue;
    }
    const parts = message.role === 'assistant' && typeof message.content === 'string' && !message.content.trim()
      ? []
      : geminiParts(message.content);
    if (message.role === 'assistant' && Array.isArray(message.tool_calls)) {
      for (const rawCall of message.tool_calls) {
        if (!rawCall || typeof rawCall !== 'object') continue;
        const call = rawCall as Record<string,unknown>, fn = call.function as Record<string,unknown>|undefined;
        if (typeof fn?.name === 'string') {
          let args: unknown = {};
          try { args = typeof fn.arguments === 'string' ? JSON.parse(fn.arguments) : {}; } catch { args = {}; }
          parts.push({
            functionCall:{name:fn.name,args},
            ...(typeof call.thoughtSignature === 'string' ? {thoughtSignature:call.thoughtSignature} : {}),
          });
        }
      }
    }
    contents.push({role:message.role==='assistant'?'model':'user',parts});
  }
  const body:Record<string,unknown>={contents,generationConfig:{temperature,maxOutputTokens:maxTokens}};
  if(system)body.systemInstruction={parts:[{text:system}]};
  if(jsonMode)(body.generationConfig as Record<string,unknown>).responseMimeType='application/json';
  const geminiDeclarations = (tools || []).flatMap((raw) => {
    const fn = raw?.function as Record<string, unknown> | undefined;
    if (raw?.type !== 'function' || typeof fn?.name !== 'string') return [];
    return [{ name:fn.name, description:fn.description, parameters:geminiSchema(fn.parameters) }];
  });
  if (geminiDeclarations.length) {
    body.tools = [{ functionDeclarations:geminiDeclarations }];
    const choice = toolChoice && typeof toolChoice === 'object' ? toolChoice as Record<string, unknown> : null;
    const fn = choice?.function as Record<string, unknown> | undefined;
    const forcedName = typeof fn?.name === 'string' ? fn.name : '';
    body.toolConfig = { functionCallingConfig: forcedName
      ? { mode:'ANY', allowedFunctionNames:[forcedName] }
      : { mode:'AUTO' } };
  }
  const url=base.includes(':generateContent')?base:base.endsWith('/v1beta')?base+'/models/'+encodeURIComponent(model)+':generateContent':base+'/v1beta/models/'+encodeURIComponent(model)+':generateContent';
  return {endpoint:url,headers:{'Content-Type':'application/json',...(apiKey.trim()?{'x-goog-api-key':apiKey.trim()}:{})},body};
}
