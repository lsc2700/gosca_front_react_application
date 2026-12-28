import {test} from "node:test";
import assert from "node:assert/strict";
import {nextReviewHistory,exitPage,offerReview} from "./exitReview.ts";
const day=86400000;
test('only exit paths',()=>{
 assert.ok(exitPage('https://apis.gosca-1.co.kr/endSeatManagement/gosca/P/exit'));
 for (const path of ['/kiosk/endSeatManagement/gosca/P/exit','/login/gosca','/endSeatManagement/gosca/P/use','/payment'])assert.ok(!exitPage('https://apis.gosca-1.co.kr'+path))
});
test('120 days and rolling year',()=>{
 assert.equal(nextReviewHistory('[0]',119*day),null);
 assert.equal(nextReviewHistory('[0,10368000000]',260*day),null);
 assert.ok(nextReviewHistory('[0,10368000000]',366*day))
});
test('never redirect on unsupported device or background and serialize concurrent requests',async()=>{
 let calls=0,active=true;let history:string|null=null;
 const ask=(available:boolean)=>offerReview(()=>active,async()=>available,async()=>history,async v=>{history=v},async()=>{calls++});
 await ask(false);assert.equal(calls,0);const pending=ask(true);active=false;await pending;assert.equal(calls,0);active=true;
 await Promise.all([ask(true),ask(true)]);assert.equal(calls,1)
})