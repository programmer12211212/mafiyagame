import assert from 'node:assert/strict';
import test from 'node:test';
import { getWinterThemeSettings, updateWinterThemeSettings } from './db.ts';
import { RoomManager } from './roomManager.ts';

test('winter theme settings persist partial and full updates and restore cleanly', () => {
  const original = getWinterThemeSettings();

  try {
    const enabled = updateWinterThemeSettings({ enabled: true });
    assert.equal(enabled.enabled, true);
    assert.equal(typeof enabled.snowEnabled, 'boolean');
    assert.ok(['low', 'medium', 'high'].includes(enabled.snowIntensity));

    const updated = updateWinterThemeSettings({
      snowEnabled: false,
      snowIntensity: 'high',
    });
    assert.equal(updated.enabled, true);
    assert.equal(updated.snowEnabled, false);
    assert.equal(updated.snowIntensity, 'high');

    // Invalid snowIntensity must be ignored safely without throwing
    const afterInvalid = updateWinterThemeSettings({
      snowIntensity: 'blizzard' as 'low' | 'medium' | 'high',
    });
    assert.equal(afterInvalid.snowIntensity, 'high');

    const disabled = updateWinterThemeSettings({
      enabled: false,
      snowEnabled: true,
      snowIntensity: 'low',
    });
    assert.deepEqual(disabled, {
      enabled: false,
      snowEnabled: true,
      snowIntensity: 'low',
    });
  } finally {
    updateWinterThemeSettings(original);
  }

  assert.deepEqual(getWinterThemeSettings(), original);
});

test('RoomManager.broadcastSystemEvent handles zero connected clients safely', () => {
  const manager = new RoomManager();
  assert.doesNotThrow(() => {
    manager.broadcastSystemEvent({
      type: 'theme:winter-updated',
      winterTheme: {
        enabled: true,
        snowEnabled: true,
        snowIntensity: 'medium',
      },
    });
  });
});
