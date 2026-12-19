import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  buildLiveCardNotification,
  GAUGE_BLUE,
  GAUGE_ORANGE,
  GAUGE_RED,
  gaugeColor,
  isLiveStale,
  LIVE_CARD_ID,
  LIVE_CHANNEL_ID,
  nextStageAt,
  parseLive,
  remainingRatio,
  shouldApplyLive,
  closedEnd,
  decideLive,
  planAndroidLive,
  WEB_AFTER_PUSH_GRACE_SEC,
  WEB_RESPONSE_SLACK_SEC,
  type StoredLive,
} from "./liveCard.ts";
import {
  CONTENT_STATE_KEYS,
  parseLiveDeepLink,
  toContentState,
} from "./liveActivityState.ts";

const T0 = 1766040000;

test("약속 8-2 예시 live 를 읽는다", () => {
  const live = parseLive(
    '{"v":1,"state":"WAITING","pstore":"개발공간","storeName":"고스카 개발공간","seat":"12번 좌석","passName":"기간권 30일","startAt":1766040000,"endAt":1766040600,"todayStartAt":1766030000,"updatedAt":1766040000}',
  );
  assert.deepEqual(live, {
    v: 1,
    state: "WAITING",
    pstore: "개발공간",
    storeName: "고스카 개발공간",
    seat: "12번 좌석",
    passName: "기간권 30일",
    startAt: 1766040000,
    endAt: 1766040600,
    todayStartAt: 1766030000,
    updatedAt: 1766040000,
  });
  assert.equal(parseLive('{"state":"???"}'), null);
  assert.equal(parseLive("not json"), null);
  assert.deepEqual(parseLive({ state: "END" }), { state: "END" });
  // 초안 키 checkinDeadlineAt 만 와도 마감으로 쓴다. 밀리초도 초로 바꾼다.
  const waiting = parseLive({ state: "waiting", startAt: T0 * 1000, checkinDeadlineAt: T0 + 600 });
  assert.equal(waiting?.state, "WAITING");
  assert.equal(waiting?.startAt, T0);
  assert.equal(waiting?.endAt, T0 + 600);
});

test("남은 비율과 색: 30% 초과 파랑, 10~30% 주황, 10% 미만 빨강", () => {
  const live = parseLive({ state: "IN_USE", startAt: T0, endAt: T0 + 1000 })!;
  assert.equal(remainingRatio(live, T0), 1);
  assert.equal(remainingRatio(live, T0 + 500), 0.5);
  assert.equal(remainingRatio(live, T0 + 2000), 0);
  assert.equal(gaugeColor(0.5), GAUGE_BLUE);
  assert.equal(gaugeColor(0.31), GAUGE_BLUE);
  assert.equal(gaugeColor(0.3), GAUGE_ORANGE);
  assert.equal(gaugeColor(0.1), GAUGE_ORANGE);
  assert.equal(gaugeColor(0.09), GAUGE_RED);
  assert.equal(gaugeColor(null), GAUGE_BLUE);
  assert.equal(remainingRatio(parseLive({ state: "IN_USE", startAt: T0 })!, T0), null);
});

test("입실 대기 카드: 10분 게이지, 거꾸로 세는 시계, 누르면 LIVE_CARD", () => {
  const live = parseLive({
    state: "WAITING",
    pstore: "개발공간",
    storeName: "고스카 개발공간",
    seat: "12번 좌석",
    startAt: T0,
    endAt: T0 + 600,
  })!;
  const n = buildLiveCardNotification(live, (T0 + 120) * 1000)!;
  assert.equal(n.id, LIVE_CARD_ID);
  assert.equal(n.title, "12번 좌석 · 입실 대기");
  assert.ok(n.body?.startsWith("8분 남음"));
  assert.ok(n.body?.includes("자동 퇴실"));
  assert.equal(n.subtitle, "고스카 개발공간");
  assert.deepEqual(n.data, {
    type: "LIVE_CARD",
    pstore: "개발공간",
    messageId: `live-${(T0 + 120) * 1000}`,
  });
  // END 를 못 받아도 끝난 지 30분 뒤 기기가 지운다.
  assert.equal(n.android?.timeoutAfter, (600 - 120 + 1800) * 1000);
  const a = n.android!;
  assert.equal(a.channelId, LIVE_CHANNEL_ID);
  assert.equal(a.ongoing, true);
  assert.equal(a.onlyAlertOnce, true);
  assert.deepEqual(a.progress, { max: 1000, current: 800 });
  assert.equal(a.showChronometer, true);
  assert.equal(a.chronometerDirection, "down");
  assert.equal(a.timestamp, (T0 + 600) * 1000);
  assert.equal(a.color, GAUGE_BLUE);
  assert.equal(a.pressAction?.id, "default");

  const late = buildLiveCardNotification(live, (T0 + 570) * 1000)!;
  assert.equal(late.android?.color, GAUGE_RED);
  assert.deepEqual(late.android?.progress, { max: 1000, current: 50 });
  const over = buildLiveCardNotification(live, (T0 + 700) * 1000)!;
  assert.equal(over.android?.showChronometer, undefined);
  assert.equal(over.body, "입실 마감 시간이 지났어요");
});

