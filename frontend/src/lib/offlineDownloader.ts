/**
 * UniStudy Offline Download Engine
 *
 * On first login (or once per 24 h), silently fetches:
 *   - All lecture slides for the user's courses (metadata + image blobs)
 *   - All past papers and their extracted questions
 *   - All flashcard decks for the user's courses
 *   - All calendar exam/assignment events and weekly timetable schedule
 *
 * Everything is stored in IndexedDB (Dexie) so the app works fully offline.
 * Image blobs are also posted to the Service Worker cache for instant serving.
 *
 * Rules:
 *   - Runs in background — never blocks the UI
 *   - Respects a 24-hour re-sync interval per user (stored in offline_sync_meta)
 *   - Processes one lecture at a time with a 200ms yield between requests
 *     to avoid saturating the network on mobile connections
 *   - Never throws — all errors are silently swallowed so the app never crashes
 */

import { db, CachedCalendarEvent } from './db';

const RESYNC_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 h
const YIELD_MS = 200; // pause between network calls to stay friendly on mobile

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Fetch a URL and return an ArrayBuffer, or null on failure. */
async function fetchBinary(url: string): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(url, { credentials: 'omit', cache: 'no-store' });
    if (!res.ok) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

/** Tell the Service Worker to cache a URL under the user-data cache. */
function postToServiceWorker(type: string, payload: unknown): void {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker?.controller) return;
  try {
    navigator.serviceWorker.controller.postMessage({ type, payload });
  } catch {
    // SW not ready yet — image will be cached next time it's fetched
  }
}

// ─── Lecture Slides ──────────────────────────────────────────────────────────

async function downloadLectureSlides(courseId: string): Promise<number> {
  let count = 0;
  try {
    const lecturesRes = await fetch(`/api/courses/${courseId}/lectures`, { credentials: 'include' });
    if (!lecturesRes.ok) return 0;
    const lecturesData = await lecturesRes.json();
    const lectures: any[] = lecturesData.lectures || lecturesData.data || lecturesData || [];

    for (const lecture of lectures) {
      if (!lecture?.id) continue;

      await db.downloaded_lectures.put({
        id: lecture.id,
        course_id: courseId,
        title: lecture.title || 'Lecture',
        description: lecture.description || '',
      });

      const slidesRes = await fetch(`/api/lectures/${lecture.id}/slides`, { credentials: 'include' });
      if (!slidesRes.ok) { await sleep(YIELD_MS); continue; }
      const slidesData = await slidesRes.json();
      const slides: any[] = slidesData.slides || slidesData.data || slidesData || [];

      for (const slide of slides) {
        if (!slide?.id) continue;

        const existing = await db.downloaded_slides.get(slide.id);
        const isStale = !existing?.cachedAt || Date.now() - existing.cachedAt > 7 * 24 * 60 * 60 * 1000;

        let imageBlob: Blob | null = existing?.image_blob ?? null;

        if (isStale && slide.image_url) {
          const buf = await fetchBinary(slide.image_url);
          if (buf) {
            const ext = slide.image_url.split('.').pop()?.toLowerCase() ?? 'jpeg';
            const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
            imageBlob = new Blob([buf], { type: mime });

            postToServiceWorker('CACHE_SLIDE_IMAGE', { url: slide.image_url });
          }
          await sleep(YIELD_MS);
        }

        await db.downloaded_slides.put({
          id: slide.id,
          lecture_id: lecture.id,
          slide_index: slide.slide_index ?? slide.order ?? 0,
          raw_text: slide.raw_text || slide.content || '',
          explanation: slide.explanation || '',
          image_url: slide.image_url || '',
          image_blob: imageBlob,
          cachedAt: Date.now(),
        });
        count++;
      }

      if (slides.length > 0) {
        await db.cached_decks.put({ lectureId: lecture.id, slides, cachedAt: Date.now() });
      }

      await sleep(YIELD_MS);
    }
  } catch {
    // Non-fatal
  }
  return count;
}

// ─── Past Papers & Questions ─────────────────────────────────────────────────

