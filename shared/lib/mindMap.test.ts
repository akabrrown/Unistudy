import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MindMapSchema,
  buildMindMapPrompt,
  parseMindMapPayload,
  computeMindMapLayout,
  type LectureMindMap,
} from './mindMap';

const SAMPLE_MIND_MAP: LectureMindMap = {
  centralTopic: 'Database Normalization',
  summary: 'Eliminates update anomalies and redundancy through progressive normal forms.',
  branches: [
    {
      id: 'b1',
      label: 'First Normal Form (1NF)',
      summary: 'Atomic column values and no repeating groups.',
      slideRef: 3,
      children: [
        { id: 'b1-1', label: 'Atomic Attributes', detail: 'Every cell holds a single indivisible value.', slideRef: 3 },
        { id: 'b1-2', label: 'Primary Key', detail: 'Each row is uniquely identifiable.', slideRef: 4 },
      ],
    },
    {
      id: 'b2',
      label: 'Second Normal Form (2NF)',
      summary: 'Removes partial dependencies on composite primary keys.',
      slideRef: 6,
      children: [
        { id: 'b2-1', label: 'Full Functional Dependency', detail: 'Non-key attributes depend on the whole primary key.', slideRef: 6 },
      ],
    },
    {
      id: 'b3',
      label: 'Third Normal Form (3NF)',
      summary: 'Eliminates transitive dependencies between non-key attributes.',
      slideRef: 9,
      children: [
        { id: 'b3-1', label: 'No Transitive Chains', detail: 'A -> B -> C where B is non-key must be split.', slideRef: 9 },
      ],
    },
  ],
};

describe('mindMap prompt & JSON parsing', () => {
  it('builds a slide-grounded mind map prompt', () => {
    const prompt = buildMindMapPrompt({
      lectureTitle: 'Relational Database Normalization',
      slidesText: '[Slide 1] 1NF atomic values\n[Slide 2] 2NF removes partial dependencies',
    });
    assert.match(prompt, /Relational Database Normalization/);
    assert.match(prompt, /\[Slide 1\]/);
    assert.match(prompt, /ONLY valid JSON/i);
  });

  it('parses fenced JSON, normalizes ids, and validates via Zod', () => {
    const raw = '```json\n' + JSON.stringify(SAMPLE_MIND_MAP) + '\n```';
    const parsed = parseMindMapPayload(raw);
    assert.ok(parsed);
    assert.equal(parsed.centralTopic, 'Database Normalization');
    assert.equal(parsed.branches.length, 3);
    assert.equal(MindMapSchema.safeParse(parsed).success, true);
  });

  it('rejects malformed non-JSON responses cleanly', () => {
    assert.equal(parseMindMapPayload('Here is your mind map!'), null);
  });
});

describe('mindMap deterministic SVG layout', () => {
  it('computes non-overlapping radial left/right branch coordinates and edges', () => {
    const layout = computeMindMapLayout(SAMPLE_MIND_MAP);
    assert.ok(layout.width >= 960);
    assert.ok(layout.height >= 480);
    assert.equal(layout.branches.length, 3);
    assert.equal(layout.edges.length, 3 + 4); // 3 root->branch + 4 branch->child
    const leftCount = layout.branches.filter((b) => b.side === 'left').length;
    const rightCount = layout.branches.filter((b) => b.side === 'right').length;
    assert.ok(leftCount >= 1 && rightCount >= 1);
  });
});