test("이용 중(종료 시각 있음): 남은 시간·오늘 n시간째·종료 시각", () => {
  const live = parseLive({
    state: "IN_USE",
    seat: "12번 좌석",
    startAt: T0,
    endAt: T0 + 4 * 3600,
    todayStartAt: T0 - 3600,
  })!;
  const n = buildLiveCardNotification(live, (T0 + 3600) * 1000)!;
  assert.equal(n.title, "12번 좌석 · 이용 중");
  assert.ok(n.body?.startsWith("남은 시간 3:00 · 오늘 2시간째 · "));
  assert.ok(n.body?.endsWith(" 종료"));
  assert.deepEqual(n.android?.progress, { max: 1000, current: 750 });
  assert.equal(n.android?.chronometerDirection, "down");
  assert.equal(n.android?.color, GAUGE_BLUE);
  const orange = buildLiveCardNotification(live, (T0 + 3 * 3600) * 1000)!;
  assert.equal(orange.android?.color, GAUGE_ORANGE);
});

test("기간권(종료 시각 없음): 게이지 없이 오늘 첫 입실부터 경과 시계", () => {
  const live = parseLive({
    state: "IN_USE",
    seat: "3번",
    passName: "기간권 30일",
    startAt: T0,
    todayStartAt: T0 - 600,
  })!;
  const n = buildLiveCardNotification(live, (T0 + 9000) * 1000)!;
  assert.equal(n.android?.progress, undefined);
  assert.equal(n.android?.chronometerDirection, "up");
  assert.equal(n.android?.timestamp, (T0 - 600) * 1000);
  assert.equal(n.body, "오늘 2시간 40분째 이용 중 · 기간권 30일");
  const noToday = buildLiveCardNotification(
    parseLive({ state: "IN_USE", startAt: T0 })!,
    (T0 + 60) * 1000,
  )!;
  assert.equal(noToday.android?.timestamp, T0 * 1000);
});

test("END 는 카드를 닫는다. 끝난 지 30분 지난 카드도 닫는다", () => {
  assert.equal(buildLiveCardNotification({ state: "END" }, T0 * 1000), null);
  assert.equal(isLiveStale({ state: "END" }, T0), true);
  const live = parseLive({ state: "IN_USE", startAt: T0, endAt: T0 + 60 })!;
  assert.equal(isLiveStale(live, T0 + 60 + 1799), false);
  assert.equal(isLiveStale(live, T0 + 60 + 1801), true);
});

test("늦게 온 옛 값은 덮지 않는다", () => {
  const prev = parseLive({ state: "IN_USE", updatedAt: T0 + 10 })!;
  assert.equal(shouldApplyLive(prev, parseLive({ state: "END", updatedAt: T0 })!), false);
  assert.equal(shouldApplyLive(prev, parseLive({ state: "END", updatedAt: T0 + 10 })!), true);
  assert.equal(shouldApplyLive(prev, parseLive({ state: "END" })!), true);
  assert.equal(shouldApplyLive(null, prev), true);
});

