import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

test("MainActivity.onCreate 첫머리에 되살림 표시를 한 번만 넣는다", () => {
  const plugin = require("../plugins/withLaunchRestoreFlag.js");
  const src = [
    "class MainActivity : ReactActivity() {",
    "  override fun onCreate(savedInstanceState: Bundle?) {",
    "    SplashScreenManager.registerOnActivity(this)",
    "    super.onCreate(null)",
    "  }",
    "}",
  ].join("\n");
  const { withMainActivity } = require("expo/config-plugins");
  assert.equal(typeof withMainActivity, "function");
  // 플러그인 안의 바꾸기만 시험: mods 를 직접 돌린다
  const cfg = plugin({ name: "x", slug: "x" });
  const mod = cfg.mods.android.mainActivity;
  return mod({ ...cfg, modRequest: {}, modResults: { language: "kt", contents: src } }).then((out: { modResults: { contents: string } }) => {
    const text = out.modResults.contents;
    assert.equal(text.split(plugin.MARK).length - 1, 1);
    assert.ok(text.indexOf(plugin.MARK) < text.indexOf("super.onCreate(null)"));
    // 새 인텐트는 남기고 되살림 표시를 지운다
    assert.ok(text.includes("override fun onNewIntent(intent: android.content.Intent)"));
    assert.ok(text.includes("setIntent(intent)"));
    assert.ok(text.includes("GoscaLaunchState.restored = false"));
  });
});

test("되살림 표시만 있는 MainActivity 에도 onNewIntent 를 넣고, 다시 돌려도 겹치지 않는다", async () => {
  const plugin = require("../plugins/withLaunchRestoreFlag.js");
  const src = [
    "class MainActivity : ReactActivity() {",
    "  override fun onCreate(savedInstanceState: Bundle?) {",
    `    expo.modules.goscalaunchintent.${plugin.MARK}`,
    "    super.onCreate(null)",
    "  }",
    "}",
  ].join("\n");
  const cfg = plugin({ name: "x", slug: "x" });
  const mod = cfg.mods.android.mainActivity;
  const run = async (contents: string) =>
    (await mod({ ...cfg, modRequest: {}, modResults: { language: "kt", contents } })).modResults.contents as string;
  const once = await run(src);
  const twice = await run(once);
  for (const text of [once, twice]) {
    assert.equal(text.split("override fun onNewIntent(").length - 1, 1);
    assert.equal(text.split(plugin.MARK).length - 1, 1);
  }
});
