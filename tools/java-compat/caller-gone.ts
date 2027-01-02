/**
 * A caller's end, for the fetches made for them (content-node's uploads and
 * custom token reads, spec 033 T023; the analysis service's fetches by
 * address, spec 040 T040): a signal aborted when the connection closes
 * before the answer is written (nginx's own timeout among the ways), or has
 * closed already. Typed on what it reads of Express's request.
 */
export interface Leaving {
  res?:
    | {
        on(event: 'close', listener: () => void): unknown;
        writableFinished?: boolean | undefined;
        closed?: boolean | undefined;
      }
    | undefined;
  socket?: { destroyed?: boolean | undefined } | undefined;
}

export function callerGone(request: Leaving): AbortSignal {
  const gone = new AbortController();
  request.res?.on('close', () => {
    if (!request.res?.writableFinished) gone.abort();
  });
  // Gone already, before the listener: its close has been and will not come again.
  if (request.res?.closed === true || request.socket?.destroyed === true) gone.abort();
  return gone.signal;
}