test("다른 지점의 끝은 지금 카드를 닫지 않는다", () => {
  const prev = parseLive({ state: "IN_USE", pstore: "A", updatedAt: T0 })!;
  assert.equal(shouldApplyLive(prev, parseLive({ state: "END", pstore: "B", updatedAt: T0 + 5 })!), false);
  assert.equal(shouldApplyLive(prev, parseLive({ state: "END", pstore: "A", updatedAt: T0 + 5 })!), true);
  assert.equal(shouldApplyLive(prev, parseLive({ state: "END", updatedAt: T0 + 5 })!), true);
  assert.equal(shouldApplyLive(prev, parseLive({ state: "IN_USE", pstore: "B", updatedAt: T0 + 5 })!), true);
});

test("다음 다시 그릴 시각: 30%·10% 지점, 끝", () => {
  const live = parseLive({ state: "IN_USE", startAt: T0, endAt: T0 + 1000 })!;
  assert.equal(nextStageAt(live, T0), T0 + 700);
  assert.equal(nextStageAt(live, T0 + 700), T0 + 900);
  assert.equal(nextStageAt(live, T0 + 950), T0 + 1000);
  assert.equal(nextStageAt(live, T0 + 1000), null);
  assert.equal(nextStageAt(parseLive({ state: "IN_USE", startAt: T0 })!, T0), null);
});

test("라이브 액티비티 ContentState 는 v·pstore 를 뺀 live", () => {
  const live = parseLive({
    v: 1,
    state: "IN_USE",
    pstore: "개발공간",
    storeName: "고스카",
    seat: "1번",
    passName: "일일권",
    startAt: T0,
    endAt: T0 + 3600,
    todayStartAt: T0,
    updatedAt: T0,
  })!;
  const state = toContentState(live, T0)!;
  assert.deepEqual(Object.keys(state).sort(), [...CONTENT_STATE_KEYS].sort());
  assert.equal("pstore" in state, false);
  assert.equal("v" in state, false);
  assert.equal(toContentState({ state: "END" }, T0), null);
  const minimal = toContentState({ state: "WAITING" }, T0)!;
  assert.deepEqual(minimal, {
    state: "WAITING",
    storeName: "",
    seat: "",
    passName: "",
    startAt: T0,
    updatedAt: T0,
  });
});

test("라이브 액티비티 누름 주소에서 pstore 를 꺼내 이용 현황으로 간다", () => {
  assert.equal(parseLiveDeepLink("gosca://live?pstore=%EA%B0%9C%EB%B0%9C"), "개발");
  assert.equal(parseLiveDeepLink("goscauser://live?x=1&pstore=abc"), "abc");
  assert.equal(parseLiveDeepLink("lchayim://live"), "");
  assert.equal(parseLiveDeepLink("gosca://nfc/abc"), null);
  assert.equal(parseLiveDeepLink("https://apis.gosca.co.kr/live?pstore=a"), null);
  assert.equal(parseLiveDeepLink(null), null);
});

function swiftStateFields(source: string): string[] {
  const start = source.indexOf("struct ContentState");
  const end = source.indexOf("enum CodingKeys", start);
  return [...source.slice(start, end).matchAll(/var (\w+): (\w+\??)/g)].map(
    (m) => `${m[1]}:${m[2]}`,
  );
}

test("Swift GoscaUseAttributes 가 약속 8-3 과 같고 위젯·모듈 사본이 같다", () => {
  const widget = fs.readFileSync("targets/live-activity/GoscaUseAttributes.swift", "utf8");
  const mod = fs.readFileSync("modules/gosca-live-activity/ios/GoscaUseAttributes.swift", "utf8");
  assert.equal(widget, mod);
  assert.ok(widget.includes("struct GoscaUseAttributes: ActivityAttributes"));
  assert.ok(widget.includes("var pstore: String"));
  assert.deepEqual(swiftStateFields(widget), [
    "state:String",
    "storeName:String",
    "seat:String",
    "passName:String",
    "startAt:Double",
    "endAt:Double?",
    "todayStartAt:Double?",
    "updatedAt:Double",
  ]);
  assert.deepEqual(
    swiftStateFields(widget).map((f) => f.split(":")[0]),
    [...CONTENT_STATE_KEYS],
  );
});

