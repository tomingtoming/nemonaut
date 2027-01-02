// Fetches the files the game cannot do without. One of some hundred answers now and then stays away for half a minute while
// all the others come at once; asked for again it is there in a moment. So a file that stays silent while the line is
// quiet is asked for once more, beside the first request, and the one that is whole first is taken. Over a slow line,
// where files only wait for their turn, something keeps coming, and nothing is asked for twice.
// index.html does the same in small for the program itself. No import-time side effects.

/** Silence (ms) of a file after which it is asked for again; twice as long before each further time. */
export const SILENCE = 2500;
/** So long (ms) nothing at all has come over the line by then. */
export const QUIET = 1000;
/** Requests for one file, the first among them. */
export const MOST = 4;
/** Files asked for again within two silences: a line that is merely far away is not flooded. */
export const BESIDE = 4;

export interface Line {
  fetch(url: string, init: RequestInit): Promise<Response>;
  now(): number;
  later(run: () => void, ms: number): void;
}
const browser: Line = {
  fetch: (url, init) => fetch(url, init),
  now: () => performance.now(),
  later: (run, ms) => void setTimeout(run, ms)
};
/** When anything last came over the line, and how many second requests were made of late and are not answered. */
let heard = -Infinity,
  beside = 0;

async function request(line: Line, url: string, init: RequestInit, note: () => void): Promise<ArrayBuffer> {
  const response = await line.fetch(url, init);
  note();
  if (!response.ok) throw Object.assign(Error(url + ': ' + response.status), {response});
  if (!response.body) return response.arrayBuffer();
  const reader = response.body.getReader(),
    pieces: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    note();
    pieces.push(value);
    size += value.length;
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.length;
  }
  return whole.buffer;
}
function bring(url: string, line: Line): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const runs: AbortController[] = [];
    let over = false,
      failed = 0,
      last = line.now();
    const ask = () => {
      const run = new AbortController(),
        again = runs.length > 0;
      runs.push(run);
      last = line.now();
      let counted = again;
      const settled = () => {
        if (counted) beside--;
        counted = false;
      };
      if (again) {
        beside++;
        line.later(settled, 2 * SILENCE);
      }
      // ('reload': the first request still holds the place of this file in the browser's cache.)
      request(line, url, {signal: run.signal, ...(again && {cache: 'reload'})}, () => {
        heard = last = line.now();
      })
        .then(
          bytes => {
            if (over) return;
            over = true;
            for (const other of runs) if (other !== run) other.abort();
            resolve(bytes);
          },
          (error: unknown) => {
            failed++;
            if (over || failed < runs.length) return;
            over = true;
            reject(error);
          }
        )
        .finally(settled);
    };
    const look = () => {
      if (over) return;
      const now = line.now();
      if (
        runs.length < MOST &&
        beside < BESIDE &&
        now - last >= SILENCE * 2 ** (runs.length - 1) &&
        now - heard >= QUIET
      )
        ask();
      line.later(look, 500);
    };
    ask();
    line.later(look, SILENCE);
  });
}
const under = new Map<string, Promise<ArrayBuffer>>();
/** The bytes of a file. Those who ask while it is on its way get the same ones. Rejects as fetch does, and with the `response` where that was not ok. */
export function steadyBytes(url: string, line: Line = browser): Promise<ArrayBuffer> {
  const on = under.get(url);
  if (on) return on;
  const bytes = bring(url, line).finally(() => under.delete(url));
  under.set(url, bytes);
  return bytes;
}
export async function steadyJson(url: string): Promise<Record<string, string>> {
  return JSON.parse(new TextDecoder().decode(await steadyBytes(url)));
}
