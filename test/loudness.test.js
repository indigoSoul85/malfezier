import test from 'node:test';
import assert from 'node:assert/strict';
import { bandLimitLossDb, bandLimitMakeupDb } from '../public/app/loudness.js';

test('a wide-open band loses (almost) nothing', () => {
  assert.ok(bandLimitLossDb(20, 20000) > -0.3);
  assert.ok(bandLimitMakeupDb(20, 20000) < 0.3);
});

test('narrower bands lose more and get more make-up', () => {
  const wide = bandLimitLossDb(80, 8000);
  const phone = bandLimitLossDb(300, 3400);
  const walkie = bandLimitLossDb(600, 2500);
  assert.ok(wide > phone && phone > walkie, `${wide} ${phone} ${walkie}`);
  assert.ok(bandLimitMakeupDb(600, 2500) > bandLimitMakeupDb(300, 3400));
});

test('make-up is partial and capped', () => {
  const loss = -bandLimitLossDb(600, 2500);
  assert.ok(bandLimitMakeupDb(600, 2500) < loss);
  assert.ok(bandLimitMakeupDb(790, 810) <= 12);
});