test("위젯 화면·모듈·설정이 약속대로 묶여 있다", () => {
  const view = fs.readFileSync("targets/live-activity/GoscaUseLiveActivity.swift", "utf8");
  assert.ok(view.includes("ActivityConfiguration(for: GoscaUseAttributes.self)"));
  assert.ok(view.includes("Text(timerInterval:"));
  assert.ok(view.includes("ProgressView(timerInterval:"));
  assert.ok(view.includes("countsDown: true"));
  assert.ok(view.includes("compactLeading"));
  assert.ok(view.includes("compactTrailing"));
  assert.ok(view.includes("minimal:"));
  assert.ok(view.includes(".widgetURL("));
  assert.ok(view.includes('c.host = "live"'));
  assert.ok(view.includes('URLQueryItem(name: "pstore"'));
  // 위젯 bundle id → scheme 이 앱 config 의 scheme 과 같아야 한다.
  for (const [file, prefix] of [
    ["configs/app.gosca.json", null],
    ["configs/app.lchayim.json", "com.kaldoo.lchayim"],
    ["configs/app.anding.json", "com.kaldoo.andingspace"],
  ] as const) {
    const scheme = JSON.parse(fs.readFileSync(file, "utf8")).expo.scheme as string;
    if (prefix) {
      assert.ok(view.includes(`bundleId.hasPrefix("${prefix}")`), file);
    }
    assert.ok(view.includes(`scheme = "${scheme}"`), `${file} scheme ${scheme}`);
  }

  const bundle = fs.readFileSync("targets/live-activity/index.swift", "utf8");
  assert.ok(bundle.includes("@main"));
  assert.ok(bundle.includes("GoscaUseLiveActivity()"));

  const target = fs.readFileSync("targets/live-activity/expo-target.config.js", "utf8");
  assert.ok(target.includes('type: "widget"'));
  assert.ok(target.includes('deploymentTarget: "16.2"'));
  assert.ok(target.includes('bundleIdentifier: ".LiveActivity"'));

  // 윈도우 작업 사본은 CRLF 로 풀릴 수 있어 줄 넘김 비교 전에 맞춘다.
  const moduleSwift = fs
    .readFileSync("modules/gosca-live-activity/ios/GoscaLiveActivityModule.swift", "utf8")
    .replace(/\r\n/g, "\n");
  assert.ok(moduleSwift.includes('Name("GoscaLiveActivity")'));
  assert.ok(moduleSwift.includes('Events("onPushToStartToken", "onActivityToken")'));
  assert.ok(moduleSwift.includes("pushToStartTokenUpdates"));
  assert.ok(moduleSwift.includes("pushTokenUpdates"));
  assert.ok(moduleSwift.includes("#available(iOS 17.2, *)"));
  assert.ok(moduleSwift.includes("#available(iOS 16.2, *)"));
  // 그 지점 카드만 닫는다. 토큰 감시 상태는 메인 액터에서만.
  assert.ok(moduleSwift.includes('AsyncFunction("end") { (pstore: String?)'));
  assert.ok(moduleSwift.includes("pstore == nil || activity.attributes.pstore == pstore"));
  assert.ok(moduleSwift.includes("@MainActor\n  private func watchActivityToken"));
  assert.ok(moduleSwift.includes("@MainActor\n  private func startObserving"));
  const podspec = fs.readFileSync("modules/gosca-live-activity/ios/GoscaLiveActivity.podspec", "utf8");
  assert.ok(podspec.includes("s.weak_frameworks = 'ActivityKit'"));

  const plugin = fs.readFileSync("plugins/withLiveActivity.js", "utf8");
  assert.ok(plugin.includes("NSSupportsLiveActivities = true"));
  const appConfig = fs.readFileSync("app.config.js", "utf8");
  assert.ok(appConfig.includes('"@bacons/apple-targets"'));
  assert.ok(appConfig.includes('process.env.GOSCA_LIVE_ACTIVITY === "1"'));
  assert.ok(appConfig.includes("config.expo = withLiveActivity(config.expo)"));
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  // Expo SDK 54 와 맞는 4.x (5.x 는 SDK 55 계열 @expo/config 를 끌고 온다)
  assert.match(pkg.devDependencies["@bacons/apple-targets"], /^\^4\./);
  const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
  assert.equal(lock.packages["node_modules/@expo/image-utils"].version, "0.8.8");
  for (const name of Object.keys(lock.packages)) {
    assert.equal(
      name.startsWith("node_modules/@bacons/apple-targets/node_modules/@expo/"),
      false,
      name,
    );
  }
  assert.equal(pkg.dependencies["gosca-live-activity"], "file:modules/gosca-live-activity");
});

