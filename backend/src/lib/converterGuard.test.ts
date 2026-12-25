import test from 'node:test';
import assert from 'node:assert/strict';
import { capSlideCount, isPdfSource, isPptxSource, sha256Hex } from './converterGuard';

test('sha256Hex is stable and hex-encoded', () => {
  const a = sha256Hex(Buffer.from('hello'));
  const b = sha256Hex(Buffer.from('hello'));
  const c = sha256Hex(Buffer.from('hello!'));
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[a-f0-9]{64}$/);
});

test('source type detection is case-insensitive and extension-based', () => {
  assert.equal(isPdfSource('https://x/y/file.PDF?token=1'), true);
  assert.equal(isPdfSource('https://x/y/file.pptx'), false);
  assert.equal(isPptxSource('https://x/y/file.PPTX?token=1'), true);
  assert.equal(isPptxSource('https://x/y/file.pdf'), false);
  assert.equal(isPdfSource('x', 'application/pdf'), true);
  assert.equal(isPptxSource('x', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'), true);
});

test('capSlideCount truncates oversized decks deterministically', () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({ slide_number: i + 1 }));
  assert.deepEqual(capSlideCount(rows, 10), { rows, truncated: false });
  const capped = capSlideCount(rows, 3);
  assert.equal(capped.truncated, true);
  assert.deepEqual(capped.rows.map((r) => r.slide_number), [1, 2, 3]);
});
