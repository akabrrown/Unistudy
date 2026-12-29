import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWeeklyRevisionDigest,
  shouldSendWeeklyDigest,
} from './weeklyDigest';

describe('weeklyDigest builder', () => {
  it('skips students with zero actionable items so we never spam empty emails', () => {
    assert.equal(
      shouldSendWeeklyDigest({
        dueFlashcards: 0,
        upcomingExams: [],
        weakCourses: [],
      }),
      false
    );
    assert.equal(
      shouldSendWeeklyDigest({
        dueFlashcards: 12,
        upcomingExams: [],
        weakCourses: [],
      }),
      true
    );
  });

  it('builds a clean UPSA-branded HTML & plain-text weekly revision email with HTML escaping', () => {
    const digest = buildWeeklyRevisionDigest({
      studentName: 'Kofi <script>alert(1)</script>',
      appUrl: 'https://unistudy.app',
      dueFlashcards: 18,
      upcomingExams: [
        { title: 'BGEC 107 Mid-Semester', courseCode: 'BGEC 107', daysUntil: 4 },
      ],
      weakCourses: [
        { courseCode: 'BSIT 303', title: 'Database Systems', avgScore: 54 },
      ],
    });

    assert.match(digest.subject, /BGEC 107|Weekly Revision/i);
    assert.ok(!digest.html.includes('<script>'));
    assert.match(digest.html, /#00004E/);
    assert.match(digest.html, /18/);
    assert.match(digest.html, /BSIT 303/);
    assert.match(digest.text, /BGEC 107 Mid-Semester/);
    assert.match(digest.text, /https:\/\/unistudy\.app\/dashboard/);
  });
});