test("config plugin 이 메인 앱 Info.plist 에 NSSupportsLiveActivities 를 켠다", async () => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const withLiveActivity = require("../plugins/withLiveActivity.js");
  const config = withLiveActivity({ name: "x", slug: "x" });
  const mod = config.mods?.ios?.infoPlist;
  assert.equal(typeof mod, "function");
  const out = await mod({
    ...config,
    modResults: { CFBundleName: "x" },
    modRequest: { platform: "ios", projectRoot: ".", introspect: true },
  });
  assert.equal(out.modResults.NSSupportsLiveActivities, true);
  assert.equal(out.modResults.CFBundleName, "x");
});

test("안드로이드: 그릴 때·닫을 때 언제나 옛 예약을 먼저 지운다", () => {
  const waiting = parseLive({ state: "WAITING", startAt: T0, endAt: T0 + 600 })!;
  const w = planAndroidLive(waiting, T0 * 1000);
  assert.deepEqual(w.map((a) => a.kind), ["cancelTrigger", "display", "schedule"]);
  // 입실 뒤 종료 시각 없는 이용 중: 옛 대기 예약이 남지 않는다(취소만 있고 새 예약 없음).
  const inUse = parseLive({ state: "IN_USE", startAt: T0 + 100 })!;
  const u = planAndroidLive(inUse, (T0 + 100) * 1000);
  assert.deepEqual(u.map((a) => a.kind), ["cancelTrigger", "display"]);
  assert.equal(u.find((a) => a.kind === "display")?.kind === "display" && (u[1] as { notification: { android?: { timeoutAfter?: number } } }).notification.android?.timeoutAfter, undefined);
  // END·오래된 카드·없음: 예약 취소 + 카드 닫기
  assert.deepEqual(planAndroidLive({ state: "END" }, T0 * 1000).map((a) => a.kind), ["cancelTrigger", "cancel"]);
  assert.deepEqual(planAndroidLive(null, T0 * 1000).map((a) => a.kind), ["cancelTrigger", "cancel"]);
  assert.deepEqual(
    planAndroidLive(waiting, (T0 + 600 + 1801) * 1000).map((a) => a.kind),
    ["cancelTrigger", "cancel"],
  );
  const sched = w[2];
  assert.equal(sched.kind === "schedule" && sched.at, (T0 + 420) * 1000 + 1000);
});

test("live 의 key(좌석 pdnum·스터디룸 room:id)를 읽고, 다른 key 의 END 는 무시한다", () => {
  const prev = parseLive({ state: "IN_USE", pstore: "A", key: 101, updatedAt: T0 })!;
  assert.equal(prev.key, "101");
  assert.equal(shouldApplyLive(prev, parseLive({ state: "END", pstore: "A", key: "102", updatedAt: T0 + 5 })!), false);
  assert.equal(shouldApplyLive(prev, parseLive({ state: "END", pstore: "A", key: "101", updatedAt: T0 + 5 })!), true);
  assert.equal(shouldApplyLive(prev, parseLive({ state: "END", pstore: "A", updatedAt: T0 + 5 })!), true);
  // 다른 key 의 새 이용은 최근 것이 카드를 차지한다.
  assert.equal(shouldApplyLive(prev, parseLive({ state: "IN_USE", pstore: "A", key: "room:7", updatedAt: T0 + 5 })!), true);
  assert.equal(shouldApplyLive(prev, parseLive({ state: "WAITING", pstore: "A", key: "102", updatedAt: T0 - 5 })!), false);
});

