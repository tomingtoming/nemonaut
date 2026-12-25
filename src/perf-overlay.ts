// On-screen performance readout, turned on by `?perf` (perf-flag.ts) and imported only then. It reads the
// game without changing what it draws:
//  - frame time from its own requestAnimationFrame: the interval between frames the browser presented,
//    median and p95 over the last 2 s, and the frame rate over the same window;
//  - draw calls and triangles of the last frame, and the GPU time of a frame where the browser has
//    EXT_disjoint_timer_query_webgl2, by wrapping render() of the pipeline that draws (the workshop/flight
//    view or the space centre), whichever drew last;
//  - pixel ratio, the governor's render scale and rung, and the render tier from that pipeline.
// A tap on the readout folds it to its first line; the button copies a text snapshot for a bug report.
import type * as T from 'three';
import type {RenderPipeline} from './render-pipeline.js';
import {driverLine, runCourse} from './perf-course.js';
import {sceneCore} from './scene.js';
import {state} from './app-state.js';
import {BUILD_ID} from './build-id.js';
import {
  RollingSamples,
  agentClass,
  courseText,
  framesPerSecond,
  readoutLines,
  snapshotText,
  type PerfReading
} from './perf-stats.js';

// EXT_disjoint_timer_query_webgl2 constants (the extension object only needs to exist).
const TIME_ELAPSED_EXT = 0x88bf,
  GPU_DISJOINT_EXT = 0x8fbb;
const REFRESH_MS = 250;

type Watched = {
  view: string;
  pipeline: RenderPipeline;
  renderer: T.WebGLRenderer;
  gl: WebGL2RenderingContext | null;
  pending: WebGLQuery | null;
  drawCalls: number;
  triangles: number;
  drawnAt: number;
};

const STYLE = `
#perfReadout{position:fixed;z-index:3000;top:calc(env(safe-area-inset-top,0px) + 52px);left:50%;
  transform:translateX(-50%);display:flex;align-items:flex-start;gap:6px;padding:5px 6px;border-radius:6px;
  background:rgba(4,10,16,.9);color:#d8f0ff;font:11px/1.3 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  max-width:calc(100vw - 16px);box-sizing:border-box;-webkit-user-select:none;user-select:none}
#perfReadout pre{margin:0;font:inherit;white-space:pre;cursor:move;touch-action:none}
@media (orientation:portrait){#perfReadout{top:52%}}
#perfReadout button{flex:none;min-width:44px;min-height:40px;padding:2px 6px;font:11px/1.2 system-ui,sans-serif;
  color:#fff;background:#24506d;border:1px solid #5d93b8;border-radius:5px}
#perfReadout.busy{font-size:14px}
#perfReadout .perfKeys{flex:none;display:flex;flex-direction:column;gap:6px}
#perfCourse{position:fixed;inset:0;z-index:3002;display:flex;flex-direction:column;gap:10px;box-sizing:border-box;
  padding:calc(env(safe-area-inset-top,0px) + 12px) 12px calc(env(safe-area-inset-bottom,0px) + 12px);overflow:auto;
  background:#08121b;color:#d8f0ff;font:15px/1.5 system-ui,sans-serif}
#perfCourse pre{margin:0;padding:10px;border-radius:6px;background:#0f2130;overflow:auto;flex:0 1 auto;white-space:pre-wrap;overflow-wrap:anywhere;
  font:min(13px,3.05vw)/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;-webkit-user-select:text;user-select:text}
#perfCourse div{display:flex;gap:10px}
#perfCourse button{flex:1;min-height:52px;font:600 16px/1.2 system-ui,sans-serif;color:#fff;background:#24506d;
  border:1px solid #5d93b8;border-radius:6px}
#perfReadout textarea{position:fixed;left:8px;right:8px;top:30%;height:40%;font:11px/1.3 monospace;z-index:3001}
`;

