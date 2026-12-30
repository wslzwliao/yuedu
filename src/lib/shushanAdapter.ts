import type { CharacterCard } from '../types';

// Shushan adapter maps TwinTail NPC memo semantics onto yuedu book/chapter storage.

export type ShushanGender = 'female' | 'male' | 'neutral';
export type ShushanAlignmentCode = 'LG' | 'NG' | 'CG' | 'LN' | 'TN' | 'CN' | 'LE' | 'NE' | 'CE';
export interface ShushanMindMeta { tierCode: string; age: number | null; grade: string; note: string; }
export interface ShushanNpcMemoRevision {
  id: string; at: number; source: 'model' | 'manual' | 'import';
  chapterIndex: number; paragraphIndex: number;
  gender: ShushanGender | ''; stature: string; experience: string; persona: string; mind: ShushanMindMeta;
}
export interface ShushanNpcMemo {
  id: string; bookId: string; characterId?: string; name: string; aliases: string[];
  gender: ShushanGender | ''; stature: string; experience: string; persona: string; mind: ShushanMindMeta;
  locked: boolean; createdChapterIndex: number; lastSeenChapterIndex: number;
  lastSeenParagraphIndex: number; createdAt: number; lastSeenAt: number;
  revisions: ShushanNpcMemoRevision[];
}
export interface ShushanMemoryStore { version: 1; records: ShushanNpcMemo[]; }
export interface ShushanPersona {
  alignment: { code: ShushanAlignmentCode; label: string; description: string };
  traits: string[]; hasContrast: boolean; generatedAt: number;
}
export const EMPTY_SHUSHAN_MEMORY: ShushanMemoryStore = { version: 1, records: [] };
const MAX_RECORDS_PER_BOOK = 12, MAX_REVISIONS = 8, MAX_ALIASES = 4;
const clean = (value: unknown, max = 2000): string => typeof value === 'string' ? value.trim().slice(0, max) : '';
const emptyMind = (): ShushanMindMeta => ({ tierCode: '', age: null, grade: '', note: '' });
const alignments: Array<{code:ShushanAlignmentCode;label:string;axis:string;weight:number;description:string}> = [
  {code:'LG',label:'守序善良',axis:'good',weight:7,description:'重规矩讲原则、心怀纯粹善意，行事有清晰底线与责任感'},
  {code:'NG',label:'中立善良',axis:'good',weight:7,description:'温和向善、乐于助人，不拘泥死板规矩但始终秉持朴素好心'},
  {code:'CG',label:'混乱善良',axis:'good',weight:7,description:'自由随性、热心直爽，按自己认定的正义与直觉行事'},
  {code:'LN',label:'守序中立',axis:'neutral',weight:7,description:'按规矩、逻辑与个人准则办事，立场客观克制，不轻易站队'},
  {code:'TN',label:'绝对中立',axis:'neutral',weight:7,description:'顺其自然、随遇而安，优先关注自身当下处境与兴致'},
  {code:'CN',label:'混乱中立',axis:'neutral',weight:7,description:'随心所欲、不受约束，全凭当下兴致与一时念头跳脱行事'},
  {code:'LE',label:'守序邪恶',axis:'evil',weight:6,description:'利己且讲究规则条理，擅长借规矩、秩序与拿捏人心达成目的'},
  {code:'NE',label:'中立邪恶',axis:'evil',weight:6,description:'以自我欲望与私心为中心，行事直接利己，不在乎常规道义'},
  {code:'CE',label:'混乱邪恶',axis:'evil',weight:6,description:'肆意妄为、随性失控，凭本能冲动、占有欲或当下快感行事'},
];
const traits = [
  {name:'雌小鬼',gender:'female',aligns:['CN','CE','NE','CG']},{name:'大小姐',gender:'female',aligns:['LG','LN','LE','NG','TN']},
  {name:'假小子',gender:'female',aligns:['CG','NG','CN','TN']},{name:'痴女',gender:'female',aligns:['CN','NE','CE']},
  {name:'大女子主义',gender:'female',aligns:['LG','LN','LE','CG']},{name:'伪娘',gender:'male',aligns:['NG','CG','TN','CN','NE']},
  {name:'大少爷',gender:'male',aligns:['LG','LN','LE','NG','TN']},{name:'痴汉',gender:'male',aligns:['CN','NE','CE']},
  {name:'大男子主义',gender:'male',aligns:['LG','LN','LE','CG']},{name:'元气',gender:'all',aligns:['LG','NG','CG','CN']},
  {name:'天然呆',gender:'all',aligns:['NG','CG','TN','CN']},{name:'天然萌',gender:'all',aligns:['LG','NG','CG','TN']},
  {name:'冒失迷糊',gender:'all',aligns:['NG','CG','TN','CN']},{name:'吃货',gender:'all',aligns:['LG','NG','CG','TN','CN']},
  {name:'电波系',gender:'all',aligns:['CG','TN','CN','CE']},{name:'中二病',gender:'all',aligns:['CG','CN','CE','LE']},
  {name:'戏精',gender:'all',aligns:['CG','CN','NE','CE']},{name:'吐槽役',gender:'all',aligns:['LG','NG','CG','LN','TN','CN']},
  {name:'乐子人',gender:'all',aligns:['CG','CN','NE','CE']},{name:'傲娇',gender:'all',aligns:['LG','NG','CG','LN','TN','CN']},
  {name:'傲沉',gender:'all',aligns:['LN','TN','LE','NE']},{name:'闷骚',gender:'all',aligns:['LN','TN','LE','NE','LG']},
  {name:'优雅知性',gender:'all',aligns:['LG','NG','LN','LE']},{name:'真高岭之花',gender:'all',aligns:['LG','LN','TN','LE']},
  {name:'温柔体贴',gender:'all',aligns:['LG','NG','CG']},{name:'勇敢',gender:'all',aligns:['LG','NG','CG','LN']},
  {name:'正直',gender:'all',aligns:['LG','NG','LN']},{name:'忠诚',gender:'all',aligns:['LG','NG','LN','LE']},
  {name:'社恐怕生',gender:'all',aligns:['NG','TN','LN']},{name:'阴暗孤僻',gender:'all',aligns:['TN','CN','NE','CE']},
  {name:'自卑',gender:'all',aligns:['NG','TN','LN','NE']},{name:'废柴',gender:'all',aligns:['NG','CG','TN','CN']},
  {name:'慵懒摆烂',gender:'all',aligns:['TN','CN','NG']},{name:'厌世消极',gender:'all',aligns:['TN','CN','NE','CE']},
  {name:'随性',gender:'all',aligns:['CG','TN','CN','NG']},{name:'自我牺牲',gender:'all',aligns:['LG','NG','CG','LN']},
  {name:'病娇',gender:'all',aligns:['LE','NE','CE','CN']},{name:'狂娇',gender:'all',aligns:['CE','NE','CN']},
  {name:'地雷系',gender:'all',aligns:['CN','NE','CE','TN']},{name:'阴晴不定',gender:'all',aligns:['CN','NE','CE']},
  {name:'天然黑',gender:'all',aligns:['CN','LE','NE','CE']},{name:'绿茶',gender:'all',aligns:['LE','NE','CN']},
  {name:'心机',gender:'all',aligns:['LN','LE','NE']},{name:'愉悦犯',gender:'all',aligns:['CN','NE','CE','LE']},
  {name:'抖S',gender:'all',aligns:['LE','NE','CE','CN']},{name:'抖M',gender:'all',aligns:['TN','CN','NG','NE']},
  {name:'控制欲',gender:'all',aligns:['LN','LE','NE']},{name:'轻浮',gender:'all',aligns:['CG','CN','NE','CE']},
  {name:'缺乏羞耻心',gender:'all',aligns:['CN','CE','NE']},{name:'冷酷冷血',gender:'all',aligns:['LN','LE','NE','CE']},
  {name:'情感淡漠',gender:'all',aligns:['LN','TN','LE','NE']},{name:'无世俗常识',gender:'all',aligns:['TN','CN','CG','CE']},
  {name:'无伦理观',gender:'all',aligns:['NE','CE','LE']},{name:'暴力狂',gender:'all',aligns:['CE','NE','CN']},
  {name:'嗜血',gender:'all',aligns:['CE','NE']},{name:'疯癫',gender:'all',aligns:['CE','CN']},
] as const;