async function downloadPastPapers(): Promise<number> {
  let count = 0;
  try {
    const papersRes = await fetch('/api/past-papers', { credentials: 'include' });
    if (!papersRes.ok) return 0;
    const papersData = await papersRes.json();
    const papers: any[] = papersData.papers || papersData.data || papersData || [];

    for (const paper of papers) {
      if (!paper?.id) continue;

      await db.offline_past_papers.put({
        id: paper.id,
        title: paper.title || '',
        course_code: paper.course_code || '',
        year: paper.year || 0,
        exam_type: paper.exam_type || '',
        cachedAt: Date.now(),
      });

      const existingQs = await db.offline_past_questions.where('past_paper_id').equals(paper.id).count();
      const meta = await db.offline_past_papers.get(paper.id);
      const isStale = !meta?.cachedAt || Date.now() - meta.cachedAt > 7 * 24 * 60 * 60 * 1000;

      if (existingQs === 0 || isStale) {
        const qRes = await fetch(`/api/past-papers/${paper.id}/questions`, { credentials: 'include' });
        if (qRes.ok) {
          const qData = await qRes.json();
          const questions: any[] = qData.questions || qData.data || qData || [];

          if (questions.length > 0) {
            await db.offline_past_questions.where('past_paper_id').equals(paper.id).delete();
            await db.offline_past_questions.bulkPut(
              questions.map((q: any) => ({
                id: q.id || `${paper.id}_${q.question_number}`,
                past_paper_id: paper.id,
                question_number: String(q.question_number || ''),
                text_content: String(q.text_content || ''),
                extracted_topic: String(q.extracted_topic || ''),
                marks_available: Number(q.marks_available || 0),
                cachedAt: Date.now(),
              }))
            );
            count += questions.length;
          }
        }
        await sleep(YIELD_MS);
      }
    }
  } catch {
    // Non-fatal
  }
  return count;
}

// ─── Flashcards ──────────────────────────────────────────────────────────────

async function downloadFlashcards(courses: any[]): Promise<number> {
  let totalCards = 0;
  try {
    const { getFlashcards } = await import('@/app/actions/flashcards');

    for (const course of courses) {
      if (!course?.id) continue;

      const lectures = await db.downloaded_lectures.where('course_id').equals(course.id).toArray();
      const lectureIds = lectures.map((l) => l.id).filter(Boolean);

      if (lectureIds.length === 0) continue;

      const res = await getFlashcards(lectureIds);
      const cards = res.data || [];

      if (Array.isArray(cards) && cards.length > 0) {
        await db.cached_flashcard_decks.put({
          courseId: course.id,
          flashcards: cards,
          cachedAt: Date.now(),
        });

        for (const card of cards) {
          if (!card.id) continue;
          await db.downloaded_flashcards.put({
            id: card.id,
            course_id: course.id,
            front: card.front || '',
            back: card.back || '',
          });
        }
        totalCards += cards.length;
      }
      await sleep(YIELD_MS);
    }
  } catch {
    // Non-fatal
  }
  return totalCards;
}

// ─── Calendar & Timetable ────────────────────────────────────────────────────

async function downloadCalendarAndTimetable(userId: string): Promise<number> {
  let eventCount = 0;
  try {
    // 1. Calendar Events (exams, assignments, study sessions)
    const calRes = await fetch('/api/calendar', { credentials: 'include' });
    if (calRes.ok) {
      const calData = await calRes.json();
      const events: any[] = calData.events || [];
      if (Array.isArray(events) && events.length > 0) {
        const records: CachedCalendarEvent[] = events.map((e) => ({
          id: e.id,
          user_id: userId,
          title: e.title || '',
          date: e.date || '',
          type: e.type || 'session',
          time: e.time,
          course_id: e.course_id ?? null,
          cachedAt: Date.now(),
        }));
        await db.cached_calendar_events.bulkPut(records);
        eventCount = records.length;
      }
    }

    // 2. Weekly Timetable Template
    const tplRes = await fetch('/api/planner/template', { credentials: 'include' });
    if (tplRes.ok) {
      const tplData = await tplRes.json();
      if (tplData?.template) {
        await db.cached_timetable.put({
          userId,
          template: tplData.template,
          cachedAt: Date.now(),
        });
      }
    }
  } catch {
    // Non-fatal
  }
  return eventCount;
}

// ─── Main Entry Point ────────────────────────────────────────────────────────

/**
 * Call this once after the user is confirmed authenticated.
 * It is safe to call on every page load — it self-throttles to once per 24 h.
 */
