import assert from 'node:assert/strict';
import {
  normalizeReaderMessages, extractProviderResponse, buildRetryPlan, cleanReaderOutput,
} from '../src/lib/requestPipeline';
import { closeTruncatedJson, stripKnownTrailingBlocks } from '../src/lib/responseRecovery';
import {
  EMPTY_CHARACTER_MEMORY, upsertCharacterMemory, recallCharacterMemories,
  setCharacterMemoryLocked, deleteCharacterMemory,
} from '../src/lib/characterMemory';
import type { CharacterCard } from '../src/types';
import { parseExtractedCharacters, parseCharacterUpdatesFromRaw } from '../src/lib/characterExtractor';
import { buildProviderRequest } from '../src/lib/providerProtocols';
import { clearRunHistory, createRunRecord, finishRunRecord, loadRunHistory, saveRunHistory } from '../src/lib/runHistory';

const normalized = normalizeReaderMessages([
  { role:'assistant', content:null, tool_calls:[{id:'call-1',type:'function',function:{name:'lookup',arguments:'{"q":"x"}'}}] },
  { role:'tool', tool_call_id:'call-1', content:'done' },
  { role:'invalid', content:'ignored' },
]);
assert.equal(normalized.length,2);
assert.equal((normalized[0].tool_calls?.[0] as {id:string}).id,'call-1');

const openai = extractProviderResponse({choices:[{finish_reason:'stop',message:{content:'hello'}}]});
assert.equal(openai.outcome,'success');
assert.equal(openai.text,'hello');
const gemini = extractProviderResponse({candidates:[{finishReason:'STOP',content:{parts:[{text:'gemini'}]}}]});
assert.equal(gemini.text,'gemini');
const geminiBlocked = extractProviderResponse({promptFeedback:{blockReason:'SAFETY'}});
assert.equal(geminiBlocked.outcome,'refusal');
const responsesIncomplete = extractProviderResponse({status:'incomplete',incomplete_details:{reason:'max_output_tokens'},output_text:'partial'});
assert.equal(responsesIncomplete.outcome,'truncated');
const anthropic = extractProviderResponse({stop_reason:'end_turn',content:[{type:'text',text:'claude'}]});
assert.equal(anthropic.text,'claude');
const responses = extractProviderResponse({output_text:'responses'});
assert.equal(responses.text,'responses');
const refusal = extractProviderResponse({choices:[{message:{content:'I cannot help generate that.'}}]});
assert.equal(refusal.outcome,'refusal');
const tool = extractProviderResponse({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'1'}]}}]});
assert.equal(tool.outcome,'tool-call');
const recoveredTool = extractProviderResponse({choices:[{message:{tool_calls:[{id:'2',type:'function',function:{name:'lookup',arguments:'{\"x\":1'}}]}}]});
assert.equal(JSON.parse(((recoveredTool.toolCalls[0] as {function:{arguments:string}}).function.arguments)).x,1);
const protocolMessages = normalizeReaderMessages([
  {role:'system',content:'system prompt'},
  {role:'user',content:'hello'},
  {role:'assistant',content:null,tool_calls:[{id:'tool-1',type:'function',function:{name:'lookup',arguments:'{"x":1}'}}]},
  {role:'tool',tool_call_id:'tool-1',name:'lookup',content:'result'},
]);
const openaiRequest = buildProviderRequest({protocol:'openai',baseUrl:'https://example.com/v1',apiKey:'key',model:'m',messages:protocolMessages,temperature:0.2,maxTokens:100});
assert.equal(openaiRequest.endpoint,'https://example.com/v1/chat/completions');
assert.equal((openaiRequest.body.messages as unknown[]).length,4);
const responsesRequest = buildProviderRequest({protocol:'responses',baseUrl:'https://example.com/v1',apiKey:'key',model:'m',messages:protocolMessages,temperature:0.2,maxTokens:100});
assert.equal(responsesRequest.endpoint,'https://example.com/v1/responses');
assert.ok((responsesRequest.body.input as unknown[]).some((item) => (item as {type?:string}).type === 'function_call_output'));
const geminiRequest = buildProviderRequest({protocol:'gemini',baseUrl:'https://generativelanguage.googleapis.com',apiKey:'key',model:'gemini-test',messages:protocolMessages,temperature:0.2,maxTokens:100});
assert.match(geminiRequest.endpoint,/models\/gemini-test:generateContent$/);
assert.equal((geminiRequest.body.contents as unknown[]).length,3);
const anthropicRequest = buildProviderRequest({protocol:'anthropic',baseUrl:'https://api.anthropic.com',apiKey:'key',model:'claude-test',messages:protocolMessages,temperature:0.2,maxTokens:100});
assert.equal(anthropicRequest.endpoint,'https://api.anthropic.com/v1/messages');
assert.ok((anthropicRequest.body.messages as unknown[]).length >= 2);

