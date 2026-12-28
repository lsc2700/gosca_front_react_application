import { test } from "node:test";
import assert from "node:assert/strict";
import { createIosStoreOpener, goscaListing } from "./iosStore.ts";

for (const mode of ["restricted", "queryError", "launchError", "review", "update"]) {
  test("iOS store " + mode, async () => {
    const events: string[] = [];
    const open = createIosStoreOpener({
      async canOpenURL(url) {
        events.push("check");
        assert.ok(goscaListing(url));
        if (mode === "queryError") throw new Error();
        return mode !== "restricted";
      },
      async openURL(url) {
        events.push(url);
        if (mode === "launchError") throw new Error();
      },
      unavailable() { events.push("alert"); },
    });
    await Promise.all([open(mode !== "update"), open(true)]);
    await open(false);
    const expected = ["check"];
    if (!["restricted", "queryError"].includes(mode)) {
      expected.push("itms-apps://apps.apple.com/kr/app/id1505155896" +
        (mode === "update" ? "" : "?action=write-review"));
    }
    if (!["review","update"].includes(mode)) expected.push("alert");
    assert.deepEqual(events, expected);
  });
}
test("only intercept the Gosca listing", () => {
  assert.ok(goscaListing("https://apps.apple.com/kr/app/gosca/id1505155896"));
  for (const input of ["https://apps.apple.com/kr/app/id15051558960", "https://apps.apple.com.example.net/app/id1505155896", "market://details?id=com.user.gosca", "https://apps.apple.com/app/id123", "kakaopay://pay"]) {
    assert.equal(goscaListing(input), false);
  }
});

test("iOS store scheme budget preserves every configured payment app", () => {
  const raw = require("../configs/app.gosca.json").expo.ios.infoPlist.LSApplicationQueriesSchemes;
  const built = require("../app.config.js").expo.ios.infoPlist.LSApplicationQueriesSchemes;
  assert.deepEqual(built, [...new Set(["itms-apps", ...raw])]);
  assert.ok(built.length <= 50);
});
