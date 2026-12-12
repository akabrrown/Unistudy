import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCourseCode } from './courseQuestionBanks';

describe('courseQuestionBanks utilities', () => {
  it('normalizes course codes consistently to uppercase alphanumeric', () => {
    assert.equal(normalizeCourseCode('dcit 101'), 'DCIT101');
    assert.equal(normalizeCourseCode('PBBA-202'), 'PBBA202');
    assert.equal(normalizeCourseCode('  bba _ 304  '), 'BBA304');
    assert.equal(normalizeCourseCode('CS102A'), 'CS102A');
    assert.equal(normalizeCourseCode(''), '');
  });
});