const retry = buildRetryPlan({attempt:0,maxTokens:1000,outcome:'truncated'});
assert.equal(retry.retry,true);
assert.ok(retry.maxTokens>1000);
assert.equal(cleanReaderOutput('story\n<tw-postscript>internal</tw-postscript>'),'story');

const recovered = closeTruncatedJson('{"ok":true');
assert.equal(recovered.changed,true);
assert.deepEqual(JSON.parse(recovered.text),{ok:true});
assert.equal(stripKnownTrailingBlocks('正文\n<xxs-npc-memo>memo</xxs-npc-memo>').text,'正文');

const extracted = parseExtractedCharacters('[{"name":"Alice","aliases":["A"],"appearanceTags":"silver hair","gender":"female","personality":"calm","history":"grew up in the north","status":"travelling"}]',[]);
assert.equal(extracted[0].personality,'calm');
assert.equal(extracted[0].status,'travelling');
const updated = parseCharacterUpdatesFromRaw('{"characters":[{"name":"Alice","aliases":["A"],"appearanceTags":"silver hair","gender":"female","personality":"calm","history":"grew up in the north","status":"travelling"}]}',[]);
assert.equal(updated[0].history,'grew up in the north');
const card:CharacterCard={id:'c1',name:'Alice',aliases:['A'],appearanceTags:'silver hair',bookId:'book1',note:'heroine'};
let memory=upsertCharacterMemory(EMPTY_CHARACTER_MEMORY,{bookId:'book1',character:card,chapterIndex:1,changes:{personality:'calm',gender:'female',history:'grew up in the north',status:'travelling'},summary:'first appearance'});
assert.equal(recallCharacterMemories(memory,'book1',2).length,1);
memory=setCharacterMemoryLocked(memory,'book1','c1',true);
memory=upsertCharacterMemory(memory,{bookId:'book1',character:card,chapterIndex:3,changes:{personality:'angry'}});
assert.equal(memory.records[0].personality,'calm');
assert.equal(memory.records[0].gender,'female');
assert.equal(memory.records[0].status,'travelling');
memory=deleteCharacterMemory(memory,'book1','c1');
assert.equal(memory.records.length,0);
const storage = new Map<string,string>();
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:(key:string)=>storage.get(key)??null,
  setItem:(key:string,value:string)=>{storage.set(key,value);},
  removeItem:(key:string)=>{storage.delete(key);},
}});
let history=loadRunHistory();
const runA=createRunRecord(history,{kind:'test',attempts:0});
history=runA.history;
const runB=createRunRecord(history,{kind:'test',attempts:0});
history=runB.history;
saveRunHistory(history);
assert.equal(loadRunHistory().records.find(r=>r.id===runA.record.id)?.status,'running');
assert.equal(loadRunHistory(true).records.find(r=>r.id===runA.record.id)?.status,'interrupted');
history=finishRunRecord(loadRunHistory(),runA.record.id,{status:'success'});
assert.equal(history.records.find(r=>r.id===runA.record.id)?.status,'success');
assert.equal(history.records.find(r=>r.id===runB.record.id)?.status,'running');
saveRunHistory(history);
clearRunHistory();
const remainingRuns = loadRunHistory().records;
assert.equal(remainingRuns.some(r=>r.id===runA.record.id),false);
assert.equal(remainingRuns.some(r=>r.id===runB.record.id),true);
console.log('request pipeline, response recovery, and character memory tests passed');
