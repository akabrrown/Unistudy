import { z } from 'zod';

/**
 * Shared contract and deterministic SVG layout engine for Lecture Mind Maps
 * ("Cartes mentales") — slide-grounded, interactive, and printable.
 */

export const MindMapLeafSchema = z.object({
  id: z.string().min(1).max(60),
  label: z.string().min(2).max(120),
  detail: z.string().min(2).max(400),
  slideRef: z.number().int().min(1).max(2000).nullable().optional(),
});

export const MindMapBranchSchema = z.object({
  id: z.string().min(1).max(60),
  label: z.string().min(2).max(120),
  summary: z.string().min(2).max(320),
  slideRef: z.number().int().min(1).max(2000).nullable().optional(),
  children: z.array(MindMapLeafSchema).min(1).max(6),
});

export const MindMapSchema = z.object({
  centralTopic: z.string().min(2).max(140),
  summary: z.string().min(5).max(400),
  branches: z.array(MindMapBranchSchema).min(2).max(8),
});

export type MindMapLeaf = z.infer<typeof MindMapLeafSchema>;
export type MindMapBranch = z.infer<typeof MindMapBranchSchema>;
export type LectureMindMap = z.infer<typeof MindMapSchema>;

export interface MindMapPromptInput {
  lectureTitle?: string | null;
  courseName?: string | null;
  slidesText: string;
}

