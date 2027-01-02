const fs = require("node:fs");
const path = require("node:path");

// react-native-webview 13.15.0 requests Android permissions without exposing
// PermissionRequest.getOrigin() to JS. Check both frames before the OS prompt.
// SHA-256 of the complete pinned 13.15.0 Java source after patching (LF).
const expected = "640d862cff0522ca4ed786ca31d5f6a51a96aad55819329cfb3041742a6f0360";
function verify(source) {
  if (require("node:crypto").createHash("sha256").update(source).digest("hex") !== expected) {
    throw new Error("Unexpected WebView permission source. Review and refresh dependencies.");
  }
  return source;
}
const marker = "GOSCA_MEMBER_MIC_GUARD_1";
const guard = `
    // ${marker}
    private static boolean trustedMicPage(Uri uri) {
        if (uri == null || !"https".equals(uri.getScheme())) return false;
        String authority = uri.getEncodedAuthority();
        if (authority == null) return false;
        if (authority.endsWith(":443")) authority = authority.substring(0, authority.length() - 4);
        return "apis.gosca.co.kr".equals(authority);
    }

    private boolean micOriginAllowed(PermissionRequest request) {
        String top = mWebView.getUrl();
        if (top == null) return false;
        Uri page = Uri.parse(top);
        return trustedMicPage(page) && "/member/voice-input".equals(page.getEncodedPath())
                && trustedMicPage(request.getOrigin());
    }

    private void handleMicResult(boolean granted) {
        Activity activity = mWebView.getThemedReactContext().getCurrentActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        // A dismissed first dialog can also report DENIED with no rationale.
        // An earlier install may have been blocked before our first request.
        android.content.SharedPreferences history = activity.getSharedPreferences("gosca_mic", 0);
        if (granted) {
            history.edit().remove("denied_once").apply();
            return;
        }
        boolean previousDenial = history.getBoolean("denied_once", false);
        history.edit().putBoolean("denied_once", true).apply();
        if (!previousDenial || activity.shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) return;
        new android.app.AlertDialog.Builder(activity)
                .setTitle("마이크 권한 확인")
                .setMessage("마이크를 다시 누르면 권한 창이 나타납니다. 나타나지 않으면 앱 정보의 권한 → 마이크를 허용하면 말로 입력할 수 있습니다.")
                .setNegativeButton("닫기", null)
                .setPositiveButton("설정 열기", (dialog, which) -> {
                    android.content.Intent intent = new android.content.Intent(
                            android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.fromParts("package", activity.getPackageName(), null));
                    try {
                        activity.startActivity(intent);
                    } catch (android.content.ActivityNotFoundException | SecurityException unavailable) {
                        android.widget.Toast.makeText(activity, "휴대폰 설정의 고스카 → 권한 → 마이크에서 허용할 수 있습니다.", android.widget.Toast.LENGTH_LONG).show();
                    }
                }).show();
    }

    @Override
    public void onPermissionRequestCanceled(PermissionRequest request) {
        if (request == permissionRequest) {
            permissionRequest = null;
            grantedPermissions = null;
        }
        super.onPermissionRequestCanceled(request);
    }
`;

function patch(source) {
  if (source.includes(marker) && source.includes(guard)) return verify(source);
  if (source.includes("private static boolean trustedMicPage(")) throw new Error("Refresh WebView dependencies before prebuild");
  function replaceOnce(text, replacement) {
    if (source.split(text).length !== 2) throw new Error("Review react-native-webview permission handler before building");
    source = source.replace(text, replacement);
  }
  const start = "    @Override\n    public void onPermissionRequest(final PermissionRequest request) {";
  replaceOnce(start, guard + start + `
        // Never overwrite an outstanding WebView prompt.
        if (permissionRequest != null ||
                (java.util.Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                 && (request.getResources().length != 1 || !micOriginAllowed(request) || permissionsRequestShown))) {
            request.deny();
            return;
        }`);
  const alreadyGranted = "if (ContextCompat.checkSelfPermission(this.mWebView.getThemedReactContext(), androidPermission) == PackageManager.PERMISSION_GRANTED) {";
  replaceOnce(alreadyGranted, alreadyGranted + "\n                    if (Manifest.permission.RECORD_AUDIO.equals(androidPermission)) handleMicResult(true);");
  // Android may return two empty arrays when the system dialog is interrupted.
  const reset = "        permissionsRequestShown = false;";
  replaceOnce(reset, reset + `
        if ((permissions.length == 0 || grantResults.length != permissions.length)
                && permissionRequest != null) {
            permissionRequest.deny();
            permissionRequest = null;
            grantedPermissions = null;
        }`);
  replaceOnce("boolean granted = grantResults[i] == PackageManager.PERMISSION_GRANTED;",
    "boolean granted = i < grantResults.length && grantResults[i] == PackageManager.PERMISSION_GRANTED;");
  const audio = "if (permission.equals(Manifest.permission.RECORD_AUDIO)) {";
  replaceOnce(audio, audio + `
                if (permissionRequest != null && !micOriginAllowed(permissionRequest)) {
                    permissionRequest.deny();
                    permissionRequest = null;
                    grantedPermissions = null;
                } else if (permissionRequest != null && i < grantResults.length) {
                    handleMicResult(granted);
                }`);
  replaceOnce("permissionRequest.grant(grantedPermissions.toArray(new String[0]));",
    "if (grantedPermissions.isEmpty()) permissionRequest.deny();\n            else permissionRequest.grant(grantedPermissions.toArray(new String[0]));");
  return verify(source);
}

