'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  RefreshCw,
  Printer,
  Download,
  ZoomIn,
  ZoomOut,
  AlertCircle,
  BookOpen,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import {
  computeMindMapLayout,
  type LectureMindMap,
} from '../../../../../../../../../shared/lib/mindMap';

interface SelectedNodeInfo {
  id: string;
  kind: 'root' | 'branch' | 'leaf';
  label: string;
  detail: string;
  slideRef?: number | null;
}

export default function LectureMindMapPage() {
  const params = useParams();
  const router = useRouter();
  const courseId = String(params.courseId || '');
  const lectureId = String(params.lectureId || '');
  const cacheKey = `unistudy_mindmap_v1_${lectureId}`;

  const [mindMap, setMindMap] = useState<LectureMindMap | null>(null);
  const [loading, setLoading] = useState(true);
  const [regenerating, setRegenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);
  const [selected, setSelected] = useState<SelectedNodeInfo | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const loadMindMap = useCallback(
    async (forceFresh = false) => {
      setErrorMsg(null);
      if (!forceFresh && typeof window !== 'undefined') {
        try {
          const cached = window.localStorage.getItem(cacheKey);
          if (cached) {
            const parsed = JSON.parse(cached) as LectureMindMap;
            if (parsed?.centralTopic && parsed?.branches?.length) {
              setMindMap(parsed);
              setSelected({
                id: 'root',
                kind: 'root',
                label: parsed.centralTopic,
                detail: parsed.summary,
              });
              setLoading(false);
              return;
            }
          }
        } catch {
          // Ignore corrupted cache
        }
      }

      if (forceFresh) setRegenerating(true);
      else setLoading(true);

      try {
        const slidesData = await apiFetch(`/lectures/${lectureId}/slides`);
        if (!Array.isArray(slidesData) || slidesData.length === 0) {
          throw new Error('No slide text available to build a Mind Map.');
        }

        const slidesText = slidesData
          .map(
            (s: any, idx: number) =>
              `[Slide ${s.slide_number || idx + 1}] ${String(s.raw_text || s.explanation || '').trim()}`
          )
          .filter((t: string) => t.length > 12)
          .join('\n\n');

        const res = await fetch('/api/ai/mind-map', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slidesText }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || 'Could not generate Mind Map.');
        }
        if (data?.mindMap) {
          setMindMap(data.mindMap);
          setSelected({
            id: 'root',
            kind: 'root',
            label: data.mindMap.centralTopic,
            detail: data.mindMap.summary,
          });
          try {
            window.localStorage.setItem(cacheKey, JSON.stringify(data.mindMap));
          } catch {
            // Best-effort cache
          }
          if (forceFresh) toast.success('Mind Map regenerated.');
        }
      } catch (err: any) {
        const msg = err?.message || 'Failed to build Mind Map.';
        setErrorMsg(msg);
        toast.error(msg);
      } finally {
        setLoading(false);
        setRegenerating(false);
      }
    },
    [cacheKey, lectureId]
  );

  useEffect(() => {
    void loadMindMap(false);
  }, [loadMindMap]);

  const layout = useMemo(() => (mindMap ? computeMindMapLayout(mindMap) : null), [mindMap]);

  const handleExportSvg = () => {
    if (!svgRef.current || !mindMap) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgRef.current);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${mindMap.centralTopic.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-mind-map.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="max-w-[1380px] mx-auto p-6 space-y-6">
        <div className="flex items-center justify-between">
          <Skeleton className="h-9 w-36 rounded-lg" />
          <Skeleton className="h-9 w-48 rounded-lg" />
        </div>
        <Skeleton className="h-[520px] w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="max-w-[1380px] mx-auto pb-12 px-4 sm:px-6 space-y-6">
      {/* Top Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-4 print:hidden">
        <div className="flex items-center gap-3 min-w-0">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => router.back()}
            className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 mr-1" />
            Back
          </Button>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-semibold text-[#00004E] dark:text-white truncate">
              {mindMap?.centralTopic || 'Lecture Mind Map'}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-border bg-background">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(70, z - 15))}
              className="p-1.5 text-muted-foreground hover:text-foreground cursor-pointer"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 text-[11px] font-mono tabular-nums text-foreground">
              {zoom}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(145, z + 15))}
              className="p-1.5 text-muted-foreground hover:text-foreground cursor-pointer"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <Button
            variant="outline"
            size="sm"
            disabled={regenerating}
            onClick={() => void loadMindMap(true)}
            className="h-8 text-xs font-medium cursor-pointer"
          >
            <RefreshCw className={cn('w-3.5 h-3.5 mr-1.5', regenerating && 'animate-spin')} />
            Regenerate
          </Button>

          <Button
            variant="outline"
            size="sm"
            disabled={!mindMap}
            onClick={handleExportSvg}
            className="h-8 text-xs font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 mr-1.5" />
            SVG
          </Button>

          <Button
            size="sm"
            disabled={!mindMap}
            onClick={() => window.print()}
            className="h-8 text-xs font-semibold bg-[#00004E] text-white hover:bg-[#00003E] dark:bg-[#D89A06] dark:text-[#00004E] cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 mr-1.5" />
            Print PDF
          </Button>
        </div>
      </header>

      {errorMsg && !mindMap ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-sm text-destructive">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => void loadMindMap(true)}>
            Retry
          </Button>
        </div>
      ) : null}

      {mindMap && layout && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Interactive SVG Canvas */}
          <div className="lg:col-span-9 rounded-xl border border-border/80 bg-card overflow-auto">
            <div
              className="min-w-[820px] p-4 flex items-center justify-center"
              style={{
                transform: `scale(${zoom / 100})`,
                transformOrigin: 'top left',
              }}
            >
              <svg
                ref={svgRef}
                viewBox={`0 0 ${layout.width} ${layout.height}`}
                className="w-full h-auto select-none"
                role="img"
                aria-label={`Mind map for ${mindMap.centralTopic}`}
              >
                {/* Connector curves */}
                {layout.edges.map((edge) => (
                  <path
                    key={edge.id}
                    d={edge.d}
                    fill="none"
                    stroke={edge.kind === 'primary' ? '#D89A06' : '#94A3B8'}
                    strokeWidth={edge.kind === 'primary' ? 2.2 : 1.4}
                    strokeOpacity={edge.kind === 'primary' ? 0.85 : 0.6}
                  />
                ))}

                {/* Central Topic Node (UPSA Deep Navy) */}
                <g
                  className="cursor-pointer"
                  onClick={() =>
                    setSelected({
                      id: 'root',
                      kind: 'root',
                      label: mindMap.centralTopic,
                      detail: mindMap.summary,
                    })
                  }
                >
                  <rect
                    x={layout.root.x}
                    y={layout.root.y}
                    width={layout.root.width}
                    height={layout.root.height}
                    rx={12}
                    fill="#00004E"
                    stroke={selected?.id === 'root' ? '#D89A06' : '#00004E'}
                    strokeWidth={selected?.id === 'root' ? 3 : 1.5}
                  />
                  <foreignObject
                    x={layout.root.x + 12}
                    y={layout.root.y + 8}
                    width={layout.root.width - 24}
                    height={layout.root.height - 16}
                  >
                    <div className="w-full h-full flex items-center justify-center text-center text-xs font-bold text-white leading-snug">
                      {mindMap.centralTopic}
                    </div>
                  </foreignObject>
                </g>

                {/* Primary Branches & Child Leaves */}
                {layout.branches.map((branch) => {
                  const branchSelected = selected?.id === branch.id;
                  return (
                    <g key={branch.id}>
                      <g
                        className="cursor-pointer"
                        onClick={() =>
                          setSelected({
                            id: branch.id,
                            kind: 'branch',
                            label: branch.label,
                            detail: branch.summary,
                            slideRef: branch.slideRef,
                          })
                        }
                      >
                        <rect
                          x={branch.x}
                          y={branch.y}
                          width={branch.width}
                          height={branch.height}
                          rx={10}
                          fill={branchSelected ? '#00004E' : '#F8FAFC'}
                          stroke={branchSelected ? '#D89A06' : '#00004E'}
                          strokeWidth={branchSelected ? 2.5 : 1.4}
                        />
                        <foreignObject
                          x={branch.x + 10}
                          y={branch.y + 6}
                          width={branch.width - 20}
                          height={branch.height - 12}
                        >
                          <div
                            className={cn(
                              'w-full h-full flex items-center justify-center text-center text-[11px] font-semibold leading-tight',
                              branchSelected ? 'text-white' : 'text-[#00004E]'
                            )}
                          >
                            {branch.label}
                          </div>
                        </foreignObject>
                      </g>

                      {branch.children.map((leaf) => {
                        const leafSelected = selected?.id === leaf.id;
                        return (
                          <g
                            key={leaf.id}
                            className="cursor-pointer"
                            onClick={() =>
                              setSelected({
                                id: leaf.id,
                                kind: 'leaf',
                                label: leaf.label,
                                detail: leaf.detail,
                                slideRef: leaf.slideRef,
                              })
                            }
                          >
                            <rect
                              x={leaf.x}
                              y={leaf.y}
                              width={leaf.width}
                              height={leaf.height}
                              rx={8}
                              fill={leafSelected ? '#FEF8E7' : '#FFFFFF'}
                              stroke={leafSelected ? '#D89A06' : '#CBD5E1'}
                              strokeWidth={leafSelected ? 2 : 1.1}
                            />
                            <foreignObject
                              x={leaf.x + 10}
                              y={leaf.y + 4}
                              width={leaf.width - 20}
                              height={leaf.height - 8}
                            >
                              <div className="w-full h-full flex items-center justify-center text-center text-[11px] font-medium text-slate-800 leading-tight">
                                {leaf.label}
                              </div>
                            </foreignObject>
                          </g>
                        );
                      })}
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Right Inspector Panel */}
          <aside className="lg:col-span-3 space-y-4 print:hidden">
            <div className="rounded-xl border border-border/80 bg-card p-5 space-y-3">
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                <span>
                  {selected?.kind === 'root'
                    ? 'Core Topic'
                    : selected?.kind === 'branch'
                      ? 'Concept Pillar'
                      : 'Detail Node'}
                </span>
                {selected?.slideRef ? (
                  <span className="text-[#D89A06] font-semibold">Slide {selected.slideRef}</span>
                ) : null}
              </div>

              <h2 className="text-sm font-semibold text-foreground">
                {selected?.label || mindMap.centralTopic}
              </h2>

              <p className="text-xs text-muted-foreground leading-relaxed">
                {selected?.detail || mindMap.summary}
              </p>

              {selected?.slideRef && (
                <Link
                  href={`/dashboard/courses/${courseId}/lectures/${lectureId}?slide=${selected.slideRef}`}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00004E] dark:text-[#D89A06] hover:underline pt-1"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Jump to Slide {selected.slideRef}
                </Link>
              )}
            </div>

            {/* Structured Outline Fallback for Accessibility & Quick Scanning */}
            <div className="rounded-xl border border-border/80 bg-card p-5 space-y-3">
              <p className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                Branches ({mindMap.branches.length})
              </p>
              <div className="divide-y divide-border/60">
                {mindMap.branches.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() =>
                      setSelected({
                        id: b.id,
                        kind: 'branch',
                        label: b.label,
                        detail: b.summary,
                        slideRef: b.slideRef,
                      })
                    }
                    className="w-full py-2 text-left text-xs font-medium text-foreground hover:text-[#00004E] dark:hover:text-[#D89A06] flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate">{b.label}</span>
                    <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                      {b.children.length}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
