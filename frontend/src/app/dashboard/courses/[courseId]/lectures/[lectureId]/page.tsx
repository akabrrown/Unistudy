'use client'

import React, { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { ChevronLeft, ChevronRight, Download, MoreHorizontal, Microscope, Volume2, PenTool, StickyNote, Monitor, Eye, EyeOff, Loader2, PlaySquare, Play, X, Pin, Frown, Meh, Smile, Zap, Flame, Square, Eraser, RefreshCw, MessageCircle, Send, Hourglass, Pause, Calculator, FileText, DownloadCloud, BookOpen, ChevronDown, SlidersHorizontal, Maximize, Minimize, Layers, Check, ArrowRight, GraduationCap, Bot, ZoomIn, ZoomOut, RotateCcw, RotateCw, Radio } from 'lucide-react'
import { cn } from '@/lib/utils'
import { FocusTimer, FocusTimerRef } from '@/components/study/FocusTimer'
import { CalculatorPanel } from '@/components/study/CalculatorPanel'
import { TutorFeedbackView } from '@/components/study/TutorFeedbackView'
import { UniLectureLivePlayer, type LiveSpotlightRegion, type WhiteboardStrokeInput } from '@/components/live-lecture/UniLectureLivePlayer'
import { UniStudyLogo } from '@/components/brand/UniStudyLogo'
import { generateSlideExplanation } from '@/app/actions/explain'
import { downloadLecturePack } from '@/lib/downloadPack'
import { getFlashcards } from '@/app/actions/flashcards'
import { updateLastPosition, submitConfidenceRating } from '@/app/actions/study'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { useSettings } from '@/contexts/SettingsContext'
import { toast } from 'sonner'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuGroup } from '@/components/ui/dropdown-menu'
import ReactMarkdown from 'react-markdown'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { apiFetch, apiFetchRaw } from '@/lib/api/client'
import { createClient } from '@/lib/supabase/client'
import { getOptimizedSlideUrl, getSlideThumbnailUrl, isPlaceholderSlideUrl } from '@/lib/images'
import {
  buildGroundedTutorPrompt,
  detectTutorCommandMode,
  retrieveRelevantSlideChunks,
} from '../../../../../../../../shared/lib/aiTutor'
import { dedupeSlidesByNumber } from '../../../../../../../../shared/lib/slideDedupe'
import { cleanLectureTitle, formatCourseCode } from '@/lib/courses/lectureTitle'
import {
  preloadSlideAssets,
  getSlideNoteFast,
  saveSlideNoteFast,
  getCachedDeckFast,
  setCachedDeckFast,
  getSavedSlideProgress,
  saveSlideProgress,
} from '@/lib/offlineSync'

