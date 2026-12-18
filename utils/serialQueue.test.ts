import { test } from "node:test";
import assert from "node:assert/strict";
import { createSerialQueue } from "./serialQueue.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("늦게 끝나는 앞 작업이 있어도 넣은 차례대로 끝난다", async () => {
  const serial = createSerialQueue();
  const log: string[] = [];
  let stored = "IN_USE";
  // 1분 갱신(옛 값을 읽고 늦게 그림)과 END 푸시가 겹치는 상황
  const redraw = serial(async () => {
    const seen = stored;
    await wait(20);
    log.push(`redraw:${seen}`);
  });
  const end = serial(async () => {
    stored = "END";
    log.push("end");
  });
  const redraw2 = serial(async () => {
    log.push(`redraw:${stored}`);
  });
  await Promise.all([redraw, end, redraw2]);
  assert.deepEqual(log, ["redraw:IN_USE", "end", "redraw:END"]);
});

test("앞 작업이 실패해도 다음 작업은 돈다", async () => {
  const serial = createSerialQueue();
  await assert.rejects(serial(async () => { throw new Error("x"); }));
  assert.equal(await serial(async () => 7), 7);
});