test("웹 END(activeKeys): 같은 지점·목록에 없는 좌석 카드만 닫는다", () => {
  const seat = { state: "IN_USE", pstore: "A", key: "101", updatedAt: T0 } as StoredLive;
  const end = (extra: Record<string, unknown>) =>
    parseLive({ state: "END", pstore: "A", activeKeys: [], ...extra })!;
  assert.equal(decideLive(seat, end({}), "web", T0 + 100)?.state, "END");
  assert.equal(decideLive(seat, end({ activeKeys: ["101"] }), "web", T0 + 100), null);
  assert.equal(decideLive(seat, end({ pstore: "B" }), "web", T0 + 100), null);
  const room = { ...seat, key: "room:7" };
  assert.equal(decideLive(room, end({}), "web", T0 + 100), null);
  // 저장분이 없으면 END 로 남긴다(아이폰은 그 지점 액티비티만 닫음).
  const fresh = decideLive(null, end({}), "web", T0 + 100)!;
  assert.equal(fresh.state, "END");
  assert.equal(fresh.pstore, "A");
  assert.equal("activeKeys" in fresh, false);
  // activeKeys 없는 END(서버 푸시)는 key 가 다르면 무시
  assert.equal(
    decideLive(seat, parseLive({ state: "END", pstore: "A", key: "102", updatedAt: T0 + 1 })!, "push", T0 + 1),
    null,
  );
});

test("END 는 지우지 않고 남겨 늦게 온 옛 푸시가 카드를 되살리지 못한다", () => {
  const live = parseLive({ state: "IN_USE", pstore: "A", key: "1", startAt: T0, updatedAt: T0 })!;
  const s1 = decideLive(null, live, "push", T0)!;
  const ended = decideLive(s1, parseLive({ state: "END", pstore: "A", updatedAt: T0 + 60 })!, "push", T0 + 60)!;
  assert.deepEqual(
    { state: ended.state, pstore: ended.pstore, key: ended.key, updatedAt: ended.updatedAt },
    { state: "END", pstore: "A", key: "1", updatedAt: T0 + 60 },
  );
  assert.equal(decideLive(ended, live, "push", T0 + 70), null);
  // 새 이용(더 최근)은 다시 띄운다.
  const again = parseLive({ state: "WAITING", pstore: "A", key: "2", updatedAt: T0 + 120 })!;
  assert.equal(decideLive(ended, again, "push", T0 + 120)?.state, "WAITING");
});

test("웹 값은 서버 푸시 직후 30초 동안 상태를 바꾸지 못한다", () => {
  const ended = decideLive(
    null,
    parseLive({ state: "END", pstore: "A", updatedAt: T0 })!,
    "push",
    T0,
  )!;
  // 퇴실 직전에 나간 웹 응답(기기 시각 updatedAt 이 커도)이 카드를 되살리지 못한다.
  const stale = parseLive({ state: "IN_USE", pstore: "A", updatedAt: T0 + 999 })!;
  assert.equal(decideLive(ended, stale, "web", T0 + 10), null);
  assert.equal(decideLive(ended, stale, "web", T0 + WEB_AFTER_PUSH_GRACE_SEC)?.state, "IN_USE");
  // 같은 상태의 갱신(연장)은 바로 받는다. 기기 시각과 서버 시각은 비교하지 않는다.
  const inUse = decideLive(null, parseLive({ state: "IN_USE", pstore: "A", endAt: T0 + 3600, updatedAt: T0 })!, "push", T0)!;
  const extended = parseLive({ state: "IN_USE", pstore: "A", endAt: T0 + 7200, updatedAt: T0 - 500 })!;
  assert.equal(decideLive(inUse, extended, "web", T0 + 5)?.endAt, T0 + 7200);
  // 웹 값도 서버 live_card 의 updatedAt(서버 시각)이라 푸시와 순서를 가린다.
  const fromWeb = decideLive(null, parseLive({ state: "IN_USE", pstore: "A", updatedAt: T0 })!, "web", T0)!;
  assert.equal(decideLive(fromWeb, parseLive({ state: "END", pstore: "A", updatedAt: T0 + 1 })!, "push", T0 + 1)?.state, "END");
  assert.equal(decideLive(fromWeb, parseLive({ state: "IN_USE", pstore: "A", updatedAt: T0 - 60 })!, "push", T0 + 1), null);
  // 웹 값의 시각(응답 시각)이 퇴실 END 푸시보다 늦어도 END 는 받는다
  const lateWeb = decideLive(null, parseLive({ state: "IN_USE", pstore: "A", updatedAt: T0 + 5 })!, "web", T0 + 5)!;
  assert.equal(decideLive(lateWeb, parseLive({ state: "END", pstore: "A", updatedAt: T0 + 4 })!, "push", T0 + 6)?.state, "END");
});

