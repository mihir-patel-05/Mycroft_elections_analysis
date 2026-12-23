import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientKey } from './client-key.js';

test('every address in one IPv6 /64 is one visitor, however it is written', () => {
  for (const ip of ['2001:db8:1:2::1', '2001:db8:1:2:ffff:ffff:ffff:ffff', '2001:0DB8:0001:0002:0:0:0:9', '2001:db8:1:2::192.0.2.1', '2001:db8:1:2::1%en0']) {
    assert.equal(clientKey(ip), '2001:db8:1:2::/64', ip);
  }
  assert.notEqual(clientKey('2001:db8:1:3::1'), clientKey('2001:db8:1:2::1'));
  assert.equal(clientKey('::1'), '0:0:0:0::/64');
});

test('an IPv4 address counts as itself, also when it is written as IPv6', () => {
  assert.equal(clientKey('192.0.2.1'), '192.0.2.1');
  assert.equal(clientKey('::ffff:192.0.2.1'), '192.0.2.1');
  assert.equal(clientKey('::ffff:c000:201'), '192.0.2.1');
  assert.notEqual(clientKey('::ffff:192.0.2.2'), clientKey('192.0.2.1'));
});

test('a missing or odd address shares one key', () => {
  assert.equal(clientKey(undefined), 'unknown');
  assert.equal(clientKey(''), 'unknown');
});
