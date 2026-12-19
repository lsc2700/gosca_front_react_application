const { withAndroidManifest } = require("expo/config-plugins");

const NDEF = "android.nfc.action.NDEF_DISCOVERED";

/** 스티커 주소 호스트. 운영 회원 웹·아카페이. */
const HOSTS = [
  { scheme: "https", host: "apis.gosca.co.kr" },
  { scheme: "https", host: "acapay.gosca.co.kr" },
];

/**
 * 빌드 웹 주소(GOSCA_WEB_URL, 예: gosca-1, USB 디버그용 http://localhost:3000)의 호스트가 목록에 없으면 더한다.
 * 로컬 주소는 그 주소로 빌드할 때만 들어간다(스토어 빌드에 http·localhost 필터가 실리지 않게).
 */
function hostsFor(webUrl) {
  const list = HOSTS.slice();
  if (!webUrl) return list;
  let parsed;
  try {
    parsed = new URL(webUrl);
  } catch {
    return list;
  }
  const scheme = parsed.protocol.replace(":", "");
  if (scheme !== "https" && scheme !== "http") return list;
  const port = parsed.port || undefined;
  const known = list.some(
    (h) => h.scheme === scheme && h.host === parsed.hostname && h.port === port,
  );
  if (!known)
    list.push({ scheme, host: parsed.hostname, ...(port ? { port } : {}) });
  return list;
}

/**
 * 호스트마다 필터를 따로 만든다. 한 필터에 <data> 를 여러 개 넣으면 안드로이드가 scheme·host·port 를 서로 따로 맞춰 보아
 * http://apis.gosca.co.kr/nfc 같은 뜻하지 않은 조합까지 이 앱으로 열린다.
 */
function nfcIntentFilters(webUrl) {
  return hostsFor(webUrl).map((h) => ({
    action: [{ $: { "android:name": NDEF } }],
    category: [{ $: { "android:name": "android.intent.category.DEFAULT" } }],
    data: [
      {
        $: {
          "android:scheme": h.scheme,
          "android:host": h.host,
          ...(h.port ? { "android:port": h.port } : {}),
          "android:pathPrefix": "/nfc",
        },
      },
    ],
  }));
}

/** 스티커 주소(/nfc)만 받는 NDEF 필터인지(이 플러그인이 넣은 것·옛 android/ 의 같은 필터). mimeType 필터 등은 건드리지 않는다. */
function isStickerFilter(filter) {
  const ndef = (filter.action || []).some(
    (a) => a.$?.["android:name"] === NDEF,
  );
  const data = filter.data || [];
  return (
    ndef &&
    data.length > 0 &&
    data.every(
      (d) =>
        d.$?.["android:scheme"] &&
        d.$?.["android:host"] &&
        d.$?.["android:pathPrefix"] === "/nfc" &&
        !d.$?.["android:mimeType"],
    )
  );
}

function dataKey(d) {
  return [
    d.$["android:scheme"],
    d.$["android:host"],
    d.$["android:port"] || "",
  ].join("|");
}

/**
 * 앱이 꺼져 있거나 뒤에 있을 때 댄 스티커(/nfc/...)를 시스템이 이 앱으로 넘기게 한다(2026-12-19).
 * 읽기 자체(지점 NFC 를 켠 경우에만)는 modules/gosca-nfc-android 가 한다. NFC 권한도 그 모듈 매니페스트에 있다.
 * 스티커 필터가 이미 있으면(옛 android/·앞선 prebuild) 어느 스티커 필터에도 없는 호스트의 필터만 더한다
 * → 운영용으로 만든 android/ 에 --clean 없이 gosca-1 주소로 다시 prebuild 해도 gosca-1 호스트가 들어간다.
 */
function withAndroidNfc(config, webUrl) {
  return withAndroidManifest(config, (next) => {
    const app = next.modResults.manifest.application?.[0];
    const activity = app?.activity?.find(
      (a) => a.$?.["android:name"] === ".MainActivity",
    );
    if (!activity) {
      throw new Error(
        "withAndroidNfc: MainActivity 를 매니페스트에서 찾지 못했습니다.",
      );
    }
    const filters = activity["intent-filter"] || [];
    const have = new Set(
      filters.filter(isStickerFilter).flatMap((f) => f.data.map(dataKey)),
    );
    const added = nfcIntentFilters(webUrl).filter(
      (f) => !have.has(dataKey(f.data[0])),
    );
    activity["intent-filter"] = [...filters, ...added];
    return next;
  });
}

module.exports = withAndroidNfc;
module.exports.hostsFor = hostsFor;
module.exports.nfcIntentFilters = nfcIntentFilters;
