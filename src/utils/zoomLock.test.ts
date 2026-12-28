import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDoubleTapGuard,
  isBlockedZoomKeyEvent,
  isBlockedZoomWheelEvent,
  isPinchTouchEvent,
} from './zoomLock';

test('blocks desktop browser zoom keyboard shortcuts while allowing normal keys', () => {
  assert.equal(isBlockedZoomKeyEvent({ ctrlKey: true, metaKey: false, key: '+' }), true);
  assert.equal(isBlockedZoomKeyEvent({ ctrlKey: true, metaKey: false, key: '-' }), true);
  assert.equal(isBlockedZoomKeyEvent({ ctrlKey: true, metaKey: false, key: '=' }), true);
  assert.equal(isBlockedZoomKeyEvent({ ctrlKey: false, metaKey: true, code: 'Digit0' }), true);
  assert.equal(isBlockedZoomKeyEvent({ ctrlKey: true, metaKey: false, code: 'NumpadAdd' }), true);
  assert.equal(isBlockedZoomKeyEvent({ ctrlKey: true, metaKey: false, code: 'NumpadSubtract' }), true);
  assert.equal(isBlockedZoomKeyEvent({ ctrlKey: false, metaKey: false, key: '+' }), false);
  assert.equal(isBlockedZoomKeyEvent({ ctrlKey: true, metaKey: false, key: 'c' }), false);
});

test('blocks ctrl/cmd wheel zoom and multi-finger pinch touches', () => {
  assert.equal(isBlockedZoomWheelEvent({ ctrlKey: true, metaKey: false }), true);
  assert.equal(isBlockedZoomWheelEvent({ ctrlKey: false, metaKey: true }), true);
  assert.equal(isBlockedZoomWheelEvent({ ctrlKey: false, metaKey: false }), false);

  assert.equal(isPinchTouchEvent({ touches: { length: 2 } }), true);
  assert.equal(isPinchTouchEvent({ touches: { length: 1 } }), false);
  assert.equal(isPinchTouchEvent({ touches: null }), false);
});

test('double-tap guard blocks rapid double-tap on non-interactive surfaces but allows interactive taps', () => {
  const guard = createDoubleTapGuard(320, 48);
  assert.equal(
    guard({
      now: 1000,
      touchesLength: 0,
      changedTouchesLength: 1,
      clientX: 120,
      clientY: 200,
      isInteractiveTarget: false,
    }),
    false
  );
  // Rapid second tap within 200ms and 10px -> blocked
  assert.equal(
    guard({
      now: 1200,
      touchesLength: 0,
      changedTouchesLength: 1,
      clientX: 128,
      clientY: 206,
      isInteractiveTarget: false,
    }),
    true
  );
  // Rapid taps on interactive buttons/inputs -> allowed
  assert.equal(
    guard({
      now: 1350,
      touchesLength: 0,
      changedTouchesLength: 1,
      clientX: 128,
      clientY: 206,
      isInteractiveTarget: true,
    }),
    false
  );
});
