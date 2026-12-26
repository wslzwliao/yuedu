export interface RecoveryResult { text:string; changed:boolean; reason:'none'|'trimmed-tail'|'closed-json'; }
const TAILS=[
  /\n?\s*<\/?(?:tw-postscript|xxs-npc-memo|hallucinated-update-variables)[^>]*>[\s\S]*$/i,
  /\n?\s*\[\[(?:START|END)_(?:TW_POSTSCRIPT|NPC_MEMO)\]\][\s\S]*$/i,
];
export function stripKnownTrailingBlocks(input:string):RecoveryResult {
  let text=input;for(const re of TAILS)text=text.replace(re,'');text=text.replace(/[ \t]+$/gm,'').trimEnd();
  return {text,changed:text!==input,reason:text!==input?'trimmed-tail':'none'};
}
export function closeTruncatedJson(input:string):RecoveryResult {
  const text=input.trim();if(!text||(!text.startsWith('{')&&!text.startsWith('[')))return {text:input,changed:false,reason:'none'};
  const stack:string[]=[];let quoted=false,escaped=false;
  for(const ch of text){
    if(quoted){if(escaped)escaped=false;else if(ch==='\\')escaped=true;else if(ch==='"')quoted=false;continue;}
    if(ch==='"')quoted=true;else if(ch==='{')stack.push('}');else if(ch==='[')stack.push(']');
    else if(ch==='}'||ch===']'){if(stack[stack.length-1]!==ch)return {text:input,changed:false,reason:'none'};stack.pop();}
  }
  if(!stack.length&&!quoted)return {text:input,changed:false,reason:'none'};
  let candidate=text;if(quoted)candidate+='"';candidate=candidate.replace(/,\s*$/,'')+stack.reverse().join('');
  try{JSON.parse(candidate);return {text:candidate,changed:true,reason:'closed-json'};}catch{return {text:input,changed:false,reason:'none'};}
}
export function recoverReaderOutput(input:string):RecoveryResult {
  const tail=stripKnownTrailingBlocks(input);if(!tail.text.trim())return tail;
  const json=closeTruncatedJson(tail.text);return json.changed?json:tail;
}
