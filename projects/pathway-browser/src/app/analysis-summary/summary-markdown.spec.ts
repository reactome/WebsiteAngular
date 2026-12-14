import { describe, expect, it } from 'vitest';
import { summaryHtml } from './summary-markdown';

describe('summaryHtml', () => {
  it('renders bold as bold, not as stars (#1358)', () => {
    const html = summaryHtml('The **Complex** is enriched.');
    expect(html).toContain('<strong>Complex</strong>');
    expect(html).not.toContain('**');
  });

  it('keeps paragraphs and lists', () => {
    expect(summaryHtml('One.\n\nTwo.')).toBe('<p>One.</p>\n<p>Two.</p>\n');
    expect(summaryHtml('- a\n- b')).toContain('<li>a</li>');
  });

  it('lets no markup in the text through as markup', () => {
    const html = summaryHtml('<img src=x onerror=alert(1)> & <script>bad()</script>');
    expect(html).not.toMatch(/<img|<script/);
    expect(html).toContain('&lt;img');
    expect(html).toContain('&amp;');
  });

  it('shows nothing for no text', () => {
    expect(summaryHtml('')).toBe('');
  });
});
