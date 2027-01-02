const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const plugin = require("./with-webview-mic");
function source(name) {
  return fs.readFileSync("node_modules/react-native-webview/" + name, "utf8").replace(/\r\n/g, "\n");
}
for (const [platform, path, fn] of [
  ["Android","android/src/main/java/com/reactnativecommunity/webview/RNCWebChromeClient.java",plugin.patch],
  ["iOS","apple/RNCWebViewImpl.m",plugin.patchIos],
]) {
  test(platform + " restricts audio to member HTTPS, rejects dependency drift", () => {
    const result = fn(source(path));
    assert.equal(fn(result), result);
    assert.ok(result.includes("/member/voice-input"));
    assert.throws(() => fn(result.replace("apis.gosca.co.kr","other.invalid")));
    assert.match(result,/apis\.gosca\.co\.kr/);
    assert.doesNotMatch(result,/admin\.gosca|acapay\.gosca/);
    if (platform === "Android") {
      assert.match(result,/trustedMicPage\(page\).*page.getEncodedPath/s);
      assert.match(result,/trustedMicPage\(request.getOrigin\(\)\)/);
      assert.match(result,/request.getResources\(\).length != 1/);
      assert.match(result,/onPermissionRequestCanceled/);
    } else {
      assert.match(result,/frame.isMainFrame/);
      assert.match(result,/trusted \? WKPermissionDecisionPrompt : WKPermissionDecisionDeny/);
    }
  });
}
for (const variant of ["gosca","anding","lchayim"]) {
  test("config: " + variant, () => {
    process.env.APP_VARIANT = variant;
    process.env.ANDROID_STORE_PACKAGE = "com.user.gosca";
    delete require.cache[require.resolve("../app.config")];
    const cfg = require("../app.config").expo;
    assert.equal(cfg.plugins.includes("./plugins/with-webview-mic"),variant === "gosca");
    if (variant === "gosca") {
      assert.equal(cfg.android.package,"com.user.gosca");
      assert.equal(cfg.ios.bundleIdentifier,"com.gosca.users");
      const result = plugin(cfg);
      assert.ok(result.android.permissions.includes("RECORD_AUDIO"));
      assert.match(result.ios.infoPlist.NSMicrophoneUsageDescription,/마이크 버튼/);
    }
  });
}
test("No startup permission prompt or forced update dialog", () => {
  const main = fs.readFileSync("App.tsx","utf8");
  assert.doesNotMatch(main,/getUserMedia|RECORD_AUDIO|requestRecordingPermissionsAsync|promptStoreUpdate\s*\(/);
  assert.match(main,/availableStoreUpdate\(/);
});
