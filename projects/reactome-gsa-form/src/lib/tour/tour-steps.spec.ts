import { describe, expect, it } from 'vitest';
import { phoneSteps, STEPS } from './tour-steps';

// The guided tour on a phone (spec 034, T034): the form's steps do not scroll
// inside themselves there, and Continue is the footer's Next.
describe("the GSA tour's steps on a phone", () => {
  const phone = phoneSteps(STEPS);

  it('are the same steps, in the same order', () => {
    expect(phone.map((step) => step.anchorId)).toEqual(STEPS.map((step) => step.anchorId));
  });

  it('leave each step to find what scrolls its anchor, and bring it into view rather than to the middle', () => {
    expect(STEPS.some((step) => step.scrollContainer !== undefined)).toBe(true);
    for (const step of phone) {
      expect(step.scrollContainer, step.anchorId).toBeUndefined();
      expect(step.centerAnchorOnScroll, step.anchorId).toBe(false);
    }
  });

  it("name the footer's Next where the desktop's say Continue", () => {
    const onward = phone.filter((step) =>
      ['method.done', 'dataset.done', 'options.done'].includes(step.anchorId ?? '')
    );
    expect(onward.map((step) => [step.title, step.content])).toEqual([
      ['Next', 'Click "Next" button to go to the next step'],
      ['Next', 'Click on the "Next" button once the selection of datasets is finished'],
      ['Next', 'Click on the "Next" button once you selected your desired outputs'],
    ]);
    // The rest as they were, the desktop's untouched.
    const rest = phone.filter((step) => !onward.includes(step));
    for (const step of rest) {
      const desktop = STEPS.find((one) => one.anchorId === step.anchorId);
      expect([step.title, step.content], step.anchorId).toEqual([desktop?.title, desktop?.content]);
    }
    expect(STEPS.find((step) => step.anchorId === 'method.done')?.title).toBe('Continue');
  });
});

// The cards once read "the bellow examples", "an exemple" and "All datatasets".
describe("the GSA tour's wording", () => {
  it('is spelled as a reader expects', () => {
    const text = STEPS.map((step) => step.content ?? '').join('\n');
    expect(text).toContain('use one of the below examples');
    expect(text).toContain('Because you are using an example,');
    expect(text).toContain('All datasets must be saved');
    expect(text).toContain('by providing it below');
    expect(text).not.toMatch(/bellow|exemple|datataset/);
  });
});