test("웹 카드 위에 늦게 온 옛 퇴실 END 는 지금 이용 카드를 닫지 못한다", () => {
  // 10:00 퇴실 → 10:05 같은 좌석 재입실, 웹이 IN_USE(startAt 10:05)를 저장. 10:00 END 푸시가 늦게 온다.
  const web = decideLive(
    null,
    parseLive({ state: "IN_USE", pstore: "A", key: "12", startAt: T0 + 300, updatedAt: T0 + 420 })!,
    "web",
    T0 + 420,
  )!;
  assert.equal(decideLive(web, parseLive({ state: "END", pstore: "A", key: "12", updatedAt: T0 })!, "push", T0 + 600), null);
  // 시작 시각을 몰라도 웹 응답보다 2분 넘게 앞선 END 는 옛 퇴실이다
  const noStart = decideLive(null, parseLive({ state: "IN_USE", pstore: "A", updatedAt: T0 + 420 })!, "web", T0 + 420)!;
  assert.equal(decideLive(noStart, parseLive({ state: "END", pstore: "A", updatedAt: T0 + 420 - WEB_RESPONSE_SLACK_SEC - 1 })!, "push", T0 + 600), null);
  assert.equal(decideLive(noStart, parseLive({ state: "END", pstore: "A", updatedAt: T0 + 420 - WEB_RESPONSE_SLACK_SEC })!, "push", T0 + 600)?.state, "END");
  // 지금 이용 뒤의 퇴실, 시각 없는 END 는 받는다
  assert.equal(decideLive(web, parseLive({ state: "END", pstore: "A", key: "12", updatedAt: T0 + 900 })!, "push", T0 + 900)?.state, "END");
  assert.equal(decideLive(web, parseLive({ state: "END", pstore: "A", key: "12" })!, "push", T0 + 900)?.state, "END");
});

test("웹 값보다 조금 앞선 시각의 상태 변경 푸시는 받는다(웹 응답 시각은 사건보다 늦을 수 있음)", () => {
  // 서버가 WAITING 을 읽은 직후 키오스크 입실(T), 응답 시각 T+1 로 웹이 WAITING 저장
  const web = decideLive(null, parseLive({ state: "WAITING", pstore: "A", key: "12", updatedAt: T0 + 1 })!, "web", T0 + 2)!;
  assert.equal(decideLive(web, parseLive({ state: "IN_USE", pstore: "A", key: "12", updatedAt: T0 })!, "push", T0 + 3)?.state, "IN_USE");
  // 웹 응답보다 2분 넘게 앞선 푸시는 옛 값
  assert.equal(
    decideLive(web, parseLive({ state: "IN_USE", pstore: "A", key: "12", updatedAt: T0 + 1 - WEB_RESPONSE_SLACK_SEC - 1 })!, "push", T0 + 3),
    null,
  );
});

test("웹 END 뒤 늦게 온 옛 푸시는 카드를 되살리지 못한다", () => {
  const inUse = decideLive(null, parseLive({ state: "IN_USE", pstore: "A", updatedAt: T0 })!, "push", T0)!;
  // 웹 END 는 서버 시각을 몰라 직전 값(T0)을 잇는다
  const webEnd = decideLive(inUse, parseLive({ state: "END", pstore: "A" })!, "web", T0 + 100)!;
  assert.equal(webEnd.updatedAt, T0);
  assert.equal(decideLive(webEnd, parseLive({ state: "IN_USE", pstore: "A", updatedAt: T0 })!, "push", T0 + 200), null);
  assert.equal(decideLive(webEnd, parseLive({ state: "IN_USE", pstore: "A", updatedAt: T0 - 5 })!, "push", T0 + 200), null);
  // 새 입실(더 늦은 서버 시각)은 받는다
  assert.equal(decideLive(webEnd, parseLive({ state: "IN_USE", pstore: "A", updatedAt: T0 + 300 })!, "push", T0 + 300)?.state, "IN_USE");
});

test("종료 시각 없는 카드는 받은 지 12시간 뒤 낡고, 안드로이드 카드도 그때 스스로 사라진다", () => {
  const live = { state: "IN_USE", pstore: "A", receivedAt: T0 } as Parameters<typeof isLiveStale>[0];
  assert.equal(isLiveStale(live, T0 + 12 * 3600), false);
  assert.equal(isLiveStale(live, T0 + 12 * 3600 + 1), true);
  // 받은 때·갱신 시각이 모두 없으면 지금처럼 그대로 둔다
  assert.equal(isLiveStale({ state: "IN_USE", pstore: "A" } as Parameters<typeof isLiveStale>[0], T0 + 99999), false);
  const n = buildLiveCardNotification(live, (T0 + 3600) * 1000);
  assert.equal(n?.android?.timeoutAfter, 11 * 3600 * 1000);
});

