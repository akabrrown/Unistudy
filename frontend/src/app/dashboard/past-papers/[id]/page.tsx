'use client'

import { useState, useEffect } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { ConfirmActionDialog } from '@/components/ui/confirm-action-dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  ArrowLeft,
  Clock,
  FileText,
  FileQuestion,
  ArrowRight,
  Trash2,
  Loader2,
  DownloadCloud,
  ExternalLink,
  ShieldCheck,
  Layers,
  CheckCircle2,
  HelpCircle,
  Eye,
  EyeOff,
  RefreshCw,
  BookOpen,
  FolderInput,
  MoreHorizontal,
  Columns2,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { deletePastPapers } from '@/app/actions/pastPapers'
import { apiFetch } from '@/lib/api/client'
import { toast } from 'sonner'
import Link from 'next/link'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { MovePaperDialog } from '@/components/past-papers/MovePaperDialog'
import { StructuredQuestionView } from '@/components/past-papers/StructuredQuestionView'
import { normalizePastPaperTitle, resolveDisplayCourseCode } from '@/lib/past-papers/titleNormalizer';
import { filterAuthenticQuestions } from '../../../../../../shared/lib/pastPaperExtractor';
import { cn } from '@/lib/utils';

const OPTION_LETTER_STYLES: Record<string, string> = {
  A: 'bg-muted/60 text-muted-foreground border border-border/60',
  B: 'bg-muted/60 text-muted-foreground border border-border/60',
  C: 'bg-muted/60 text-muted-foreground border border-border/60',
  D: 'bg-muted/60 text-muted-foreground border border-border/60',
  E: 'bg-muted/60 text-muted-foreground border border-border/60',
}

const cleanTopic = (topic: string) => {
  if (!topic) return ''
  let cleaned = topic.replace(/^(MCQ|THEORY)\|/i, '')
  cleaned = cleaned.split(/<br\s*\/?>|\n/i)[0]
  if (cleaned.length > 50) {
    cleaned = cleaned.substring(0, 47) + '...'
  }
  return cleaned.trim()
}

function parseMcqContent(text: string): { stem: string; options: { letter: string; text: string }[] } {
  const optionRx = /(?:^|\n)[ \t]*([A-Ea-e])[.)][ \t]+(.+)/g
  const firstOptionIdx = text.search(/(?:^|\n)[ \t]*[A-Ea-e][.)][ \t]+\S/)
  const stem = firstOptionIdx > -1 ? text.slice(0, firstOptionIdx).trim() : text.trim()
  const options: { letter: string; text: string }[] = []
  let m: RegExpExecArray | null
  while ((m = optionRx.exec(text)) !== null) {
    options.push({ letter: m[1].toUpperCase(), text: m[2].trim() })
  }
  return { stem, options }
}

