const day=86400000;
export function nextReviewHistory(raw:string|null, now:number){
 const rows:unknown=JSON.parse(raw??"[]");
 if(!Array.isArray(rows)||rows.some(v=>!Number.isSafeInteger(v)||v>now))return null;
 const recent=rows.filter(v=>now-v<365*day);
 if(recent.length>=2||recent.some(v=>now-v<120*day))return null;
 return JSON.stringify([...recent,now]);
}
export function exitPage(uri:string) {
 try{return /^\/endSeatManagement\/[^/]+\/[^/]+\/exit\/?$/i.test(new URL(uri).pathname)}
 catch{return false}
}
let pending=false;
export async function offerReview(active:()=>boolean, available:()=>Promise<boolean>,read:()=>Promise<string|null>,write:(value:string)=>Promise<void>,review:()=>Promise<void>){
 if(pending||!active())return;
 pending=true;
 try{
   if(!await available()||!active())return;
   const updated=nextReviewHistory(await read(),Date.now());
   if(!updated||!active())return;
   await write(updated);
   if(active())await review();
 }catch{/* 평가 기능 오류는 퇴실과 분리한다. */}
 finally{pending=false}
}