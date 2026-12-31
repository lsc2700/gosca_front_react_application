import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import {
  BLE_DOOR_SCAN_RESULT_TYPE,
  BLE_DOOR_SCAN_TYPE,
  bleDoorScanResultScript,
  parseBleDoorScanRequest,
} from "./goscaBleDoorMessage.ts";

test("GOSCA_BLE_DOOR_SCAN 만 받고 requestId 가 있어야 한다", () => {
  assert.equal(parseBleDoorScanRequest({ type: "GOSCA_NFC" }), null);
  assert.equal(
    parseBleDoorScanRequest({ type: BLE_DOOR_SCAN_TYPE, requestId: "  " }),
    null,
  );
  assert.deepEqual(
    parseBleDoorScanRequest({
      type: BLE_DOOR_SCAN_TYPE,
      requestId: "a1",
      serviceUuid: "4fafc201-1fb5-459e-8fcc-c5c9c331914b",
      timeoutMs: 4000,
    }),
    {
      requestId: "a1",
      serviceUuid: "4fafc201-1fb5-459e-8fcc-c5c9c331914b",
      timeoutMs: 4000,
    },
  );
});

test("웹에 넣는 결과는 MessageEvent 이고 연결 없이 이름만 실는다", () => {
  const script = bleDoorScanResultScript({
    requestId: "a1",
    ok: true,
    names: ["door_704bcaf132cc"],
  });
  assert.ok(script.includes(BLE_DOOR_SCAN_RESULT_TYPE));
  assert.ok(script.includes("door_704bcaf132cc"));
  assert.ok(script.includes("MessageEvent"));
  assert.ok(!script.includes("gatt"));
});

test("App 은 GOSCA_BLE_DOOR_SCAN 을 회원 웹 전용으로 받아 스캔한다", () => {
  const app = fs.readFileSync("App.tsx", "utf8").replace(/\r\n/g, "\n");
  assert.ok(app.includes("handleBleDoorScanWebMessage"));
  assert.ok(app.includes("bleDoorScan"));
  const gate = fs.readFileSync("utils/webMessageGate.ts", "utf8");
  assert.ok(gate.includes("GOSCA_BLE_DOOR_SCAN"));
});
