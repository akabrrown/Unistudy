/**
 * Shared Focus Timer Settings Store
 *
 * Synchronizes timer duration (focus minutes, break minutes, presets)
 * between the Deep Focus Studio (/dashboard/focus) and the Lecture Slide Viewer's FocusTimer.
 *
 * Uses localStorage with window event dispatching for instant cross-component
 * and cross-tab reactive updates.
 */

export interface FocusTimerSettings {
  focusMins: number;
  breakMins: number;
  presetId?: string;
  updatedAt: number;
}

const STORAGE_KEY = 'unistudy_focus_timer_settings';
export const FOCUS_TIMER_EVENT = 'unistudy-focus-timer-changed';

export function getSavedFocusTimerSettings(): FocusTimerSettings {
  if (typeof window === 'undefined') {
    return { focusMins: 25, breakMins: 5, presetId: '25-5', updatedAt: 0 };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.focusMins === 'number' && parsed.focusMins > 0) {
        return {
          focusMins: parsed.focusMins,
          breakMins: typeof parsed.breakMins === 'number' ? parsed.breakMins : 5,
          presetId: parsed.presetId || 'custom',
          updatedAt: parsed.updatedAt || Date.now(),
        };
      }
    }
  } catch {}
  return { focusMins: 25, breakMins: 5, presetId: '25-5', updatedAt: 0 };
}

export function saveFocusTimerSettings(settings: Partial<FocusTimerSettings>): FocusTimerSettings {
  if (typeof window === 'undefined') {
    return { focusMins: 25, breakMins: 5, presetId: '25-5', updatedAt: 0 };
  }
  try {
    const current = getSavedFocusTimerSettings();
    const updated: FocusTimerSettings = {
      focusMins: typeof settings.focusMins === 'number' && settings.focusMins > 0 ? settings.focusMins : current.focusMins,
      breakMins: typeof settings.breakMins === 'number' && settings.breakMins > 0 ? settings.breakMins : current.breakMins,
      presetId: settings.presetId ?? current.presetId,
      updatedAt: Date.now(),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    window.dispatchEvent(new CustomEvent(FOCUS_TIMER_EVENT, { detail: updated }));
    return updated;
  } catch {
    return { focusMins: 25, breakMins: 5, presetId: '25-5', updatedAt: 0 };
  }
}
