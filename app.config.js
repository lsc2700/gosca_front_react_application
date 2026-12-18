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
  config.expo.android.versionCode = 62;
}

const withIosNfc = require("./plugins/withIosNfc");
const withLiveActivity = require("./plugins/withLiveActivity");

/** 아이폰 라이브 액티비티 위젯 확장(targets/live-activity). 세 변형 모두 같은 설정을 쓴다. */
const APPLE_TEAM_ID = "5D59MAHH43";
if (config.expo) {
  config.expo.plugins = [...(config.expo.plugins || []), "@bacons/apple-targets"];
  if (config.expo.ios && !config.expo.ios.appleTeamId) {
    config.expo.ios.appleTeamId = APPLE_TEAM_ID;
  }
}

const webUrl = process.env.GOSCA_WEB_URL;
if (webUrl && config.expo && config.expo.extra) {
  config.expo.extra.webUrl = webUrl;
}

module.exports = withLiveActivity(withIosNfc(config));
