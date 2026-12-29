/**
 * Pure parser that transforms slide explanation Markdown into structured,
 * scannable study cards (Key Idea, Breakdown, Example, Exam Tip, Source Slide)
 * without changing any existing API response format or cached explanations.
 */

export type ExplanationCardKind = 'key_idea' | 'breakdown' | 'example' | 'exam_tip';

export interface ExplanationCard {
  id: string;
  kind: ExplanationCardKind;
  title: string;
  body: string;
}

export interface ParsedSlideExplanation {
  slideNumber: number;
  cards: ExplanationCard[];
}

function classifyHeading(heading: string, index: number): ExplanationCardKind {
  const h = heading.toLowerCase();
  if (/\bexam\b|\btip\b|\btrap\b|\btest\b|takeaway|remember|mistake|watch out|grading/.test(h)) {
    return 'exam_tip';
  }
  if (/example|analogy|illustration|worked|case|scenario|practice|code/.test(h)) {
    return 'example';
  }
  if (index === 0 || /key|core|summary|overview|concept|definition|main|hook|what/.test(h)) {
    return 'key_idea';
  }
  return 'breakdown';
}

export function parseSlideExplanationSections(
  markdown: string,
  slideNumber: number
): ParsedSlideExplanation {
  const text = String(markdown || '').trim();
  if (!text) return { slideNumber, cards: [] };

  // Split by Markdown headings (## or ### or ####) or bold-label lines (**Key Idea:**)
  const lines = text.split(/\r?\n/);
  const blocks: Array<{ heading: string | null; lines: string[] }> = [];
  let current: { heading: string | null; lines: string[] } = { heading: null, lines: [] };

  for (const line of lines) {
    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    const boldHeaderMatch =
      !headingMatch && line.match(/^\*\*(Key\s+\w+|Core\s+\w+|Example|Real-World\s+Example|Worked\s+Example|Exam\s+Tip|Exam\s+Takeaway|Breakdown|Summary|Intuition)[^*]*\*\*:?\s*(.*)$/i);

    if (headingMatch) {
      if (current.heading || current.lines.some((l) => l.trim())) {
        blocks.push(current);
      }
      current = {
        heading: headingMatch[1].replace(/[*_`#]/g, '').trim(),
        lines: [],
      };
    } else if (boldHeaderMatch) {
      if (current.heading || current.lines.some((l) => l.trim())) {
        blocks.push(current);
      }
      const rest = (boldHeaderMatch[2] || '').trim();
      current = {
        heading: boldHeaderMatch[1].trim(),
        lines: rest ? [rest] : [],
      };
    } else {
      current.lines.push(line);
    }
  }
  if (current.heading || current.lines.some((l) => l.trim())) {
    blocks.push(current);
  }

  // If the AI returned pure unstructured paragraphs, split the first paragraph as Key Idea
  if (blocks.length === 1 && !blocks[0].heading) {
    const paragraphs = text
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length === 0) return { slideNumber, cards: [] };
    if (paragraphs.length === 1) {
      return {
        slideNumber,
        cards: [
          {
            id: 'card-0',
            kind: 'key_idea',
            title: 'Key Idea',
            body: paragraphs[0],
          },
        ],
      };
    }
    const cards: ExplanationCard[] = [
      {
        id: 'card-0',
        kind: 'key_idea',
        title: 'Key Idea',
        body: paragraphs[0],
      },
    ];
    const remaining = paragraphs.slice(1);
    const examIdx = remaining.findIndex((p) => /exam|tip|remember|frequently tested/i.test(p));
    const exIdx = remaining.findIndex((p, i) => i !== examIdx && /example|for instance|suppose|consider/i.test(p));

    remaining.forEach((p, i) => {
      if (i === examIdx) {
        cards.push({ id: `card-${cards.length}`, kind: 'exam_tip', title: 'Exam Tip', body: p });
      } else if (i === exIdx) {
        cards.push({ id: `card-${cards.length}`, kind: 'example', title: 'Example', body: p });
      } else {
        cards.push({ id: `card-${cards.length}`, kind: 'breakdown', title: 'Breakdown', body: p });
      }
    });
    return { slideNumber, cards };
  }

  const cards: ExplanationCard[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const body = blocks[i].lines.join('\n').trim();
    if (!body && !blocks[i].heading) continue;
    const title = blocks[i].heading || (i === 0 ? 'Key Idea' : 'Breakdown');
    const kind = classifyHeading(title, i);
    cards.push({
      id: `card-${i}`,
      kind,
      title,
      body: body || title,
    });
  }

  return { slideNumber, cards };
}
