import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { personPage } from './person-page';

describe('personPage', () => {
  it('opens the person page by ORCID iD when there is one', () => {
    expect(personPage('', { dbId: 1, orcidId: '0000-0000-0000-0001' })).toBe(
      '/content/detail/person/0000-0000-0000-0001'
    );
  });

  it('falls back to the database id', () => {
    expect(personPage('https://example.org', { dbId: 42 })).toBe(
      'https://example.org/content/detail/person/42'
    );
  });
});

// #1434: the Details tab's author and reviewer names opened the schema
// browser's Person record, not the person page every other link opens.
describe("the Details tab's author and reviewer links", () => {
  const template = readFileSync(join(__dirname, 'description-tab.component.html'), 'utf8');

  it('open the person page', () => {
    expect(template).toContain('[href]="personPage(PERSON_BASE, author)"');
  });

  it("never open the schema browser's Person record", () => {
    expect(template).not.toMatch(/\/Person\//);
  });
});
