import { test } from "node:test";
import assert from "node:assert/strict";
import { FaceModel, normLevel, normState, normStyle, normBrain, smoothLevel, STATES, STYLES, BRAINS } from "../face-core.js";

test("defaults: idle, minimal, local, level 0", () => {
  const m = new FaceModel();
  assert.deepEqual([m.state, m.faceStyle, m.brain, m.level], ["idle", "minimal", "local", 0]);
});

test("enums are the agreed sets", () => {
  assert.deepEqual([...STATES], ["idle", "listening", "thinking", "speaking", "sleep"]);
  assert.deepEqual([...STYLES], ["minimal", "metallic", "pixel", "hologram"]);
  assert.deepEqual([...BRAINS], ["cloud", "local", "home"]);
});

test("normalisers trim, lowercase, and fall back", () => {
  assert.equal(normState(" Speaking "), "speaking");
  assert.equal(normState("dancing"), "idle");
  assert.equal(normStyle("PIXEL"), "pixel");
  assert.equal(normBrain("moon", "home"), "home");
});

test("level clamps and survives garbage", () => {
  assert.equal(normLevel(2), 1);
  assert.equal(normLevel(-3), 0);
  assert.equal(normLevel("0.5"), 0.5);
  assert.equal(normLevel(NaN), 0);
  assert.equal(normLevel(undefined), 0);
  assert.equal(normLevel("loud"), 0);
});

test("set() reports changes and ignores invalid enums", () => {
  const m = new FaceModel();
  assert.equal(m.set({ state: "listening" }), true);
  assert.equal(m.set({ state: "listening" }), false);
  assert.equal(m.set({ state: "bogus" }), false);
  assert.equal(m.state, "listening");
  assert.equal(m.set({ brain: "cloud", faceStyle: "hologram" }), true);
});

test("subscribers get the changed keys; unsubscribe works", () => {
  const m = new FaceModel();
  const seen = [];
  const off = m.subscribe((_, keys) => seen.push(keys));
  m.set({ state: "thinking", level: 0.4 });
  assert.deepEqual(seen[0], ["state", "level"]);
  off();
  m.set({ state: "idle" });
  assert.equal(seen.length, 1);
});

test("needsLoop is false when idle, true while a level is catching up", () => {
  const m = new FaceModel();
  assert.equal(m.needsLoop, false);
  m.set({ state: "speaking", level: 0.8 });
  assert.equal(m.needsLoop, true);
  for (let i = 0; i < 200 && m.needsLoop; i++) m.tick(1 / 60);
  assert.equal(m.shown, 0.8);
  assert.equal(m.needsLoop, false);
});

test("level is ignored outside listening/speaking and decays to 0", () => {
  const m = new FaceModel({ state: "speaking", level: 1 });
  m.shown = 1;
  m.set({ state: "thinking" });
  assert.equal(m.needsLoop, true);
  for (let i = 0; i < 300 && m.needsLoop; i++) m.tick(1 / 60);
  assert.equal(m.shown, 0);
});

test("envelope: attack is faster than release", () => {
  const up = smoothLevel(0, 1, 0.05);
  const down = 1 - smoothLevel(1, 0, 0.05);
  assert.ok(up > down);
  assert.equal(smoothLevel(0.5, 0.5, 0.1), 0.5);
});