test("서버가 시작한 라이브 액티비티도 그 카드 한 장만 남기고(다른 카드 닫기) 토큰을 받는다", () => {
  const mod = fs.readFileSync("modules/gosca-live-activity/ios/GoscaLiveActivityModule.swift", "utf8");
  const loop = mod.slice(mod.indexOf("Activity<GoscaUseAttributes>.activityUpdates"));
  const endAt = loop.indexOf("endAll(exceptId: activity.id)");
  const watchAt = loop.indexOf("watchActivityToken(activity)");
  assert.ok(endAt > 0 && watchAt > endAt);
});

test("로그아웃으로 닫을 때 남기는 END 는 출처·받은 시각 없이 지점·key·시각만 둔다", () => {
  const ended = closedEnd({
    state: "IN_USE",
    pstore: "개발공간",
    key: "seat:1",
    updatedAt: 100,
    endAt: 200,
    source: "push",
    receivedAt: 150,
  } as StoredLive);
  assert.deepEqual(ended, {
    state: "END",
    pstore: "개발공간",
    key: "seat:1",
    updatedAt: 101,
  });
  // 마지막 상태와 같은 시각의 늦은 푸시 사본은 거절한다
  assert.equal(
    decideLive(
      ended,
      { state: "IN_USE", pstore: "개발공간", key: "seat:1", updatedAt: 100 },
      "push",
      170,
    ),
    null,
  );
  // 바로 뒤 웹 값(다음 이용)을 받는다(푸시 직후 웹 유예 규칙에 걸리지 않음)
  const next = decideLive(
    ended,
    { state: "IN_USE", pstore: "개발공간", key: "seat:2", updatedAt: 160 },
    "web",
    160,
  );
  assert.equal(next?.state, "IN_USE");
});

test("아이폰: 끝났지만 화면에 남은 카드는 갱신 대상에서 빼고, 같은 지점이면 닫고 새로 연다", () => {
  const mod = fs
    .readFileSync("modules/gosca-live-activity/ios/GoscaLiveActivityModule.swift", "utf8")
    .replace(/\r\n/g, "\n");
  assert.ok(mod.includes("case .active, .stale:"));
  assert.ok(mod.includes(".activities.filter { Self.isLive($0) }"));
  const start = mod.slice(mod.indexOf("private func startOrUpdate"));
  const liveAt = start.indexOf("same.first(where: { Self.isLive($0) })");
  const endAt = start.indexOf("await ended.end(nil, dismissalPolicy: .immediate)");
  const requestAt = start.indexOf("Activity.request(");
  assert.ok(liveAt > 0 && endAt > liveAt && requestAt > endAt);
});

test("아이폰: 같은 지점 카드가 두 장 생기면(서버 push-to-start 와 앱 start 겹침) 한 장만 남긴다", () => {
  const mod = fs
    .readFileSync("modules/gosca-live-activity/ios/GoscaLiveActivityModule.swift", "utf8")
    .replace(/\r\n/g, "\n");
  assert.ok(mod.includes("private static func endAll(exceptId id: String) async"));
  assert.ok(mod.includes("where activity.id != id"));
  // 새 카드가 생기면 그 카드만 남긴다
  const updates = mod.slice(mod.indexOf("for await activity in Activity<GoscaUseAttributes>.activityUpdates"));
  assert.ok(updates.indexOf("await Self.endAll(exceptId: activity.id)") > 0);
  assert.ok(updates.indexOf("await Self.endAll(exceptId: activity.id)") < updates.indexOf("watchActivityToken(activity)"));
  // 진행 중 카드를 갱신할 때도 나머지를 닫는다
  const start = mod.slice(mod.indexOf("private func startOrUpdate"));
  const keep = start.indexOf("await Self.endAll(exceptId: current.id)");
  assert.ok(keep > 0 && keep < start.indexOf("await current.update(activityContent)"));
});
