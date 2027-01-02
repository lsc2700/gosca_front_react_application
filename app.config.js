const variant = process.env.APP_VARIANT || "gosca";
const configFile =
  variant === "lchayim"
    ? "./configs/app.lchayim.json"
    : variant === "anding"
      ? "./configs/app.anding.json"
      : "./configs/app.gosca.json";

const config = JSON.parse(JSON.stringify(require(configFile)));

/** Play 스토어 고스카만 com.user.gosca. 미리보기 APK는 com.gosca.users 유지. */
if (
  variant === "gosca" &&
  process.env.ANDROID_STORE_PACKAGE === "com.user.gosca" &&
  config.expo &&
  config.expo.android
) {
  config.expo.android.package = "com.user.gosca";
  // 스토어 빌드(eas.json production-play)는 appVersionSource=remote·autoIncrement 라 EAS 가 versionCode 를 올린다.
  // 이 값은 로컬 빌드·처음 값으로만 쓰인다(4.1.8 제출 때 62).
  config.expo.android.versionCode = 62;
}

const withIosNfc = require("./plugins/withIosNfc");
const withAndroidNfc = require("./plugins/withAndroidNfc");
const withLiveActivity = require("./plugins/withLiveActivity");
const withLaunchRestoreFlag = require("./plugins/withLaunchRestoreFlag");

/**
 * 아이폰 라이브 액티비티 위젯 확장(targets/live-activity). 세 변형 모두 같은 설정을 쓴다.
 * 확장 App ID·프로필이 아직 없어(애플 약관 동의 대기) 켜면 아이폰 서명이 실패한다.
 * 그래서 GOSCA_LIVE_ACTIVITY=1 로 빌드할 때만 붙인다(2026-12-19). 끄면 NFC 등 나머지는 그대로 빌드된다.
 */
const APPLE_TEAM_ID = "5D59MAHH43";
const liveActivityOn = process.env.GOSCA_LIVE_ACTIVITY === "1";
if (config.expo && liveActivityOn) {
  config.expo.plugins = [...(config.expo.plugins || []), "@bacons/apple-targets"];
  if (config.expo.ios && !config.expo.ios.appleTeamId) {
    config.expo.ios.appleTeamId = APPLE_TEAM_ID;
  }
}

const webUrl = process.env.GOSCA_WEB_URL;
if (webUrl && config.expo && config.expo.extra) {
  config.expo.extra.webUrl = webUrl;
}

/** NFC 입실 권한은 NFC 를 쓰는 고스카 앱만(다른 두 앱 프로필에는 NFC 기능이 없다). */
// 플러그인은 expo 객체에 적용해야 mods 가 읽힌다(바깥 객체 맨 위 키는 버려진다).
if (config.expo && variant === "gosca") config.expo = withIosNfc(config.expo);
// 안드로이드: 스티커 주소(/nfc)를 이 앱이 받게 한다. 읽기 모듈(modules/gosca-nfc-android)은 세 앱 모두 연결되지만 웹이 켜지 않으면 쓰지 않는다.
if (config.expo && variant === "gosca") config.expo = withAndroidNfc(config.expo, webUrl);
/**
 * 아이폰에서 앱을 열지 않은 채 스티커를 대면 시스템 알림 → 이 앱으로 열리게(유니버설 링크, 없으면 사파리가 연다).
 * 서버(apis.gosca.co.kr/.well-known/apple-app-site-association)에는 /nfc/* 가 이미 있다. 그러나 지금 서명 프로필에
 * Associated Domains 권한이 없어 켜면 서명이 실패한다 → 애플 개발자 사이트에서 App ID 에 그 기능을 켜고 프로필을
 * 다시 받은 뒤 GOSCA_IOS_APPLINKS=1 로 빌드한다(2026-12-20).
 */
if (config.expo && variant === "gosca" && process.env.GOSCA_IOS_APPLINKS === "1") {
  // 아카페이 주소 스티커도 같은 입실 토큰이다(회원 웹 tokenFromNfcUrl 이 acapay 주소를 받고, 앱은 토큰만 꺼내 회원 웹
  // /nfc/{token} 으로 연다 — 안드로이드 스티커 필터와 같음). 아카페이 서버에는 apple-app-site-association 이 아직 없어
  // 올리기 전까지 아카페이 스티커는 사파리로 열린다.
  const domains = ["applinks:apis.gosca.co.kr", "applinks:acapay.gosca.co.kr"];
  try {
    const host = webUrl ? new URL(webUrl).hostname : "";
    if (host && !domains.includes(`applinks:${host}`)) domains.push(`applinks:${host}`);
  } catch {
    // 잘못된 주소면 운영 호스트만
  }
  config.expo.ios = { ...(config.expo.ios || {}), associatedDomains: domains };
}
// NFC 모듈(CoreNFC)은 세 앱 모두에 연결되므로 사용 문구는 모두 넣는다(없으면 심사 ITMS-90683). 읽기는 고스카만.
if (config.expo && config.expo.ios) {
  config.expo.ios.infoPlist = {
    NFCReaderUsageDescription: "입실·퇴실 스티커를 읽기 위해 NFC를 사용합니다.",
    ...(config.expo.ios.infoPlist || {}),
  };
}
if (config.expo && liveActivityOn) config.expo = withLiveActivity(config.expo);
if (config.expo) config.expo = withLaunchRestoreFlag(config.expo);
if (variant === "gosca") {
  config.expo.plugins = [...(config.expo.plugins || []), "./plugins/with-webview-mic"];
  const plist = config.expo.ios.infoPlist;
  const existing = plist.LSApplicationQueriesSchemes || [];
  plist.LSApplicationQueriesSchemes = [...new Set(["itms-apps", ...existing])];
}

module.exports = config;
