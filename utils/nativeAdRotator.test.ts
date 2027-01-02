import assert from "node:assert/strict";
import test from "node:test";
import {
  createNativeAdRotator,
  NATIVE_AD_LOAD_TIMEOUT_MS,
  NATIVE_AD_MAX_AGE_MS,
  NATIVE_AD_MIN_INTERVAL_MS,
} from "./nativeAdRotator";

type Ad = { id: number; destroyed: boolean; destroy: () => void };

function setup() {
  let clock = 0;
  let seq = 0;
  let timers: { at: number; run: () => void }[] = [];
  const waiting: { ok: () => Ad; fail: () => void }[] = [];
  const log = {
    ad: null as Ad | null,
    frame: null as string | null,
    status: [] as string[],
  };
  const rotator = createNativeAdRotator<Ad, string>({
    now: () => clock,
    delay: (run, ms) => {
      const timer = { at: clock + ms, run };
      timers.push(timer);
      return () => {
        timers = timers.filter((t) => t !== timer);
      };
    },
    load: () =>
      new Promise((resolve, reject) => {
        waiting.push({
          ok: () => {
            seq += 1;
            const ad: Ad = {
              id: seq,
              destroyed: false,
              destroy() {
                ad.destroyed = true;
              },
            };
            resolve(ad);
            return ad;
          },
          fail: () => reject(new Error("no fill")),
        });
      }),
    onAd: (ad) => {
      log.ad = ad;
    },
    onFrame: (frame) => {
      log.frame = frame;
    },
    onStatus: (status) => log.status.push(status),
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    rotator,
    log,
    waiting,
    settle,
    pass: (ms: number) => {
      clock += ms;
      const due = timers.filter((t) => t.at <= clock);
      timers = timers.filter((t) => t.at > clock);
      due.forEach((t) => t.run());
    },
  };
}

async function started() {
  const t = setup();
  t.rotator.start();
  t.waiting[0].ok();
  await t.settle();
  return t;
}

test("처음 받은 광고를 칸에 보여 준다", async () => {
  const t = await started();
  assert.deepEqual(t.log.status, ["ok"]);
  t.rotator.place("목록");
  assert.equal(t.log.frame, "목록");
  assert.equal(t.log.ad?.id, 1);
  assert.equal(t.waiting.length, 1);
});

test("보여 준 뒤 칸을 떠나면 새로 받아 다음 칸에 쓴다", async () => {
  const t = await started();
  t.rotator.place("목록");
  t.pass(NATIVE_AD_MIN_INTERVAL_MS);
  t.rotator.place(null);
  assert.equal(t.waiting.length, 2);
  t.waiting[1].ok();
  await t.settle();
  t.rotator.place("내 정보");
  assert.equal(t.log.ad?.id, 2);
});

test("1분이 지나기 전에는 칸을 오가도 다시 요청하지 않는다", async () => {
  const t = await started();
  for (let i = 0; i < 5; i += 1) {
    t.pass(5000);
    t.rotator.place("목록");
    t.rotator.place(null);
  }
  assert.equal(t.waiting.length, 1);
});

test("한 번도 안 보여 준 광고는 새로 받지 않는다", async () => {
  const t = await started();
  t.pass(NATIVE_AD_MIN_INTERVAL_MS * 3);
  t.rotator.place(null);
  assert.equal(t.waiting.length, 1);
});

test("보이는 동안 도착한 광고는 칸이 사라진 뒤에 바꾼다", async () => {
  const t = await started();
  t.rotator.place("목록");
  t.pass(NATIVE_AD_MIN_INTERVAL_MS);
  t.rotator.place(null);
  t.rotator.place("내 정보");
  t.waiting[1].ok();
  await t.settle();
  assert.equal(t.log.ad?.id, 1);
  t.rotator.place(null);
  assert.equal(t.log.ad?.id, 2);
});

test("만료된 광고는 보여 주지 않고 새로 받은 뒤 보여 준다", async () => {
  const t = await started();
  t.pass(NATIVE_AD_MAX_AGE_MS);
  t.rotator.place("목록");
  assert.equal(t.log.ad, null);
  assert.equal(t.log.status.at(-1), "loading");
  t.waiting[1].ok();
  await t.settle();
  assert.equal((t.log.ad as Ad | null)?.id, 2);
  assert.equal(t.log.frame, "목록");
  assert.equal(t.log.status.at(-1), "ok");
});

test("새로 받는 중에 만료된 광고를 버리면 받음이 아니라 기다림으로 알린다", async () => {
  const t = await started();
  t.rotator.place("목록");
  t.pass(NATIVE_AD_MAX_AGE_MS);
  t.rotator.place(null);
  assert.equal(t.waiting.length, 2);
  t.rotator.place("내 정보");
  assert.equal(t.log.ad, null);
  assert.equal(t.log.status.at(-1), "loading");
  t.waiting[1].fail();
  await t.settle();
  assert.equal(t.log.status.at(-1), "fail");
});

test("보이는 중에 1시간이 지나도 갑자기 사라지지 않는다", async () => {
  const t = await started();
  t.rotator.place("목록");
  t.pass(NATIVE_AD_MAX_AGE_MS);
  t.rotator.place("목록 조금 아래");
  assert.equal(t.log.ad?.id, 1);
});

test("새로 받기에 실패하면 쓰던 광고를 그대로 쓴다", async () => {
  const t = await started();
  t.rotator.place("목록");
  t.pass(NATIVE_AD_MIN_INTERVAL_MS);
  t.rotator.place(null);
  t.waiting[1].fail();
  await t.settle();
  t.rotator.place("내 정보");
  assert.equal(t.log.ad?.id, 1);
  assert.deepEqual(t.log.status, ["ok"]);
});

test("실패한 뒤 칸이 보이면 그 칸에 간격을 늘려 가며 다시 받아 채운다", async () => {
  const t = setup();
  t.rotator.start();
  t.waiting[0].fail();
  await t.settle();
  assert.deepEqual(t.log.status, ["fail"]);
  t.rotator.place("목록");
  assert.equal(t.waiting.length, 1);
  t.pass(NATIVE_AD_MIN_INTERVAL_MS);
  assert.equal(t.waiting.length, 2);
  assert.equal(t.log.status.at(-1), "loading");
  t.waiting[1].fail();
  await t.settle();
  t.pass(NATIVE_AD_MIN_INTERVAL_MS);
  assert.equal(t.waiting.length, 2);
  t.pass(NATIVE_AD_MIN_INTERVAL_MS);
  assert.equal(t.waiting.length, 3);
  t.waiting[2].ok();
  await t.settle();
  assert.equal(t.log.status.at(-1), "ok");
  assert.equal(t.log.ad?.id, 1);
  assert.equal(t.log.frame, "목록");
});

test("칸이 보이지 않으면 실패한 뒤 다시 요청하지 않는다", async () => {
  const t = setup();
  t.rotator.start();
  t.rotator.place("목록");
  t.waiting[0].fail();
  await t.settle();
  t.rotator.place(null);
  t.pass(NATIVE_AD_MIN_INTERVAL_MS * 20);
  assert.equal(t.waiting.length, 1);
});

test("답이 오지 않는 요청은 실패로 보고, 늦게 온 광고는 버린다", async () => {
  const t = setup();
  t.rotator.start();
  t.rotator.place("목록");
  t.pass(NATIVE_AD_LOAD_TIMEOUT_MS);
  assert.deepEqual(t.log.status, ["fail"]);
  const late = t.waiting[0].ok();
  await t.settle();
  assert.equal(late.destroyed, true);
  assert.equal(t.log.ad, null);
  t.pass(NATIVE_AD_MIN_INTERVAL_MS);
  t.waiting[1].ok();
  await t.settle();
  assert.equal((t.log.ad as Ad | null)?.id, 2);
});

test("정리한 뒤에는 예약된 요청이 나가지 않는다", async () => {
  const t = setup();
  t.rotator.start();
  t.rotator.place("목록");
  t.waiting[0].fail();
  await t.settle();
  t.rotator.dispose();
  t.pass(NATIVE_AD_MIN_INTERVAL_MS * 20);
  assert.equal(t.waiting.length, 1);
});

test("정리하면 기다리던 광고와 늦게 온 광고를 모두 버린다", async () => {
  const t = await started();
  t.rotator.place("목록");
  t.pass(NATIVE_AD_MIN_INTERVAL_MS);
  t.rotator.place(null);
  t.rotator.dispose();
  const late = t.waiting[1].ok();
  await t.settle();
  assert.equal(late.destroyed, true);
  assert.equal(t.log.ad, null);
});
