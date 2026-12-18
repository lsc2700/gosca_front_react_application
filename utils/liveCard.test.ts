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
} from "./liveCard.ts";
import {
  CONTENT_STATE_KEYS,
  liveWebPath,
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
  assert.deepEqual(n.data, { type: "LIVE_CARD", pstore: "개발공간" });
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
  assert.equal(liveWebPath("개발 공간"), "/storeMain/G/%EA%B0%9C%EB%B0%9C%20%EA%B3%B5%EA%B0%84?tab=my");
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

  const moduleSwift = fs.readFileSync(
    "modules/gosca-live-activity/ios/GoscaLiveActivityModule.swift",
    "utf8",
  );
  assert.ok(moduleSwift.includes('Name("GoscaLiveActivity")'));
  assert.ok(moduleSwift.includes('Events("onPushToStartToken", "onActivityToken")'));
  assert.ok(moduleSwift.includes("pushToStartTokenUpdates"));
  assert.ok(moduleSwift.includes("pushTokenUpdates"));
  assert.ok(moduleSwift.includes("#available(iOS 17.2, *)"));
  assert.ok(moduleSwift.includes("#available(iOS 16.2, *)"));
  const podspec = fs.readFileSync("modules/gosca-live-activity/ios/GoscaLiveActivity.podspec", "utf8");
  assert.ok(podspec.includes("s.weak_frameworks = 'ActivityKit'"));

  const plugin = fs.readFileSync("plugins/withLiveActivity.js", "utf8");
  assert.ok(plugin.includes("NSSupportsLiveActivities = true"));
  const appConfig = fs.readFileSync("app.config.js", "utf8");
  assert.ok(appConfig.includes('"@bacons/apple-targets"'));
  assert.ok(appConfig.includes("withLiveActivity(withIosNfc(config))"));
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  assert.ok(pkg.devDependencies["@bacons/apple-targets"]);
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