export function buildMindMapPrompt(input: MindMapPromptInput): string {
  return [
    'You are an academic visual-learning architect building a clear hierarchical Mind Map (Carte mentale) from university lecture slides.',
    input.courseName ? `COURSE: ${input.courseName}` : '',
    input.lectureTitle ? `LECTURE: ${input.lectureTitle}` : '',
    '',
    'SLIDE CONTENT (ground every concept strictly in these slides and cite slideRef numbers when present):',
    String(input.slidesText || '').slice(0, 18000),
    '',
    'REQUIREMENTS:',
    '1. centralTopic: Concise core title of the lecture (<= 60 chars).',
    '2. summary: One crisp sentence summarizing the unifying idea.',
    '3. branches: 4 to 6 primary conceptual pillars (each with a short label <= 40 chars, a 1-sentence summary, optional slideRef, and 2 to 4 concrete child nodes).',
    '4. Each child node has a short label (<= 38 chars), a concise exam-ready detail (1-2 sentences), and optional slideRef.',
    '5. Never fabricate concepts absent from the slides.',
    '',
    'Return ONLY valid JSON (no markdown fences, no commentary):',
    JSON.stringify({
      centralTopic: 'Lecture Core Topic',
      summary: 'One sentence summary.',
      branches: [
        {
          id: 'b1',
          label: 'Primary Pillar',
          summary: 'Concise pillar summary.',
          slideRef: 2,
          children: [
            {
              id: 'b1-1',
              label: 'Sub-concept',
              detail: 'Short explanation grounded in slide.',
              slideRef: 2,
            },
          ],
        },
      ],
    }),
  ]
    .filter(Boolean)
    .join('\n');
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(unfenced.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseMindMapPayload(raw: string): LectureMindMap | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  if (Array.isArray(obj.branches)) {
    obj.branches = obj.branches.slice(0, 8).map((b: any, bIdx: number) => {
      const children = Array.isArray(b?.children)
        ? b.children.slice(0, 6).map((c: any, cIdx: number) => ({
            id: String(c?.id || `b${bIdx + 1}-${cIdx + 1}`).trim(),
            label: String(c?.label || '').trim().slice(0, 120),
            detail: String(c?.detail || c?.summary || '').trim().slice(0, 400),
            slideRef:
              Number.isInteger(Number(c?.slideRef)) && Number(c?.slideRef) >= 1
                ? Number(c.slideRef)
                : null,
          }))
        : [];
      return {
        id: String(b?.id || `b${bIdx + 1}`).trim(),
        label: String(b?.label || '').trim().slice(0, 120),
        summary: String(b?.summary || '').trim().slice(0, 320),
        slideRef:
          Number.isInteger(Number(b?.slideRef)) && Number(b?.slideRef) >= 1
            ? Number(b.slideRef)
            : null,
        children,
      };
    });
  }

  const validated = MindMapSchema.safeParse(obj);
  if (!validated.success) return null;
  return validated.data;
}

export interface PositionedLeaf {
  id: string;
  branchId: string;
  label: string;
  detail: string;
  slideRef?: number | null;
  side: 'left' | 'right';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PositionedBranch {
  id: string;
  label: string;
  summary: string;
  slideRef?: number | null;
  side: 'left' | 'right';
  x: number;
  y: number;
  width: number;
  height: number;
  children: PositionedLeaf[];
}

export interface MindMapEdge {
  id: string;
  d: string;
  kind: 'primary' | 'secondary';
}

export interface MindMapLayout {
  width: number;
  height: number;
  root: { x: number; y: number; width: number; height: number; label: string };
  branches: PositionedBranch[];
  edges: MindMapEdge[];
}

/**
 * Deterministic balanced left/right horizontal tree layout for SVG rendering.
 * Guarantees clean spacing with zero overlapping nodes across 2..8 branches.
 */
export function computeMindMapLayout(map: LectureMindMap): MindMapLayout {
  const width = 1240;
  const rootW = 220;
  const rootH = 68;
  const branchW = 200;
  const branchH = 52;
  const leafW = 210;
  const leafH = 44;
  const leafGapY = 16;
  const branchGapY = 30;

  const rightBranches: MindMapBranch[] = [];
  const leftBranches: MindMapBranch[] = [];
  map.branches.forEach((b, idx) => {
    if (idx % 2 === 0) rightBranches.push(b);
    else leftBranches.push(b);
  });

  const blockHeight = (b: MindMapBranch) =>
    Math.max(branchH, b.children.length * leafH + Math.max(0, b.children.length - 1) * leafGapY);

  const sideTotalHeight = (list: MindMapBranch[]) =>
    list.reduce((sum, b) => sum + blockHeight(b), 0) + Math.max(0, list.length - 1) * branchGapY;

  const contentH = Math.max(sideTotalHeight(rightBranches), sideTotalHeight(leftBranches));
  const height = Math.max(520, contentH + 120);
  const centerX = width / 2;
  const centerY = height / 2;

  const branches: PositionedBranch[] = [];
  const edges: MindMapEdge[] = [];

  const bezier = (x1: number, y1: number, x2: number, y2: number) => {
    const mx = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
  };

  const placeSide = (list: MindMapBranch[], side: 'left' | 'right') => {
    const total = sideTotalHeight(list);
    let cursorY = centerY - total / 2;

    const branchX = side === 'right' ? centerX + rootW / 2 + 76 : centerX - rootW / 2 - 76 - branchW;
    const leafX = side === 'right' ? branchX + branchW + 64 : branchX - 64 - leafW;

    for (const b of list) {
      const bH = blockHeight(b);
      const bCenterY = cursorY + bH / 2;
      const bY = bCenterY - branchH / 2;

      const positionedLeaves: PositionedLeaf[] = [];
      const leavesTotalH =
        b.children.length * leafH + Math.max(0, b.children.length - 1) * leafGapY;
      let leafCursorY = bCenterY - leavesTotalH / 2;

      for (const leaf of b.children) {
        const lY = leafCursorY;
        const lCenterY = lY + leafH / 2;
        positionedLeaves.push({
          id: leaf.id,
          branchId: b.id,
          label: leaf.label,
          detail: leaf.detail,
          slideRef: leaf.slideRef,
          side,
          x: leafX,
          y: lY,
          width: leafW,
          height: leafH,
        });

        const bxEdge = side === 'right' ? branchX + branchW : branchX;
        const lxEdge = side === 'right' ? leafX : leafX + leafW;
        edges.push({
          id: `e-${b.id}-${leaf.id}`,
          d: bezier(bxEdge, bCenterY, lxEdge, lCenterY),
          kind: 'secondary',
        });

        leafCursorY += leafH + leafGapY;
      }

      branches.push({
        id: b.id,
        label: b.label,
        summary: b.summary,
        slideRef: b.slideRef,
        side,
        x: branchX,
        y: bY,
        width: branchW,
        height: branchH,
        children: positionedLeaves,
      });

      const rxEdge = side === 'right' ? centerX + rootW / 2 : centerX - rootW / 2;
      const bxEdgeIn = side === 'right' ? branchX : branchX + branchW;
      edges.push({
        id: `e-root-${b.id}`,
        d: bezier(rxEdge, centerY, bxEdgeIn, bCenterY),
        kind: 'primary',
      });

      cursorY += bH + branchGapY;
    }
  };

  placeSide(rightBranches, 'right');
  placeSide(leftBranches, 'left');

  return {
    width,
    height,
    root: {
      x: centerX - rootW / 2,
      y: centerY - rootH / 2,
      width: rootW,
      height: rootH,
      label: map.centralTopic,
    },
    branches,
    edges,
  };
}
