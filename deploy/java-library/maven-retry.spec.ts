import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Maven Central answers a busy client 429 (Too Many Requests), and CI's shared
 * runners are often that client: the image build failed on a plugin's pom it
 * could not fetch after Maven's default three quick retries. Every stage that
 * runs Maven waits and retries longer, through MAVEN_ARGS, which Maven 3.9
 * reads on every run, so no `mvn` line can leave it out.
 */
const dockerfile = readFileSync(join(__dirname, 'Dockerfile'), 'utf8');

/** Each build stage's text, from its FROM line to the next. */
const stages = dockerfile.split(/^(?=FROM )/m).filter((stage) => stage.startsWith('FROM '));

describe('the library image retries Maven Central', () => {
  const maven = stages.filter((stage) => /\bmvn -B/.test(stage));

  it('finds the stages that run Maven', () => {
    expect(maven.length).toBeGreaterThanOrEqual(2);
  });

  it.each(maven.map((stage) => [stage.split('\n')[0], stage]))('%s waits out a 429', (_, stage) => {
    const args = /^ENV MAVEN_ARGS="([^"]*)"/m.exec(stage)?.[1] ?? '';
    const setting = (name: string) =>
      Number(
        new RegExp(`-Daether\\.connector\\.http\\.retryHandler\\.${name}=(\\d+)\\b`).exec(args)?.[1]
      );
    expect(setting('count')).toBeGreaterThanOrEqual(6);
    expect(setting('interval')).toBeGreaterThanOrEqual(10_000);
    // Set before the first mvn line, or that line runs without it.
    expect(stage.indexOf('ENV MAVEN_ARGS=')).toBeLessThan(stage.search(/\bmvn -B/));
  });
});
