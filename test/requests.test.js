import assert from 'node:assert/strict';
import test from 'node:test';
import { createLatestGate } from '../public/requests.js';

test('only the latest request stays current; invalidate retires every earlier one', () => {
  const gate = createLatestGate();
  const first = gate.begin();
  assert.equal(gate.isCurrent(first), true);
  const second = gate.begin();
  assert.equal(gate.isCurrent(first), false, 'a newer request makes the older one stale');
  assert.equal(gate.isCurrent(second), true);
  gate.invalidate();
  assert.equal(gate.isCurrent(second), false, 'manual edits and mode changes retire pending requests');
  const third = gate.begin();
  assert.equal(gate.isCurrent(third), true);
  assert.notEqual(third, second);
});
