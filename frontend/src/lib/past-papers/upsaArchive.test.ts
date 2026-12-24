import test from 'node:test';
import assert from 'node:assert/strict';
import { buildArchiveSearchQuery } from './upsaArchive';

test('exact course-code search must not be swamped by a 4-letter prefix wildcard', () => {
  const q = buildArchiveSearchQuery('BITM 304');
  assert.ok(q);
  assert.ok(!q.includes('ilike.BITM%'), 'must not match every BITM course');
  assert.equal(q, 'normalized_code.eq.BITM304,filename.ilike.%BITM 304%');
});

test('short free-text query falls back to filename search', () => {
  assert.equal(buildArchiveSearchQuery('BITM'), 'filename.ilike.%BITM%');
  assert.equal(buildArchiveSearchQuery(''), '');
});
