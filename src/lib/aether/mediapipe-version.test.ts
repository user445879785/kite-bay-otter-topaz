import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { TASKS_VISION_VERSION } from "./mediapipe-version.ts";

test("the CDN runtime matches the installed MediaPipe package", () => {
  const url = new URL("../../../node_modules/@mediapipe/tasks-vision/package.json", import.meta.url);
  const installed = (JSON.parse(readFileSync(url, "utf8")) as { version: string }).version;
  assert.equal(TASKS_VISION_VERSION, installed);
});
