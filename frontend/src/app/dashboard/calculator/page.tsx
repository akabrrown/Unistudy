'use client'

import { useState, useRef, useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import Image from 'next/image'
import { Button } from '@/components/ui/button'
import {
  Calculator,
  Send,
  Loader2,
  BrainCircuit,
  LineChart,
  ImagePlus,
  X,
  Copy,
  Check,
  RotateCcw,
  Clock,
  CheckCircle2,
  AlertCircle,
  BookOpen,
  FunctionSquare,
  Sigma,
  Atom,
  Cpu,
  ArrowRight,
  Play,
  ScanLine,
} from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { toast } from 'sonner'

import { extractMathFromImage, solveMathProblemStream } from '@/lib/mathStreamClient'
import { GraphPlotter } from '@/components/study/GraphPlotter'
import { FormulaLibrary } from '@/components/study/FormulaLibrary'
import { ConstantsPanel } from '@/components/study/ConstantsPanel'
import { hydrateWorkspaceState, saveWorkspaceState } from '@/lib/workspaceState'
import { cn, extractErrorMessage } from '@/lib/utils'

const MATH_SUBJECTS = [
  'Mathematics',
  'Calculus',
  'Algebra & Linear Algebra',
  'Trigonometry & Geometry',
  'Statistics & Probability',
  'Differential Equations',
  'Discrete Math',
  'Physics',
  'Chemistry',
] as const

const MATH_LEVELS = ['High School', 'Undergraduate', 'Graduate'] as const

type KeypadCategory = 'calculus' | 'algebra' | 'matrix' | 'stats'

const MATH_KEYPAD: Record<
  KeypadCategory,
  { label: string; keys: { display: string; insert: string }[] }
> = {
  calculus: {
    label: 'Calculus',
    keys: [
      { display: 'd/dx', insert: 'Find the derivative of ' },
      { display: '∫ a→b', insert: 'integrate x^2 from 0 to 3' },
      { display: 'lim', insert: 'limit as x -> 0 of ' },
      { display: 'dy/dx =', insert: 'Solve ODE dy/dx = ' },
      { display: 'x^n', insert: 'x^2' },
      { display: 'e^x', insert: 'exp(x)' },
      { display: 'ln(x)', insert: 'log(x)' },
      { display: '√(x)', insert: 'sqrt()' },
    ],
  },
  algebra: {
    label: 'Algebra',
    keys: [
      { display: 'Solve =', insert: 'Solve ' },
      { display: 'System', insert: 'Solve 2x + y = 7, x - y = 2' },
      { display: 'x²', insert: '^2' },
      { display: '()', insert: '()' },
      { display: '±', insert: '+/-' },
      { display: '≤', insert: '<=' },
      { display: '≥', insert: '>=' },
      { display: 'π', insert: 'pi' },
    ],
  },
  matrix: {
    label: 'Matrices',
    keys: [
      { display: 'det(A)', insert: 'det([[1, 2], [3, 4]])' },
      { display: 'inv(A)', insert: 'inv([[1, 2], [3, 4]])' },
      { display: '2×2 [[...]]', insert: '[[1, 0], [0, 1]]' },
      { display: 'A * B', insert: ' * ' },
      { display: 'transpose', insert: 'transpose([[1, 2], [3, 4]])' },
      { display: 'eigenvalues', insert: 'Find eigenvalues of [[4, 1], [2, 3]]' },
    ],
  },
  stats: {
    label: 'Trig & Stats',
    keys: [
      { display: 'sin(x)', insert: 'sin(x)' },
      { display: 'cos(x)', insert: 'cos(x)' },
      { display: 'tan(x)', insert: 'tan(x)' },
      { display: 'Mean & SD', insert: 'Find mean and standard deviation of 2, 4, 4, 4, 5, 5, 7, 9' },
      { display: 'P(A|B)', insert: 'Conditional probability P(A|B) ' },
      { display: 'nCr', insert: 'combinations(n, r)' },
    ],
  },
}

const EXAMPLE_PROBLEMS = [
  {
    tag: 'Calculus',
    text: 'Find the derivative of x^3 + 2*x^2 - 5*x + 7 with respect to x',
  },
  {
    tag: 'Definite Integral',
    text: 'integrate x^2 * sin(x) from 0 to pi',
  },
  {
    tag: 'Complex Roots',
    text: 'Solve x^2 + 2x + 5 = 0',
  },
  {
    tag: 'Linear System',
    text: 'Solve 2x + y = 7, x - y = 2',
  },
  {
    tag: 'Matrix Determinant',
    text: 'det([[1, 2, 3], [0, 4, 5], [1, 0, 6]])',
  },
  {
    tag: 'Statistics',
    text: 'Find mean, median, and standard deviation of 12, 15, 18, 22, 25, 28',
  },
] as const

interface SolvedHistoryEntry {
  id: string
  problem: string
  subject: string
  level: string
  result: string
  timestamp: string
  createdAt?: number
}

type CalculatorTab = 'solver' | 'graph' | 'evaluator' | 'formulas' | 'constants'

interface MathSolverWorkspaceState extends Record<string, unknown> {
  problem?: string
  subject?: string
  level?: string
  result?: string
  drawerTab?: 'examples' | 'history'
  history?: SolvedHistoryEntry[]
}

interface MathEvaluatorWorkspaceState extends Record<string, unknown> {
  evalExpr?: string
  evalAction?: 'evaluate' | 'simplify' | 'derivative'
  evalResult?: { expr: string; result: string; latex?: string; source: string } | null
  evalHistory?: { expr: string; result: string; action: string }[]
}

function mergeSolverHistory(
  localList: SolvedHistoryEntry[] = [],
  remoteList: SolvedHistoryEntry[] = []
): SolvedHistoryEntry[] {
  const seen = new Set<string>()
  const combined = [...localList, ...remoteList].sort(
    (a, b) => (b.createdAt || Number(b.id) || 0) - (a.createdAt || Number(a.id) || 0)
  )
  const deduped: SolvedHistoryEntry[] = []
  for (const item of combined) {
    if (!item || !item.problem || !item.result) continue
    const sig = `${item.problem.trim()}::${item.result.slice(0, 120)}`
    if (seen.has(sig)) continue
    seen.add(sig)
    deduped.push(item)
    if (deduped.length >= 25) break
  }
  return deduped
}

export default function CalculatorPage() {
  const searchParams = useSearchParams()
  const urlTab = searchParams.get('tab')
  const [manualTab, setManualTab] = useState<{ forUrl: string | null; tab: CalculatorTab } | null>(null)
  const activeTab: CalculatorTab =
    manualTab && manualTab.forUrl === urlTab
      ? manualTab.tab
      : (urlTab === 'graph' || urlTab === 'evaluator' || urlTab === 'formulas' || urlTab === 'constants')
        ? urlTab
        : 'solver'
  const setActiveTab = (tab: CalculatorTab) => setManualTab({ forUrl: urlTab, tab })

  // MathJS Evaluator State
  const [evalExpr, setEvalExpr] = useState('derivative("x^3 + 2*x^2 - 5*x", "x")')
  const [evalAction, setEvalAction] = useState<'evaluate' | 'simplify' | 'derivative'>('evaluate')
  const [evalResult, setEvalResult] = useState<{
    expr: string
    result: string
    latex?: string
    source: string
  } | null>(null)
  const [isEvaluating, setIsEvaluating] = useState(false)
  const [evalError, setEvalError] = useState<string | null>(null)
  const [evalHistory, setEvalHistory] = useState<{ expr: string; result: string; action: string }[]>([
    { expr: 'derivative("x^3 + 2*x^2 - 5*x", "x")', result: '3 * x^2 + 4 * x - 5', action: 'derivative' },
    { expr: 'simplify("2*x + 3*x + 4*y - y")', result: '5 * x + 3 * y', action: 'simplify' },
    { expr: 'det([[1, 2], [3, 4]])', result: '-2', action: 'evaluate' },
  ])
  const evalHydratedRef = useRef(false)
  const solverHydratedRef = useRef(false)

  // Hydrate evalHistory from user-scoped local + cloud workspace store
  useEffect(() => {
    let active = true
    void (async () => {
      let legacyHistory: { expr: string; result: string; action: string }[] = []
      try {
        const stored = localStorage.getItem('unistudy_eval_history')
        if (stored) {
          const parsed = JSON.parse(stored)
          if (Array.isArray(parsed) && parsed.length > 0) legacyHistory = parsed
        }
      } catch {}

      const { state } = await hydrateWorkspaceState<MathEvaluatorWorkspaceState>({
        scope: 'math_evaluator',
        merge: (local, remote, localAt, remoteAt) => {
          const base = remoteAt >= localAt ? (remote || local || {}) : (local || remote || {})
          const mergedHist = [
            ...((local?.evalHistory || []) as { expr: string; result: string; action: string }[]),
            ...((remote?.evalHistory || []) as { expr: string; result: string; action: string }[]),
          ].filter(
            (item, idx, arr) => item?.expr && arr.findIndex((x) => x.expr === item.expr) === idx
          ).slice(0, 15)
          return { ...base, evalHistory: mergedHist }
        },
      })

      if (!active) return
      if (state) {
        if (typeof state.evalExpr === 'string' && state.evalExpr) setEvalExpr(state.evalExpr)
        if (state.evalAction) setEvalAction(state.evalAction)
        if (state.evalResult) setEvalResult(state.evalResult)
        if (Array.isArray(state.evalHistory) && state.evalHistory.length > 0) {
          setEvalHistory(state.evalHistory)
        } else if (legacyHistory.length > 0) {
          setEvalHistory(legacyHistory)
        }
      } else if (legacyHistory.length > 0) {
        setEvalHistory(legacyHistory)
      }
      evalHydratedRef.current = true
    })()
    return () => {
      active = false
    }
  }, [])

  // Persist evalHistory & expression updates to user-scoped local + cloud workspace store
  const saveEvalHistory = (
    next: { expr: string; result: string; action: string }[],
    nextResult?: { expr: string; result: string; latex?: string; source: string } | null,
    nextExpr?: string,
    nextAction?: 'evaluate' | 'simplify' | 'derivative'
  ) => {
    setEvalHistory(next)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('unistudy_eval_history', JSON.stringify(next))
      } catch {}
    }
    void saveWorkspaceState<MathEvaluatorWorkspaceState>(
      'math_evaluator',
      {
        evalExpr: nextExpr ?? evalExpr,
        evalAction: nextAction ?? evalAction,
        evalResult: nextResult !== undefined ? nextResult : evalResult,
        evalHistory: next,
      },
      { immediate: true }
    )
  }

  const handleRunMathJSEval = async (overrideExpr?: string, overrideAction?: 'evaluate' | 'simplify' | 'derivative') => {
    const exprToRun = (overrideExpr || evalExpr).trim()
    const actionToRun = overrideAction || evalAction
    if (!exprToRun) return

    setIsEvaluating(true)
    setEvalError(null)
    try {
      const res = await fetch('/api/mathjs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expr: exprToRun,
          action: actionToRun,
          variable: 'x',
        }),
      })
      const data = await res.json()
      if (data.success && data.result) {
        const nextResult = {
          expr: exprToRun,
          result: data.result,
          latex: data.latex,
          source: data.source || 'MathJS API',
        }
        setEvalResult(nextResult)
        const nextHist = [
          { expr: exprToRun, result: data.result, action: actionToRun },
          ...evalHistory.filter((p) => p.expr !== exprToRun).slice(0, 14),
        ]
        saveEvalHistory(nextHist, nextResult, exprToRun, actionToRun)
      } else {
        setEvalError(extractErrorMessage(data?.error, 'Failed to evaluate expression'))
      }
    } catch (err: any) {
      setEvalError(err?.message || 'Network error evaluating expression')
    } finally {
      setIsEvaluating(false)
    }
  }

  const [problem, setProblem] = useState('')
  const [mathViewMode, setMathViewMode] = useState<'preview' | 'edit'>('preview')
  const [subject, setSubject] = useState<string>('Mathematics')
  const [level, setLevel] = useState<string>('Undergraduate')
  const [keypadCat, setKeypadCat] = useState<KeypadCategory>('calculus')
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [imageMime, setImageMime] = useState('image/png')
  const [extractedForImage, setExtractedForImage] = useState<string | null>(null)
  const [isComputing, setIsComputing] = useState(false)
  const [isExtracting, setIsExtracting] = useState(false)
  const [result, setResult] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [history, setHistory] = useState<SolvedHistoryEntry[]>([])
  const [drawerTab, setDrawerTab] = useState<'examples' | 'history'>('examples')

  const endRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Hydrate Math Solver history & active problem/result across refresh and login sessions
  useEffect(() => {
    let active = true
    void (async () => {
      const { state } = await hydrateWorkspaceState<MathSolverWorkspaceState>({
        scope: 'math_solver',
        merge: (local, remote, localAt, remoteAt) => {
          const primary = remoteAt >= localAt ? (remote || local || {}) : (local || remote || {})
          return {
            ...primary,
            history: mergeSolverHistory(local?.history, remote?.history),
          }
        },
      })
      if (!active) return
      if (state) {
        if (Array.isArray(state.history) && state.history.length > 0) {
          setHistory(state.history)
        }
        if (typeof state.problem === 'string' && state.problem && !problem) {
          setProblem(state.problem)
        }
        if (typeof state.subject === 'string' && state.subject) {
          setSubject(state.subject)
        }
        if (typeof state.level === 'string' && state.level) {
          setLevel(state.level)
        }
        if (typeof state.result === 'string' && state.result && !result) {
          setResult(state.result)
        }
        if (state.drawerTab === 'history' || state.drawerTab === 'examples') {
          setDrawerTab(state.drawerTab)
        }
      }
      solverHydratedRef.current = true
    })()
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Persist Math Solver state (debounced) whenever problem/subject/level/drawerTab/result/history updates
  useEffect(() => {
    if (!solverHydratedRef.current || isComputing) return
    void saveWorkspaceState<MathSolverWorkspaceState>(
      'math_solver',
      {
        problem,
        subject,
        level,
        result,
        drawerTab,
        history,
      },
      { debounceMs: 700 }
    )
  }, [problem, subject, level, result, drawerTab, history, isComputing])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [result])

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current
    if (!el) {
      setProblem((prev) => (prev ? `${prev} ${snippet}` : snippet))
      return
    }
    const start = el.selectionStart ?? problem.length
    const end = el.selectionEnd ?? problem.length
    const next = `${problem.slice(0, start)}${snippet}${problem.slice(end)}`
    setProblem(next)
    requestAnimationFrame(() => {
      el.focus()
      const caret = start + snippet.length
      el.setSelectionRange(caret, caret)
    })
  }

  const handleImageFile = (file: File | null | undefined) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setError('Please upload a valid PNG, JPEG, or WebP image.')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Image exceeds 10 MB. Please upload a smaller screenshot.')
      return
    }
    setError(null)
    setExtractedForImage(null)
    const reader = new FileReader()
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : null
      if (!rawDataUrl) return

      // Compress large images (>1 MB) or non-standard image MIME types via canvas
      const isStandardMime = /^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)
      if (file.size <= 1_000_000 && isStandardMime) {
        setImageMime(file.type === 'image/jpg' ? 'image/jpeg' : file.type)
        setImagePreview(rawDataUrl)
        return
      }

      const img = new window.Image()
      img.onload = () => {
        try {
          const maxDim = 1600
          let width = img.naturalWidth || img.width
          let height = img.naturalHeight || img.height
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height)
            width = Math.max(1, Math.round(width * ratio))
            height = Math.max(1, Math.round(height * ratio))
          }
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          const ctx = canvas.getContext('2d')
          if (!ctx) {
            setImageMime('image/jpeg')
            setImagePreview(rawDataUrl)
            return
          }
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, width, height)
          ctx.drawImage(img, 0, 0, width, height)
          const compressed = canvas.toDataURL('image/jpeg', 0.85)
          setImageMime('image/jpeg')
          setImagePreview(compressed)
        } catch {
          setImageMime('image/jpeg')
          setImagePreview(rawDataUrl)
        }
      }
      img.onerror = () => {
        setImageMime('image/jpeg')
        setImagePreview(rawDataUrl)
      }
      img.src = rawDataUrl
    }
    reader.readAsDataURL(file)
  }

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items
    if (!items) return
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        e.preventDefault()
        handleImageFile(item.getAsFile())
        break
      }
    }
  }

  const handleExtractFromImage = async () => {
    if (!imagePreview || isExtracting) return
    setIsExtracting(true)
    setError(null)
    try {
      const extractedText = await extractMathFromImage({
        imageBase64: imagePreview,
        mimeType: imageMime,
        mode: 'math',
      })
      setProblem(extractedText)
      setExtractedForImage(imagePreview)
      setMathViewMode('preview')
      toast.success('Question extracted from image!')
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not extract mathematical text from image.'
      )
    } finally {
      setIsExtracting(false)
    }
  }

  async function runSolve(problemOverride?: string) {
    let activeProblem = (problemOverride ?? problem).trim()
    if (!activeProblem && !imagePreview) return

    setError(null)
    setCopied(false)

    // When an image is attached (and no preset override was clicked), always extract the exact question text first before solving
    if (
      imagePreview &&
      problemOverride === undefined &&
      (!activeProblem || extractedForImage !== imagePreview)
    ) {
      setIsExtracting(true)
      try {
        const extractedText = await extractMathFromImage({
          imageBase64: imagePreview,
          mimeType: imageMime,
          mode: 'math',
        })
        if (extractedText) {
          activeProblem = extractedText
          setProblem(extractedText)
          setExtractedForImage(imagePreview)
          setMathViewMode('preview')
          toast.success('Question extracted from image — solving step-by-step...')
        }
      } catch (ocrErr: unknown) {
        if (!activeProblem) {
          console.warn('[MathSolver] Pre-extraction warning, falling back to inline vision solve:', ocrErr)
        }
      } finally {
        setIsExtracting(false)
      }
    }

    if (problemOverride !== undefined) {
      setProblem(problemOverride)
    }

    setIsComputing(true)
    setResult('')

    try {
      const finalOutput = await solveMathProblemStream({
        problem: activeProblem,
        subject,
        level,
        imageBase64: imagePreview,
        mimeType: imageMime,
        onChunk: (fullText) => setResult(fullText),
        onExtractedText: (extracted) => {
          if (extracted && !activeProblem) {
            activeProblem = extracted
            setProblem(extracted)
            if (imagePreview) setExtractedForImage(imagePreview)
          }
        },
      })

      if (finalOutput && finalOutput.trim()) {
        const entry: SolvedHistoryEntry = {
          id: `${Date.now()}`,
          problem: activeProblem || 'Image Question',
          subject,
          level,
          result: finalOutput,
          timestamp: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
          createdAt: Date.now(),
        }
        setHistory((prev) => {
          const nextHistory = mergeSolverHistory([entry], prev)
          void saveWorkspaceState<MathSolverWorkspaceState>(
            'math_solver',
            {
              problem: activeProblem || 'Image Question',
              subject,
              level,
              result: finalOutput,
              drawerTab,
              history: nextHistory,
            },
            { immediate: true }
          )
          return nextHistory
        })
      }
    } catch (err: unknown) {
      console.error(err)
      setError(err instanceof Error ? err.message : 'Failed to compute problem')
    } finally {
      setIsComputing(false)
    }
  }

  const handleCopyResult = async () => {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard unavailable
    }
  }

  const handleReset = () => {
    setProblem('')
    setImagePreview(null)
    setExtractedForImage(null)
    setResult('')
    setError(null)
    setCopied(false)
  }

  return (
    <div className="max-w-[1380px] mx-auto pb-10 space-y-5">
      {/* Studio Command Header */}
      <header className="rounded-2xl border border-border/80 bg-card p-5 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="font-mono uppercase tracking-wider text-[11px] text-primary font-semibold">
              Course Computation Suite
            </span>
            <span aria-hidden="true">/</span>
            <span>CAS + Vision + Cartesian Geometry</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground flex items-center gap-2.5">
            <Calculator className="w-6 h-6 text-primary" strokeWidth={1.75} />
            Math Solver &amp; Graph Studio
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {history.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground font-mono tabular-nums">
              <Clock className="w-3.5 h-3.5 text-primary" />
              {history.length} solved in session
            </span>
          ) : null}

          <div className="inline-flex flex-wrap rounded-xl border border-border bg-muted/40 p-1 gap-0.5">
            {[
              { id: 'solver' as const, label: 'Math Solver', icon: Calculator },
              { id: 'graph' as const, label: 'Graph Plotter', icon: LineChart },
              { id: 'evaluator' as const, label: 'MathJS Evaluator', icon: Cpu },
              { id: 'formulas' as const, label: 'Formulas', icon: Sigma },
              { id: 'constants' as const, label: 'Constants', icon: Atom },
            ].map((tab) => {
              const Icon = tab.icon
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer',
                    activeTab === tab.id
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Icon className="w-3.5 h-3.5 text-primary" />
                  {tab.label}
                </button>
              )
            })}
          </div>
        </div>
      </header>

      {activeTab === 'graph' ? (
        <GraphPlotter fullHeight />
      ) : activeTab === 'evaluator' ? (
        /* MathJS Expression Evaluator Studio */
        <div className="rounded-2xl border border-border/80 bg-card p-6 shadow-xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-border/70">
            <div>
              <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
                <Cpu className="w-5 h-5 text-primary" />
                MathJS Expression Evaluator Console
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Execute calculations, symbolic simplifications, matrix algebra, and derivatives via MathJS API with exact precision.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setActiveTab('solver')}
                className="text-xs cursor-pointer"
              >
                Open Math Solver
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Console (7 cols) */}
            <div className="lg:col-span-7 space-y-4">
              <div className="rounded-xl border border-border bg-background p-4 space-y-3 shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-foreground font-mono">EXPRESSION INPUT</span>
                  <div className="flex items-center gap-1">
                    {(['evaluate', 'simplify', 'derivative'] as const).map((act) => (
                      <button
                        key={act}
                        type="button"
                        onClick={() => {
                          setEvalAction(act)
                          handleRunMathJSEval(evalExpr, act)
                        }}
                        className={cn(
                          'text-[10px] font-mono px-2 py-0.5 rounded capitalize transition-colors cursor-pointer',
                          evalAction === act
                            ? 'bg-primary text-primary-foreground font-bold shadow-xs'
                            : 'bg-muted/70 text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {act}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={evalExpr}
                    onChange={(e) => setEvalExpr(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        handleRunMathJSEval()
                      }
                    }}
                    placeholder="e.g. derivative('x^3 + 2*x', 'x') or 2 * speedOfLight"
                    className="flex-1 font-mono text-sm bg-muted/30 border border-border rounded-xl px-3.5 py-2.5 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
                  />
                  <Button
                    onClick={() => handleRunMathJSEval()}
                    disabled={isEvaluating || !evalExpr.trim()}
                    className="h-10 px-4 text-xs font-semibold gap-1.5 cursor-pointer"
                  >
                    {isEvaluating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                    Evaluate
                  </Button>
                </div>

                {evalError && (
                  <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-600 font-mono flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{evalError}</span>
                  </div>
                )}

                {/* Quick Expression Presets */}
                <div className="pt-2 border-t border-border/60 space-y-2">
                  <span className="text-[10px] font-mono uppercase text-muted-foreground tracking-wider block">
                    Quick Evaluator Presets:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: 'Derivative d/dx', expr: 'derivative("x^4 - 3*x^2 + 5*x", "x")', act: 'derivative' as const },
                      { label: 'Simplify Poly', expr: 'simplify("2*x + 5*x + 3*y - y + 10")', act: 'simplify' as const },
                      { label: 'Matrix Det', expr: 'det([[1, 2, 3], [0, 4, 5], [1, 0, 6]])', act: 'evaluate' as const },
                      { label: 'Matrix Inverse', expr: 'inv([[4, 7], [2, 6]])', act: 'evaluate' as const },
                      { label: 'Light Speed in 1h', expr: 'speedOfLight * 1 hour to km', act: 'evaluate' as const },
                      { label: 'Photon Energy', expr: 'planckConstant * 5e14 Hz to eV', act: 'evaluate' as const },
                    ].map((preset, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setEvalExpr(preset.expr)
                          setEvalAction(preset.act)
                          handleRunMathJSEval(preset.expr, preset.act)
                        }}
                        className="text-[11px] font-mono px-2.5 py-1 rounded-lg border border-border/70 bg-muted/20 hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Live Output Card */}
              {evalResult && (
                <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-3 animate-in fade-in">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-bold text-primary">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Evaluated Result</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-primary/10 text-primary uppercase font-bold border border-primary/20">
                        {evalResult.source}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          insertSnippet(evalResult.result)
                          setActiveTab('solver')
                          toast.success('Inserted into Math Solver')
                        }}
                        className="h-7 text-xs gap-1 text-primary cursor-pointer"
                      >
                        <ArrowRight size={13} />
                        Insert to Solver
                      </Button>
                    </div>
                  </div>

                  <div className="bg-card p-3 rounded-xl border border-border text-sm font-mono space-y-1">
                    <p className="text-xs text-muted-foreground">{evalResult.expr} =</p>
                    <p className="text-base font-bold text-foreground break-all">{evalResult.result}</p>
                  </div>
                </div>
              )}
            </div>

            {/* Right History & Tools (5 cols) */}
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-xl border border-border bg-card p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-foreground font-mono flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-primary" />
                    RECENT EVALUATIONS
                  </h3>
                  {evalHistory.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setEvalHistory([])}
                      className="h-6 text-[10px] text-muted-foreground cursor-pointer"
                    >
                      Clear
                    </Button>
                  )}
                </div>

                <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                  {evalHistory.map((h, i) => (
                    <div
                      key={i}
                      className="p-2.5 rounded-lg border border-border/70 bg-muted/20 hover:bg-muted/40 transition-colors text-xs font-mono space-y-1 group"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] text-muted-foreground uppercase">{h.action}</span>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="h-5 w-5 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                          onClick={() => {
                            setEvalExpr(h.expr)
                            setEvalAction(h.action as any)
                            handleRunMathJSEval(h.expr, h.action as any)
                          }}
                          title="Re-run"
                        >
                          <RotateCcw size={11} />
                        </Button>
                      </div>
                      <p className="text-muted-foreground truncate">{h.expr}</p>
                      <p className="text-foreground font-bold truncate">{h.result}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : activeTab === 'formulas' ? (
        /* Formula Library Studio */
        <div className="rounded-2xl border border-border/80 bg-card p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-border/70">
            <div>
              <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
                <Sigma className="w-5 h-5 text-primary" />
                Dynamic Formulas Library (MathJS Verified)
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Explore mathematical formulas, compute derivatives, simplify expressions, and insert directly into your problem solver.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveTab('solver')}
              className="text-xs cursor-pointer"
            >
              Back to Solver
            </Button>
          </div>
          <div className="max-w-2xl h-[560px]">
            <FormulaLibrary
              onCopy={(f) => {
                insertSnippet(f)
                setActiveTab('solver')
                toast.success('Formula inserted into problem solver')
              }}
            />
          </div>
        </div>
      ) : activeTab === 'constants' ? (
        /* Constants Panel Studio */
        <div className="rounded-2xl border border-border/80 bg-card p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-border/70">
            <div>
              <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
                <Atom className="w-5 h-5 text-primary" />
                Scientific &amp; Mathematical Constants (MathJS Evaluated)
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                All physical CODATA and mathematical constants evaluated dynamically with standard SI dimensional units.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveTab('solver')}
              className="text-xs cursor-pointer"
            >
              Back to Solver
            </Button>
          </div>
          <div className="max-w-2xl h-[560px]">
            <ConstantsPanel
              onCopy={(c) => {
                insertSnippet(c)
                setActiveTab('solver')
                toast.success('Constant value inserted into problem solver')
              }}
            />
          </div>
        </div>
      ) : (
        /* Dual-Pane Symbolab x WolframAlpha Solver Studio */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Workbench: Problem Editor, Math Keypad, Templates & History (5 cols) */}
          <div className="lg:col-span-5 space-y-4">
            <section className="rounded-2xl border border-border/80 bg-card p-4 shadow-xs space-y-3.5">
              {/* Context Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/60">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    aria-label="Math Subject"
                    className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs font-medium outline-none cursor-pointer"
                  >
                    {MATH_SUBJECTS.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                  <select
                    value={level}
                    onChange={(e) => setLevel(e.target.value)}
                    aria-label="Academic Level"
                    className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs font-medium outline-none cursor-pointer"
                  >
                    {MATH_LEVELS.map((lv) => (
                      <option key={lv} value={lv}>{lv}</option>
                    ))}
                  </select>
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleReset}
                  className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 mr-1" />
                  Clear
                </Button>
              </div>

              {/* Image Preview Strip */}
              {imagePreview ? (
                <div className="flex items-center justify-between gap-2 bg-muted/40 border border-border rounded-xl px-3 py-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Image
                      src={imagePreview}
                      alt="Math problem screenshot"
                      width={40}
                      height={40}
                      unoptimized
                      className="h-10 w-10 rounded-lg object-cover border border-border"
                    />
                    <span className="text-xs font-medium text-foreground truncate">Question image attached</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleExtractFromImage}
                      disabled={isExtracting}
                      className="h-8 text-xs px-2.5 gap-1.5"
                      title="Transcribe mathematical problem from image into input"
                    >
                      {isExtracting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ScanLine className="w-3.5 h-3.5 text-primary" />
                      )}
                      Extract Question
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => {
                        setImagePreview(null)
                        setExtractedForImage(null)
                      }}
                      aria-label="Remove attached image"
                      className="cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              ) : null}

              {/* Extracted Problem & Formula Card (when image is attached or question was extracted) */}
              {imagePreview || extractedForImage ? (
                <div className="rounded-xl border border-border/80 bg-muted/20 p-3.5 space-y-3 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-[#00004E] text-white border border-[#D89A06] shadow-xs">
                      <ScanLine className="w-3.5 h-3.5 text-[#D89A06]" />
                      Extracted Question (OCR)
                    </span>

                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setMathViewMode('preview')}
                          className={cn(
                            'px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer',
                            mathViewMode === 'preview'
                              ? 'bg-[#00004E] text-white shadow-xs'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          Math Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => setMathViewMode('edit')}
                          className={cn(
                            'px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer',
                            mathViewMode === 'edit'
                              ? 'bg-[#00004E] text-white shadow-xs'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          Edit Text
                        </button>
                      </div>

                      {problem.trim() ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            void navigator.clipboard.writeText(problem)
                            toast.success('Question text copied')
                          }}
                          className="h-7 px-2 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                          title="Copy extracted question"
                        >
                          <Copy className="w-3 h-3 mr-1" />
                          Copy
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {/* Rendered KaTeX Math Preview View */}
                  {mathViewMode === 'preview' && problem.trim() ? (
                    <div className="rounded-lg border border-border/80 bg-background/90 p-3.5 text-xs leading-relaxed text-foreground prose prose-sm dark:prose-invert max-w-none overflow-x-auto min-h-[96px] space-y-1.5">
                      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
                        {problem}
                      </ReactMarkdown>
                    </div>
                  ) : null}

                  {/* Raw Editable Textarea */}
                  {(mathViewMode === 'edit' || !problem.trim()) ? (
                    <div className="space-y-1.5">
                      <label htmlFor="math-problem-input" className="block text-[10px] font-mono uppercase tracking-wider text-muted-foreground font-semibold">
                        Edit Question Text or Add Sub-Parts
                      </label>
                      <textarea
                        id="math-problem-input"
                        ref={textareaRef}
                        value={problem}
                        onChange={(e) => setProblem(e.target.value)}
                        onPaste={handlePaste}
                        placeholder="Extracted mathematical text will appear here... you can edit or add notes."
                        rows={4}
                        className="w-full resize-y min-h-[108px] rounded-lg border border-border bg-background p-3 text-xs font-mono outline-none focus:border-primary/60 placeholder:text-muted-foreground/70"
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault()
                            void runSolve()
                          }
                        }}
                      />
                    </div>
                  ) : null}
                </div>
              ) : (
                /* Standard Equation / Natural Language Input (when no image attached) */
                <div className="space-y-2">
                  <label htmlFor="math-problem-input" className="block text-[11px] font-mono uppercase tracking-wider text-muted-foreground font-semibold">
                    Problem Statement or Equation
                  </label>
                  <textarea
                    id="math-problem-input"
                    ref={textareaRef}
                    value={problem}
                    onChange={(e) => setProblem(e.target.value)}
                    onPaste={handlePaste}
                    placeholder="Type equations, calculus, matrices, statistics, word problems, or paste a screenshot (Ctrl+V)..."
                    rows={4}
                    className="w-full resize-y min-h-[108px] rounded-xl border border-border bg-background p-3 text-sm outline-none focus:border-primary/60 placeholder:text-muted-foreground/70"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        void runSolve()
                      }
                    }}
                  />
                </div>
              )}

              {/* Submit + Image Upload Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      handleImageFile(e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-9 text-xs gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    Upload Question Photo
                  </Button>
                </div>

                <Button
                  type="button"
                  size="sm"
                  onClick={() => void runSolve()}
                  disabled={isComputing || isExtracting || (!problem.trim() && !imagePreview)}
                  className="h-9 px-4 text-xs font-semibold bg-[#00004E] dark:bg-[#D89A06] dark:text-[#00004E] hover:bg-[#00003E] dark:hover:bg-[#C28905] text-white gap-1.5 cursor-pointer"
                >
                  {isExtracting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Extracting Question...
                    </>
                  ) : isComputing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Solving...
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      Solve Step-by-Step
                    </>
                  )}
                </Button>
              </div>
            </section>

            {/* Tabbed Symbolab-Style Syntax Keypad */}
            <section className="rounded-2xl border border-border/80 bg-card p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground font-semibold flex items-center gap-1.5">
                  <FunctionSquare className="w-3.5 h-3.5 text-primary" />
                  Math Input Keypad
                </span>
                <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-[11px]">
                  {(Object.keys(MATH_KEYPAD) as KeypadCategory[]).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setKeypadCat(cat)}
                      className={cn(
                        'px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer',
                        keypadCat === cat
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {MATH_KEYPAD[cat].label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {MATH_KEYPAD[keypadCat].keys.map((item) => (
                  <button
                    key={item.display}
                    type="button"
                    onClick={() => insertSnippet(item.insert)}
                    className="rounded-lg border border-border/80 bg-muted/25 hover:bg-muted/70 hover:border-primary/40 py-2 px-2 font-mono text-xs font-medium text-foreground transition-colors cursor-pointer active:scale-[0.98]"
                  >
                    {item.display}
                  </button>
                ))}
              </div>
            </section>

            {/* Tabbed Examples & Recent History Card */}
            <section className="rounded-2xl border border-border/80 bg-card p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setDrawerTab('examples')}
                    className={cn(
                      'px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer',
                      drawerTab === 'examples'
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    Examples
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerTab('history')}
                    className={cn(
                      'px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer tabular-nums',
                      drawerTab === 'history'
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    Recent ({history.length})
                  </button>
                </div>
              </div>

              {drawerTab === 'examples' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {EXAMPLE_PROBLEMS.map((ex) => (
                    <button
                      key={ex.tag}
                      type="button"
                      onClick={() => void runSolve(ex.text)}
                      disabled={isComputing}
                      className="text-left rounded-xl border border-border/70 bg-muted/25 hover:bg-muted/60 hover:border-foreground/30 p-2.5 transition-colors cursor-pointer"
                    >
                      <div className="text-[10px] font-mono font-semibold uppercase tracking-wider text-[#00004E] dark:text-[#D89A06]">
                        {ex.tag}
                      </div>
                      <div className="text-xs text-foreground font-medium line-clamp-1 mt-0.5">
                        {ex.text}
                      </div>
                    </button>
                  ))}
                </div>
              ) : history.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">
                  Solved problems in this session appear here.
                </p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {history.map((entry) => (
                    <li key={entry.id} className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setProblem(entry.problem)
                          setSubject(entry.subject)
                          setLevel(entry.level)
                          setResult(entry.result)
                          setError(null)
                        }}
                        className="flex-1 min-w-0 text-left flex items-center justify-between gap-2 group cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-foreground group-hover:text-primary truncate">
                            {entry.problem}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {entry.subject} · {entry.level}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                          {entry.timestamp}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHistory((prev) => {
                            const next = prev.filter((item) => item.id !== entry.id)
                            void saveWorkspaceState<MathSolverWorkspaceState>(
                              'math_solver',
                              { problem, subject, level, result, drawerTab, history: next },
                              { immediate: true }
                            )
                            return next
                          })
                        }}
                        aria-label="Remove solved problem from history"
                        className="p-1 text-muted-foreground hover:text-destructive cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Right Pane: Wolfram-Style Computation Output & Inspector (7 cols) */}
          <section className="lg:col-span-7 rounded-2xl border border-border/80 bg-card shadow-xs flex flex-col min-h-[580px]">
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-border/70">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-foreground">Step-by-Step Derivation</span>
                <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {subject} · {level}
                </span>
                {isComputing ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-mono font-semibold text-primary">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Computing
                  </span>
                ) : result ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="w-3 h-3" />
                    Ready
                  </span>
                ) : null}
              </div>

              {result ? (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setActiveTab('graph')}
                    className="h-7 px-2.5 text-xs gap-1.5 cursor-pointer"
                  >
                    <LineChart className="w-3.5 h-3.5 text-[#D89A06]" />
                    Plot in Graph Studio →
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleCopyResult()}
                    className="h-7 px-2.5 text-xs gap-1.5 cursor-pointer"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy LaTeX
                      </>
                    )}
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="flex-1 p-5 sm:p-6 overflow-y-auto">
              {error ? (
                <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 flex items-start gap-3 text-destructive">
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                  <div className="space-y-1 text-sm">
                    <p className="font-semibold">Computation failed</p>
                    <p className="text-xs opacity-90">{error}</p>
                  </div>
                </div>
              ) : null}

              {!result && !isComputing && !error ? (
                <div className="space-y-6 py-4">
                  {/* Visual Specimen: Rendered KaTeX + SVG Curve Preview */}
                  <div className="rounded-2xl border border-border/70 bg-muted/20 p-5 space-y-4">
                    <div className="flex items-center justify-between text-xs font-mono text-muted-foreground">
                      <span>SPECIMEN DERIVATION</span>
                      <button
                        type="button"
                        onClick={() => void runSolve('Find the derivative and stationary points of x^3 - 3*x')}
                        className="text-[#00004E] dark:text-[#D89A06] font-semibold hover:underline cursor-pointer"
                      >
                        Run this example →
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                      <div className="md:col-span-7 space-y-2 text-xs text-foreground prose prose-sm dark:prose-invert max-w-none">
                        <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
                          {`$$f(x) = x^3 - 3x \\implies f'(x) = 3x^2 - 3 = 3(x-1)(x+1)$$`}
                        </ReactMarkdown>
                        <p className="text-xs text-muted-foreground not-prose">
                          Stationary extrema at <code className="font-mono">x = -1</code> (local max) and{' '}
                          <code className="font-mono">x = 1</code> (local min).
                        </p>
                      </div>

                      <div className="md:col-span-5 rounded-xl border border-border/70 bg-background p-3">
                        <svg viewBox="0 0 180 100" className="w-full h-24">
                          <line x1="10" y1="50" x2="170" y2="50" stroke="currentColor" strokeOpacity="0.2" strokeWidth="1" />
                          <line x1="90" y1="10" x2="90" y2="90" stroke="currentColor" strokeOpacity="0.2" strokeWidth="1" />
                          <path
                            d="M 35 88 C 60 12, 75 18, 90 50 C 105 82, 120 88, 145 12"
                            fill="none"
                            stroke="#00004E"
                            className="dark:stroke-[#D89A06]"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                          />
                          <circle cx="66" cy="24" r="3.5" fill="#D89A06" />
                          <circle cx="114" cy="76" r="3.5" fill="#10B981" />
                        </svg>
                      </div>
                    </div>
                  </div>

                  <p className="text-xs text-center text-muted-foreground max-w-md mx-auto">
                    Type an equation on the left, click a keypad operator, or paste a question screenshot (<code className="font-mono">Ctrl+V</code>) to see every step.
                  </p>
                </div>
              ) : null}

              {result && problem.trim() ? (
                <div className="mb-5 rounded-xl border border-border/80 bg-muted/20 p-3.5 space-y-1.5 shadow-2xs">
                  <div className="flex items-center justify-between text-[11px] font-mono font-semibold uppercase tracking-wider text-primary">
                    <span className="flex items-center gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-primary" /> Problem Statement (All Parts)
                    </span>
                    {imagePreview ? (
                      <span className="text-[10px] bg-[#00004E] text-white border border-[#D89A06] px-2 py-0.5 rounded font-mono font-bold">
                        Image Grounded
                      </span>
                    ) : null}
                  </div>
                  <div className="text-xs text-foreground prose prose-sm dark:prose-invert max-w-none leading-relaxed overflow-x-auto">
                    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
                      {problem}
                    </ReactMarkdown>
                  </div>
                </div>
              ) : null}

              {result ? (
                <div className="prose prose-slate dark:prose-invert max-w-none w-full prose-headings:text-primary prose-headings:font-bold prose-strong:text-foreground prose-li:my-1 prose-p:leading-relaxed">
                  <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
                    {result}
                  </ReactMarkdown>
                </div>
              ) : null}

              {isComputing && !result ? (
                <div className="flex items-center gap-2.5 text-primary font-medium py-8 justify-center text-sm">
                  <Loader2 className="animate-spin w-4 h-4" />
                  Running CAS check and generating step-by-step working...
                </div>
              ) : null}
              <div ref={endRef} />
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
