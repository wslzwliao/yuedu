export type RunStatus = 'pending'|'running'|'success'|'error'|'cancelled'|'interrupted';
export interface ReaderRunRecord {
  id:string; kind:string; status:RunStatus; startedAt:number; finishedAt?:number; durationMs?:number;
  bookId?:string; chapterId?:string; model?:string; endpoint?:string; attempts:number;
  inputPreview?:string; outputPreview?:string; error?:string; metadata?:Record<string,unknown>;
}
export interface ReaderRunHistory { version:1; nextSerial:number; records:ReaderRunRecord[]; }
const KEY='yuedu:run-history:v1', MAX_RECORDS=120, MAX_CHARS=1200000, PREVIEW=12000;
const str=(v:unknown,max=PREVIEW)=>typeof v==='string'&&v?v.slice(0,max):undefined;
function normalize(value:unknown):ReaderRunRecord|null {
  if(!value||typeof value!=='object')return null;
  const r=value as Record<string,unknown>, statuses=new Set<RunStatus>(['pending','running','success','error','cancelled','interrupted']);
  if(typeof r.id!=='string'||typeof r.kind!=='string')return null;
  return {id:r.id.slice(0,160),kind:r.kind.slice(0,80),status:statuses.has(r.status as RunStatus)?r.status as RunStatus:'interrupted',
    startedAt:Number.isFinite(Number(r.startedAt))?Number(r.startedAt):Date.now(),
    finishedAt:Number.isFinite(Number(r.finishedAt))?Number(r.finishedAt):undefined,
    durationMs:Number.isFinite(Number(r.durationMs))?Number(r.durationMs):undefined,
    bookId:str(r.bookId,160),chapterId:str(r.chapterId,160),model:str(r.model,160),endpoint:str(r.endpoint,500),
    attempts:Math.max(0,Math.min(100,Math.floor(Number(r.attempts)||0))),
    inputPreview:str(r.inputPreview),outputPreview:str(r.outputPreview),error:str(r.error,6000),
    metadata:r.metadata&&typeof r.metadata==='object'?r.metadata as Record<string,unknown>:undefined};
}
export function loadRunHistory(recoverInterrupted = false):ReaderRunHistory {
  if(typeof localStorage==='undefined')return {version:1,nextSerial:1,records:[]};
  try {
    const raw=localStorage.getItem(KEY);if(!raw)return {version:1,nextSerial:1,records:[]};
    const parsed=JSON.parse(raw) as Record<string,unknown>;
    const records=(Array.isArray(parsed.records)?parsed.records:[]).map(normalize).filter((r):r is ReaderRunRecord=>!!r)
      .map(r=>recoverInterrupted&&(r.status==='pending'||r.status==='running')?{...r,status:'interrupted' as const,finishedAt:Date.now(),error:r.error||'应用关闭前任务未完成'}:r).slice(0,MAX_RECORDS);
    return {version:1,nextSerial:Math.max(1,Number(parsed.nextSerial)||records.length+1),records};
  }catch{return {version:1,nextSerial:1,records:[]};}
}
export function saveRunHistory(history:ReaderRunHistory):void {
  if(typeof localStorage==='undefined')return;
  const compact:ReaderRunHistory={version:1,nextSerial:Math.max(1,history.nextSerial),records:history.records.slice(0,MAX_RECORDS).map(r=>({...r,inputPreview:str(r.inputPreview),outputPreview:str(r.outputPreview),metadata:undefined}))};
  let raw=JSON.stringify(compact);while(raw.length>MAX_CHARS&&compact.records.length>5){compact.records.pop();raw=JSON.stringify(compact);}
  try{localStorage.setItem(KEY,raw);}catch{compact.records=compact.records.slice(0,5);try{localStorage.setItem(KEY,JSON.stringify(compact));}catch{/* optional storage */}}
}
export function createRunRecord(history:ReaderRunHistory,input:Omit<ReaderRunRecord,'id'|'status'|'startedAt'|'attempts'>&{attempts?:number}):{history:ReaderRunHistory;record:ReaderRunRecord} {
  const serial=history.nextSerial,record:ReaderRunRecord={...input,id:'run-'+serial,status:'running',startedAt:Date.now(),attempts:input.attempts||0};
  return {record,history:{version:1,nextSerial:serial+1,records:[record,...history.records].slice(0,MAX_RECORDS)}};
}
export function finishRunRecord(history:ReaderRunHistory,id:string,result:Pick<ReaderRunRecord,'status'>&Partial<Pick<ReaderRunRecord,'error'|'outputPreview'|'attempts'>>):ReaderRunHistory {
  const now=Date.now();return {...history,records:history.records.map(r=>r.id!==id?r:{...r,...result,finishedAt:now,durationMs:Math.max(0,now-r.startedAt)})};
}

export function clearRunHistory(): void {
  const history = loadRunHistory();
  saveRunHistory({
    ...history,
    records: history.records.filter((record) => record.status === 'pending' || record.status === 'running'),
  });
}
