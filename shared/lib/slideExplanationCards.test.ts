import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseSlideExplanationSections } from './slideExplanationCards';

describe('slideExplanationCards parser', () => {
  it('splits structured markdown explanations into Key Idea, Breakdown, Example, and Exam Tip cards', () => {
    const md = `
## Key Concept
Normalization removes insertion, update, and deletion anomalies.

### Real-World Example
Splitting an Orders table into Customers and Orders prevents repeating customer addresses.

### Exam Tip
Always state both the rule and the specific dependency removed when defining 2NF or 3NF.
`;
    const sections = parseSlideExplanationSections(md, 7);
    assert.equal(sections.slideNumber, 7);
    assert.equal(sections.cards.length, 3);
    assert.equal(sections.cards[0].kind, 'key_idea');
    assert.equal(sections.cards[1].kind, 'example');
    assert.equal(sections.cards[2].kind, 'exam_tip');
  });

  it('gracefully wraps plain unstructured prose into a Key Idea card plus remaining detail', () => {
    const md = `First paragraph explains the core theorem clearly.\n\nSecond paragraph shows a worked example of applying the theorem to a sample dataset.`;
    const sections = parseSlideExplanationSections(md, 3);
    assert.equal(sections.slideNumber, 3);
    assert.ok(sections.cards.length >= 1);
    assert.equal(sections.cards[0].kind, 'key_idea');
    assert.match(sections.cards[0].body, /core theorem/);
  });

  it('returns empty cards array for blank input', () => {
    const sections = parseSlideExplanationSections('   ', 1);
    assert.equal(sections.cards.length, 0);
  });
});