export async function runOfflineDownload(userId: string): Promise<void> {
  if (typeof window === 'undefined' || !userId) return;

  try {
    const meta = await db.offline_sync_meta.get(userId);
    if (meta && Date.now() - meta.lastSyncAt < RESYNC_INTERVAL_MS) return;

    await db.offline_sync_meta.put({
      userId,
      lastSyncAt: Date.now(),
      lecturesSynced: meta?.lecturesSynced ?? 0,
      papersSynced: meta?.papersSynced ?? 0,
      flashcardsSynced: meta?.flashcardsSynced ?? 0,
      eventsSynced: meta?.eventsSynced ?? 0,
    });

    // 1. Download course list
    const coursesRes = await fetch('/api/courses', { credentials: 'include' });
    if (!coursesRes.ok) return;
    const coursesData = await coursesRes.json();
    const courses: any[] = coursesData.courses || coursesData.data || coursesData || [];

    for (const course of courses) {
      if (!course?.id) continue;
      await db.downloaded_courses.put({
        id: course.id,
        title: course.title || '',
        course_code: course.course_code || '',
        description: course.description || '',
        downloaded_at: Date.now(),
      });
    }

    // 2. Download slides for each course
    let totalSlides = 0;
    for (const course of courses) {
      if (!course?.id) continue;
      totalSlides += await downloadLectureSlides(course.id);
    }

    // 3. Download all past papers + questions
    const totalQuestions = await downloadPastPapers();

    // 4. Download flashcards
    const totalFlashcards = await downloadFlashcards(courses);

    // 5. Download calendar & timetable
    const totalEvents = await downloadCalendarAndTimetable(userId);

    // Update sync meta with final counts
    await db.offline_sync_meta.put({
      userId,
      lastSyncAt: Date.now(),
      lecturesSynced: totalSlides,
      papersSynced: totalQuestions,
      flashcardsSynced: totalFlashcards,
      eventsSynced: totalEvents,
    });

    console.info(
      `[OfflineDownload] Sync complete — ${totalSlides} slides, ${totalQuestions} questions, ${totalFlashcards} flashcards, ${totalEvents} calendar events cached offline.`
    );
  } catch {
    // Top-level guard: never crash the app
  }
}

// ─── Read Helpers (used by pages in offline mode) ────────────────────────────

/** Returns a slide's locally cached image as an object URL, or the original URL as fallback. */
export async function getOfflineSlideImageUrl(slideId: string, originalUrl: string): Promise<string> {
  try {
    const record = await db.downloaded_slides.get(slideId);
    if (record?.image_blob) {
      return URL.createObjectURL(record.image_blob);
    }
  } catch {}
  return originalUrl;
}

/** Returns all offline-cached slides for a lecture. */
export async function getOfflineLectureSlides(lectureId: string): Promise<any[]> {
  try {
    return await db.downloaded_slides
      .where('lecture_id')
      .equals(lectureId)
      .sortBy('slide_index');
  } catch {
    return [];
  }
}

/** Returns all offline-cached past papers. */
export async function getOfflinePastPapers(): Promise<any[]> {
  try {
    return await db.offline_past_papers.toArray();
  } catch {
    return [];
  }
}

/** Returns all offline-cached questions for a paper. */
export async function getOfflinePastQuestions(paperId: string): Promise<any[]> {
  try {
    return await db.offline_past_questions
      .where('past_paper_id')
      .equals(paperId)
      .toArray();
  } catch {
    return [];
  }
}

/** Returns offline-cached calendar events. */
export async function getOfflineCalendarEvents(): Promise<CachedCalendarEvent[]> {
  try {
    return await db.cached_calendar_events.orderBy('date').toArray();
  } catch {
    return [];
  }
}

/** Returns offline-cached weekly timetable template. */
export async function getOfflineTimetable(userId: string): Promise<any | null> {
  try {
    const record = await db.cached_timetable.get(userId);
    return record?.template ?? null;
  } catch {
    return null;
  }
}

/** Returns the last sync timestamp for a user, or null if never synced. */
export async function getLastSyncTime(userId: string): Promise<number | null> {
  try {
    const meta = await db.offline_sync_meta.get(userId);
    return meta?.lastSyncAt ?? null;
  } catch {
    return null;
  }
}
