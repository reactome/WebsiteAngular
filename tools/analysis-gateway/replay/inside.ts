/**
 * The one "inside this folder" check of the replay (`bodyFile`) and the
 * fixture server (`/inputs/<name>`): `name` resolved inside `dir`, both by
 * their real paths, so neither `..` nor a link leads out.
 */
import { realpathSync } from 'node:fs';
import path from 'node:path';

/**
 * The real path of `name` inside `dir`, or undefined when it resolves outside.
 * A name that resolves to nothing throws realpath's own error (ENOENT).
 */
export function fileInside(dir: string, name: string): string | undefined {
  const root = realpathSync(dir);
  const file = realpathSync(path.join(root, name));
  return file.startsWith(root + path.sep) ? file : undefined;
}
