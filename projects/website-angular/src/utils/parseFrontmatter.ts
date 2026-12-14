import { parse } from 'yaml';

/**
 * A quoted YAML value as it reads, read by a YAML parser: a double-quoted one
 * with its escapes undone (`\"`, `\n`, and the `\U0001F9EC` Tina writes an
 * emoji as), a single-quoted one with its doubled `''` made one. Unquoted
 * values are as written.
 */
function unquote(value: string): string {
  const quoted =
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")));
  if (!quoted) return value;
  try {
    const parsed: unknown = parse(value);
    if (typeof parsed === 'string') return parsed;
  } catch {
    // Not one quoted string after all (`"a" or "b"`): as it was read before.
  }
  return value.slice(1, -1);
}

/**
 * Parse frontmatter from MDX content
 */
export default function parseFrontmatter(content: string): {
  frontmatter: Record<string, unknown>;
  body: string;
} {
  const frontmatterRegex = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;
  const match = content.match(frontmatterRegex);

  if (!match) {
    return { frontmatter: {}, body: content };
  }

  const frontmatterStr = match[1];
  const body = match[2];

  // Simple YAML parsing for frontmatter
  const frontmatter: Record<string, unknown> = {};
  const lines = frontmatterStr.split('\n');

  let currentKey: string | null = null;
  let isMultilineValue = false;
  let multilineType: 'literal' | 'folded' | null = null;
  let multilineValue: string[] = [];
  let baseIndent = 0;
  let blockIndent = 2;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check if we're in a multiline value
    if (isMultilineValue && currentKey) {
      // Empty line or line with content
      if (line.trim() === '') {
        multilineValue.push('');
      } else {
        const indent = line.length - line.trimStart().length;

        // If indentation is less than or equal to base indent, multiline value has ended
        if (indent <= baseIndent && line.trim().match(/^[a-zA-Z_-]+:/)) {
          // Finish the multiline value
          if (multilineType === 'folded') {
            // Folded style (>) - join lines with spaces, preserve paragraph breaks
            const paragraphs = multilineValue.join('\n').split('\n\n');
            frontmatter[currentKey] = paragraphs
              .map((p) => p.replace(/\n/g, ' ').trim())
              .join('\n\n');
          } else {
            // Literal style (|) - preserve line breaks
            frontmatter[currentKey] = multilineValue.join('\n');
          }

          isMultilineValue = false;
          multilineType = null;
          multilineValue = [];
          currentKey = null;

          // Process this line as a new key
          i--;
          continue;
        } else {
          // Add line to multiline value (remove base indentation)
          const contentStart = Math.min(indent, blockIndent);
          multilineValue.push(line.substring(contentStart));
        }
      }
      continue;
    }

    const colonIndex = line.indexOf(':');
    if (colonIndex > 0) {
      const key = line.substring(0, colonIndex).trim();
      let value: string | string[] = line.substring(colonIndex + 1).trim();

      // Check for multiline indicators (|, >, with optional chomping: -, +)
      // `|`, `>`, with chomping (`-`, `+`) and an indentation digit, in either
      // order: Tina writes `|2-` for text that starts with spaces.
      const multilineMatch = value.match(/^([|>])(?:([1-9])?[-+]?|[-+][1-9])$/);
      if (multilineMatch) {
        currentKey = key;
        isMultilineValue = true;
        multilineType = multilineMatch[1] === '|' ? 'literal' : 'folded';
        multilineValue = [];
        baseIndent = line.length - line.trimStart().length;
        const digit = /[1-9]/.exec(value);
        blockIndent = baseIndent + (digit ? Number(digit[0]) : 2);
        continue;
      }

      value = unquote(value);

      // Handle empty values or arrays
      if (value === '' || key === 'tags') {
        currentKey = key;
        if (value !== '') {
          frontmatter[key] = value;
        }
        continue;
      }

      frontmatter[key] = value;
      currentKey = key;
    } else if (line.trim().startsWith('- ')) {
      // Handle array item
      if (currentKey) {
        if (!Array.isArray(frontmatter[currentKey])) {
          frontmatter[currentKey] = [];
        }
        const itemValue = line.trim().substring(2).trim();
        (frontmatter[currentKey] as string[]).push(unquote(itemValue));
      }
    }
  }

  // Handle case where multiline value extends to end of frontmatter
  if (isMultilineValue && currentKey) {
    if (multilineType === 'folded') {
      const paragraphs = multilineValue.join('\n').split('\n\n');
      frontmatter[currentKey] = paragraphs.map((p) => p.replace(/\n/g, ' ').trim()).join('\n\n');
    } else {
      frontmatter[currentKey] = multilineValue.join('\n');
    }
  }

  return { frontmatter, body };
}
