import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const plugin = require("../plugins/withAndroidNfc.js");

type Data = { $: Record<string, string> };
type Filter = { action?: Data[]; category?: Data[]; data: Data[] };

test("기본 호스트는 운영 회원 웹·아카페이뿐(로컬 주소는 넣지 않음)", () => {
  const hosts = plugin.hostsFor(undefined).map((h: { host: string }) => h.host);
  assert.deepEqual(hosts, ["apis.gosca.co.kr", "acapay.gosca.co.kr"]);
});

test("빌드 웹 주소(gosca-1·로컬) 호스트를 더하고, 이미 있으면 겹치지 않는다", () => {
  const g1 = plugin.hostsFor("https://apis.gosca-1.co.kr/login/gosca");
  assert.equal(g1.length, 3);
  assert.deepEqual(g1[2], { scheme: "https", host: "apis.gosca-1.co.kr" });
  assert.deepEqual(plugin.hostsFor("http://localhost:3000/")[2], {
    scheme: "http",
    host: "localhost",
    port: "3000",
  });
  assert.equal(
    plugin.hostsFor("https://apis.gosca.co.kr/login/gosca").length,
    2,
  );
  assert.equal(plugin.hostsFor("not a url").length, 2);
  assert.equal(plugin.hostsFor("gosca://x").length, 2);
});

test("호스트마다 NDEF_DISCOVERED 필터를 따로 만든다(/nfc 경로만, 포트가 있을 때만 포트)", () => {
  const filters: Filter[] = plugin.nfcIntentFilters("http://localhost:3000/");
  assert.equal(filters.length, 3);
  for (const f of filters) {
    assert.equal(
      f.action?.[0].$["android:name"],
      "android.nfc.action.NDEF_DISCOVERED",
    );
    assert.equal(
      f.category?.[0].$["android:name"],
      "android.intent.category.DEFAULT",
    );
    // 한 필터에 data 하나 → scheme·host 를 엇갈려 맞추지 않음
    assert.equal(f.data.length, 1);
    assert.equal(f.data[0].$["android:pathPrefix"], "/nfc");
  }
  assert.equal(filters[0].data[0].$["android:port"], undefined);
  assert.equal(filters[2].data[0].$["android:scheme"], "http");
  assert.equal(filters[2].data[0].$["android:port"], "3000");
});

function runPlugin(manifest: unknown) {
  // withAndroidManifest 가 mod 를 config 에 달아 두므로, 달린 함수를 직접 부른다.
  const config = plugin(
    { name: "t", slug: "t", mods: {} },
    "https://apis.gosca-1.co.kr/login/gosca",
  );
  return config.mods.android.manifest({
    ...config,
    modResults: manifest,
    modRequest: { nextMod: (c: unknown) => c },
  });
}

function manifestWith(filters: unknown[]) {
  return {
    manifest: {
      application: [
        {
          activity: [
            {
              $: { "android:name": ".MainActivity" },
              "intent-filter": filters,
            },
          ],
        },
      ],
    },
  };
}

const filtersOf = (out: {
  modResults: ReturnType<typeof manifestWith>;
}): Filter[] =>
  out.modResults.manifest.application[0].activity[0][
    "intent-filter"
  ] as Filter[];

test("MainActivity 에 호스트별 NDEF 필터를 한 번만 넣는다", async () => {
  const main = {
    action: [{ $: { "android:name": "android.intent.action.MAIN" } }],
  };
  const once = await runPlugin(manifestWith([main]));
  assert.equal(filtersOf(once).length, 4); // MAIN + 운영 2 + gosca-1
  const twice = await runPlugin(once.modResults);
  assert.equal(filtersOf(twice).length, 4);
});

test("스티커 필터가 이미 있으면(옛 android/ 의 한 필터 여러 data) 어디에도 없는 gosca-1 호스트만 더한다", async () => {
  const oldFilter = {
    action: [{ $: { "android:name": "android.nfc.action.NDEF_DISCOVERED" } }],
    data: [
      {
        $: {
          "android:scheme": "https",
          "android:host": "apis.gosca.co.kr",
          "android:pathPrefix": "/nfc",
        },
      },
      {
        $: {
          "android:scheme": "https",
          "android:host": "acapay.gosca.co.kr",
          "android:pathPrefix": "/nfc",
        },
      },
    ],
  };
  const mimeFilter = {
    action: [{ $: { "android:name": "android.nfc.action.NDEF_DISCOVERED" } }],
    data: [{ $: { "android:mimeType": "text/plain" } }],
  };
  const out = await runPlugin(manifestWith([mimeFilter, oldFilter]));
  const filters = filtersOf(out);
  assert.equal(filters.length, 3);
  assert.equal(filters[0].data.length, 1); // mimeType 필터는 그대로
  assert.equal(filters[1].data.length, 2); // 옛 필터도 그대로
  assert.equal(filters[2].data[0].$["android:host"], "apis.gosca-1.co.kr");
  const again = await runPlugin(out.modResults);
  assert.equal(filtersOf(again).length, 3);
});

test("MainActivity 가 없으면 빌드를 멈춘다", async () => {
  await assert.rejects(
    () => runPlugin({ manifest: { application: [{ activity: [] }] } }),
    /MainActivity/,
  );
});