function normalizeGender(value: unknown): ShushanGender | '' {
  const text = clean(value, 12).toLowerCase();
  if (new Set<string>(['女','女性','female','f']).has(text)) return 'female';
  if (new Set<string>(['男','男性','male','m']).has(text)) return 'male';
  if (new Set<string>(['中性','未知','neutral','other']).has(text)) return 'neutral';
  return '';
}
function normalizeMind(value: unknown): ShushanMindMeta {
  if (!value || typeof value !== 'object') return emptyMind();
  const row = value as Record<string, unknown>;
  const age = Number(row.age);
  return { tierCode: clean(row.tierCode, 12), age: Number.isInteger(age) && age > 0 && age < 130 ? age : null, grade: clean(row.grade, 24), note: clean(row.note, 500) };
}
export function normalizeShushanMemory(input: unknown): ShushanMemoryStore {
  if (!input || typeof input !== 'object') return {version:1,records:[]};
  const rows = Array.isArray((input as Record<string,unknown>).records) ? (input as {records:unknown[]}).records : [];
  const records: ShushanNpcMemo[] = [];
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string,unknown>;
    const id=clean(r.id,180), bookId=clean(r.bookId,180), name=clean(r.name,120);
    if (!id || !bookId || !name) continue;
    const revisions = Array.isArray(r.revisions) ? r.revisions.slice(-MAX_REVISIONS).flatMap((raw) => {
      if (!raw || typeof raw !== 'object') return [];
      const v=raw as Record<string,unknown>;
      return [{id:clean(v.id,180)||'rev-'+String(v.at||Date.now()),at:Number(v.at)||0,source:(v.source==='manual'||v.source==='import'?v.source:'model') as ShushanNpcMemoRevision['source'],
        chapterIndex:Number.isInteger(Number(v.chapterIndex))?Number(v.chapterIndex):-1,paragraphIndex:Number.isInteger(Number(v.paragraphIndex))?Number(v.paragraphIndex):-1,
        gender:normalizeGender(v.gender),stature:clean(v.stature,500),experience:clean(v.experience,500),persona:clean(v.persona,300),mind:normalizeMind(v.mind)}];
    }) : [];
    records.push({id,bookId,characterId:clean(r.characterId,180)||undefined,name,
      aliases:Array.isArray(r.aliases)?[...new Set(r.aliases.filter((x):x is string=>typeof x==='string').map(x=>x.trim()).filter(Boolean))].slice(0,MAX_ALIASES):[],
      gender:normalizeGender(r.gender),stature:clean(r.stature,500),experience:clean(r.experience,500),persona:clean(r.persona,300),mind:normalizeMind(r.mind),
      locked:r.locked===true,createdChapterIndex:Number.isInteger(Number(r.createdChapterIndex))?Number(r.createdChapterIndex):-1,
      lastSeenChapterIndex:Number.isInteger(Number(r.lastSeenChapterIndex))?Number(r.lastSeenChapterIndex):-1,
      lastSeenParagraphIndex:Number.isInteger(Number(r.lastSeenParagraphIndex))?Number(r.lastSeenParagraphIndex):-1,
      createdAt:Number(r.createdAt)||Date.now(),lastSeenAt:Number(r.lastSeenAt)||Date.now(),revisions});
  }
  const byBook=new Map<string,ShushanNpcMemo[]>();
  for(const record of records){const list=byBook.get(record.bookId)||[];list.push(record);byBook.set(record.bookId,list);}
  return {version:1,records:[...byBook.values()].flatMap(list=>list.sort((a,b)=>b.lastSeenAt-a.lastSeenAt).slice(0,MAX_RECORDS_PER_BOOK))};
}
export function upsertShushanNpcMemo(input:ShushanMemoryStore, params:{
  bookId:string;name:string;characterId?:string;aliases?:string[];gender?:string;chapterIndex?:number;paragraphIndex?:number;
  source?:'model'|'manual'|'import';changes:Partial<Pick<ShushanNpcMemo,'gender'|'stature'|'experience'|'persona'|'mind'>>;
}):ShushanMemoryStore {
  const store=normalizeShushanMemory(input), name=clean(params.name,120);
  if(!clean(params.bookId,180)||!name)return store;
  const index=store.records.findIndex(r=>r.bookId===params.bookId&&((params.characterId&&r.characterId===params.characterId)||r.name.toLowerCase()===name.toLowerCase()||r.aliases.some(a=>a.toLowerCase()===name.toLowerCase())));
  const old=index>=0?store.records[index]:undefined;
  if(old?.locked)return store;
  const next:ShushanNpcMemo={id:old?.id||'shushan-'+params.bookId+'-'+Date.now().toString(36),bookId:params.bookId,characterId:params.characterId||old?.characterId,name:old?.name||name,
    aliases:[...new Set([...(old?.aliases||[]),...(params.aliases||[]).map(x=>clean(x,80)).filter(Boolean)])].slice(0,MAX_ALIASES),
    gender:normalizeGender(params.changes.gender??params.gender??old?.gender),stature:params.changes.stature??old?.stature??'',experience:params.changes.experience??old?.experience??'',persona:params.changes.persona??old?.persona??'',mind:params.changes.mind?normalizeMind(params.changes.mind):old?.mind||emptyMind(),
    locked:false,createdChapterIndex:old?.createdChapterIndex??params.chapterIndex??-1,lastSeenChapterIndex:params.chapterIndex??old?.lastSeenChapterIndex??-1,lastSeenParagraphIndex:params.paragraphIndex??old?.lastSeenParagraphIndex??-1,
    createdAt:old?.createdAt||Date.now(),lastSeenAt:Date.now(),revisions:old?[...old.revisions]:[]};
  if(old){next.revisions.push({id:'rev-'+Date.now()+'-'+Math.random().toString(36).slice(2,6),at:Date.now(),source:params.source||'model',chapterIndex:params.chapterIndex??-1,paragraphIndex:params.paragraphIndex??-1,gender:old.gender,stature:old.stature,experience:old.experience,persona:old.persona,mind:{...old.mind}});next.revisions=next.revisions.slice(-MAX_REVISIONS);}
  const records=[...store.records];if(index>=0)records[index]=next;else records.push(next);
  return normalizeShushanMemory({version:1,records});
}
export function recallShushanNpcMemos(input:ShushanMemoryStore,bookId:string,chapterIndex:number,limit=4,queryText=''):ShushanNpcMemo[]{
  return normalizeShushanMemory(input).records.filter(r=>r.bookId===bookId).sort((a,b)=>{
    const da=a.lastSeenChapterIndex<0?Number.MAX_SAFE_INTEGER:Math.abs(chapterIndex-a.lastSeenChapterIndex);
    const db=b.lastSeenChapterIndex<0?Number.MAX_SAFE_INTEGER:Math.abs(chapterIndex-b.lastSeenChapterIndex);
    return da-db||b.lastSeenAt-a.lastSeenAt;
  }).filter((record) => {
    const text = clean(queryText, 6000).toLocaleLowerCase();
    if (!text) return false;
    return [record.name, ...record.aliases].some((name) => name.length > 1 && text.includes(name.toLocaleLowerCase()));
  }).slice(0,Math.max(1,Math.min(12,limit)));
}
export function undoShushanNpcMemoRevision(input:ShushanMemoryStore,bookId:string,memoId:string):{store:ShushanMemoryStore;undone:boolean}{
  const store=normalizeShushanMemory(input),i=store.records.findIndex(r=>r.bookId===bookId&&r.id===memoId);
  if(i<0)return {store,undone:false};const r=store.records[i],rev=r.revisions[r.revisions.length-1];if(!rev)return {store,undone:false};
  const records=[...store.records];records[i]={...r,gender:rev.gender,stature:rev.stature,experience:rev.experience,persona:rev.persona,mind:rev.mind,revisions:r.revisions.slice(0,-1),lastSeenAt:Date.now()};
  return {store:{version:1,records},undone:true};
}
export function deleteShushanNpcMemo(input:ShushanMemoryStore,bookId:string,memoId:string):ShushanMemoryStore {
  const store=normalizeShushanMemory(input);
  return {version:1,records:store.records.filter(record=>!(record.bookId===bookId&&record.id===memoId))};
}
export function setShushanMemoLocked(input:ShushanMemoryStore,bookId:string,memoId:string,locked:boolean):ShushanMemoryStore{
  const store=normalizeShushanMemory(input);return {version:1,records:store.records.map(r=>r.bookId===bookId&&r.id===memoId?{...r,locked}:r)};
}
export function parseShushanNpcMemoEntries(raw:string):Array<{name:string;aliases:string[];gender:ShushanGender | '';stature:string;experience:string;persona:string;mindNote:string}>{
  const text=String(raw||'').replace(/^\uFEFF/,'').trim();if(!text)return [];
  const out:Array<{name:string;aliases:string[];gender:ShushanGender | '';stature:string;experience:string;persona:string;mindNote:string}>=[];
  const parseObject=(v:unknown)=>{if(!v||typeof v!=='object')return;const r=v as Record<string,unknown>;const name=clean(r.name??r.姓名??r.角色名,120);if(!name)return;const rawAliases=r.aliases??r.别名;out.push({name,aliases:Array.isArray(rawAliases)?rawAliases.map(String):(typeof rawAliases==='string'?rawAliases.split(/[、,，/]/).map(x=>x.trim()).filter(Boolean):[]),gender:normalizeGender(r.gender??r.性别),stature:clean(r.stature??r.体态??r.体型,500),experience:clean(r.experience??r.履历??r.阅历,500),persona:clean(r.persona??r.性格??r.阵营,300),mindNote:clean(r.mindNote??r.心智??r.心智补充,500)});};
  const tagBlocks=[...text.matchAll(/<xxs_npc_memo\b[^>]*>([\s\S]*?)<\/xxs_npc_memo\s*>/gi)];
  const unwrapped=tagBlocks.length?tagBlocks.map(match=>match[1]).join('\n\n'):text;
  try{const parsed=JSON.parse(unwrapped);if(Array.isArray(parsed))parsed.forEach(parseObject);else parseObject(parsed);if(out.length)return out;}catch{}
  const keys:Record<string,string>={姓名:'name',名称:'name',名字:'name',称呼:'name',角色名:'name',人物名:'name',name:'name',别名:'aliases',昵称:'aliases',简称:'aliases',外号:'aliases',又称:'aliases',aliases:'aliases',性别:'gender',gender:'gender',sex:'gender',体态要点:'stature',体型要点:'stature',体态:'stature',体型:'stature',外貌:'stature',身形:'stature',身高:'stature',stature:'stature',body:'stature',appearance:'stature',履历要点:'experience',阅历要点:'experience',履历:'experience',阅历:'experience',背景:'experience',身份:'experience',生活圈:'experience',experience:'experience',阵营与性格:'persona',性格特质:'persona',性格底色:'persona',性格:'persona',阵营:'persona',人设:'persona',persona:'persona',personality:'persona',mind:'mindNote',mindnote:'mindNote',mind_note:'mindNote',心智补充:'mindNote',心智特征:'mindNote',心智表现:'mindNote',心智要点:'mindNote',心智:'mindNote'};
  for(const chunk of unwrapped.split(/\r?\n\s*\r?\n/)){
    const item:{name:string;aliases:string[];gender:ShushanGender | '';stature:string;experience:string;persona:string;mindNote:string}={name:'',aliases:[],gender:'',stature:'',experience:'',persona:'',mindNote:''};
    const parts=chunk.split(/[|｜;；,，\r\n]+/);
    for(const part of parts){const m=part.match(/^\s*([^=:：]+)\s*[=:：]\s*(.*?)\s*$/);if(!m)continue;const key=keys[m[1].trim().toLowerCase()]||keys[m[1].trim()];if(!key)continue;if(key==='aliases')item.aliases=m[2].split(/[、/]/).map(x=>x.trim()).filter(Boolean);else if(key==='gender')item.gender=normalizeGender(m[2]);else (item as unknown as Record<string,unknown>)[key]=m[2];}
    if(item.name)out.push(item);
  }
  if (!out.length) {
    for (const line of unwrapped.split(/\r?\n/)) {
      const parts=line.split(/[|｜]/).map(part=>part.trim());
      if(parts.length<3)continue;
      const name=clean(parts[0],120);if(!name)continue;
      let gender:ShushanGender | ''='',stature='',experience='',persona='';
      if(parts.length>=5){gender=normalizeGender(parts[1]);stature=parts[2];experience=parts[3];persona=parts.slice(4).join(' / ');}
      else if(parts.length===4){const normalized=normalizeGender(parts[1]);if(normalized){gender=normalized;stature=parts[2];persona=parts[3];}else{stature=parts[1];experience=parts[2];persona=parts[3];}}
      else {stature=parts[1];persona=parts[2];}
      out.push({name,aliases:[],gender,stature,experience,persona,mindNote:''});
    }
  }
  return out;
}
export function buildShushanPromptContext(records:ShushanNpcMemo[],options:{stature?:boolean;experience?:boolean;persona?:boolean;mind?:boolean;mindTemplate?:string}={}):string{
  const lines=records.map(r=>{const parts=[`- ${r.name}${r.aliases.length?'（别名：'+r.aliases.join('、')+'）':''}`];if(options.stature!==false&&r.stature)parts.push('体态：'+r.stature);if(options.experience!==false&&r.experience)parts.push('阅历：'+r.experience);if(options.persona!==false&&r.persona)parts.push('阵营与性格：'+r.persona);if(options.mind===true&&(r.mind.note||r.mind.age||r.mind.grade)){const template=options.mindTemplate||'由于特殊原因，记忆停留在{{age}}，其心智停留{{age}}，并正在上{{grade}}。';const rendered=template.replace(/\{\{age\}\}/g,r.mind.age==null?'未知年龄':String(r.mind.age)).replace(/\{\{grade\}\}/g,r.mind.grade||'未指定年级');parts.push('心智：'+[r.mind.note,rendered].filter(Boolean).join('；'));}return parts.join('；')+'。';});
  return lines.length?['【蜀山原创配角一致性锚定】',...lines,'仅延续已建档人物在本段明确出场或被提及的设定，不将未出场人物加入画面；正文最新明确设定优先。'].join('\n').slice(0,3600):'';
}
export function generateShushanPersona(gender:ShushanGender='neutral',random:()=>number=Math.random):ShushanPersona{
  const pickWeighted=<T,>(pool:readonly T[],weight:(item:T)=>number):T=>{const total=pool.reduce((n,item)=>n+weight(item),0);let roll=Math.max(0,Math.min(0.999999,random()))*total;for(const item of pool){roll-=weight(item);if(roll<0)return item;}return pool[pool.length-1];};
  const alignment=pickWeighted(alignments,a=>a.weight);
  const pool=traits.filter(t=>(t.gender==='all'||(gender!=='neutral'&&t.gender===gender)));
  const compat=pool.filter(t=>(t.aligns as readonly string[]).includes(alignment.code));
  const cross=pool.filter(t=>!(t.aligns as readonly string[]).includes(alignment.code));
  const picked:string[]=[];
  const take=(source:typeof pool)=>{const available=source.filter(t=>!picked.includes(t.name));if(!available.length)return false;const item=available[Math.floor(Math.max(0,Math.min(0.999999,random()))*available.length)];picked.push(item.name);return true;};
  take(compat);take(compat);const hasContrast=random()<0.4?take(cross):false;
  return {alignment:{code:alignment.code,label:alignment.label,description:alignment.description},traits:picked,hasContrast,generatedAt:Date.now()};
}
export function matchShushanCharacter(memo:Pick<ShushanNpcMemo,'name'|'aliases'>,characters:CharacterCard[]):CharacterCard|undefined{
  const names=new Set([memo.name,...memo.aliases].map(v=>v.trim().toLowerCase()).filter(Boolean));
  return characters.find(c=>names.has(c.name.trim().toLowerCase())||c.aliases.some(a=>names.has(a.trim().toLowerCase())));
}