type ImageStage = 'raw' | 'failed';
const slideKey = (slide: any, index: number): string => String(slide?.id ?? `idx-${index}`);
export default function LectureViewer() {
  const router = useRouter()
  const params = useParams()
  const searchParams = useSearchParams()
  const courseId = params.courseId as string;
  const lectureId = params.lectureId as string;
  const initialSlideParam = searchParams.get('slide');
  
  const { settings } = useSettings();

  const [slides, setSlides] = useState<any[]>([])
  const [loadingData, setLoadingData] = useState(true)
  const [slidesLoading, setSlidesLoading] = useState(true)
  const [courseLectures, setCourseLectures] = useState<any[]>([])
  const [courseContext, setCourseContext] = useState('University Course')
  const [headerTitle, setHeaderTitle] = useState('Loading...')
  const [headerWeek, setHeaderWeek] = useState('Week -')
  const [lecture, setLecture] = useState<any>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Current lecture position in sorted list for sequential navigation
  const currentLectureIndex = courseLectures.findIndex(l => l.id === lectureId);
  const prevLecture = currentLectureIndex > 0 ? courseLectures[currentLectureIndex - 1] : null;
  const nextLecture = currentLectureIndex >= 0 && currentLectureIndex < courseLectures.length - 1 ? courseLectures[currentLectureIndex + 1] : null;

  // Direct switch to another lecture's slides without bloating browser history
  const switchToLecture = (targetLectureId: string) => {
    if (!targetLectureId || targetLectureId === lectureId) return;
    const targetCourseId = courseId || lecture?.course_id;
    router.replace(`/dashboard/courses/${targetCourseId}/lectures/${targetLectureId}`);
  };

  // Resilient back navigation that follows natural user journey without loops
  const handleBack = () => {
    if (typeof window !== 'undefined') {
      if (window.history.length > 1 && document.referrer && document.referrer.includes(window.location.origin)) {
        router.back();
        return;
      }
    }
    const targetCourseId = courseId || lecture?.course_id;
    if (targetCourseId) {
      router.push(`/dashboard/lectures?courseId=${targetCourseId}`);
    } else {
      router.push('/dashboard/lectures');
    }
  };

  const [slideIndex, setSlideIndex] = useState(0)
  const currentSlide = slides[slideIndex]
  const totalSlides = slides.length
  const [level, setLevel] = useState('Med')
  const [confidence, setConfidence] = useState<number | null>(null)

  // Resume progress prompt state
  const [resumePrompt, setResumePrompt] = useState<{
    savedIndex: number;
    savedNumber: number;
    totalSlides: number;
  } | null>(null);
  const hasCheckedResumeRef = useRef(false);

  // Reset slide position, speech, notes, and cache cleanly when lecture changes
  useEffect(() => {
    setSlideIndex(0);
    setSlideExplanations({});
    setSlideNotes('');
    setResumePrompt(null);
    hasCheckedResumeRef.current = false;
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    }
  }, [lectureId]);

  // Persist current slide position so students can resume where they left off
  useEffect(() => {
    if (!lectureId) return;
    saveSlideProgress(lectureId, slideIndex, Math.max(1, totalSlides));

    // Debounced sync to Supabase so the dashboard "Resume Studying" card works across devices
    const timer = setTimeout(() => {
      void updateLastPosition(lectureId, slideIndex + 1);
    }, 400);

    return () => clearTimeout(timer);
  }, [slideIndex, totalSlides, lectureId]);

  // Auto-dismiss resume prompt if the student navigates away
  useEffect(() => {
    if (resumePrompt && slideIndex !== 0 && slideIndex !== resumePrompt.savedIndex) {
      setResumePrompt(null);
    }
  }, [slideIndex, resumePrompt]);

  // Predictive sliding-window image preloader (Prefetches Next 3 slides + Previous 1 slide)
  useEffect(() => {
    if (!slides || slides.length === 0) return;

    const indicesToPreload = [
      slideIndex + 1,
      slideIndex + 2,
      slideIndex + 3,
      slideIndex - 1,
    ].filter(idx => idx >= 0 && idx < slides.length);

    indicesToPreload.forEach(idx => {
      const targetSlide = slides[idx];
      if (targetSlide?.image_url && !isPlaceholderSlideUrl(targetSlide.image_url)) {
        const optimizedUrl = getOptimizedSlideUrl(targetSlide.image_url, {
          lowBandwidth: settings.low_bandwidth,
        });

        if (optimizedUrl) {
          // Preload and decode in background
          const img = new Image();
          img.src = optimizedUrl;
          if ('decode' in img) {
            img.decode().catch(() => {});
          }
        }
      }
    });
  }, [slideIndex, slides, settings.low_bandwidth]);
  
  // Cache explanations so we don't re-fetch when navigating back and forth
  const [slideExplanations, setSlideExplanations] = useState<Record<number, string>>({})
  const currentSlideExplanation = (currentSlide?.explanation && currentSlide.explanation !== 'Explanation pending.') ? currentSlide.explanation : ''
  const explanation = slideExplanations[slideIndex] || currentSlideExplanation
  
  const [loadingAI, setLoadingAI] = useState(false)
  // Keyed by slide id (not index) so a failure in one lecture never leaks into another.
  const [imageStage, setImageStage] = useState<Record<string, ImageStage>>({})
  const [thumbStage, setThumbStage] = useState<Record<string, ImageStage>>({})

  useEffect(() => {
    setImageStage({});
    setThumbStage({});
  }, [lectureId]);

  const advanceStage = (
    setter: React.Dispatch<React.SetStateAction<Record<string, ImageStage>>>,
    key: string,
    hasDistinctRaw: boolean,
  ) => {
    setter(prev => {
      const current = prev[key];
      if (current === 'failed') return prev;
      const next: ImageStage = !current && hasDistinctRaw ? 'raw' : 'failed';
      return { ...prev, [key]: next };
    });
  };

  // --- NEW TOOLBAR STATES ---
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [isDrawMode, setIsDrawMode] = useState(false)
  const [isNotesOpen, setIsNotesOpen] = useState(false)
  const [showLiveLecture, setShowLiveLecture] = useState(() => searchParams?.get('live') === '1')
  const [liveSpotlight, setLiveSpotlight] = useState<(LiveSpotlightRegion & { key: number }) | null>(null)
  const [whiteboardStrokes, setWhiteboardStrokes] = useState<Record<number, WhiteboardStrokeInput[]>>({})

  useEffect(() => {
    if (!liveSpotlight) return
    const t = window.setTimeout(() => setLiveSpotlight(null), 7000)
    return () => window.clearTimeout(t)
  }, [liveSpotlight])

  const handleSpotlightRegion = (region: LiveSpotlightRegion) => {
    setLiveSpotlight({ ...region, key: Date.now() })
  }
  const handleDrawStroke = (stroke: WhiteboardStrokeInput) => {
    setWhiteboardStrokes((prev) => ({
      ...prev,
      [stroke.slideIndex]: [...(prev[stroke.slideIndex] || []), stroke],
    }))
  }
  const handleClearWhiteboard = (idx?: number) => {
    setWhiteboardStrokes((prev) => {
      if (idx === undefined) return {}
      const next = { ...prev }
      delete next[idx]
      return next
    })
  }
  const [showExplanation, setShowExplanation] = useState(true)
  const [isFocusMode, setIsFocusMode] = useState(false)
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false)

  // Listen for Escape, J/K, N, F, ?, and arrows for Readwise-grade slide navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          target.getAttribute('role') === 'textbox')
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'Escape') {
        if (isFocusMode) {
          setIsFocusMode(false);
          toast.info('Exited Focus Mode');
        }
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key.toLowerCase() === 'j') {
        setSlideIndex(prev => Math.min(totalSlides - 1, prev + 1));
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || e.key.toLowerCase() === 'k') {
        setSlideIndex(prev => Math.max(0, prev - 1));
      } else if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setIsNotesOpen(prev => !prev);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setIsFocusMode(prev => !prev);
      } else if (e.key === '?') {
        e.preventDefault();
        setIsShortcutsOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFocusMode, totalSlides]);

  // Mouse wheel slide switching and thumbnail scrolling
  const lastWheelTimeRef = useRef<number>(0);
  const thumbnailStripRef = useRef<HTMLDivElement>(null);
  const slideContainerRef = useRef<HTMLDivElement>(null);
  const slideOuterContainerRef = useRef<HTMLDivElement>(null);

  // --- Slide Scoped Zoom & Pan State (strictly isolated to slide previewer) ---
  const [zoomLevel, setZoomLevel] = useState<number>(1.0);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [manualLandscape, setManualLandscape] = useState(false);
  const zoomLevelRef = useRef<number>(1.0);
  zoomLevelRef.current = zoomLevel;
  const panOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  panOffsetRef.current = panOffset;

  const panStartRef = useRef<{ x: number; y: number; initialPanX: number; initialPanY: number }>({
    x: 0,
    y: 0,
    initialPanX: 0,
    initialPanY: 0,
  });

  const touchStartRef = useRef<{
    x: number;
    y: number;
    initialPanX: number;
    initialPanY: number;
    pinchDist?: number;
    initialZoom?: number;
  }>({
    x: 0,
    y: 0,
    initialPanX: 0,
    initialPanY: 0,
  });

  const clampPan = (newX: number, newY: number, currentScale: number) => {
    if (currentScale <= 1.0 || !slideContainerRef.current) {
      return { x: 0, y: 0 };
    }
    const rect = slideContainerRef.current.getBoundingClientRect();
    const maxPanX = Math.max(0, ((currentScale - 1) * rect.width) / 2);
    const maxPanY = Math.max(0, ((currentScale - 1) * rect.height) / 2);
    return {
      x: Math.max(-maxPanX, Math.min(maxPanX, newX)),
      y: Math.max(-maxPanY, Math.min(maxPanY, newY)),
    };
  };

  // Auto-reset zoom and pan when navigating slides
  useEffect(() => {
    setZoomLevel(1.0);
    setPanOffset({ x: 0, y: 0 });
    setIsPanning(false);
  }, [slideIndex]);

  // Non-passive event listener on slide preview containers to intercept Ctrl+Wheel / Pinch-to-zoom
  // This GUARANTEES the outer browser and website layout never zooms.
  useEffect(() => {
    const targets = [slideContainerRef.current, slideOuterContainerRef.current].filter(Boolean) as HTMLElement[];
    if (targets.length === 0) return;

    const handleNativeWheel = (e: WheelEvent) => {
      // 1. Pinch or Ctrl/Cmd + Wheel: Zoom slide only and prevent browser whole-page zoom
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        const delta = -e.deltaY * 0.005;
        const currentZ = zoomLevelRef.current;
        const nextZ = Math.max(1.0, Math.min(3.5, Number((currentZ + delta).toFixed(2))));
        setZoomLevel(nextZ);
        setPanOffset(prev => clampPan(prev.x, prev.y, nextZ));
        return;
      }

      // 2. Standard Wheel while zoomed in: Pan image without flipping slides
      if (zoomLevelRef.current > 1.0) {
        e.preventDefault();
        e.stopPropagation();
        const currentZ = zoomLevelRef.current;
        const nextX = panOffsetRef.current.x - e.deltaX * 0.8;
        const nextY = panOffsetRef.current.y - e.deltaY * 0.8;
        setPanOffset(clampPan(nextX, nextY, currentZ));
      }
    };

    targets.forEach(t => t.addEventListener('wheel', handleNativeWheel, { passive: false }));
    return () => {
      targets.forEach(t => t.removeEventListener('wheel', handleNativeWheel));
    };
  }, [slidesLoading, loadingData]);

  const handleZoomIn = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setZoomLevel(prev => {
      const next = Math.min(3.5, Number((prev + 0.25).toFixed(2)));
      setPanOffset(curr => clampPan(curr.x, curr.y, next));
      return next;
    });
  };

  const handleZoomOut = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setZoomLevel(prev => {
      const next = Math.max(1.0, Number((prev - 0.25).toFixed(2)));
      if (next === 1.0) {
        setPanOffset({ x: 0, y: 0 });
      } else {
        setPanOffset(curr => clampPan(curr.x, curr.y, next));
      }
      return next;
    });
  };

  const handleResetZoom = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setZoomLevel(1.0);
    setPanOffset({ x: 0, y: 0 });
    setIsPanning(false);
  };

  const handleToggleZoom = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (zoomLevel > 1.05) {
      handleResetZoom();
    } else {
      setZoomLevel(2.0);
    }
  };

  const handleSlideDoubleClick = (e: React.MouseEvent) => {
    if (isDrawMode) return;
    e.stopPropagation();
    handleToggleZoom();
  };

  const handlePanMouseDown = (e: React.MouseEvent) => {
    if (isDrawMode || zoomLevel <= 1.0) return;
    if (e.button !== 0) return;
    setIsPanning(true);
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      initialPanX: panOffset.x,
      initialPanY: panOffset.y,
    };
  };

  const handlePanMouseMove = (e: React.MouseEvent) => {
    if (!isPanning || zoomLevel <= 1.0) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    const newX = panStartRef.current.initialPanX + dx;
    const newY = panStartRef.current.initialPanY + dy;
    setPanOffset(clampPan(newX, newY, zoomLevel));
  };

  const handlePanMouseUp = () => {
    if (isPanning) {
      setIsPanning(false);
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (isDrawMode) return;
    if (e.touches.length === 1 && zoomLevel > 1.0) {
      setIsPanning(true);
      touchStartRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        initialPanX: panOffset.x,
        initialPanY: panOffset.y,
      };
    } else if (e.touches.length === 2) {
      setIsPanning(false);
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      touchStartRef.current = {
        x: (e.touches[0].clientX + e.touches[1].clientX) / 2,
        y: (e.touches[0].clientY + e.touches[1].clientY) / 2,
        initialPanX: panOffset.x,
        initialPanY: panOffset.y,
        pinchDist: dist,
        initialZoom: zoomLevel,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (isDrawMode) return;
    if (e.touches.length === 1 && isPanning && zoomLevel > 1.0) {
      const dx = e.touches[0].clientX - touchStartRef.current.x;
      const dy = e.touches[0].clientY - touchStartRef.current.y;
      const newX = touchStartRef.current.initialPanX + dx;
      const newY = touchStartRef.current.initialPanY + dy;
      setPanOffset(clampPan(newX, newY, zoomLevel));
    } else if (e.touches.length === 2 && touchStartRef.current.pinchDist) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const scaleFactor = dist / touchStartRef.current.pinchDist;
      const baseZoom = touchStartRef.current.initialZoom || 1.0;
      const nextZ = Math.max(1.0, Math.min(3.5, Number((baseZoom * scaleFactor).toFixed(2))));
      setZoomLevel(nextZ);
      setPanOffset(prev => clampPan(prev.x, prev.y, nextZ));
    }
  };

  const handleTouchEnd = () => {
    setIsPanning(false);
    touchStartRef.current.pinchDist = undefined;
  };

  const handleSlideWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (isDrawMode) return;
    if (zoomLevel > 1.0) return; // Prevent flipping slides when student is zoomed in
    const now = Date.now();
    if (now - lastWheelTimeRef.current < 280) return;

    if (e.deltaY > 15 || e.deltaX > 15) {
      if (slideIndex < totalSlides - 1) {
        lastWheelTimeRef.current = now;
        setSlideIndex(prev => Math.min(totalSlides - 1, prev + 1));
      }
    } else if (e.deltaY < -15 || e.deltaX < -15) {
      if (slideIndex > 0) {
        lastWheelTimeRef.current = now;
        setSlideIndex(prev => Math.max(0, prev - 1));
      }
    }
  };

  const handleThumbnailWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY !== 0) {
      e.currentTarget.scrollLeft += e.deltaY;
    }
  };

  // Auto-scroll the active thumbnail into view
  useEffect(() => {
    if (!thumbnailStripRef.current) return;
    const activeThumb = thumbnailStripRef.current.children[slideIndex] as HTMLElement | undefined;
    if (activeThumb && typeof activeThumb.scrollIntoView === 'function') {
      activeThumb.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [slideIndex]);
  
  // Focus timer panel
  const [isTimerOpen, setIsTimerOpen] = useState(false)
  const [timerDisplay, setTimerDisplay] = useState<{ time: string; mode: 'focus' | 'break'; isRunning: boolean } | null>(null)
  const timerRef = useRef<FocusTimerRef>(null)

  // AI Chat state
  const [isChatOpen, setIsChatOpen] = useState(false)
  const [isChatExpanded, setIsChatExpanded] = useState(false)
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false)
  const [chatMessages, setChatMessages] = useState<{ role: 'user' | 'assistant' | 'system', content: string }[]>([])
  const [chatInput, setChatInput] = useState('')
  const [isChatLoading, setIsChatLoading] = useState(false)

  const [explainMode, setExplainMode] = useState<'standard' | 'story' | 'conceptual'>('standard')
  const [isDownloadingPack, setIsDownloadingPack] = useState(false)

  // General Slide Explanation (Full Deck Synthesis) state
  const [explanationTab, setExplanationTab] = useState<'slide' | 'deck'>('slide')
  const [generalExplanation, setGeneralExplanation] = useState<string | null>(null)
  const [loadingGeneralAI, setLoadingGeneralAI] = useState(false)
  const [inlineExplainQuestion, setInlineExplainQuestion] = useState('')

  // Load cached full deck overview if available in offline cache
  useEffect(() => {
    if (!lectureId || typeof window === 'undefined') return;
    const cachedOverview = localStorage.getItem(`unistudy_deck_overview_${lectureId}`);
    if (cachedOverview) {
      setGeneralExplanation(cachedOverview);
    }
  }, [lectureId]);

  // Helper to persist slide chat across LocalStorage and Cloud
  const syncSlideChatToCloud = (slideId: string, messages: { role: 'user' | 'assistant' | 'system'; content: string }[]) => {
    try {
      localStorage.setItem(`slideChat_${slideId}`, JSON.stringify(messages));
    } catch (_) {}
    void fetch('/api/lectures/slide-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slideId, messages }),
    }).catch((err) => {
      console.warn('[LecturePage] Slide chat cloud save notice:', err);
    });
  };

  // Load chat history across LocalStorage (instant 0ms) and Cloud Sync (cross-browser persistence)
  useEffect(() => {
    if (!currentSlide) return;
    const slideId = currentSlide.id || `${lectureId}-${slideIndex}`;
    
    // Tier 1: Instant LocalStorage read
    const savedChat = localStorage.getItem(`slideChat_${slideId}`);
    if (savedChat) {
      try {
        const parsed = JSON.parse(savedChat);
        if (Array.isArray(parsed)) {
          setChatMessages(parsed);
        }
      } catch (e) {
        setChatMessages([]);
      }
    } else {
      setChatMessages([]);
    }

    // Tier 2: Cloud Sync (ensures cross-browser and cross-device persistence)
    let isCancelled = false;
    async function loadCloudSlideChat() {
      try {
        const res = await fetch(`/api/lectures/slide-chat?slideId=${encodeURIComponent(slideId)}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (!isCancelled && Array.isArray(data.history) && data.history.length > 0) {
          setChatMessages((prev) => {
            if (prev.length <= data.history.length) {
              try {
                localStorage.setItem(`slideChat_${slideId}`, JSON.stringify(data.history));
              } catch (_) {}
              return data.history;
            }
            return prev;
          });
        }
      } catch (err) {
        console.warn('[LecturePage] Slide chat cloud sync notice:', err);
      }
    }
    void loadCloudSlideChat();
    
    // Load offline explanation
    const offlineEx = localStorage.getItem(`offline_exp_${slideId}`);
    if (offlineEx && !slideExplanations[slideIndex]) {
      if (!offlineEx.includes('AI API returned an error') && !offlineEx.includes('Showing mock response')) {
        setSlideExplanations(prev => ({ ...prev, [slideIndex]: offlineEx }));
      }
    }

    return () => {
      isCancelled = true;
    };
  }, [slideIndex, currentSlide?.id, lectureId]);

  // Notes state
  const [slideNotes, setSlideNotes] = useState<string>('')
  const [savingNotes, setSavingNotes] = useState(false)

  // Canvas Drawing ref
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [isDrawing, setIsDrawing] = useState(false)

  // Predictive asset pre-loading: pre-fetches next/previous slide images into browser cache for 0ms transitions
  useEffect(() => {
    if (slides && slides.length > 0) {
      preloadSlideAssets(slides, slideIndex, 2);
    }
  }, [slideIndex, slides]);

  // Load notes when slide changes with 0ms local read + background sync
  useEffect(() => {
    if (!currentSlide) return;
    const slideId = currentSlide.id || `${lectureId}-${slideIndex}`;
    let isMounted = true;

    void getSlideNoteFast(slideId, (serverContent) => {
      if (isMounted) {
        setSlideNotes(serverContent);
      }
    }).then((cached) => {
      if (isMounted) {
        setSlideNotes(cached);
      }
    });

    return () => {
      isMounted = false;
    };
  }, [slideIndex, currentSlide?.id, lectureId]);

  const handleSaveNotes = async () => {
    if (!currentSlide) return;
    const slideId = currentSlide.id || `${lectureId}-${slideIndex}`;
    
    // 0ms instant save to local stores + optimistic UI + background DB sync
    void saveSlideNoteFast(slideId, slideNotes);
    toast.success('Note saved (synced in background)!');
    setIsNotesOpen(false);
  }

  // Text to Speech
  const toggleSpeech = () => {
    if (settings.low_bandwidth) {
      toast.error("Text-to-Speech is disabled in Low Bandwidth mode.");
      return;
    }
    if (!window.speechSynthesis) {
      toast.error("Your browser does not support Text-to-Speech")
      return;
    }
    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    } else {
      if (explanationTab === 'deck' ? loadingGeneralAI : loadingAI) {
        toast.info("Please wait for the explanation to finish generating...");
        return;
      }
      
      // Clear any stuck synthesis
      window.speechSynthesis.cancel();
      
      // Strip HTML tags, markdown asterisks, and hash symbols
      const activeText = explanationTab === 'deck' ? generalExplanation : explanation;
      const cleanExplanation = (activeText || '').replace(/<[^>]+>/g, ' ').replace(/[*#]/g, '').trim();
      const cleanRaw = currentSlide?.raw_text?.replace(/[*#]/g, '').trim() || "";
      
      const textToRead = cleanExplanation || (explanationTab === 'slide' ? cleanRaw : '');
      
      if (!textToRead) {
        toast.error(explanationTab === 'deck' ? "There is no general deck explanation to read yet." : "There is no text available to read for this slide.");
        return;
      }

      const utterance = new SpeechSynthesisUtterance(textToRead);
      // Keep a reference on the window object to prevent the Chrome garbage collection bug
      (window as any)._currentUtterance = utterance;

      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = (e) => {
        console.error("SpeechSynthesis error:", e);
        setIsSpeaking(false);
        // "interrupted" is often thrown when cancel() is called, we don't need to show an error for that
        if (e.error !== 'interrupted' && e.error !== 'canceled') {
          toast.error("An error occurred while trying to read the text: " + e.error);
        }
      };
      
      window.speechSynthesis.speak(utterance);
      setIsSpeaking(true);
    }
  }

  // Fullscreen
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      slideContainerRef.current?.requestFullscreen().catch(err => {
        toast.error(`Error attempting to enable fullscreen: ${err.message}`);
      });
    } else {
      document.exitFullscreen();
    }
  }

  const toggleLandscapePreview = async () => {
    try {
      const el = slideOuterContainerRef.current || document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        await el.requestFullscreen().catch(() => {});
      }
      const orientation: any = (screen as any).orientation;
      if (orientation?.lock) {
        if (manualLandscape) {
          try { await orientation.unlock?.(); } catch {}
          setManualLandscape(false);
          if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
          return;
        }
        await orientation.lock('landscape');
        setManualLandscape(true);
        toast.success('Landscape preview enabled. Rotate your phone for a wider view.');
        return;
      }
    } catch {}
    setManualLandscape((v) => {
      const next = !v;
      toast.message(next ? 'Landscape preview on — rotate your phone for a wider view' : 'Landscape preview off');
      return next;
    });
  };

  // Drawing Handlers (scaled to logical 800x450 canvas coordinates)
  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;

    ctx.beginPath();
    ctx.moveTo(x, y);
    setIsDrawing(true);
  }

  const draw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;

    ctx.lineTo(x, y);
    ctx.strokeStyle = '#D89A06';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  const stopDrawing = () => {
    setIsDrawing(false);
  }

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  // --- END NEW TOOLBAR STATES ---

  // YouTube Integration
  const [isYoutubeOpen, setIsYoutubeOpen] = useState(false)
  const [youtubeQuery, setYoutubeQuery] = useState('')
  const [youtubeResults, setYoutubeResults] = useState<any[]>([])
  const [isSearchingYoutube, setIsSearchingYoutube] = useState(false)

  const handleSearchYoutube = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    if (!youtubeQuery.trim()) return

    setIsSearchingYoutube(true)
    try {
      const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(youtubeQuery)}`)
      const data = await res.json()
      if (data.videos) {
        setYoutubeResults(data.videos)
      }
    } catch (error) {
      console.error(error)
    } finally {
      setIsSearchingYoutube(false)
    }
  }

  const handlePinVideo = async (video: any) => {
    try {
      await fetch('/api/youtube/pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId: video.videoId,
          title: video.title,
          channel: video.channel,
          thumbnail: video.thumbnail,
          courseId,
          lectureId
        })
      })
      toast.success('Video pinned to course library')
    } catch (error) {
      toast.error('Could not pin video')
    }
  }

  // AI Chat Handler
  const handleSendChatMessage = async (e?: React.FormEvent, customInput?: string) => {
    if (e) e.preventDefault();
    const messageToSend = (customInput || chatInput).trim();
    if (!messageToSend || isChatLoading) return;
    
    const slideId = currentSlide?.id || `${lectureId}-${slideIndex}`;
    const userMsg: { role: 'user' | 'assistant' | 'system'; content: string } = { role: 'user', content: messageToSend };
    const newMessages = [...chatMessages, userMsg];
    
    setChatMessages(newMessages);
    syncSlideChatToCloud(slideId, newMessages);
    setChatInput('');
    setIsChatLoading(true);

    try {
      // Build grounded context across the active slide and matching lecture slides
      const slideText = currentSlide?.raw_text || '';
      const slideExplanation = explanation || '';
      const activeTutor = settings?.ai_tutor_name || 'Uni';
      const compactSlides = slides.map((s) => ({
        slide_number: s.slide_number,
        raw_text: s.raw_text,
        explanation: s.explanation,
      }));
      const retrievedChunks = retrieveRelevantSlideChunks(
        messageToSend,
        compactSlides,
        slideIndex + 1,
        4
      );
      const commandMode = detectTutorCommandMode(messageToSend);
      const studentConfig = {
        personality: settings?.ai_personality || undefined,
        readingLevel: settings?.ai_reading_level || undefined,
        tone: settings?.ai_tone || undefined,
        learningStyle: settings?.learning_style || undefined,
        language: settings?.language || undefined,
      };
      const systemPrompt = buildGroundedTutorPrompt({
        tutorName: activeTutor,
        tutorPersonality: settings?.ai_personality || undefined,
        courseContext,
        currentSlideNumber: slideIndex + 1,
        currentSlideText: slideText,
        currentSlideExplanation: slideExplanation,
        retrievedChunks,
        studentConfig,
        commandMode,
      });

      const groundingPayload = {
        lectureId,
        courseContext,
        currentSlideNumber: slideIndex + 1,
        currentSlideText: slideText.slice(0, 12000),
        currentSlideExplanation: slideExplanation.slice(0, 12000),
        studentConfig,
        commandMode,
        slides: compactSlides.slice(0, 200),
      };

      const payloadMessages = [
        ...newMessages
      ];

      const extractContent = (data: any): string => {
        if (!data?.result) return '';
        if (typeof data.result === 'string') return data.result.trim();
        const choiceContent = data.result?.choices?.[0]?.message?.content;
        if (typeof choiceContent === 'string') return choiceContent.trim();
        return '';
      };

      let replyContent = '';
      try {
        const res = await apiFetch('/ai/ask', {
          method: 'POST',
          body: JSON.stringify({
            feature: 'chat_message',
            payload: {
              stream: false,
              temperature: 0.55,
              systemPrompt,
              grounding: groundingPayload,
              messages: payloadMessages,
            }
          })
        });
        replyContent = extractContent(res);
      } catch (apiErr) {
        console.warn('[AI Tutor] apiFetch /ai/ask failed, falling back to local route handler:', apiErr);
      }

      if (!replyContent) {
        const localRes = await fetch('/api/ai/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            feature: 'chat_message',
            payload: {
              stream: false,
              temperature: 0.55,
              systemPrompt,
              grounding: groundingPayload,
              messages: payloadMessages,
            }
          })
        });
        if (localRes.ok) {
          const localData = await localRes.json();
          replyContent = extractContent(localData);
        } else {
          const errData = await localRes.json().catch(() => ({}));
          if (errData?.error) {
            throw new Error(errData.error);
          }
        }
      }

      if (replyContent) {
        setChatMessages(prev => {
          const updated: { role: 'user' | 'assistant' | 'system'; content: string }[] = [...prev, { role: 'assistant', content: replyContent }];
          syncSlideChatToCloud(slideId, updated);
          return updated;
        });
      } else {
        toast.error('Failed to get a response from AI');
      }
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to send message: ' + err.message);
    } finally {
      setIsChatLoading(false);
    }
  }

  const handleSaveTutorToNotes = async (tutorFeedback: string) => {
    const slideId = currentSlide?.id || `${lectureId}-${slideIndex}`;
    const existing = (slideNotes || '').trim();
    const addition = `\n\n### 💡 Tutor Notes (Slide ${slideIndex + 1}):\n${tutorFeedback}`;
    const newNotes = existing ? `${existing}${addition}` : addition.trim();

    setSlideNotes(newNotes);
    localStorage.setItem(`slideNote_${slideId}`, newNotes);

    try {
      await apiFetch(`/lectures/${slideId}/notes`, {
        method: 'POST',
        body: JSON.stringify({ content: newNotes })
      });
    } catch {
      // Offline / local fallback already saved above
    }
    toast.success('Added tutor response to slide notes!');
  }

  // Fetch real data
  useEffect(() => {
    async function loadData() {
      try {
        setSlidesLoading(true)
        setLoadError(null)
        // Fetch lecture and course info
        const lectureData = await apiFetch(`/lectures/detail/${lectureId}`)
          
        if (lectureData) {
          const cleanTitle = cleanLectureTitle(lectureData.title);
          const cTitle = Array.isArray(lectureData.courses) ? lectureData.courses[0]?.title : (lectureData.courses as any)?.title;
          const rawCCode = Array.isArray(lectureData.courses) ? lectureData.courses[0]?.course_code : (lectureData.courses as any)?.course_code;
          const cCode = formatCourseCode(rawCCode);
          
          setLecture({ ...lectureData, title: cleanTitle })
          setCourseContext(`${cCode || ''}: ${cTitle || ''}`)
          setHeaderTitle(`${cCode || 'Course'} - ${cleanTitle}`)
          setHeaderWeek(`Week ${lectureData.week || '-'}`)
          setYoutubeQuery(`${cCode || ''} ${cleanTitle}`)
        }

        // Fetch all lectures for switcher, sorted in order 1, 2, 3, 4...
        const targetCourseId = courseId || lectureData?.course_id;
        if (targetCourseId) {
          const allLectures = await apiFetch(`/lectures/${targetCourseId}`)
          if (Array.isArray(allLectures)) {
            const mapped = allLectures.map((l: any) => ({
              ...l,
              title: cleanLectureTitle(l.title),
            }));
            const sorted = mapped.sort((a, b) => {
              const wA = typeof a.week === 'number' && a.week > 0 ? a.week : 9999;
              const wB = typeof b.week === 'number' && b.week > 0 ? b.week : 9999;
              if (wA !== wB) return wA - wB;
              return (a.title || '').localeCompare(b.title || '', undefined, { numeric: true });
            });
            setCourseLectures(sorted);
          }
        }

        // 0ms Local-First Deck Preload from IndexedDB
        const cachedDeck = await getCachedDeckFast(lectureId);
        if (cachedDeck && cachedDeck.length > 0) {
          setSlides(cachedDeck);
          setSlidesLoading(false);
          if (initialSlideParam) {
            const parsed = parseInt(initialSlideParam, 10);
            if (!isNaN(parsed) && parsed >= 1 && parsed <= cachedDeck.length) {
              setSlideIndex(parsed - 1);
            }
          } else if (!hasCheckedResumeRef.current && cachedDeck.length > 1) {
            hasCheckedResumeRef.current = true;
            const saved = getSavedSlideProgress(lectureId);
            if (saved && saved.slideIndex > 0 && saved.slideIndex < cachedDeck.length) {
              setResumePrompt({
                savedIndex: saved.slideIndex,
                savedNumber: saved.slideNumber,
                totalSlides: cachedDeck.length,
              });
            }
          }
        }

        // Fetch slides from server (revalidating and syncing local cache)
        const slidesData = dedupeSlidesByNumber(await apiFetch(`/lectures/${lectureId}/slides`))
        if (slidesData.length > 0) {
          setSlides(slidesData)
          void setCachedDeckFast(lectureId, slidesData);
          if (initialSlideParam) {
            const parsed = parseInt(initialSlideParam, 10);
            if (!isNaN(parsed) && parsed >= 1 && parsed <= slidesData.length) {
              setSlideIndex(parsed - 1);
            }
          } else if (!hasCheckedResumeRef.current && slidesData.length > 1) {
            hasCheckedResumeRef.current = true;
            const saved = getSavedSlideProgress(lectureId);
            if (saved && saved.slideIndex > 0 && saved.slideIndex < slidesData.length) {
              setResumePrompt({
                savedIndex: saved.slideIndex,
                savedNumber: saved.slideNumber,
                totalSlides: slidesData.length,
              });
            }
          }
        } else if (!cachedDeck || cachedDeck.length === 0) {
          setSlides([])
        }
      } catch (err: any) {
        console.error('Failed to load lecture data:', err)
        // Distinguish a genuine network failure from an empty result so the
        // "No Slides Found" screen isn't shown when the backend is unreachable.
        const msg = err?.message || 'Unknown error';
        const isNetworkError = msg.toLowerCase().includes('failed to fetch') ||
          msg.toLowerCase().includes('network') ||
          msg.toLowerCase().includes('load');
        setLoadError(isNetworkError
          ? 'Could not reach the server. Check your connection or wait a moment and refresh.'
          : `Failed to load lecture: ${msg}`);
      } finally {
        setSlidesLoading(false)
        setLoadingData(false)
      }
    }

    loadData()
  }, [lectureId, courseId])

  const hasPlaceholderSlides =
    slides.length > 0 && slides.some((s) => isPlaceholderSlideUrl(s?.image_url));

  // Poll for slides while background conversion OR slide image generation is still pending
  useEffect(() => {
    let interval: NodeJS.Timeout;
    let isCancelled = false;
    let pollCount = 0;
    const MAX_POLLS = 20;

    if (lecture?.processing || hasPlaceholderSlides) {
      interval = setInterval(async () => {
        if (isCancelled) return;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        pollCount++;
        if (pollCount > MAX_POLLS) {
          clearInterval(interval);
          return;
        }

        try {
          const [lData, rawSlidesData] = await Promise.all([
            apiFetch(`/lectures/detail/${lectureId}`),
            apiFetch(`/lectures/${lectureId}/slides`),
          ]);
          if (isCancelled) return;
          if (lData) setLecture(lData);

          const slidesData = dedupeSlidesByNumber<any>(rawSlidesData);
          if (slidesData.length > 0) {
            setSlides(slidesData);
            const healedIds = new Set(
              slidesData.filter((s: any) => !isPlaceholderSlideUrl(s?.image_url)).map((s: any) => String(s.id))
            );
            if (healedIds.size > 0) {
              setImageStage((prev) => {
                const next = { ...prev };
                for (const id of healedIds) delete next[id];
                return next;
              });
              setThumbStage((prev) => {
                const next = { ...prev };
                for (const id of healedIds) delete next[id];
                return next;
              });
            }
          }
        } catch (e: any) {
          console.warn("Polling status update:", e?.message || e);
        }
      }, 6000);
    }
    return () => {
      isCancelled = true;
      if (interval) clearInterval(interval);
    };
  }, [lecture?.processing, hasPlaceholderSlides, lectureId]);

  // Real-time listener: instantly reflect slide image updates without full page refresh
  useEffect(() => {
    if (!lectureId) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`realtime:lecture_slides_${lectureId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'slides', filter: `lecture_id=eq.${lectureId}` },
        (payload: any) => {
          if (payload.eventType === 'UPDATE' && payload.new) {
            setSlides(prev => dedupeSlidesByNumber(prev.map(s => s.id === payload.new.id ? { ...s, ...payload.new } : s)));
            setImageStage(prev => {
              if (!(payload.new.id in prev)) return prev;
              const { [payload.new.id]: _discard, ...rest } = prev;
              return rest;
            });
            setThumbStage(prev => {
              if (!(payload.new.id in prev)) return prev;
              const { [payload.new.id]: _discard, ...rest } = prev;
              return rest;
            });
          } else if (payload.eventType === 'INSERT' && payload.new) {
            setSlides(prev => {
              if (prev.some(s => s.id === payload.new.id)) return prev;
              return dedupeSlidesByNumber([...prev, payload.new]);
            });
          } else if (payload.eventType === 'DELETE' && payload.old?.id) {
            setSlides(prev => prev.filter(s => s.id !== payload.old.id));
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [lectureId]);

  const handleGenerateExplanation = async (targetIndex?: number, forceFresh: boolean = false) => {
    const idx = typeof targetIndex === 'number' ? targetIndex : slideIndex;
    const targetSlide = slides[idx];
    if (!targetSlide || (!targetSlide.raw_text && !targetSlide.explanation && !targetSlide.image_url)) {
      toast.info('No content or image available on this slide to explain.');
      return;
    }

    const slideId = targetSlide.id || `${lectureId}-${idx}`;

    // Fast-path: 0ms local cache read if already explained and not forced fresh
    const isInvalidExplanation = (text: string | null | undefined) => {
      if (!text) return true;
      const lower = text.toLowerCase();
      return (
        lower.startsWith('**error:') ||
        lower.includes('ai api returned an error') ||
        lower.includes('showing mock response') ||
        lower.includes('slide content provided is empty') ||
        lower.includes('content provided is empty')
      );
    };

    if (!forceFresh) {
      if (slideExplanations[idx] && !isInvalidExplanation(slideExplanations[idx])) {
        return; // Already active in UI in 0ms!
      }
      if (typeof window !== 'undefined') {
        const localCached = localStorage.getItem(`offline_exp_${slideId}`);
        if (localCached && !isInvalidExplanation(localCached)) {
          setSlideExplanations(prev => ({ ...prev, [idx]: localCached }));
          return;
        }
      }
      if (targetSlide.explanation && targetSlide.explanation !== 'Explanation pending.' && !targetSlide.explanation.startsWith('Text extraction failed') && !isInvalidExplanation(targetSlide.explanation)) {
        setSlideExplanations(prev => ({ ...prev, [idx]: targetSlide.explanation }));
        return;
      }
    }

    setLoadingAI(true);
    setSlideExplanations(prev => ({ ...prev, [idx]: '' }));

    try {
      const cleanVision = targetSlide.explanation !== 'Explanation pending.' ? (targetSlide.explanation || '') : '';
      const cleanText = targetSlide.raw_text !== 'Text extraction failed.' ? (targetSlide.raw_text || '') : '';

      let res: Response | null = null;
      try {
        res = await apiFetchRaw('/ai/explain', {
          method: 'POST',
          body: JSON.stringify({
            slideNumber: idx + 1,
            slideText: cleanText,
            level,
            courseContext,
            visionExplanation: cleanVision,
            imageUrl: targetSlide.image_url,
            mode: explainMode,
            prevSlideText: idx > 0 ? (slides[idx - 1]?.raw_text !== 'Text extraction failed.' ? slides[idx - 1]?.raw_text : '') : '',
            nextSlideText: idx < slides.length - 1 ? (slides[idx + 1]?.raw_text !== 'Text extraction failed.' ? slides[idx + 1]?.raw_text : '') : ''
          }),
          signal: AbortSignal.timeout(5000), // 5s — fast fail so Next.js fallback kicks in without blocking the UI
        });
      } catch (backendErr) {
        // Backend not available — silently fall through to the Next.js route
        if (process.env.NODE_ENV === 'development') {
          console.debug('[explain] Backend unreachable, using Next.js fallback:', (backendErr as Error)?.name);
        }
      }

      if (!res || !res.ok) {
        // Fast Next.js Server fallback (150-300ms direct execution)
        const supabaseClient = createClient();
        const { data: { session } } = await supabaseClient.auth.getSession();
        const token = session?.access_token;

        const fallbackRes = await fetch('/api/ai/explain-slide', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            slideText: cleanText,
            level,
            courseContext,
            visionExplanation: cleanVision,
            imageUrl: targetSlide.image_url,
          }),
        });

        if (fallbackRes.ok) {
          const fallbackData = await fallbackRes.json();
          if (fallbackData.explanation) {
            setSlideExplanations(prev => ({ ...prev, [idx]: fallbackData.explanation }));
            const slideId = targetSlide.id || `${lectureId}-${idx}`;
            localStorage.setItem(`offline_exp_${slideId}`, fallbackData.explanation);
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('unistudy-credits-changed'));
            }
            return;
          }
        }
        throw new Error(res ? `Server responded with ${res.status}` : 'Unable to connect to AI engine');
      }
      
      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      if (!reader) throw new Error('No readable stream');

      let fullEx = '';
      let buffer = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data: ')) continue;
          const dataStr = trimmed.slice(6);
          if (dataStr === '[DONE]') break;
          try {
            const data = JSON.parse(dataStr);
            fullEx += data;
            setSlideExplanations(prev => ({ ...prev, [idx]: (prev[idx] || '') + data }));
          } catch {
            fullEx += dataStr;
            setSlideExplanations(prev => ({ ...prev, [idx]: (prev[idx] || '') + dataStr }));
          }
        }
      }
      const slideId = targetSlide.id || `${lectureId}-${idx}`;
      if (fullEx && !fullEx.includes('Showing mock response')) {
        localStorage.setItem(`offline_exp_${slideId}`, fullEx);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('unistudy-credits-changed'));
        }
      }
    } catch (e: any) {
      setSlideExplanations(prev => ({ ...prev, [idx]: `**Error:** ${e.message}` }));
    } finally {
      setLoadingAI(false);
    }
  }

  const handleDownloadPack = async () => {
    setIsDownloadingPack(true);
    try {
      const lectureData = await apiFetch(`/lectures/detail/${lectureId}`);
      const flashcardsRes = await getFlashcards([lectureId]);
      
      let allExplanations = '';
      for (const idx in slideExplanations) {
        allExplanations += `<h3>Slide ${parseInt(idx)+1}</h3>\n${slideExplanations[idx]}<hr/>\n`;
      }

      await downloadLecturePack(
        lectureData?.title || 'Lecture',
        flashcardsRes?.data || [],
        lectureData?.summary || 'No summary available.',
        allExplanations
      );
      toast.success('Lecture Pack downloaded!');
    } catch (e: any) {
      toast.error('Failed to download pack: ' + e.message);
    } finally {
      setIsDownloadingPack(false);
    }
  }


  const handleGenerateDeckExplanation = async (forceFresh: boolean = false) => {
    setExplanationTab('deck');
    
    if (!forceFresh && generalExplanation) {
      return;
    }
    
    if (typeof window !== 'undefined') {
      const localCached = localStorage.getItem(`unistudy_deck_overview_${lectureId}`);
      if (!forceFresh && localCached) {
        setGeneralExplanation(localCached);
        return;
      }
    }

    if (!slides || slides.length === 0) {
      toast.info("No slides available in this deck to explain.");
      return;
    }

    setLoadingGeneralAI(true);
    try {
      // Aggregate all slides text from slide 1 to the end
      const deckContent = slides.map((s, idx) => {
        const num = s.slide_number || (idx + 1);
        const raw = (s.raw_text && s.raw_text !== 'Text extraction failed.') ? s.raw_text.trim() : '';
        const vis = (s.explanation && s.explanation !== 'Explanation pending.') ? s.explanation.trim() : '';
        return `=== SLIDE ${num} ===\n${raw || vis || '(Slide visual content)'}`;
      }).join('\n\n');

      const supabaseClient = createClient();
      const { data: { session } } = await supabaseClient.auth.getSession();
      const token = session?.access_token;

      const res = await fetch('/api/ai/explain-deck', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          lectureTitle: lecture?.title || 'Lecture Deck',
          courseContext: courseContext || 'University Course',
          slidesContent: deckContent,
          level,
          mode: explainMode,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to generate general slide explanation');
      }

      if (data.explanation) {
        setGeneralExplanation(data.explanation);
        if (typeof window !== 'undefined') {
          localStorage.setItem(`unistudy_deck_overview_${lectureId}`, data.explanation);
          window.dispatchEvent(new CustomEvent('unistudy-credits-changed'));
        }
        toast.success("Complete lecture explanation generated!");
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to generate general explanation.");
    } finally {
      setLoadingGeneralAI(false);
    }
  }

  if (slidesLoading) {
    return (
      <div className="h-[calc(100vh-theme(spacing.16))] rounded-xl border border-border bg-card overflow-hidden flex flex-col">
        <div className="h-14 border-b border-border px-5 flex items-center justify-between">
          <Skeleton className="h-6 w-56 rounded-lg" />
          <Skeleton className="h-8 w-24 rounded-lg" />
        </div>
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 p-5">
          <div className="lg:col-span-8 flex flex-col justify-between gap-4">
            <Skeleton className="w-full aspect-video rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
          <div className="lg:col-span-4 space-y-3">
            <Skeleton className="h-10 w-full rounded-xl" />
            <Skeleton className="h-64 w-full rounded-xl" />
            <Skeleton className="h-28 w-full rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (lecture?.processing && slides.length === 0) {
    return (
      <div className="h-[calc(100vh-theme(spacing.16))] flex flex-col items-center justify-center bg-background border border-border rounded-xl shadow-sm relative text-center space-y-4 p-8">
        <div className="relative">
          <div className="absolute inset-0 bg-primary/20 blur-xl rounded-full" />
          <Loader2 size={64} className="text-primary animate-spin relative z-10" />
        </div>
        <h2 className="text-2xl font-bold">Processing Slides</h2>
        <div className="text-muted-foreground max-w-md space-y-2">
          <p>We are extracting text and using AI to generate explanations for your presentation.</p>
          <p className="font-medium text-primary py-2 text-lg">Processed {slides.length} of {lecture?.slide_count || '?'} slides...</p>
          <p className="text-sm">This can take a few minutes for large presentations. Please wait, this page will automatically update when ready...</p>
        </div>
        <div className="pt-4 flex items-center justify-center gap-3">
          <Button variant="outline" onClick={handleBack} className="gap-1.5">
            <ChevronLeft size={16} /> Back
          </Button>
          <Button variant="ghost" onClick={() => router.push(`/dashboard/lectures?courseId=${courseId || lecture?.course_id || ''}`)}>
            Slide Decks
          </Button>
        </div>
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="h-[calc(100vh-theme(spacing.16))] flex flex-col items-center justify-center bg-background border border-border rounded-xl shadow-sm relative text-center space-y-4 p-8">
        <div className="relative text-destructive">
          <Frown size={64} className="relative z-10" />
        </div>
        <h2 className="text-2xl font-bold">Couldn't load this lecture</h2>
        <div className="text-muted-foreground max-w-md space-y-2">
          <p>{loadError}</p>
        </div>
        <div className="pt-4 flex items-center justify-center gap-3">
          <Button onClick={() => { setLoadError(null); setSlidesLoading(true); window.location.reload(); }}>Try again</Button>
          <Button variant="outline" onClick={handleBack} className="gap-1.5">
            <ChevronLeft size={16} /> Back
          </Button>
        </div>
      </div>
    )
  }

  if (slides.length === 0) {
    return (
      <div className="h-[calc(100vh-theme(spacing.16))] flex flex-col items-center justify-center bg-background border border-border rounded-xl shadow-sm relative text-center space-y-4 p-8">
        <div className="relative text-destructive">
          <Frown size={64} className="relative z-10" />
        </div>
        <h2 className="text-2xl font-bold">No slides found</h2>
        <div className="text-muted-foreground max-w-md space-y-2">
          <p>Processing may have failed. Delete this lecture and re-upload the PDF to try again.</p>
        </div>
        <div className="pt-4 flex items-center justify-center gap-3">
          <Button variant="outline" onClick={handleBack} className="gap-1.5">
            <ChevronLeft size={16} /> Back
          </Button>
          <Button variant="ghost" onClick={() => router.push(`/dashboard/lectures?courseId=${courseId || lecture?.course_id || ''}`)}>
            Slide Decks
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className={`flex flex-col overflow-hidden bg-background shadow-sm relative ${isFocusMode ? 'fixed inset-0 z-50 rounded-none border-none' : 'h-[calc(100vh-theme(spacing.16))] border border-border rounded-xl'}`}>
      
      {/* Top bar */}
      <div className="h-14 flex-shrink-0 flex items-center justify-between gap-2 md:gap-3 px-3 sm:px-5 border-b border-border bg-card select-none">
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
          {/* Back button */}
          <button
            type="button"
            onClick={handleBack}
            className="flex items-center gap-1 px-2.5 py-1.5 -ml-1 rounded-lg text-sm font-semibold text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors shrink-0 focus:outline-none focus:ring-2 focus:ring-primary/20"
            title="Go back"
            aria-label="Go back"
          >
            <ChevronLeft size={18} className="shrink-0" />
            <span className="text-xs uppercase tracking-wider hidden xs:inline sm:inline">Back</span>
          </button>

          <span className="text-border shrink-0 hidden sm:inline">/</span>

          {/* Course Breadcrumb */}
          <Link
            href={`/dashboard/lectures?courseId=${courseId || lecture?.course_id || ''}`}
            className="text-xs font-medium text-muted-foreground hover:text-primary transition-colors truncate max-w-[100px] sm:max-w-[160px] hidden md:inline-block shrink-0"
            title={courseContext || 'Course'}
          >
            {courseContext || 'Course'}
          </Link>

          <span className="text-border shrink-0 hidden md:inline">/</span>

          {/* Dedicated Lecture & Slides Switcher Dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger
              className="flex items-center gap-1.5 sm:gap-2 max-w-[190px] xs:max-w-[240px] sm:max-w-[320px] md:max-w-[380px] px-2 sm:px-2.5 py-1 text-left text-xs font-semibold rounded-lg bg-muted/60 hover:bg-muted border border-border/80 hover:border-border transition-all focus:outline-none focus:ring-2 focus:ring-primary/20 shrink truncate cursor-pointer"
              title="Click to switch to other slides in this course"
              aria-label="Switch slides deck"
            >
              <Layers size={14} className="text-primary shrink-0" />
              <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-primary/10 text-primary shrink-0">
                {headerWeek}
              </span>
              <span className="truncate text-foreground font-medium text-xs">
                {lecture?.title || headerTitle}
              </span>
              <ChevronDown size={14} className="text-muted-foreground shrink-0 ml-auto" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-80 max-h-[380px] overflow-y-auto p-1.5 shadow-xl">
              <DropdownMenuGroup>
                <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-2 py-1.5 flex items-center justify-between">
                  <span>Switch Slides ({courseLectures.length})</span>
                  <span className="text-[10px] font-normal lowercase opacity-75">Click to switch</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <div className="space-y-0.5">
                  {courseLectures.map((l) => {
                    const isActive = l.id === lectureId;
                    return (
                      <DropdownMenuItem
                        key={l.id}
                        onClick={() => switchToLecture(l.id)}
                        className={`flex items-center justify-between px-2.5 py-2 rounded-lg cursor-pointer transition-colors ${
                          isActive ? 'bg-primary/10 text-primary font-semibold' : 'hover:bg-muted text-foreground'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 pr-2">
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            isActive ? 'bg-primary text-primary-foreground' : 'bg-muted-foreground/15 text-muted-foreground'
                          }`}>
                            W{l.week || '-'}
                          </span>
                          <span className="truncate text-xs font-medium">{l.title || 'Untitled Lecture'}</span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 text-muted-foreground">
                          {l.slide_count ? (
                            <span className="text-[10px] opacity-75">{l.slide_count} slides</span>
                          ) : null}
                          {isActive && <Check size={14} className="text-primary ml-1" />}
                        </div>
                      </DropdownMenuItem>
                    );
                  })}
                </div>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Quick Prev / Next Lecture Jump Chevrons */}
          <div className="hidden lg:flex items-center gap-0.5 shrink-0">
            <Button
              variant="ghost"
              size="icon-sm"
              className="h-8 w-8 text-muted-foreground hover:text-primary disabled:opacity-20"
              disabled={!prevLecture}
              onClick={() => prevLecture && switchToLecture(prevLecture.id)}
              title={prevLecture ? `Previous Deck: Week ${prevLecture.week} - ${prevLecture.title}` : 'No previous lecture'}
            >
              <ChevronLeft size={16} />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className="h-8 w-8 text-muted-foreground hover:text-primary disabled:opacity-20"
              disabled={!nextLecture}
              onClick={() => nextLecture && switchToLecture(nextLecture.id)}
              title={nextLecture ? `Next Deck: Week ${nextLecture.week} - ${nextLecture.title}` : 'No next lecture'}
            >
              <ChevronRight size={16} />
            </Button>
          </div>
        </div>

        {/* Right side controls */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Live countdown pill — visible when timer is running or paused */}
          {timerDisplay && (
            <div className={`flex items-center gap-1 rounded-full border transition-all ${
              timerDisplay.mode === 'focus'
                ? 'bg-primary/10 border-primary/30 text-primary'
                : 'bg-green-500/10 border-green-500/30 text-green-600'
            }`}>
              <button 
                onClick={() => timerRef.current?.toggle()} 
                className="p-1 hover:bg-black/5 rounded-full ml-1"
                title={timerDisplay.isRunning ? "Pause Timer" : "Play Timer"}
              >
                {timerDisplay.isRunning ? <Pause size={12} className="fill-current" /> : <Play size={12} className="fill-current translate-x-px" />}
              </button>
              <button
                onClick={() => setIsTimerOpen(true)}
                className="pr-2.5 py-1 text-xs font-bold tabular-nums flex items-center gap-1.5"
                title="Open timer panel"
              >
                {timerDisplay.time}
              </button>
            </div>
          )}

          <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-primary h-8 w-8" onClick={handleDownloadPack} disabled={isDownloadingPack} title="Download Lecture Pack">
            {isDownloadingPack ? <Loader2 size={16} className="animate-spin" /> : <DownloadCloud size={16} />}
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger className="flex items-center justify-center h-8 w-8 text-muted-foreground hover:text-primary hover:bg-accent rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2">
              <MoreHorizontal size={16} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => toast.info('Issue reported. Thank you for your feedback!')}>
                Report Issue
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setIsShortcutsOpen(true)} className="cursor-pointer">
                Keyboard Shortcuts (?)
              </DropdownMenuItem>
              <DropdownMenuItem className="p-0">
                <Link href={`/dashboard/courses/${courseId}/lectures/${lectureId}/poster`} className="w-full h-full px-2 py-1.5 cursor-pointer block text-primary">
                  <FileText size={14} className="inline mr-2" /> Study Poster
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem className="p-0">
                <Link href={`/dashboard/courses/${courseId}/lectures/${lectureId}/cheat-sheet`} className="w-full h-full px-2 py-1.5 cursor-pointer block text-primary">
                  <BookOpen size={14} className="inline mr-2" /> Exam Cheat Sheet
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={handleBack} className="cursor-pointer">
                <ChevronLeft size={14} className="inline mr-2" /> Back
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="flex-1 flex flex-col md:flex-row overflow-hidden relative">
        {/* Resume where you left off prompt */}
        {resumePrompt && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 max-w-lg w-[calc(100%-24px)] bg-[#00004E] text-white px-4 py-2.5 rounded-xl border border-[#D89A06]/40 shadow-2xl shadow-black/40 flex items-center justify-between gap-3 animate-in fade-in slide-in-from-top-2 duration-200">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#D89A06]/20 border border-[#D89A06]/40 flex items-center justify-center shrink-0 text-[#D89A06]">
                <RotateCcw size={15} />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">
                  Resume where you left off?
                </p>
                <p className="text-[11px] text-white/70 truncate">
                  You were on Slide {resumePrompt.savedNumber} of {resumePrompt.totalSlides}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                size="sm"
                onClick={() => {
                  const targetIdx = resumePrompt.savedIndex;
                  setSlideIndex(targetIdx);
                  setResumePrompt(null);
                  toast.success(`Resumed at Slide ${targetIdx + 1}`);
                }}
                className="h-7.5 px-3 text-xs bg-[#D89A06] hover:bg-[#c28a05] text-[#00004E] font-semibold rounded-lg gap-1.5 cursor-pointer shadow-sm"
              >
                <RotateCcw size={12} />
                Resume Slide {resumePrompt.savedNumber}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setResumePrompt(null);
                  saveSlideProgress(lectureId, 0, totalSlides);
                }}
                className="h-7.5 px-2.5 text-xs text-white/80 hover:text-white hover:bg-white/10 rounded-lg cursor-pointer"
              >
                Start at 1
              </Button>
              <button
                type="button"
                onClick={() => setResumePrompt(null)}
                className="w-6 h-6 rounded flex items-center justify-center text-white/50 hover:text-white hover:bg-white/10 transition-colors ml-0.5 cursor-pointer"
                aria-label="Dismiss prompt"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}
        {/* Left: Slide panel */}
        <div className="flex-1 flex flex-col overflow-hidden border-r border-border">
          {/* Slide display */}
          <div 
            ref={slideOuterContainerRef}
            style={{ overscrollBehavior: 'contain', touchAction: 'none' }}
            className={manualLandscape ? "fixed inset-0 z-[70] flex items-center justify-center p-2 sm:p-4 overflow-hidden bg-[#040416] cursor-default" : "flex-1 flex items-center justify-center p-2 sm:p-6 overflow-hidden bg-slate-900/5 dark:bg-black/40 cursor-default"}
            onWheel={handleSlideWheel}
          >
            {manualLandscape && (
              <button type="button" onClick={toggleLandscapePreview} className="absolute top-3 right-3 z-[80] inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-xs font-semibold cursor-pointer">
                <X size={14} /> Exit preview
              </button>
            )}
            <div ref={slideContainerRef} className={manualLandscape ? "w-[min(100dvh-2rem,1200px)] max-w-none aspect-video rounded-xl border border-border shadow-sm flex items-center justify-center relative overflow-hidden bg-card rotate-90 sm:rotate-0" : "w-full max-w-5xl aspect-[4/3] sm:aspect-video rounded-xl border border-border shadow-sm flex items-center justify-center relative overflow-hidden bg-card"}>
              {(() => {
                const currentKey = slideKey(currentSlide, slideIndex);
                const rawSlideImg = currentSlide?.image_url && !isPlaceholderSlideUrl(currentSlide.image_url)
                  ? String(currentSlide.image_url).trim()
                  : '';
                const optimizedSlideImg = rawSlideImg
                  ? getOptimizedSlideUrl(rawSlideImg, { lowBandwidth: settings.low_bandwidth })
                  : '';
                const stage = imageStage[currentKey];
                const displaySrc = stage === 'raw' ? rawSlideImg : (optimizedSlideImg || rawSlideImg);
                const hasDisplayImage = Boolean(displaySrc && stage !== 'failed');
                const handleSlideImgError = () =>
                  advanceStage(setImageStage, currentKey, Boolean(rawSlideImg && rawSlideImg !== optimizedSlideImg));

                if (hasDisplayImage) {
                  return (
                    <div 
                      className={`absolute inset-0 z-10 select-none overflow-hidden bg-white dark:bg-[#0A0A28] flex items-center justify-center ${
                        zoomLevel > 1.0 ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-default'
                      }`}
                      onMouseDown={handlePanMouseDown}
                      onMouseMove={handlePanMouseMove}
                      onMouseUp={handlePanMouseUp}
                      onMouseLeave={handlePanMouseUp}
                      onTouchStart={handleTouchStart}
                      onTouchMove={handleTouchMove}
                      onTouchEnd={handleTouchEnd}
                      onDoubleClick={handleSlideDoubleClick}
                    >
                      <div
                        className="w-full h-full flex items-center justify-center will-change-transform"
                        style={{
                          transform: `translate3d(${panOffset.x}px, ${panOffset.y}px, 0) scale(${zoomLevel})`,
                          transformOrigin: 'center center',
                          transition: isPanning ? 'none' : 'transform 140ms cubic-bezier(0.2, 0, 0, 1)',
                        }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img 
                          key={displaySrc}
                          src={displaySrc} 
                          alt={`Slide ${slideIndex + 1}`} 
                          className="w-full h-full object-contain pointer-events-none select-none transition-opacity duration-150"
                          loading="eager"
                          decoding="async"
                          ref={(el) => {
                            // Catches failures that resolved before React attached onError.
                            if (el && el.complete && el.naturalWidth === 0 && el.currentSrc) handleSlideImgError();
                          }}
                          onError={handleSlideImgError}
                          draggable={false}
                        />
                        {showLiveLecture && liveSpotlight?.slideIndex === slideIndex && (
                          <div
                            key={liveSpotlight.key}
                            className="pointer-events-none absolute z-20 rounded-xl border-2 border-[#D89A06] bg-[#D89A06]/15 shadow-lg shadow-[#D89A06]/20"
                            style={{
                              left: `${liveSpotlight.x}%`,
                              top: `${liveSpotlight.y}%`,
                              width: `${liveSpotlight.width}%`,
                              height: `${liveSpotlight.height}%`,
                            }}
                          >
                            {liveSpotlight.label && (
                              <span className="absolute -top-6 left-0 max-w-full truncate rounded-md bg-[#00004E] px-2 py-0.5 text-[10px] font-bold text-white dark:bg-[#D89A06] dark:text-[#00004E]">
                                {liveSpotlight.label}
                              </span>
                            )}
                          </div>
                        )}
                        {showLiveLecture && (whiteboardStrokes[slideIndex]?.length ? (
                          <svg className="pointer-events-none absolute inset-0 z-20 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                            {(whiteboardStrokes[slideIndex] || []).map((stroke, si) => (
                              <g key={si}>
                                <polyline
                                  points={stroke.points.map((p) => `${p.x},${p.y}`).join(' ')}
                                  fill="none"
                                  stroke="#D89A06"
                                  strokeWidth={2.5}
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  vectorEffect="non-scaling-stroke"
                                />
                                {stroke.label && stroke.points.length > 0 && (
                                  <text
                                    x={stroke.points[stroke.points.length - 1].x}
                                    y={Math.max(4, stroke.points[stroke.points.length - 1].y - 2)}
                                    fill="#D89A06"
                                    fontSize="4"
                                    fontWeight="700"
                                  >
                                    {stroke.label}
                                  </text>
                                )}
                              </g>
                            ))}
                          </svg>
                        ) : null)}
                      </div>
                    </div>
                  );
                }

                // High-yield Presentation Slide Card fallback
                return (
                  <div className="relative z-10 w-full h-full p-4 sm:p-6 md:p-8 pt-12 sm:pt-10 md:pt-10 pb-14 sm:pb-8 overflow-y-auto flex flex-col justify-between bg-card text-card-foreground select-text">
                    <div className="flex items-center justify-between border-b border-border/60 pb-2 mb-3">
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary/10 text-primary border border-primary/20">
                          Slide {slideIndex + 1} of {totalSlides}
                        </span>
                        {headerWeek && (
                          <span className="text-xs text-muted-foreground font-medium">
                            {headerWeek}
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-muted-foreground font-mono truncate max-w-[200px]">
                        {lecture?.title || 'UniStudy AI'}
                      </span>
                    </div>

                    <div className="flex-1 flex flex-col justify-center my-auto max-w-2xl mx-auto w-full">
                      <h2 className="text-xl md:text-2xl font-bold tracking-tight text-foreground mb-4 text-center">
                        {currentSlide?.title || (
                          currentSlide?.raw_text
                            ? currentSlide.raw_text.split('\n').filter(Boolean)[0] || `Slide ${slideIndex + 1}`
                            : `Slide ${slideIndex + 1}`
                        )}
                      </h2>

                      <div className="text-muted-foreground text-left whitespace-pre-wrap leading-relaxed text-sm md:text-base max-h-[220px] overflow-y-auto pr-2 space-y-2">
                        {(() => {
                          const raw = currentSlide?.raw_text || '';
                          const lines: string[] = raw.split('\n').map((l: string) => l.trim()).filter(Boolean);
                          const contentLines = lines.length > 1 ? lines.slice(1) : lines;
                          if (contentLines.length === 0) {
                            return <p className="italic text-center text-muted-foreground/70">No text content available for this slide.</p>;
                          }
                          return contentLines.map((line: string, idx: number) => {
                            const isBullet = line.startsWith('•') || line.startsWith('-') || line.startsWith('*') || /^\d+[\.\)]/.test(line);
                            return (
                              <p key={idx} className={isBullet ? "flex items-start gap-2 pl-2" : "mb-2"}>
                                {isBullet ? (
                                  <>
                                    <span className="text-primary mt-1 select-none font-bold">•</span>
                                    <span>{line.replace(/^[•\-*]|\d+[\.\)]/, '').trim()}</span>
                                  </>
                                ) : (
                                  line
                                )}
                              </p>
                            );
                          });
                        })()}
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-border/40 pt-2 mt-3 text-[11px] text-muted-foreground">
                      <span>UniStudy Learning Deck</span>
                      <span className="font-medium">Slide {slideIndex + 1}</span>
                    </div>
                  </div>
                );
              })()}

              {isDrawMode && (
                <>
                  <canvas 
                    ref={canvasRef}
                    width={800} // Logical width, scales via CSS
                    height={450} // 16:9 ratio logical height
                    className="absolute inset-0 w-full h-full z-20 cursor-crosshair touch-none"
                    onMouseDown={startDrawing}
                    onMouseMove={draw}
                    onMouseUp={stopDrawing}
                    onMouseLeave={stopDrawing}
                  />
                  <Button 
                    variant="destructive" 
                    size="sm" 
                    onClick={clearCanvas}
                    className="absolute bottom-4 right-4 z-30 shadow-lg rounded-full"
                  >
                    <Eraser className="w-4 h-4 mr-2" /> Clear Drawings
                  </Button>
                </>
              )}

              {/* Floating Nav Buttons in Focus Mode */}
              {isFocusMode && slideIndex === totalSlides - 1 && nextLecture && (
                <Button
                  variant="default"
                  size="sm"
                  className="absolute bottom-6 right-6 bg-primary text-primary-foreground hover:bg-primary/90 shadow-xl z-50 gap-2 font-medium"
                  onClick={(e) => {
                    e.stopPropagation();
                    switchToLecture(nextLecture.id);
                    toast.success(`Switched to Week ${nextLecture.week}: ${nextLecture.title}`);
                  }}
                >
                  <span>Next Deck: Week {nextLecture.week}</span>
                  <ArrowRight size={16} />
                </Button>
              )}

              {/* Scoped Slide Zoom Toolbar */}
              <div 
                className="absolute z-40 top-2 right-2 sm:top-3 sm:right-3 flex items-center gap-0.5 sm:gap-1 px-1 sm:px-1.5 py-0.5 sm:py-1 rounded-full bg-transparent hover:bg-background/90 focus-within:bg-background/95 text-foreground/70 hover:text-foreground focus-within:text-foreground border border-transparent hover:border-border/70 focus-within:border-border/80 shadow-none hover:shadow-md focus-within:shadow-md backdrop-blur-0 hover:backdrop-blur-md focus-within:backdrop-blur-md opacity-35 hover:opacity-100 focus-within:opacity-100 transition-all duration-200 select-none max-w-[calc(100%-0.75rem)]"
                onClick={(e) => e.stopPropagation()}
                title="Slide controls (hover to show)"
              >
                <button
                  type="button"
                  onClick={handleZoomOut}
                  disabled={zoomLevel <= 1.0}
                  className="p-1 rounded-full hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-30 disabled:pointer-events-none transition-colors"
                  title="Zoom Out (Ctrl -)"
                  aria-label="Zoom Out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleToggleZoom}
                  className="px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-foreground hover:text-primary transition-colors cursor-pointer"
                  title="Click to toggle 100% / 200%"
                >
                  {Math.round(zoomLevel * 100)}%
                </button>
                <button
                  type="button"
                  onClick={handleZoomIn}
                  disabled={zoomLevel >= 3.5}
                  className="p-1 rounded-full hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-30 disabled:pointer-events-none transition-colors"
                  title="Zoom In (Ctrl +)"
                  aria-label="Zoom In"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                {zoomLevel > 1.0 && (
                  <button
                    type="button"
                    onClick={handleResetZoom}
                    className="p-1 ml-0.5 rounded-full hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    title="Reset zoom"
                    aria-label="Reset zoom"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
                <div className="w-px h-4 bg-border/70 mx-0.5 hidden sm:block" />
                <button type="button" onClick={toggleLandscapePreview} className={`p-1 rounded-full transition-colors cursor-pointer ${manualLandscape ? 'bg-primary/10 text-primary' : 'hover:bg-muted text-muted-foreground hover:text-foreground'}`} title="Landscape reading preview" aria-label="Landscape reading preview" aria-pressed={manualLandscape}>
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Nav strip */}
          <div className="flex-shrink-0 border-t border-border bg-card px-3 sm:px-6 py-2.5 sm:py-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
              <div className="flex items-center gap-1 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] sm:overflow-visible sm:w-[330px] min-w-0">
                <Button 
                  onClick={toggleSpeech} 
                  variant={isSpeaking ? "secondary" : "ghost"} 
                  size="icon-sm" 
                  className={isSpeaking ? "text-primary bg-primary/10 animate-pulse" : "text-muted-foreground hover:bg-muted"}
                  disabled={settings.low_bandwidth}
                  title="Read Explanation (Text-to-Speech)"
                >
                  {isSpeaking ? <Square size={16} className="fill-current" /> : <Volume2 size={16} />}
                </Button>
                <Button 
                  onClick={() => setShowLiveLecture(!showLiveLecture)} 
                  variant={showLiveLecture ? "secondary" : "ghost"} 
                  size="sm" 
                  className={showLiveLecture ? "h-8 px-2.5 gap-1.5 text-xs font-semibold text-[#00004E] dark:text-[#D89A06] bg-[#D89A06]/15 border border-[#D89A06]/50" : "h-8 px-2.5 gap-1.5 text-xs font-semibold text-muted-foreground hover:bg-muted border border-transparent"}
                  title="UniLecture Live — listen to your lecture narrated aloud"
                >
                  <Radio size={15} />
                  <span className="hidden sm:inline">Listen Live</span>
                </Button>
                <Button 
                  onClick={() => setIsNotesOpen(!isNotesOpen)} 
                  variant={isNotesOpen ? "secondary" : "ghost"} 
                  size="icon-sm" 
                  className={isNotesOpen ? "text-primary bg-primary/10" : "text-muted-foreground hover:bg-muted"}
                  title="Slide Notes"
                >
                  <StickyNote size={16} />
                </Button>
                <Button 
                  onClick={toggleFullscreen} 
                  variant="ghost" 
                  size="icon-sm" 
                  className="text-muted-foreground hover:bg-muted"
                  title="Fullscreen"
                >
                  <Monitor size={16} />
                </Button>
                <Button 
                  onClick={() => setShowExplanation(!showExplanation)} 
                  variant={!showExplanation ? "secondary" : "ghost"} 
                  size="icon-sm" 
                  className={!showExplanation ? "text-primary bg-primary/10" : "text-muted-foreground hover:bg-muted"}
                  title="Toggle Explanation Panel"
                >
                  {showExplanation ? <EyeOff size={16} /> : <Eye size={16} />}
                </Button>
                {!settings.simplified_mode && (
                  <>
                    <Button 
                      onClick={() => setIsDrawMode(!isDrawMode)} 
                      variant={isDrawMode ? "secondary" : "ghost"} 
                      size="icon-sm" 
                      className={isDrawMode ? "text-primary bg-primary/10" : "text-muted-foreground hover:bg-muted"}
                      title="Draw on Slide"
                    >
                      <PenTool size={16} />
                    </Button>
                    <Button
                      onClick={() => setIsTimerOpen(!isTimerOpen)}
                      variant={isTimerOpen ? "secondary" : "ghost"}
                      size="icon-sm"
                      className={isTimerOpen ? "text-primary bg-primary/10" : "text-muted-foreground hover:bg-muted"}
                      title="Focus Timer"
                    >
                      <Hourglass size={16} />
                    </Button>
                    <Button
                      onClick={() => setIsFocusMode(!isFocusMode)}
                      variant={isFocusMode ? "secondary" : "ghost"}
                      size="icon-sm"
                      className={isFocusMode ? "text-primary bg-primary/10" : "text-muted-foreground hover:bg-muted"}
                      title={isFocusMode ? "Exit Fullscreen (Esc)" : "Fullscreen Study Canvas (F)"}
                    >
                      {isFocusMode ? <Minimize size={16} /> : <Maximize size={16} />}
                    </Button>
                  </>
                )}
              </div>
              <div className="flex items-center justify-between sm:justify-center gap-2 sm:gap-3 min-w-0">
                <Button 
                  variant="ghost" 
                  size="icon" 
                  onClick={() => setSlideIndex(Math.max(0, slideIndex - 1))} 
                  disabled={slideIndex === 0}
                  title="Previous slide"
                >
                  <ChevronLeft size={20} />
                </Button>
                <span className="text-sm font-semibold text-foreground select-none whitespace-nowrap">Slide {slideIndex + 1} of {totalSlides}</span>
                <Button 
                  variant="ghost" 
                  size="icon" 
                  onClick={() => setSlideIndex(Math.min(totalSlides - 1, slideIndex + 1))} 
                  disabled={slideIndex === totalSlides - 1}
                  title="Next slide"
                >
                  <ChevronRight size={20} />
                </Button>
              </div>
              
              {/* Quick jump to Next or Previous deck when at slide boundaries */}
              <div className="flex justify-end items-center sm:w-[220px] min-w-0">
                {slideIndex === totalSlides - 1 && nextLecture ? (
                  <Button
                    size="sm"
                    variant="default"
                    onClick={() => switchToLecture(nextLecture.id)}
                    className="h-8 text-xs font-semibold gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm max-w-full"
                    title={`Continue to Week ${nextLecture.week}: ${nextLecture.title}`}
                  >
                    <span className="truncate max-w-[140px]">Next: W{nextLecture.week}</span>
                    <ArrowRight size={14} className="shrink-0" />
                  </Button>
                ) : slideIndex === 0 && prevLecture ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => switchToLecture(prevLecture.id)}
                    className="h-8 text-xs font-medium gap-1 text-muted-foreground hover:text-foreground border-border/80 max-w-full"
                    title={`Go back to Week ${prevLecture.week}: ${prevLecture.title}`}
                  >
                    <ChevronLeft size={14} className="shrink-0" />
                    <span className="truncate max-w-[140px]">Prev: W{prevLecture.week}</span>
                  </Button>
                ) : null}
              </div>
            </div>
          </div>

          {/* Thumbnail strip */}
          <div 
            ref={thumbnailStripRef}
            onWheel={handleThumbnailWheel}
            className="flex-shrink-0 flex gap-2 overflow-x-auto px-4 py-2.5 border-t border-border bg-muted/20"
          >
            {slides.map((slide, i) => {
              const isActive = i === slideIndex;
              const thumbKey = slideKey(slide, i);
              const rawThumbSource = slide?.image_url && !isPlaceholderSlideUrl(slide.image_url)
                ? String(slide.image_url).trim()
                : '';
              const optimizedThumb = getSlideThumbnailUrl(rawThumbSource);
              const tStage = thumbStage[thumbKey];
              const thumbSrc = tStage === 'raw' ? rawThumbSource : (optimizedThumb || rawThumbSource);
              const showThumbImg = Boolean(thumbSrc && tStage !== 'failed');
              const handleThumbError = () =>
                advanceStage(setThumbStage, thumbKey, Boolean(rawThumbSource && rawThumbSource !== optimizedThumb));

              return (
                <button
                  key={thumbKey}
                  onClick={() => setSlideIndex(i)}
                  className={`flex-shrink-0 w-20 h-12 rounded-lg border-2 transition-all overflow-hidden relative group focus:outline-none ${
                    isActive
                      ? 'border-primary shadow-sm scale-105 z-10 ring-2 ring-primary/20'
                      : 'border-border bg-card hover:border-primary/50 opacity-80 hover:opacity-100'
                  }`}
                  title={`Slide ${i + 1}`}
                >
                  {showThumbImg ? (
                    <img
                      key={thumbSrc}
                      src={thumbSrc}
                      alt=""
                      className="w-full h-full object-cover pointer-events-none"
                      loading="lazy"
                      onError={handleThumbError}
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-b from-card to-muted/30 p-1 text-center">
                      <div className="w-5 h-0.5 rounded-full bg-primary/25 mb-1" />
                      <span className={`text-xs font-bold leading-none ${isActive ? 'text-primary' : 'text-muted-foreground'}`}>
                        {i + 1}
                      </span>
                    </div>
                  )}
                  {/* Subtle number badge overlay */}
                  <span className={`absolute bottom-0.5 right-1 text-[10px] font-bold px-1 rounded backdrop-blur-xs select-none ${
                    isActive
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-black/60 text-white'
                  }`}>
                    {i + 1}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {showLiveLecture && (
          <UniLectureLivePlayer
            lectureId={lectureId}
            courseId={courseId}
            slides={slides}
            slideIndex={slideIndex}
            onSlideChange={setSlideIndex}
            courseLectures={courseLectures}
            onLectureSwitch={switchToLecture}
            courseName={courseContext}
            onClose={() => setShowLiveLecture(false)}
            onSpotlightRegion={handleSpotlightRegion}
            onDrawStroke={handleDrawStroke}
            onClearWhiteboard={handleClearWhiteboard}
            whiteboardCount={(whiteboardStrokes[slideIndex] || []).length}
          />
        )}

        {/* Right: Explanation panel (desktop side panel; mobile uses bottom drawer) */}
        {showExplanation && !showLiveLecture && (
        <div className="hidden md:flex w-[340px] lg:w-[400px] flex-shrink-0 flex-col overflow-hidden bg-card border-l border-border transition-all">
          {/* Action Header */}
          <div className="flex-shrink-0 flex items-center gap-1 px-4 py-3 border-b border-border justify-between">
            <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap">
              <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-foreground hover:bg-muted" onClick={() => setIsYoutubeOpen(true)} title="Related Video Lectures">
                <PlaySquare size={16} />
              </Button>
              <Button 
                variant="ghost" 
                size="icon-sm" 
                className="text-muted-foreground hover:text-foreground hover:bg-muted" 
                onClick={() => {
                  if (explanationTab === 'deck') {
                    handleGenerateDeckExplanation(true);
                  } else {
                    handleGenerateExplanation(slideIndex, true);
                  }
                }} 
                title={explanationTab === 'deck' ? "Regenerate Full Deck Explanation" : "Regenerate Explanation"} 
                disabled={explanationTab === 'deck' ? loadingGeneralAI : loadingAI}
              >
                <RefreshCw size={16} className={(explanationTab === 'deck' ? loadingGeneralAI : loadingAI) ? "animate-spin" : ""} />
              </Button>
              <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-foreground hover:bg-muted" onClick={() => setIsChatOpen(true)} title="Ask Tutor about this slide">
                <MessageCircle size={16} />
              </Button>
              <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-foreground hover:bg-muted" onClick={() => setIsCalculatorOpen(true)} title="Open Math Calculator">
                <Calculator size={16} />
              </Button>
              <Button 
                variant="ghost" 
                size="icon-sm" 
                className={explanationTab === 'deck' ? "text-primary bg-primary/10 border border-primary/20" : "text-muted-foreground hover:text-foreground hover:bg-muted"}
                onClick={() => {
                  if (explanationTab === 'deck') {
                    setExplanationTab('slide');
                  } else {
                    handleGenerateDeckExplanation();
                  }
                }} 
                disabled={loadingGeneralAI}
                title={explanationTab === 'deck' ? "Switch to Current Slide Explanation" : `General Slide Explanation (Full Deck, Slides 1-${slides.length || 'All'})`}
              >
                {loadingGeneralAI ? <Loader2 size={16} className="animate-spin text-primary" /> : <BookOpen size={16} />}
              </Button>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger className="flex items-center gap-1 text-[11px] font-bold px-2.5 py-1.5 rounded-lg bg-muted/50 border border-border text-foreground hover:bg-muted transition-colors focus:outline-none">
                <SlidersHorizontal size={13} className="text-muted-foreground" />
                <span>{level}</span>
                <span className="text-muted-foreground">/</span>
                <span>{explainMode === 'standard' ? 'Std' : explainMode === 'story' ? 'Story' : 'Concept'}</span>
                <ChevronDown size={12} className="text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-36">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-[10px] tracking-widest uppercase text-muted-foreground">Depth</DropdownMenuLabel>
                  {['ELI5', 'Med', 'Expert'].map((l) => (
                    <DropdownMenuItem key={l} onClick={() => setLevel(l)} className={level === l ? 'bg-primary/10 text-primary font-semibold' : ''}>
                      {l}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-[10px] tracking-widest uppercase text-muted-foreground">Style</DropdownMenuLabel>
                  <DropdownMenuItem onClick={() => { setExplainMode('standard'); handleGenerateExplanation(slideIndex, true); }} className={explainMode === 'standard' ? 'bg-primary/10 text-primary font-semibold' : ''}>
                    Standard
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => { setExplainMode('story'); handleGenerateExplanation(slideIndex, true); }} className={explainMode === 'story' ? 'bg-primary/10 text-primary font-semibold' : ''}>
                    Story
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => { setExplainMode('conceptual'); handleGenerateExplanation(slideIndex, true); }} className={explainMode === 'conceptual' ? 'bg-primary/10 text-primary font-semibold' : ''}>
                    Conceptual
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* Explanation text */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            <div>
              {/* Tabs Switcher: Current Slide vs Full Deck Overview */}
              <div className="flex items-center justify-between gap-2 mb-4 pb-2 border-b border-border/60">
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-muted/60 border border-border">
                  <button
                    type="button"
                    onClick={() => setExplanationTab('slide')}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all flex items-center gap-1.5 cursor-pointer",
                      explanationTab === 'slide'
                        ? "bg-background text-foreground shadow-2xs border border-border"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                    Slide {slideIndex + 1}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (explanationTab !== 'deck') {
                        handleGenerateDeckExplanation();
                      }
                    }}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all flex items-center gap-1.5 cursor-pointer",
                      explanationTab === 'deck'
                        ? "bg-primary text-primary-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <BookOpen size={12} />
                    Full Deck ({slides.length})
                  </button>
                </div>

                {explanationTab === 'deck' ? (
                  generalExplanation ? (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 flex items-center gap-1">
                      <DownloadCloud size={10} /> Full Deck Cached
                    </span>
                  ) : null
                ) : (
                  currentSlide && localStorage.getItem(`offline_exp_${currentSlide.id || `${lectureId}-${slideIndex}`}`) ? (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 flex items-center gap-1">
                      <DownloadCloud size={10} /> Saved offline
                    </span>
                  ) : null
                )}
              </div>

              {explanationTab === 'deck' ? (
                loadingGeneralAI ? (
                  <div className="flex flex-col items-center justify-center py-16 text-muted-foreground space-y-4">
                    <Loader2 size={32} className="animate-spin text-primary" />
                    <div className="text-center space-y-1">
                      <p className="text-sm font-semibold text-foreground">Reading all {slides.length} slides...</p>
                      <p className="text-xs text-muted-foreground">Synthesizing comprehensive explanation from Slide 1 to {slides.length}.</p>
                    </div>
                  </div>
                ) : generalExplanation ? (
                  <div className="space-y-6">
                    <div className="flex items-center justify-between pb-2 border-b border-border/40">
                      <div>
                        <h3 className="text-xs font-bold text-foreground flex items-center gap-1.5">
                          <span>General Slide Explanation</span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20">
                            Slides 1-{slides.length}
                          </span>
                        </h3>
                        <p className="text-[11px] text-muted-foreground">Complete connected lecture breakdown</p>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleGenerateDeckExplanation(true)}
                        className="h-7 text-xs gap-1 text-muted-foreground hover:text-foreground"
                        title="Regenerate Full Deck Explanation"
                      >
                        <RefreshCw size={12} />
                        Regen
                      </Button>
                    </div>

                    <div className="text-sm leading-relaxed text-foreground space-y-4 [&>p]:mb-4 [&>ul]:list-disc [&>ul]:pl-5 [&>ul]:mb-4 [&>ul>li]:mb-2 [&>strong]:text-primary [&>strong]:font-bold prose prose-slate dark:prose-invert max-w-none prose-headings:text-primary prose-headings:font-bold prose-strong:text-foreground prose-li:my-1 prose-p:leading-relaxed">
                      <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                        {generalExplanation}
                      </ReactMarkdown>
                    </div>

                    {/* AI Tutor Interactive Bridge Card for Deck */}
                    <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-3 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-lg bg-muted text-foreground flex items-center justify-center font-bold shrink-0">
                            <Bot className="w-4 h-4" />
                          </div>
                          <div>
                            <h4 className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                              <span>Ask Tutor about Full Lecture</span>
                            </h4>
                            <p className="text-[11px] text-muted-foreground">Ask follow-up questions grounded in the whole slide deck</p>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setIsChatOpen(true)}
                          className="h-7 text-xs gap-1 border-border/80 text-foreground shrink-0"
                        >
                          <MessageCircle size={13} />
                          Ask Tutor
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-center space-y-4 border border-dashed border-border rounded-xl bg-muted/10 px-4">
                    <BookOpen className="w-10 h-10 text-primary opacity-60" />
                    <div>
                      <p className="text-sm font-semibold text-foreground mb-1">General Slide Explanation</p>
                      <p className="text-xs text-muted-foreground max-w-xs">
                        Have the AI read all {slides.length} slides from Slide 1 to the end and generate a complete, structured master explanation of everything in this lecture.
                      </p>
                    </div>
                    <Button onClick={() => handleGenerateDeckExplanation(true)} disabled={loadingGeneralAI} className="gap-2">
                      <BookOpen size={16} /> Generate Complete Deck Explanation
                    </Button>
                  </div>
                )
              ) : (
                /* Slide-specific explanation */
                loadingAI ? (
                  <div className="flex flex-col items-center justify-center py-12 text-muted-foreground space-y-4">
                    <Loader2 size={32} className="animate-spin text-primary/50" />
                    <p className="text-sm font-medium animate-pulse">Generating tailored explanation for Slide {slideIndex + 1}...</p>
                  </div>
                ) : explanation ? (
                  <div className="space-y-6">
                    <div className="text-sm leading-relaxed text-foreground space-y-4 [&>p]:mb-4 [&>ul]:list-disc [&>ul]:pl-5 [&>ul]:mb-4 [&>ul>li]:mb-2 [&>strong]:text-primary [&>strong]:font-bold prose prose-slate dark:prose-invert max-w-none prose-headings:text-primary prose-headings:font-bold prose-strong:text-foreground prose-li:my-1 prose-p:leading-relaxed">
                      <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
                        {explanation}
                      </ReactMarkdown>
                    </div>

                    {/* AI Tutor Interactive Bridge Card */}
                    <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-3 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-lg bg-muted text-foreground flex items-center justify-center font-bold shrink-0">
                            <Bot className="w-4 h-4" />
                          </div>
                          <div>
                            <h4 className="text-xs font-semibold text-foreground flex items-center gap-1.5 flex-wrap">
                              <span>Continue with Tutor</span>
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border">
                                Slide {slideIndex + 1}
                              </span>
                            </h4>
                            <p className="text-[11px] text-muted-foreground">
                              Ask follow-up questions anchored to this slide
                            </p>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setIsChatOpen(true)}
                          className="h-7 text-xs gap-1 border-border/80 text-foreground shrink-0"
                        >
                          <MessageCircle size={13} />
                          Ask Tutor
                        </Button>
                      </div>

                      {/* Quick follow-up prompt chips */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                        {[
                          { label: 'Clarify step-by-step', query: 'Can you break down the steps in this explanation in more detail?' },
                          { label: 'Give an intuitive analogy', query: 'Can you give me a memorable, intuitive analogy for what was explained on this slide?' },
                          { label: 'Test me on this slide', query: 'Quiz me with an exam-style question strictly based on this slide and its explanation.' },
                          { label: 'Explain underlying logic', query: 'Why does the concept explained on this slide work? What is the core underlying logic?' },
                        ].map((chip, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              setIsChatOpen(true)
                              handleSendChatMessage(undefined, chip.query)
                            }}
                            className="px-2.5 py-2 rounded-lg border border-border/80 hover:border-emerald-500/60 bg-background/80 hover:bg-emerald-500/5 text-left transition-all text-[11px] text-muted-foreground hover:text-foreground flex items-center justify-between group cursor-pointer"
                          >
                            <span className="truncate">{chip.label}</span>
                            <ArrowRight size={11} className="opacity-0 group-hover:opacity-100 text-emerald-600 shrink-0 ml-1 transition-opacity" />
                          </button>
                        ))}
                      </div>

                      {/* Inline quick question ask */}
                      <div className="flex gap-1.5 items-center pt-1 border-t border-border/60">
                        <input
                          type="text"
                          placeholder={`Ask ${settings?.ai_tutor_name || 'AI Tutor'} about this explanation...`}
                          value={inlineExplainQuestion}
                          onChange={(e) => setInlineExplainQuestion(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && inlineExplainQuestion.trim()) {
                              e.preventDefault()
                              const q = inlineExplainQuestion.trim()
                              setInlineExplainQuestion('')
                              setIsChatOpen(true)
                              handleSendChatMessage(undefined, q)
                            }
                          }}
                          className="flex-1 bg-background border border-border rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 shadow-2xs"
                        />
                        <Button
                          size="sm"
                          disabled={!inlineExplainQuestion.trim()}
                          onClick={() => {
                            const q = inlineExplainQuestion.trim()
                            setInlineExplainQuestion('')
                            setIsChatOpen(true)
                            handleSendChatMessage(undefined, q)
                          }}
                          className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs gap-1 shrink-0"
                        >
                          <Send size={12} />
                          Ask
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (!currentSlide?.raw_text && !currentSlide?.image_url && !currentSlide?.explanation) ? (
                  <div className="text-sm text-muted-foreground italic bg-muted/20 p-4 rounded-lg border border-border text-center">
                    This slide doesn't contain enough text or visual information to generate an explanation yet.
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-center space-y-4 border border-dashed border-border rounded-xl bg-muted/10 px-4">
                    <Zap className="w-10 h-10 text-primary opacity-50" />
                    <div>
                      <p className="text-sm font-medium text-foreground mb-1">Manual Explanations Enabled</p>
                      <p className="text-xs text-muted-foreground">Generate an AI explanation only when you need it to save your quota.</p>
                    </div>
                    <Button onClick={() => handleGenerateExplanation(slideIndex)} disabled={loadingAI} className="gap-2">
                      <Zap size={16} /> Generate Explanation for Slide {slideIndex + 1}
                    </Button>
                  </div>
                )
              )}
            </div>
          </div>

          {/* Confidence meter */}
          <div className="flex-shrink-0 p-5 border-t border-border bg-muted/10">
            <p className="text-xs font-bold tracking-widest uppercase text-muted-foreground mb-4 text-center">How confident are you?</p>
            <div className="flex gap-2 justify-center">
              {[Frown, Meh, Smile, Zap, Flame].map((Icon, i) => (
                <button
                  key={i}
                  onClick={() => {
                    setConfidence(i);
                    const targetSlide = slides[slideIndex];
                    if (targetSlide?.id) {
                      void submitConfidenceRating(targetSlide.id, i + 1);
                      toast.success('Confidence logged!', { duration: 1500 });
                    }
                  }}
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-all
                    ${confidence === i ? 'bg-primary/10 ring-2 ring-primary scale-110 shadow-lg shadow-primary/20 text-primary' : 'bg-card border border-border hover:bg-muted hover:scale-105 text-muted-foreground hover:text-foreground'}`}>
                  <Icon size={24} />
                </button>
              ))}
            </div>
          </div>
        </div>
        )}
      </div>

      {/* YouTube Slide-over Panel */}
      {isYoutubeOpen && (
        <div className="absolute right-0 top-14 bottom-0 w-full sm:w-[400px] max-w-full bg-card border-l border-border shadow-2xl flex flex-col z-50 animate-in slide-in-from-right">
          <div className="flex items-center justify-between p-4 border-b border-border">
            <h3 className="font-bold flex items-center gap-2"><PlaySquare className="text-red-500" /> Find Resources</h3>
            <Button variant="ghost" size="icon-sm" onClick={() => setIsYoutubeOpen(false)}>
              <X size={16} />
            </Button>
          </div>
          
          <div className="p-4 border-b border-border bg-muted/10">
            <form onSubmit={handleSearchYoutube} className="flex gap-2">
              <input 
                className="flex-1 text-sm bg-background border border-border rounded-md px-3 py-2"
                placeholder="Search YouTube..."
                value={youtubeQuery}
                onChange={(e) => setYoutubeQuery(e.target.value)}
              />
              <Button type="submit" size="sm" disabled={isSearchingYoutube}>
                {isSearchingYoutube ? <Loader2 className="animate-spin w-4 h-4" /> : 'Search'}
              </Button>
            </form>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {youtubeResults.length === 0 && !isSearchingYoutube ? (
              <div className="text-center py-12 text-muted-foreground">
                <PlaySquare className="w-12 h-12 mx-auto mb-2 opacity-20" />
                <p className="text-sm">Search to find helpful videos for this lecture.</p>
              </div>
            ) : (
              youtubeResults.map(video => (
                <div key={video.videoId} className="bg-background border border-border rounded-lg overflow-hidden flex flex-col group">
                  <div className="relative aspect-video">
                    <img src={video.thumbnail} alt={video.title} className="w-full h-full object-cover" />
                  </div>
                  <div className="p-3 flex-1 flex flex-col">
                    <h4 className="font-semibold text-sm line-clamp-2 mb-1">{video.title}</h4>
                    <p className="text-xs text-muted-foreground mb-3">{video.channel}</p>
                    <Button size="sm" variant="secondary" className="w-full mt-auto gap-2" onClick={() => handlePinVideo(video)}>
                      <Pin size={14} /> Pin to Course
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
      {/* Mobile explanation drawer (<md) - avoids squeezing slide canvas */}
      {showExplanation && (
        <div className="md:hidden border-t border-border bg-card max-h-[42dvh] flex flex-col">
          <div className="flex items-center justify-between px-3 py-2 border-b border-border/70">
            <div className="flex items-center gap-2 min-w-0">
              <BookOpen size={14} className="text-[#D89A06] shrink-0" />
              <span className="text-xs font-semibold text-foreground truncate">{explanationTab === 'deck' ? 'Deck explanation' : 'Slide explanation'}</span>
            </div>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setExplanationTab(explanationTab === 'deck' ? 'slide' : 'deck')} className="px-2 py-1 text-[11px] rounded-md border border-border text-muted-foreground hover:text-foreground cursor-pointer">{explanationTab === 'deck' ? 'This slide' : 'Full deck'}</button>
              <button type="button" onClick={() => setShowExplanation(false)} className="p-1.5 rounded-md text-muted-foreground hover:text-foreground cursor-pointer" aria-label="Close explanation"><X size={14} /></button>
            </div>
          </div>
          <div className="overflow-y-auto p-3 space-y-3 text-sm">
            {explanationTab === 'deck' ? (
              loadingGeneralAI ? <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 size={16} className="animate-spin text-[#D89A06]" /><span>Generating deck explanation...</span></div>
              : generalExplanation ? <div className="prose prose-sm dark:prose-invert max-w-none prose-p:leading-relaxed"><ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>{generalExplanation}</ReactMarkdown></div>
              : <div className="py-6 text-center text-muted-foreground"><p className="text-sm">No deck explanation yet.</p><Button size="sm" className="mt-3 bg-[#00004E] text-white hover:bg-[#00004E]/90" onClick={() => handleGenerateDeckExplanation()} disabled={loadingGeneralAI}>Explain full deck</Button></div>
            ) : (
              loadingAI ? <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 size={16} className="animate-spin text-[#D89A06]" /><span>Generating explanation...</span></div>
              : explanation ? <div className="prose prose-sm dark:prose-invert max-w-none prose-p:leading-relaxed"><ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>{explanation}</ReactMarkdown></div>
              : <div className="py-6 text-center text-muted-foreground"><p className="text-sm">No explanation for this slide yet.</p><Button size="sm" className="mt-3 bg-[#00004E] text-white hover:bg-[#00004E]/90" onClick={() => handleGenerateExplanation(slideIndex)} disabled={loadingAI}>Explain this slide</Button></div>
            )}
          </div>
        </div>
      )}
      {!showExplanation && (
        <div className="md:hidden border-t border-border bg-card px-3 py-2 flex items-center gap-2 overflow-x-auto">
          <button type="button" onClick={() => { setShowExplanation(true); setExplanationTab('slide'); handleGenerateExplanation(slideIndex); }} className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#00004E] text-white text-xs font-semibold cursor-pointer"><BookOpen size={14} className="text-[#D89A06]" /> Explain slide</button>
          <button type="button" onClick={() => { setShowExplanation(true); setExplanationTab('deck'); handleGenerateDeckExplanation(); }} className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border text-xs font-medium text-foreground cursor-pointer"><Layers size={14} /> Explain deck</button>
          <button type="button" onClick={() => setIsChatOpen(true)} className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border text-xs font-medium text-foreground cursor-pointer"><MessageCircle size={14} /> Chat</button>
        </div>
      )}

      {/* Slide Notes Panel */}
      {isNotesOpen && (
        <div className="absolute right-0 top-14 bottom-0 w-full sm:w-[400px] max-w-full bg-card border-l border-border shadow-2xl flex flex-col z-[60] animate-in slide-in-from-right">
          <div className="flex items-center justify-between p-4 border-b border-border">
            <h3 className="font-bold flex items-center gap-2"><StickyNote className="text-primary" /> Slide Notes</h3>
            <Button variant="ghost" size="icon-sm" onClick={() => setIsNotesOpen(false)}>
              <X size={16} />
            </Button>
          </div>
          
          <div className="flex-1 p-4 flex flex-col gap-4 bg-muted/5">
            <p className="text-sm text-muted-foreground">These notes are attached to <strong>Slide {slideIndex + 1}</strong> and sync securely to your account.</p>
            <textarea 
              className="flex-1 w-full bg-background border border-border rounded-lg p-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary resize-none shadow-sm"
              placeholder="Type your personal notes here..."
              value={slideNotes}
              onChange={(e) => setSlideNotes(e.target.value)}
            />
          </div>
          <div className="p-4 border-t border-border bg-card flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setIsNotesOpen(false)}>Close</Button>
            <Button onClick={handleSaveNotes} disabled={savingNotes}>
              {savingNotes ? <Loader2 className="animate-spin w-4 h-4 mr-2" /> : null}
              Save Notes
            </Button>
          </div>
        </div>
      )}


      {/* AI Chat Panel */}
      {isChatOpen && (
        <div className={`absolute right-0 top-14 bottom-0 ${isChatExpanded ? 'w-full md:w-[720px] max-w-[100vw]' : 'w-full sm:w-[450px] max-w-[100vw]'} bg-card border-l border-border shadow-2xl flex flex-col z-[60] transition-all duration-300 ease-in-out animate-in slide-in-from-right`}>
          <div className="flex items-center justify-between p-3.5 border-b border-border bg-emerald-500/10 backdrop-blur-xs">
            <div className="flex items-center gap-2">
              <UniStudyLogo variant="icon" height={28} className="shrink-0" alt="UniStudy AI Tutor" />
              <div>
                <h3 className="font-bold text-sm flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                  {settings?.ai_tutor_name || 'AI Tutor'}
                </h3>
                <p className="text-[10px] text-muted-foreground flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                  Active on Slide {slideIndex + 1}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setIsChatExpanded(!isChatExpanded)}
                title={isChatExpanded ? "Collapse to standard width" : "Expand for reading"}
                className="text-muted-foreground hover:text-foreground"
              >
                <Maximize size={15} className={`transition-transform duration-200 ${isChatExpanded ? 'rotate-180 text-emerald-600' : ''}`} />
              </Button>

              {chatMessages.length > 0 && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => {
                    const slideId = currentSlide?.id || `${lectureId}-${slideIndex}`;
                    localStorage.removeItem(`slideChat_${slideId}`);
                    setChatMessages([]);
                    void fetch('/api/lectures/slide-chat', {
                      method: 'DELETE',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ slideId }),
                    }).catch(() => {});
                    toast.success('Chat history cleared');
                  }}
                  title="Start New Chat"
                  className="text-muted-foreground hover:text-destructive transition-colors"
                >
                  <Eraser size={15} />
                </Button>
              )}

              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setIsChatOpen(false)}
                title="Close AI Tutor"
                className="text-muted-foreground hover:text-foreground"
              >
                <X size={16} />
              </Button>
            </div>
          </div>

          {/* Active Slide Context Strip */}
          <div className="px-4 py-2 bg-muted/40 border-b border-border/60 flex items-center justify-between text-xs shrink-0">
            <span className="text-muted-foreground font-medium truncate">
              Attached: <strong className="text-foreground font-mono">Slide {slideIndex + 1}</strong>
              {explanation ? ' · Slide Notes' : ''}
            </span>
          </div>
          
          <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-muted/5">
            {chatMessages.length === 0 ? (
              <div className="py-6 px-2 text-center">
                <div className="flex justify-center mb-3">
                  <UniStudyLogo variant="icon" height={44} className="shrink-0" alt="UniStudy AI Tutor" />
                </div>
                <h4 className="text-sm font-semibold text-foreground mb-1">
                  Ask {settings?.ai_tutor_name || 'your AI Tutor'} anything
                </h4>
                <p className="text-xs text-muted-foreground max-w-xs mx-auto mb-5 leading-relaxed">
                  Get high-yield, presentation-ready explanations with analogies, formula breakdowns, and key takeaways for Slide {slideIndex + 1}.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left max-w-sm mx-auto">
                  {[
                    { title: "Explain Core Idea", query: "Can you explain the main idea of this slide in simple, intuitive terms?" },
                    { title: "Real-World Analogy", query: "What is an intuitive real-world analogy to help me remember this concept?" },
                    { title: "Practice Question", query: "Give me an exam-style practice question based on this slide with an explanation." },
                    { title: "Key Terms Breakdown", query: "List and define the key technical terms and formulas introduced on this slide." }
                  ].map((card, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleSendChatMessage(undefined, card.query)}
                      className="p-2.5 rounded-xl border border-border/70 hover:border-emerald-500/50 bg-card hover:bg-emerald-500/5 transition-all text-left group shadow-2xs cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-foreground group-hover:text-emerald-600 transition-colors flex items-center justify-between">
                        {card.title}
                        <ArrowRight size={11} className="opacity-0 group-hover:opacity-100 transition-opacity" />
                      </div>
                      <div className="text-[11px] text-muted-foreground line-clamp-2 mt-0.5 leading-snug">
                        {card.query}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <TutorFeedbackView
                messages={chatMessages}
                isLoading={isChatLoading}
                tutorName={settings?.ai_tutor_name || 'AI Tutor'}
                onSendSuggestion={(suggestionText) => handleSendChatMessage(undefined, suggestionText)}
                onSaveToNotes={handleSaveTutorToNotes}
              />
            )}

            {isChatLoading && (
              <div className="flex justify-start pr-4 animate-in fade-in">
                <div className="rounded-2xl rounded-tl-xs bg-card border border-emerald-500/30 px-4 py-3 flex items-center gap-3 shadow-xs">
                  <div className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-600 flex items-center justify-center">
                    <Loader2 size={12} className="animate-spin" />
                  </div>
                  <div className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                    <span>Structuring explanation</span>
                    <span className="flex gap-0.5">
                      <span className="w-1 h-1 bg-emerald-500 rounded-full animate-bounce [animation-delay:-0.3s]"></span>
                      <span className="w-1 h-1 bg-emerald-500 rounded-full animate-bounce [animation-delay:-0.15s]"></span>
                      <span className="w-1 h-1 bg-emerald-500 rounded-full animate-bounce"></span>
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
          
          <div className="p-3 border-t border-border bg-card">
            <form onSubmit={handleSendChatMessage} className="flex gap-2 items-center">
              <input 
                className="flex-1 bg-background border border-border rounded-xl px-4 py-2.5 text-xs sm:text-sm focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 shadow-2xs transition-colors"
                placeholder={`Ask ${settings?.ai_tutor_name || 'AI Tutor'} about Slide ${slideIndex + 1}...`}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                disabled={isChatLoading}
              />
              <Button
                type="submit"
                size="default"
                disabled={!chatInput.trim() || isChatLoading}
                className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shrink-0 px-3.5 shadow-xs"
              >
                <Send size={15} />
              </Button>
            </form>
          </div>
        </div>
      )}
      {isCalculatorOpen && <CalculatorPanel onClose={() => setIsCalculatorOpen(false)} />}
      
      {/* Background Focus Timer */}
      <FocusTimer ref={timerRef} isOpen={isTimerOpen} onClose={() => setIsTimerOpen(false)} onTick={setTimerDisplay} />

      {/* Keyboard Shortcuts Reference Dialog */}
      <Dialog open={isShortcutsOpen} onOpenChange={setIsShortcutsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Slide Viewer Shortcuts</DialogTitle>
            <DialogDescription>
              Navigate lecture slides and notes rapidly from your keyboard.
            </DialogDescription>
          </DialogHeader>
          <div className="divide-y divide-border/60 text-xs pt-2">
            {[
              { keys: 'J / →', desc: 'Next slide' },
              { keys: 'K / ←', desc: 'Previous slide' },
              { keys: 'N', desc: 'Toggle slide notes drawer' },
              { keys: 'F', desc: 'Toggle fullscreen focus mode' },
              { keys: 'Double-Click', desc: 'Zoom slide 100% / 200%' },
              { keys: 'Esc', desc: 'Exit focus mode or close dialog' },
              { keys: '?', desc: 'Open this shortcuts sheet' },
            ].map((row) => (
              <div key={row.keys} className="py-2.5 flex items-center justify-between gap-4">
                <span className="text-foreground font-medium">{row.desc}</span>
                <kbd className="px-2 py-0.5 rounded bg-muted border border-border font-mono font-bold text-[11px] text-foreground">
                  {row.keys}
                </kbd>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