export default function PastPaperDetails() {
  const params = useParams()
  const searchParams = useSearchParams()
  const router = useRouter()
  const fromCourseId = searchParams.get('courseId')
  const trialStorageKey = params.id ? `unistudy_paper_trial_${String(params.id)}` : ''
  const [paper, setPaper] = useState<any>(null)
  const [questions, setQuestions] = useState<any[]>([])
  const [courses, setCourses] = useState<any[]>([])
  const [isMoveOpen, setIsMoveOpen] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [isExtracting, setIsExtracting] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [activeTab, setActiveTab] = useState<'trial' | 'pdf' | 'split'>('trial')
  const [trialAnswers, setTrialAnswers] = useState<Record<string, string>>({})
  const [trialDrafts, setTrialDrafts] = useState<Record<string, string>>({})
  const [revealedSolutions, setRevealedSolutions] = useState<Record<string, boolean>>({})
  const supabase = createClient()

  // Hydrate & persist trial scratchpad answers locally
  useEffect(() => {
    if (!trialStorageKey || typeof window === 'undefined') return
    try {
      const saved = localStorage.getItem(trialStorageKey)
      if (saved) {
        const parsed = JSON.parse(saved)
        if (parsed?.answers) setTrialAnswers(parsed.answers)
        if (parsed?.drafts) setTrialDrafts(parsed.drafts)
      }
    } catch {}
  }, [trialStorageKey])

  useEffect(() => {
    if (!trialStorageKey || typeof window === 'undefined') return
    try {
      localStorage.setItem(trialStorageKey, JSON.stringify({ answers: trialAnswers, drafts: trialDrafts }))
    } catch {}
  }, [trialAnswers, trialDrafts, trialStorageKey])

  const extractQuestions = async (silent = false, force = false, explicit = false) => {
    setIsExtracting(true);
    try {
      const url = `/api/v1/past-questions/${params.id}/extract${force ? '?force=true' : ''}`;
      const res = await fetch(url, { method: 'POST' });
      // The extract route always returns 200 — either with questions or is_scanned: true.
      const data = await res.json().catch(() => null);

      if (data && Array.isArray(data.questions) && data.questions.length > 0) {
        const sorted = [...data.questions].sort((a: any, b: any) =>
          String(a.question_number || a.id).localeCompare(
            String(b.question_number || b.id),
            undefined,
            { numeric: true }
          )
        );
        setQuestions(sorted);
        if (!silent) {
          toast.success(`Extracted ${sorted.length} examination questions verbatim from PDF!`);
        }
        setActiveTab('trial');
        return sorted;
      }

      // Scanned / image-only paper — OCR returned 0 questions.
      if (data?.is_scanned) {
        if (explicit) {
          // User clicked the button explicitly: inform them and switch to PDF tab
          toast.info(
            'This paper is a scanned image — questions cannot be parsed automatically. Opening the PDF viewer so you can read and practise directly.',
            { duration: 6000 }
          );
        }
        // Always redirect to PDF tab when no questions can be extracted
        setActiveTab('pdf');
        return null;
      }

      if (!silent && data?.message) {
        toast.info(data.message);
      }
    } catch (e: any) {
      console.warn('Extraction notice:', e.message);
    } finally {
      setIsExtracting(false);
    }
    return null;
  };

  useEffect(() => {
    const fetchDetails = async () => {
      setLoading(true);
      let foundQuestions: any[] = [];
      
      try {
        const { data: cData } = await supabase
          .from('courses')
          .select('id, course_code, title, colour');
        if (cData) setCourses(cData);
      } catch (_) {}

      try {
        const res = await fetch(`/api/v1/past-questions/${params.id}`, { cache: 'no-store' });
        if (res.ok) {
          const pData = await res.json();
          if (pData && pData.id) {
            setPaper({
              ...pData,
              download_url: pData.download_url || `/api/v1/past-questions/download?id=${encodeURIComponent(pData.id)}`,
            });
            const rawQData = pData.past_paper_questions || pData.questions || [];
            const qData = filterAuthenticQuestions(rawQData);
            if (Array.isArray(qData) && qData.length > 0) {
              let sortedQs = [...qData].sort((a: any, b: any) => 
                String(a.question_number || a.id).localeCompare(String(b.question_number || b.id), undefined, { numeric: true })
              );
              sortedQs = sortedQs.map((q: any) => {
                const hasPrefix = q.extracted_topic && q.extracted_topic.includes('|');
                const isMcq = hasPrefix 
                  ? q.extracted_topic.startsWith('MCQ|')
                  : /(?:^|\n)[ \t]*[A-Ea-e][.)][ \t]+\S/m.test(q.text_content || q.question || '');
                return isMcq ? { ...q, marks_available: q.marks_available || 1, isMcq: true } : { ...q, isMcq: false };
              });
              foundQuestions = sortedQs;
              setQuestions(sortedQs);
              setLoading(false);
              return;
            }
          }
        }
      } catch (proxyErr) {
        console.warn('[PastPaperDetails] Next API fetch notice, falling back:', proxyErr);
      }

      const isUuid = typeof params.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.id);

      if (isUuid) {
        const { data: pData } = await supabase
          .from('past_papers')
          .select('*, courses(course_code, title)')
          .eq('id', params.id)
          .maybeSingle();
          
        if (pData) {
          let directPdfUrl: string | null = null;
          try {
            const { data: pageRows } = await supabase
              .from('past_paper_pages')
              .select('image_url')
              .eq('past_paper_id', pData.id)
              .limit(1);
            if (pageRows && pageRows.length > 0 && pageRows[0].image_url) {
              directPdfUrl = pageRows[0].image_url;
            }
          } catch (_) {}

          setPaper({
            ...pData,
            download_url: pData.file_url || directPdfUrl || `/api/v1/past-questions/download?id=${encodeURIComponent(pData.id)}`,
          });
          
          const { data: rawQData } = await supabase
            .from('past_paper_questions')
            .select('*')
            .eq('past_paper_id', pData.id)
            .order('question_number', { ascending: true });

          const qData = filterAuthenticQuestions(rawQData);
          if (qData.length > 0) {
            let sortedQs = [...qData].sort((a, b) => 
              String(a.question_number).localeCompare(String(b.question_number), undefined, { numeric: true })
            );
            
            sortedQs = sortedQs.map(q => {
              const hasPrefix = q.extracted_topic && q.extracted_topic.includes('|');
              const isMcq = hasPrefix 
                ? q.extracted_topic.startsWith('MCQ|')
                : /(?:^|\n)[ \t]*[A-Ea-e][.)][ \t]+\S/m.test(q.text_content);
                
              return isMcq ? { ...q, marks_available: q.marks_available || 1, isMcq: true } : { ...q, isMcq: false };
            });
            
            foundQuestions = sortedQs;
            setQuestions(sortedQs);
          }
        }
      } else {
        // Legacy external id: resolve the banked row by klok_id only. The bank
        // is the single source of truth; unbanked papers arrive via daily sync.
        const { data: bankRows } = await supabase
          .from('past_papers')
          .select('*, courses(course_code, title)')
          .eq('klok_id', params.id)
          .limit(1);
        const bankPaper = Array.isArray(bankRows) ? bankRows[0] : null;

        if (bankPaper) {
          setPaper({
            ...bankPaper,
            download_url: `/api/v1/past-questions/download?id=${encodeURIComponent(bankPaper.id)}`,
          });
          const { data: rawQData } = await supabase
            .from('past_paper_questions')
            .select('*')
            .eq('past_paper_id', bankPaper.id)
            .order('question_number', { ascending: true });
          const qData = filterAuthenticQuestions(rawQData);
          if (qData.length > 0) {
            let sortedQs = [...qData].sort((a, b) =>
              String(a.question_number).localeCompare(String(b.question_number), undefined, { numeric: true })
            );
            sortedQs = sortedQs.map((q) => {
              const hasPrefix = q.extracted_topic && q.extracted_topic.includes('|');
              const isMcq = hasPrefix
                ? q.extracted_topic.startsWith('MCQ|')
                : /(?:^|\n)[ \t]*[A-Ea-e][.)][ \t]+\S/m.test(q.text_content);
              return isMcq
                ? { ...q, marks_available: q.marks_available || 1, isMcq: true }
                : { ...q, isMcq: false };
            });
            foundQuestions = sortedQs;
            setQuestions(sortedQs);
          }
        }
        // No banked row: leave `paper` null so the Not Found state renders.
      }
      
      setLoading(false);

      // Auto-extract only for UUID papers (Cloudinary-backed) with 0 questions.
      // KLOK papers (non-UUID base64 IDs) have no DB record — skip auto-extract
      // to avoid triggering OCR on every open. Those go straight to PDF viewer.
      const idStr = typeof params.id === 'string' ? params.id : '';
      const isUuidPaper = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idStr);
      if (foundQuestions.length === 0 && isUuidPaper) {
        void extractQuestions(true);
      } else if (foundQuestions.length === 0 && !isUuidPaper) {
        // KLOK paper with no questions — go directly to PDF viewer
        setActiveTab('pdf');
      }
    };
    
    if (params.id) {
      void fetchDetails();
    }
  }, [params.id]);

  if (loading) {
    return (
      <div className="animate-pulse space-y-6 max-w-5xl mx-auto py-4">
        <div className="h-8 w-1/4 bg-muted/50 rounded"></div>
        <div className="h-32 bg-muted/50 rounded-xl"></div>
        <div className="h-96 bg-muted/50 rounded-xl"></div>
      </div>
    );
  }

  if (!paper) {
    return (
      <div className="flex flex-col items-center justify-center py-16 px-4 text-center space-y-4 max-w-md mx-auto">
        <FileText className="w-12 h-12 text-muted-foreground/60" />
        <div className="space-y-1.5">
          <h2 className="text-lg font-bold text-foreground">Past Examination Paper Not Found</h2>
          <p className="text-sm text-muted-foreground">
            This past examination paper may have been updated, merged, or moved in your course bank.
          </p>
        </div>
        <Link href="/dashboard/past-papers">
          <Button className="bg-[#00004E] dark:bg-[#D89A06] dark:text-[#00004E] text-white font-semibold cursor-pointer">
            <ArrowLeft className="w-4 h-4 mr-2" /> Return to Past Question Bank
          </Button>
        </Link>
      </div>
    );
  }

  const startAttempt = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      toast.error('Please log in to start a trial attempt');
      return;
    }

    const { data, error } = await supabase
      .from('past_paper_attempts')
      .insert({
        past_paper_id: paper.id,
        user_id: session.user.id,
        time_limit_minutes: 120,
      })
      .select()
      .single();

    if (!error && data) {
      router.push(`/dashboard/past-papers/${paper.id}/attempt?attemptId=${data.id}`);
    } else {
      const { data: existingData } = await supabase
        .from('past_paper_attempts')
        .select('id')
        .eq('past_paper_id', paper.id)
        .eq('user_id', session.user.id)
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();
        
      if (existingData) {
        router.push(`/dashboard/past-papers/${paper.id}/attempt?attemptId=${existingData.id}`);
      } else {
        router.push(`/dashboard/past-papers/${paper.id}/attempt?attemptId=trial-${Date.now()}`);
      }
    }
  };

  const handleDeletePaper = async () => {
    if (!paper) return;
    setConfirmDeleteOpen(false);
    setIsDeleting(true);
    try {
      const res = await deletePastPapers([paper.id]);
      if (!res.success) {
        throw new Error(res.error || 'Failed to delete past paper');
      }
      toast.success('Past paper deleted successfully');
      router.push('/dashboard/past-papers');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete past paper');
      setIsDeleting(false);
    }
  };

  const handleSelectOption = (questionId: string, letter: string) => {
    setTrialAnswers(prev => ({
      ...prev,
      [questionId]: prev[questionId] === letter ? '' : letter,
    }));
  };

  const toggleSolution = (questionId: string) => {
    setRevealedSolutions(prev => ({
      ...prev,
      [questionId]: !prev[questionId],
    }));
  };

  const mcqQuestions = questions.filter(q => q.isMcq);
  const theoryQuestions = questions.filter(q => !q.isMcq);
  const totalCalculatedMarks = questions.reduce((sum, q) => sum + (q.marks_available || (q.isMcq ? 1 : 20)), 0);
  const effectiveDownloadUrl =
    paper.download_url ||
    `/api/v1/past-questions/download?id=${encodeURIComponent(paper.id || (params.id as string))}`;

  return (
    <div className="space-y-6 max-w-6xl mx-auto py-2">
      {/* Top Breadcrumb */}
      <Link href={fromCourseId ? `/dashboard/courses/${fromCourseId}/past-papers` : '/dashboard/past-papers'}>
        <Button variant="ghost" className="gap-2 -ml-4 text-muted-foreground hover:text-foreground cursor-pointer">
          <ArrowLeft className="w-4 h-4" /> {fromCourseId ? 'Back to Course Past Papers' : 'Back to Past Question Bank'}
        </Button>
      </Link>

      {/* Header Profile */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-border/50 pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5 mb-2">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#00004E] dark:text-white">
              {resolveDisplayCourseCode({
                courseCode: paper.course_code,
                joinedCourseCode: paper.courses?.course_code,
                normalizedCode: paper.normalized_course_code,
                paperTitle: paper.title,
                courseTitle: paper.courses?.title,
                fallback: normalizePastPaperTitle(paper.title) || 'Course Paper',
              })}
            </h1>
            <span className="px-2.5 py-0.5 bg-muted text-foreground border border-border/80 rounded-md text-xs font-bold font-mono tabular-nums">
              {paper.year}
            </span>
            <span className="text-xs font-medium text-muted-foreground capitalize">
              {paper.exam_type === 'end-semester' ? 'End-Semester Exam' : (paper.exam_type || 'Examination')}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">{paper.courses?.title || normalizePastPaperTitle(paper.title)}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a href={effectiveDownloadUrl} target="_blank" rel="noopener noreferrer" download>
            <Button variant="outline" size="sm" className="h-9 gap-1.5 cursor-pointer font-medium border-border hover:border-primary/50">
              <DownloadCloud className="w-4 h-4 text-[#00004E] dark:text-[#D89A06]" />
              Download PDF
            </Button>
          </a>

          <Button
            onClick={startAttempt}
            size="sm"
            className="h-9 gap-1.5 bg-[#00004E] dark:bg-[#D89A06] dark:text-[#00004E] hover:bg-[#00003E] dark:hover:bg-[#C28905] text-white shadow-xs cursor-pointer font-semibold"
          >
            Start Timed Mock (120m) <ArrowRight className="w-4 h-4" />
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer">
              <MoreHorizontal className="w-4 h-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => void extractQuestions(false, true)} disabled={isExtracting} className="cursor-pointer gap-2 text-xs">
                <RefreshCw className={cn('w-3.5 h-3.5', isExtracting && 'animate-spin')} />
                {isExtracting ? 'Extracting...' : 'Re-extract Questions'}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setIsMoveOpen(true)} className="cursor-pointer gap-2 text-xs">
                <FolderInput className="w-3.5 h-3.5" />
                Assign to Course
              </DropdownMenuItem>
              {paper.source !== 'klok' && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => setConfirmDeleteOpen(true)}
                    disabled={isDeleting}
                    className="cursor-pointer gap-2 text-xs text-destructive focus:text-destructive"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Paper
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Main View Mode Tabs: Interactive Questions · Split PDF + Questions · Original PDF */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border/60 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('trial')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
            activeTab === 'trial'
              ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E] shadow-xs'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          Interactive Questions ({questions.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('split')}
          className={`hidden lg:flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
            activeTab === 'split'
              ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E] shadow-xs'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
          }`}
        >
          <Columns2 className="w-3.5 h-3.5" />
          Split PDF + Questions
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('pdf')}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
            activeTab === 'pdf'
              ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E] shadow-xs'
              : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          Original PDF Document
        </button>
      </div>

      <div className={cn('grid grid-cols-1 gap-6', activeTab === 'split' ? 'lg:grid-cols-12' : 'md:grid-cols-3')}>
        <div className={cn('space-y-6', activeTab === 'split' ? 'lg:col-span-6' : 'md:col-span-2')}>
          {activeTab === 'trial' || activeTab === 'split' ? (
            <Card className="border-border/80 shadow-xs">
              <CardHeader className="border-b border-border/50 pb-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <FileQuestion className="w-5 h-5 text-[#00004E] dark:text-[#D89A06]" />
                    <span>Official Examination Trial Paper</span>
                  </CardTitle>
                  <span className="text-xs font-medium text-muted-foreground">
                    Click choices to practice trial answers or start a 120-min timed trial attempt
                  </span>
                </div>
              </CardHeader>
              <CardContent className="pt-6 space-y-6">
                {isExtracting ? (
                  <div className="flex flex-col items-center justify-center py-12 px-6 text-center bg-muted/15 rounded-xl border border-dashed border-border space-y-3">
                    <Loader2 className="w-7 h-7 animate-spin text-[#00004E] dark:text-[#D89A06]" />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-foreground">Extracting questions from the exam paper...</p>
                      <p className="text-xs text-muted-foreground">Parsing Section A (MCQs) and Section B (Theory) for interactive practice.</p>
                    </div>
                  </div>
                ) : questions.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 px-6 text-center bg-muted/15 rounded-xl border border-dashed border-border space-y-4">
                    <FileText className="w-8 h-8 text-[#00004E] dark:text-[#D89A06]" />
                    <div className="space-y-1 max-w-md">
                      <h3 className="text-base font-semibold text-foreground">Extract Examination Questions</h3>
                      <p className="text-xs text-muted-foreground">
                        Extract individual MCQs and theory problems from this PDF paper to unlock interactive trial practice and timed mocks.
                      </p>
                    </div>
                    <Button
                      onClick={() => extractQuestions(false, true, true)}
                      size="sm"
                      className="gap-2 bg-[#00004E] dark:bg-[#D89A06] dark:text-[#00004E] text-white cursor-pointer font-semibold"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      Extract Authentic Questions for Trial
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-8">
                    {/* Trial Mode Banner */}
                    <div className="flex items-center justify-between p-3.5 rounded-xl bg-primary/5 border border-primary/20 text-xs">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-primary shrink-0" />
                        <span className="font-semibold text-foreground">
                          {mcqQuestions.length} MCQs &amp; {theoryQuestions.length} Structured Problems extracted from authentic exam
                        </span>
                      </div>
                      <Button
                        onClick={startAttempt}
                        size="sm"
                        className="h-7 text-xs px-3 bg-[#00004E] dark:bg-[#D89A06] dark:text-[#00004E] text-white font-semibold cursor-pointer"
                      >
                        Launch Timed Mock <ArrowRight className="w-3 h-3 ml-1" />
                      </Button>
                    </div>

                    {/* Section A: MCQs */}
                    {mcqQuestions.length > 0 && (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between border-b border-border pb-2">
                          <h3 className="text-sm font-bold uppercase tracking-wider text-[#00004E] dark:text-[#D89A06]">
                            Section A: Multiple Choice Questions ({mcqQuestions.length})
                          </h3>
                          <span className="text-xs text-muted-foreground font-mono">1 Mark Each</span>
                        </div>
                        {mcqQuestions.map((q) => {
                          const { stem, options } = parseMcqContent(q.text_content.replace(/<br\s*\/?>/gi, '\n'));
                          const selected = trialAnswers[q.id];
                          const isRevealed = revealedSolutions[q.id];

                          return (
                            <div key={q.id} id={`paper-q-${q.id}`} className="p-4.5 rounded-xl bg-card border border-border/80 shadow-xs space-y-3 scroll-mt-20">
                              <div className="flex justify-between items-start">
                                <span className="font-bold text-sm text-foreground font-mono">
                                  Question {q.question_number}
                                </span>
                                <div className="flex items-center gap-2">
                                  {q.extracted_topic && (
                                    <span className="text-[10px] uppercase tracking-wider font-semibold text-[#D89A06] bg-[#D89A06]/10 px-2 py-0.5 rounded">
                                      {cleanTopic(q.extracted_topic)}
                                    </span>
                                  )}
                                  <span className="text-xs font-semibold px-2 py-0.5 rounded bg-muted text-muted-foreground">
                                    {q.marks_available || 1} mark
                                  </span>
                                </div>
                              </div>

                              {stem && (
                                <div className="text-sm text-foreground/90 prose prose-sm dark:prose-invert max-w-none leading-relaxed">
                                  <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
                                    {stem}
                                  </ReactMarkdown>
                                </div>
                              )}

                              {options.length > 0 && (
                                <div className="space-y-2 pt-1">
                                  {options.map((opt) => {
                                    const isCurrentSelected = selected === opt.letter;
                                    return (
                                      <button
                                        key={opt.letter}
                                        type="button"
                                        onClick={() => handleSelectOption(q.id, opt.letter)}
                                        className={`w-full flex items-start gap-3 rounded-lg border px-3.5 py-2.5 text-sm text-left transition-all cursor-pointer ${
                                          isCurrentSelected
                                            ? 'border-[#00004E] bg-[#00004E]/5 dark:border-[#D89A06] dark:bg-[#D89A06]/10 font-medium'
                                            : 'border-border/70 bg-card hover:bg-muted/40'
                                        }`}
                                      >
                                        <span
                                          className={`shrink-0 flex h-5 w-5 items-center justify-center rounded text-[11px] font-bold ${
                                            isCurrentSelected
                                              ? 'bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E]'
                                              : (OPTION_LETTER_STYLES[opt.letter] ?? 'bg-muted text-foreground')
                                          }`}
                                        >
                                          {opt.letter}
                                        </span>
                                        <span className="text-foreground/90 leading-relaxed text-xs sm:text-sm">
                                          {opt.text}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}

                              <div className="flex items-center justify-between pt-2 border-t border-border/40 text-xs">
                                <span className="text-muted-foreground">
                                  {selected ? `Selected Choice: ${selected}` : 'Click an option to trial answer'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => toggleSolution(q.id)}
                                  className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer font-medium"
                                >
                                  {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                  {isRevealed ? 'Hide Hint / Solution' : 'Check Hint / Solution'}
                                </button>
                              </div>

                              {isRevealed && (
                                <div className="p-3 rounded-lg bg-primary/5 border border-primary/20 text-xs text-foreground/90 space-y-1">
                                  <p className="font-semibold text-primary">Trial Solution Guide:</p>
                                  <p className="text-muted-foreground">
                                    Analyze the core concept of {cleanTopic(q.extracted_topic) || 'this topic'}. To submit your final response for full AI marking and rubric feedback, click &ldquo;Start Timed Trial Mock&rdquo;.
                                  </p>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Section B: Theory & Essay */}
                    {theoryQuestions.length > 0 && (
                      <div className="space-y-4 mt-8">
                        <div className="flex items-center justify-between border-b border-border pb-2">
                          <h3 className="text-sm font-bold uppercase tracking-wider text-[#00004E] dark:text-[#D89A06]">
                            Section B: Theory &amp; Problem Solving ({theoryQuestions.length})
                          </h3>
                          <span className="text-xs text-muted-foreground font-mono">Structured / Essay</span>
                        </div>
                        {theoryQuestions.map((q) => {
                          const isRevealed = revealedSolutions[q.id];

                          return (
                            <div key={q.id} id={`paper-q-${q.id}`} className="p-4.5 rounded-xl bg-card border border-border/80 shadow-xs space-y-3 scroll-mt-20">
                              <div className="flex justify-between items-start">
                                <span className="font-bold text-sm text-foreground font-mono">
                                  Question {q.question_number}
                                </span>
                                <div className="flex items-center gap-2">
                                  {q.extracted_topic && (
                                    <span className="text-[10px] uppercase tracking-wider font-semibold text-[#D89A06] bg-[#D89A06]/10 px-2 py-0.5 rounded">
                                      {cleanTopic(q.extracted_topic)}
                                    </span>
                                  )}
                                  <span className="text-xs font-semibold px-2 py-0.5 rounded bg-muted text-muted-foreground">
                                    {q.marks_available || 20} marks
                                  </span>
                                </div>
                              </div>

                              <StructuredQuestionView content={q.text_content} questionNumber={q.question_number} />

                              {/* Trial Scratchpad toggle */}
                              <div className="pt-2 border-t border-border/40 flex items-center justify-between text-xs">
                                <button
                                  type="button"
                                  onClick={() => toggleSolution(q.id)}
                                  className="inline-flex items-center gap-1.5 text-primary hover:underline cursor-pointer font-medium"
                                >
                                  <HelpCircle className="w-3.5 h-3.5" />
                                  {isRevealed ? 'Close Trial Draft Scratchpad' : 'Open Trial Draft Scratchpad'}
                                </button>
                                <span className="text-muted-foreground text-[11px]">
                                  Full rubric grading active in Timed Mock
                                </span>
                              </div>

                              {isRevealed && (
                                <div className="p-3.5 rounded-lg bg-muted/20 border border-border space-y-2">
                                  <label className="text-xs font-semibold text-foreground">
                                    Trial Answer Draft &amp; Outline:
                                  </label>
                                  <textarea
                                    rows={3}
                                    value={trialDrafts[q.id] || ''}
                                    onChange={(e) =>
                                      setTrialDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                                    }
                                    placeholder="Type your outline, formulas, or key bullet points here to practice..."
                                    className="w-full text-xs p-2.5 rounded-md border border-border bg-background text-foreground resize-y focus:outline-none focus:ring-1 focus:ring-primary"
                                  />
                                  <p className="text-[11px] text-muted-foreground">
                                    Draft auto-saved locally. Launch the Timed Mock Exam when ready for full rubric marking.
                                  </p>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Bottom CTA to start attempt */}
                    <div className="p-5 rounded-xl bg-gradient-to-r from-[#00004E]/10 via-[#00004E]/5 to-transparent dark:from-[#D89A06]/15 dark:to-transparent border border-[#00004E]/20 dark:border-[#D89A06]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <h4 className="font-bold text-sm text-foreground">Ready for the Full Examination?</h4>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Start a 120-minute timed mock attempt with automatic question tracking and instant AI marking.
                        </p>
                      </div>
                      <Button
                        onClick={startAttempt}
                        className="bg-[#00004E] dark:bg-[#D89A06] dark:text-[#00004E] hover:bg-[#00003E] dark:hover:bg-[#C28905] text-white font-semibold cursor-pointer shrink-0"
                      >
                        Start Timed Trial Mock <ArrowRight className="w-4 h-4 ml-1.5" />
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          ) : (
            /* Tab 2: Original Examination PDF Document */
            <Card className="border-border/80 shadow-xs space-y-4">
              <CardHeader className="border-b border-border/50 pb-4">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base flex items-center gap-2">
                    <BookOpen className="w-5 h-5 text-[#00004E] dark:text-[#D89A06]" />
                    <span>Original Examination Document</span>
                  </CardTitle>
                  <div className="flex items-center gap-2">
                    <a href={effectiveDownloadUrl} target="_blank" rel="noopener noreferrer" download>
                      <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5 cursor-pointer">
                        <DownloadCloud className="w-3.5 h-3.5 text-primary" /> Download PDF
                      </Button>
                    </a>
                    <a href={effectiveDownloadUrl} target="_blank" rel="noopener noreferrer">
                      <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5 cursor-pointer">
                        <ExternalLink className="w-3.5 h-3.5 text-primary" /> Fullscreen
                      </Button>
                    </a>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-2">
                <div className="w-full h-[700px] rounded-xl overflow-hidden border border-border/80 bg-muted/10 shadow-xs relative">
                  <iframe
                    src={`${effectiveDownloadUrl}#toolbar=1`}
                    className="w-full h-full border-0"
                    title={paper.title || 'Official Examination Paper PDF'}
                  />
                </div>
                <p className="text-[11px] text-muted-foreground text-center mt-2">
                  Viewing authentic original document. Switch to &ldquo;Extracted Trial Questions&rdquo; tab to practice interactive trial questions.
                </p>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right Rail: Split-Screen PDF Pane OR Exam Overview + Question Jump Grid */}
        <div className={cn('space-y-6', activeTab === 'split' ? 'lg:col-span-6 lg:sticky lg:top-6' : '')}>
          {activeTab === 'split' ? (
            <Card className="border-border/80 shadow-xs">
              <CardHeader className="border-b border-border/50 pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-[#00004E] dark:text-[#D89A06]" />
                    <span>Original Examination PDF</span>
                  </CardTitle>
                  <a href={effectiveDownloadUrl} target="_blank" rel="noopener noreferrer">
                    <Button variant="outline" size="sm" className="h-7 text-xs gap-1 cursor-pointer">
                      <ExternalLink className="w-3 h-3" /> Open Tab
                    </Button>
                  </a>
                </div>
              </CardHeader>
              <CardContent className="pt-3">
                <div className="w-full h-[760px] rounded-xl overflow-hidden border border-border/80 bg-muted/10">
                  <iframe
                    src={`${effectiveDownloadUrl}#toolbar=1`}
                    className="w-full h-full border-0"
                    title={paper.title || 'Official Examination Paper PDF'}
                  />
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card className="border-border/80 shadow-xs">
              <CardHeader className="border-b border-border/50 pb-4">
                <CardTitle className="text-base flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#00004E] dark:text-[#D89A06]" /> Exam Paper Summary
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 pt-5 text-sm tabular-nums">
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">Course Code</span>
                  <span className="font-bold text-[#00004E] dark:text-[#D89A06] font-mono">
                    {paper.courses?.course_code || paper.course_code || 'EXAM'}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">Academic Year</span>
                  <span className="font-semibold">{paper.year}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">Time Limit</span>
                  <span className="font-medium">120 Minutes</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">Questions Extracted</span>
                  <span className="font-bold text-foreground">
                    {questions.length > 0 ? `${questions.length}` : 'Ready to Extract'}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">Section A / B</span>
                  <span className="font-medium font-mono text-xs">
                    {mcqQuestions.length} MCQ · {theoryQuestions.length} Theory
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">Available Marks</span>
                  <span className="font-medium">
                    {totalCalculatedMarks > 0 ? `${totalCalculatedMarks} Marks` : '—'}
                  </span>
                </div>

                {questions.length > 0 && (
                  <div className="pt-3 border-t border-border/60 space-y-2">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground font-bold block">
                      Jump to Question
                    </span>
                    <div className="grid grid-cols-6 gap-1.5">
                      {questions.map((q, idx) => {
                        const attempted = Boolean(trialAnswers[q.id] || trialDrafts[q.id]?.trim());
                        return (
                          <button
                            key={q.id}
                            type="button"
                            onClick={() => {
                              setActiveTab('trial');
                              setTimeout(() => {
                                document
                                  .getElementById(`paper-q-${q.id}`)
                                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                              }, 40);
                            }}
                            className={cn(
                              'h-7 rounded-md font-mono text-[11px] font-bold border transition-colors cursor-pointer tabular-nums',
                              attempted
                                ? 'bg-[#00004E] text-[#D89A06] border-[#00004E] dark:bg-[#D89A06] dark:text-[#00004E]'
                                : 'bg-background text-muted-foreground border-border hover:bg-muted/50 hover:text-foreground'
                            )}
                          >
                            {q.question_number || idx + 1}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="pt-4 border-t border-border/60 space-y-2.5">
                  <Button
                    onClick={startAttempt}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#00004E] dark:bg-[#D89A06] dark:text-[#00004E] hover:bg-[#00003E] dark:hover:bg-[#C28905] text-white px-3.5 py-2.5 text-xs font-semibold transition-colors cursor-pointer shadow-xs"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    Launch Timed Mock (120m)
                  </Button>

                  <a
                    href={effectiveDownloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-background hover:bg-muted px-3.5 py-2.5 text-xs font-semibold text-foreground transition-colors cursor-pointer"
                  >
                    <DownloadCloud className="w-3.5 h-3.5 text-[#00004E] dark:text-[#D89A06]" />
                    Download PDF (Offline)
                  </a>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <ConfirmActionDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title="Delete Past Examination Paper?"
        description="This permanently removes the uploaded paper, extracted questions, and saved attempt history."
        confirmLabel="Delete Paper"
        variant="destructive"
        loading={isDeleting}
        onConfirm={() => void handleDeletePaper()}
      />

      <MovePaperDialog
        isOpen={isMoveOpen}
        onClose={() => setIsMoveOpen(false)}
        paper={paper}
        courses={courses}
        onSuccess={(newCourseId, updatedPaper) => {
          setIsMoveOpen(false);
          if (updatedPaper) {
            setPaper((prev: any) => ({
              ...prev,
              ...updatedPaper,
              courses: updatedPaper.courses || prev?.courses,
            }));
          }
        }}
      />
    </div>
  )
}
