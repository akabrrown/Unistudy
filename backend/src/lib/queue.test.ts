import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveQueueConnectionConfig, shouldStartInProcessWorker } from './queue';

test('REDIS_URL rediss is parsed with credentials and TLS', () => {
  const cfg = resolveQueueConnectionConfig({
    REDIS_URL: 'rediss://default:secretpass@eu1.upstash.io:6379',
  });
  assert.ok(cfg);
  assert.equal(cfg.host, 'eu1.upstash.io');
  assert.equal(cfg.port, 6379);
  assert.equal(cfg.username, 'default');
  assert.equal(cfg.password, 'secretpass');
  assert.ok(cfg.tls);
  assert.equal(cfg.maxRetriesPerRequest, null);
});

test('REDIS_URL redis (plain) has no TLS and default port', () => {
  const cfg = resolveQueueConnectionConfig({ REDIS_URL: 'redis://localhost' });
  assert.ok(cfg);
  assert.equal(cfg.host, 'localhost');
  assert.equal(cfg.port, 6379);
  assert.equal(cfg.tls, undefined);
});

test('TCP config derives from Upstash REST credentials', () => {
  const cfg = resolveQueueConnectionConfig({
    UPSTASH_REDIS_REST_URL: 'https://eu1.upstash.io',
    UPSTASH_REDIS_REST_TOKEN: 'tok123',
  });
  assert.ok(cfg);
  assert.equal(cfg.host, 'eu1.upstash.io');
  assert.equal(cfg.port, 6379);
  assert.equal(cfg.username, 'default');
  assert.equal(cfg.password, 'tok123');
  assert.ok(cfg.tls);
});

test('REDIS_URL takes precedence over Upstash REST derivation', () => {
  const cfg = resolveQueueConnectionConfig({
    REDIS_URL: 'rediss://user:pw@redis.example.com:6380',
    UPSTASH_REDIS_REST_URL: 'https://eu1.upstash.io',
    UPSTASH_REDIS_REST_TOKEN: 'tok123',
  });
  assert.ok(cfg);
  assert.equal(cfg.host, 'redis.example.com');
  assert.equal(cfg.port, 6380);
});

test('missing configuration resolves to null (inline fallback)', () => {
  assert.equal(resolveQueueConnectionConfig({}), null);
  assert.equal(
    resolveQueueConnectionConfig({ UPSTASH_REDIS_REST_URL: 'https://eu1.upstash.io' }),
    null
  );
  assert.equal(resolveQueueConnectionConfig({ REDIS_URL: 'not a url' }), null);
});

test('shouldStartInProcessWorker only for explicit inprocess mode', () => {
  assert.equal(shouldStartInProcessWorker('inprocess'), true);
  assert.equal(shouldStartInProcessWorker('dedicated'), false);
  assert.equal(shouldStartInProcessWorker(undefined), false);
  assert.equal(shouldStartInProcessWorker(null), false);
  assert.equal(shouldStartInProcessWorker(''), false);
});