export function mountPerfOverlay(): void {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.append(style);
  const box = document.createElement('div'),
    text = document.createElement('pre'),
    keys = document.createElement('span'),
    course = document.createElement('button'),
    copy = document.createElement('button');
  box.id = 'perfReadout';
  box.setAttribute('role', 'status');
  copy.type = 'button';
  copy.textContent = '記録をコピー';
  course.type = 'button';
  course.textContent = '自動で計測';
  keys.className = 'perfKeys';
  keys.append(copy, course);
  box.append(text, keys);
  document.body.append(box);

  const frames = new RollingSamples(),
    gpuTimes = new RollingSamples(),
    watched: Watched[] = [];
  let last = 0,
    /** What the measured round is at; it replaces the readout meanwhile. */
    doing = '',
    shownAt = 0,
    folded = false,
    current: Watched | null = null,
    gpuName: string | null | undefined;

  const watch = (view: string, pipeline: RenderPipeline, renderer: T.WebGLRenderer) => {
    if (watched.some(w => w.pipeline === pipeline)) return;
    const context = renderer.getContext(),
      gl =
        context instanceof WebGL2RenderingContext && context.getExtension('EXT_disjoint_timer_query_webgl2')
          ? context
          : null;
    const w: Watched = {view, pipeline, renderer, gl, pending: null, drawCalls: 0, triangles: 0, drawnAt: 0};
    watched.push(w);
    const render = pipeline.render.bind(pipeline);
    pipeline.render = (scene, camera, now) => {
      const query = w.gl && !w.pending && !w.gl.isContextLost() ? w.gl.createQuery() : null;
      if (query) w.gl?.beginQuery(TIME_ELAPSED_EXT, query);
      try {
        render(scene, camera, now);
      } finally {
        if (query) {
          w.gl?.endQuery(TIME_ELAPSED_EXT);
          w.pending = query;
        }
      }
      // The pipeline adds its fullscreen passes to the scene's counts, so these are the whole frame's.
      w.drawCalls = renderer.info.render.calls;
      w.triangles = renderer.info.render.triangles;
      w.drawnAt = performance.now();
      if (current !== w) {
        // A new screen: its frames are not comparable with the last one's.
        current = w;
        frames.clear();
        gpuTimes.clear();
      }
    };
  };
  const findPipelines = () => {
    try {
      const {pipeline, renderer} = sceneCore();
      watch('main', pipeline, renderer);
    } catch {}
    const center = state.centerView;
    if (center) watch('centre', center.pipeline, center.renderer);
  };
  const readGpu = (now: number) => {
    for (const w of watched) {
      const {gl, pending} = w;
      if (!gl || !pending || !gl.getQueryParameter(pending, gl.QUERY_RESULT_AVAILABLE)) continue;
      const disjoint = gl.getParameter(GPU_DISJOINT_EXT),
        ns = gl.getQueryParameter(pending, gl.QUERY_RESULT);
      gl.deleteQuery(pending);
      w.pending = null;
      if (w === current && !disjoint && typeof ns === 'number') gpuTimes.add(now, ns / 1e6);
    }
  };
  const gpuRenderer = (gl: WebGLRenderingContext | WebGL2RenderingContext): string | null => {
    const info = gl.getExtension('WEBGL_debug_renderer_info'),
      name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return typeof name === 'string' ? name.slice(0, 120) : null;
  };
  const reading = (): PerfReading => {
    const w = current,
      pipeline = w?.pipeline,
      gl = w?.renderer.getContext();
    if (gpuName === undefined && gl) gpuName = gpuRenderer(gl);
    return {
      build: BUILD_ID,
      view: w ? (w.view === 'main' ? (state.flight ? 'flight' : 'workshop') : w.view) : 'none yet',
      frameMedian: frames.quantile(0.5),
      frameP95: frames.quantile(0.95),
      frameMax: frames.quantile(1),
      fps: framesPerSecond(frames),
      frames: frames.count,
      windowMs: frames.span,
      gpuMedian: gpuTimes.quantile(0.5),
      gpuP95: gpuTimes.quantile(0.95),
      gpuTimer: !!w?.gl,
      drawCalls: w ? w.drawCalls : null,
      triangles: w ? w.triangles : null,
      devicePixelRatio: devicePixelRatio,
      pixelRatio: w ? w.renderer.getPixelRatio() : null,
      renderScale: pipeline ? pipeline.renderScale : null,
      buffer: gl ? [gl.drawingBufferWidth, gl.drawingBufferHeight] : null,
      tier: pipeline ? pipeline.quality.tier : null,
      rung: pipeline ? [pipeline.governor.level, pipeline.governor.steps] : null,
      adaptive: pipeline ? pipeline.adaptive : null,
      screen: [screen.width, screen.height],
      viewport: [innerWidth, innerHeight],
      agent: agentClass(navigator.userAgent, navigator.maxTouchPoints),
      gpu: gpuName ?? null
    };
  };
  const show = () => {
    if (doing) {
      text.textContent = doing;
      return;
    }
    const lines = readoutLines(reading());
    text.textContent = (folded ? lines.slice(0, 2) : lines).join('\n');
  };
  const tick = (now: number) => {
    requestAnimationFrame(tick);
    const dt = now - last;
    last = now;
    // A hidden tab is a gap, not a frame; so is a load of a second and more, but in the measured round: there it is a stop.
    if (dt > 0 && (dt < 1000 || doing)) frames.add(now, dt);
    else frames.trim(now);
    gpuTimes.trim(now);
    findPipelines();
    readGpu(now);
    if (now - shownAt >= REFRESH_MS) {
      shownAt = now;
      show();
    }
  };
  requestAnimationFrame(tick);

  // A tap on the text folds the readout; a drag moves it out of the way (it covers some controls on a phone).
  text.addEventListener('pointerdown', down => {
    const start = box.getBoundingClientRect(),
      x0 = down.clientX,
      y0 = down.clientY;
    let moved = false;
    text.setPointerCapture(down.pointerId);
    const move = (e: PointerEvent) => {
      const dx = e.clientX - x0,
        dy = e.clientY - y0;
      if (!moved && Math.hypot(dx, dy) < 8) return;
      moved = true;
      const left = Math.min(Math.max(start.left + dx, 0), innerWidth - start.width),
        top = Math.min(Math.max(start.top + dy, 0), innerHeight - start.height);
      Object.assign(box.style, {left: `${left}px`, top: `${top}px`, transform: 'none'});
    };
    const up = () => {
      text.removeEventListener('pointermove', move);
      text.removeEventListener('pointerup', up);
      text.removeEventListener('pointercancel', up);
      if (!moved) {
        folded = !folded;
        show();
      }
    };
    text.addEventListener('pointermove', move);
    text.addEventListener('pointerup', up);
    text.addEventListener('pointercancel', up);
  });
  const copyText = (summary: string, button: HTMLButtonElement) => {
    const named = button.textContent,
      done = (label: string) => {
        button.textContent = label;
        setTimeout(() => (button.textContent = named), 2000);
      };
    const fallback = () => {
      // Without the clipboard API (a page served over plain http on the LAN): copy from a selected field,
      // and leave the field open to copy by hand if even that fails.
      const field = document.createElement('textarea');
      field.value = summary;
      field.readOnly = true;
      (button.closest('#perfCourse') ?? box).append(field);
      field.select();
      let copied = false;
      try {
        copied = document.execCommand('copy');
      } catch {}
      if (copied) {
        field.remove();
        done('コピーしました');
      } else {
        done('選択して手でコピー');
        field.addEventListener('blur', () => field.remove());
      }
    };
    if (navigator.clipboard?.writeText)
      navigator.clipboard.writeText(summary).then(() => done('コピーしました'), fallback);
    else fallback();
  };
  copy.addEventListener('click', () => copyText(snapshotText(reading(), new Date()), copy));
  course.addEventListener('click', () => {
    if (doing) {
      // The player's own game is in storage as it was: the page begins again from there.
      location.reload();
      return;
    }
    copy.hidden = true;
    box.classList.add('busy');
    course.textContent = '中止';
    doing = '計測を準備しています…';
    show();
    runCourse(at => {
      doing = at;
      show();
    }, frames).then(
      ({rows, links}) => report(courseText(rows, reading(), new Date(), driverLine(), links)),
      (e: unknown) => report('計測できませんでした: ' + (e instanceof Error ? e.message : String(e)))
    );
  });
  /** The result over the whole screen, with one button to copy it and one to go back to the game. */
  const report = (result: string) => {
    const page = document.createElement('section'),
      title = document.createElement('strong'),
      body = document.createElement('pre'),
      row = document.createElement('div'),
      take = document.createElement('button'),
      leave = document.createElement('button');
    page.id = 'perfCourse';
    title.textContent = '計測の結果';
    body.textContent = result;
    take.textContent = '結果をコピー';
    leave.textContent = 'ゲームにもどる';
    take.onclick = () => copyText(result, take);
    leave.onclick = () => location.reload();
    row.append(take, leave);
    page.append(title, body, row);
    document.body.append(page);
    box.hidden = true;
  };
}
