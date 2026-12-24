import Dexie, { Table } from 'dexie';

export interface DownloadedCourse {
  id: string;
  title: string;
  course_code: string;
  description: string;
  downloaded_at: number;
}

export interface DownloadedLecture {
  id: string;
  course_id: string;
  title: string;
  description: string;
}

export interface DownloadedSlide {
  id: string;
  lecture_id: string;
  slide_index: number;
  raw_text: string;
  explanation: string;
  image_blob: Blob | null;
  image_url: string;
  cachedAt: number;
}

export interface DownloadedFlashcard {
  id: string;
  course_id: string;
  front: string;
  back: string;
}

export interface OfflinePastPaper {
  id: string;
  user_id?: string | null;
  course_id?: string | null;
  title: string;
  course_code: string;
  normalized_course_code?: string | null;
  year: number;
  exam_type: string;
  status?: string | null;
  created_at?: string | null;
  file_url?: string | null;
  download_url?: string | null;
  question_count?: number;
  courses?: any;
  archive_file_id?: string | null;
  cachedAt: number;
}

export interface OfflinePastQuestion {
  id: string;
  past_paper_id: string;
  question_number: string;
  text_content: string;
  extracted_topic: string;
  marks_available: number;
  cachedAt: number;
}

export interface CachedCalendarEvent {
  id: string;
  user_id: string;
  title: string;
  date: string;
  type: string;
  time?: string;
  course_id?: string | null;
  cachedAt: number;
}

export interface CachedTimetable {
  userId: string;
  template: any;
  cachedAt: number;
}

export interface CachedWorkspaceState {
  storageKey: string;
  userId: string;
  scope: string;
  state: any;
  updatedAt: number;
  dirty?: boolean;
}

/** Tracks per-user sync progress so we don't re-download every session. */
export interface OfflineSyncMeta {
  userId: string;
  lastSyncAt: number;
  lecturesSynced: number;
  papersSynced: number;
  flashcardsSynced?: number;
  eventsSynced?: number;
}

export interface CachedSlideNote {
  slideId: string;
  content: string;
  updatedAt: number;
  syncStatus: 'synced' | 'pending';
}

export interface CachedLectureDeck {
  lectureId: string;
  slides: any[];
  cachedAt: number;
}

export interface CachedFlashcardDeck {
  courseId: string;
  flashcards: any[];
  cachedAt: number;
}

export interface CachedCourseLectures {
  courseId: string;
  lectures: any[];
  cachedAt: number;
}

export interface CachedDashboardSnapshot {
  userId: string;
  snapshot: any;
  cachedAt: number;
}

export interface SyncQueueItem {
  id?: number;
  action: 'save_note' | 'save_progress' | 'review_card';
  payload: any;
  createdAt: number;
  retries: number;
}

export interface LectureNarrationCacheRow {
  cacheKey: string;
  lectureId: string;
  slideKey: string;
  scriptJson: string;
  provider?: string | null;
  updatedAt: number;
}

export class UniStudyDB extends Dexie {
  downloaded_courses!: Table<DownloadedCourse>;
  downloaded_lectures!: Table<DownloadedLecture>;
  downloaded_slides!: Table<DownloadedSlide>;
  downloaded_flashcards!: Table<DownloadedFlashcard>;
  cached_notes!: Table<CachedSlideNote, string>;
  cached_decks!: Table<CachedLectureDeck, string>;
  cached_flashcard_decks!: Table<CachedFlashcardDeck, string>;
  cached_course_lectures!: Table<CachedCourseLectures, string>;
  cached_dashboard_snapshots!: Table<CachedDashboardSnapshot, string>;
  sync_queue!: Table<SyncQueueItem, number>;
  offline_past_papers!: Table<OfflinePastPaper, string>;
  offline_past_questions!: Table<OfflinePastQuestion, string>;
  offline_sync_meta!: Table<OfflineSyncMeta, string>;
  cached_calendar_events!: Table<CachedCalendarEvent, string>;
  cached_timetable!: Table<CachedTimetable, string>;
  workspace_states!: Table<CachedWorkspaceState, string>;
  lecture_narrations!: Table<LectureNarrationCacheRow, string>;

  constructor() {
    super('UniStudyDB');
    this.version(1).stores({
      downloaded_courses: 'id, downloaded_at',
      downloaded_lectures: 'id, course_id',
      downloaded_slides: 'id, lecture_id, slide_index',
      downloaded_flashcards: 'id, course_id'
    });
    this.version(2).stores({
      cached_notes: 'slideId, syncStatus, updatedAt',
      cached_decks: 'lectureId, cachedAt',
      sync_queue: '++id, action, createdAt'
    });
    this.version(3).stores({
      cached_flashcard_decks: 'courseId, cachedAt',
      cached_course_lectures: 'courseId, cachedAt',
      cached_dashboard_snapshots: 'userId, cachedAt'
    });
    // v4: full offline asset download — slides with image blobs + past papers/questions
    this.version(4).stores({
      downloaded_slides: 'id, lecture_id, slide_index, cachedAt',
      offline_past_papers: 'id, course_code, cachedAt',
      offline_past_questions: 'id, past_paper_id, cachedAt',
      offline_sync_meta: 'userId',
    });
    // v5: calendar events, study schedule timetable, and flashcards
    this.version(5).stores({
      cached_calendar_events: 'id, user_id, date, type, cachedAt',
      cached_timetable: 'userId, cachedAt',
    });
    // v6: user-scoped persistent math history, graph plots, and saved page filters
    this.version(6).stores({
      workspace_states: 'storageKey, userId, scope, updatedAt',
    });
    // v7: UniLecture Live narration script cache (per lecture + slide)
    this.version(7).stores({
      lecture_narrations: 'cacheKey, lectureId, updatedAt',
    });
  }
}

export const db = new UniStudyDB();
