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
  });
});