function install(root) {
  const lib = path.join(root, "node_modules/react-native-webview");
  if (require(path.join(lib, "package.json")).version !== "13.15.0") {
    throw new Error("Verify microphone permissions for the new react-native-webview version");
  }
  const target = path.join(lib, "android/src/main/java/com/reactnativecommunity/webview/RNCWebChromeClient.java");
  const relative = path.relative(fs.realpathSync(root), fs.realpathSync(target));
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Use project-local WebView dependencies");
  const source = fs.readFileSync(target, "utf8");
  const next = patch(source.replace(/\r\n/g, "\n"));
  if (source !== next) fs.writeFileSync(target, next);
}

function androidGuard(config) { return require("expo/config-plugins").withAppBuildGradle(config, config => {
  install(config.modRequest.projectRoot);
  // A fresh npm install after prebuild must not silently drop the origin guard.
  const check = `
def goscaMicSource = rootProject.file("../node_modules/react-native-webview/android/src/main/java/com/reactnativecommunity/webview/RNCWebChromeClient.java")
def goscaMicHash = java.security.MessageDigest.getInstance("SHA-256").digest(goscaMicSource.bytes).encodeHex().toString()
if (goscaMicHash != "${expected}") {
    throw new GradleException("Run Expo prebuild to restore WebView microphone checks")
}
`;
  const contents = config.modResults.contents.replace(/\ndef goscaMicSource = [^\n]+\n(?:def goscaMicHash = [^\n]+\n)?if \([^\n]+\) \{\n    throw new GradleException\("Run Expo prebuild to restore WebView microphone checks"\)\n\}\n/g, "");
  config.modResults.contents = contents + check;
  return config;
});
}

const iosHash = "8b43e38658266cdf8137d3d9ff13e7b999480b9ea198df0f9ba56838aff91be0";
const iosMarker = "GOSCA_MEMBER_AUDIO_ONLY";
const iosGuard = [
  "  // GOSCA_MEMBER_AUDIO_ONLY",
  "  if (type != WKMediaCaptureTypeCamera) {",
  "    NSURL *page = webView.URL;",
  "    BOOL trusted = type == WKMediaCaptureTypeMicrophone && frame.isMainFrame &&",
  '      [page.scheme isEqualToString:@"https"] && [page.host isEqualToString:@"apis.gosca.co.kr"] &&',
  '      [page.path isEqualToString:@"/member/voice-input"] &&',
  "      (!page.port || page.port.integerValue == 443) && !page.user && !page.password &&",
  '      [origin.protocol isEqualToString:@"https"] && [origin.host isEqualToString:@"apis.gosca.co.kr"] &&',
  "      (origin.port == 0 || origin.port == 443);",
  "    decisionHandler(trusted ? WKPermissionDecisionPrompt : WKPermissionDecisionDeny);",
  "    return;",
  "  }",
].join("\n");
function patchIos(source) {
  const hook = "decisionHandler:(void (^)(WKPermissionDecision decision))decisionHandler {";
  if (!source.includes(iosMarker)) {
    if (source.split(hook).length !== 2) throw new Error("Review WebKit permission delegate");
    source = source.replace(hook, hook + "\n" + iosGuard);
  }
  if (require("node:crypto").createHash("sha256").update(source).digest("hex") !== iosHash) {
    throw new Error("Review WebKit microphone guard");
  }
  return source;
}

function memberMic(config) {
  const {withAndroidManifest, withDangerousMod, withPodfile} = require("expo/config-plugins");
  config.ios.infoPlist.NSMicrophoneUsageDescription = "채팅에서 마이크 버튼을 누르면 말한 내용을 글로 입력하기 위해 마이크를 사용합니다.";
  config.android.permissions = [...new Set([...(config.android.permissions || []), "RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS"])];
  config = withAndroidManifest(config, mod => {
    const manifest = mod.modResults.manifest;
    const key = "android.hardware.microphone";
    // Keep text chat accessible on devices without a microphone.
    const features = (manifest["uses-feature"] ||= []);
    let feature = features.find(f => f.$["android:name"] === key);
    if (!feature) features.push(feature = {$: {"android:name": key}});
    feature.$["android:required"] = "false";
    return mod;
  });
  config = withPodfile(config, mod => {
    const lines = [
      "# GOSCA_MEMBER_AUDIO_ONLY",
      "require 'digest'",
      "gosca_webview = File.expand_path('../node_modules/react-native-webview/apple/RNCWebViewImpl.m', __dir__)",
      "abort 'Review WebKit microphone guard' unless Digest::SHA256.file(gosca_webview).hexdigest == '" + iosHash + "'",
    ];
    const body = mod.modResults.contents.replace(/# GOSCA_MEMBER_AUDIO_ONLY\n(?:[^\n]*\n){3}/g, "");
    mod.modResults.contents = lines.join("\n") + "\n" + body;
    return mod;
  });
  return withDangerousMod(androidGuard(config), ["ios", async mod => {
    const root = mod.modRequest.projectRoot;
    const file = path.join(root, "node_modules/react-native-webview/apple/RNCWebViewImpl.m");
    const relative = path.relative(fs.realpathSync(root), fs.realpathSync(file));
    if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Use project-local WebView");
    const before = fs.readFileSync(file, "utf8");
    const after = patchIos(before.replace(/\r\n/g, "\n"));
    if (before !== after) fs.writeFileSync(file, after);
    return mod;
  }]);
}
module.exports = memberMic;
module.exports.patch = patch;
module.exports.patchIos = patchIos;
