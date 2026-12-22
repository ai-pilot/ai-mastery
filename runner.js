// Runs Python in the browser with Pyodide. Used as a Web Worker (so endless loops can be
// stopped), and loaded by the page too as a fallback where workers are not available.
const PY_BASE = 'https://cdn.jsdelivr.net/pyodide/v0.29.5/full/';
const PY_SETUP = `
import sys, io, re, traceback, contextlib, logging
from pyodide.code import eval_code_async

async def _run(code):
    # The browser already has an event loop, so top-level asyncio.run(x) becomes await (x)
    code = re.sub(r"(?m)^(?=\\S)([^#\\n]*?)asyncio\\.run\\(", r"\\1await (", code)
    logging.root.handlers.clear()
    out, ok = io.StringIO(), True
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        try:
            await eval_code_async(code, {"__name__": "__main__"}, return_mode="none", filename="answer.py")
        except SystemExit:
            pass
        except BaseException as e:
            ok = False
            tb = e.__traceback__
            while tb and tb.tb_frame.f_code.co_filename != "answer.py":
                tb = tb.tb_next
            print("".join(traceback.format_exception(type(e), e, tb)).rstrip())
    text = out.getvalue()
    if len(text) > 20000:
        text = text[:20000] + "\\n... output cut at 20,000 characters"
    return [ok, text]
`;
let pyReady;

function bootPython(loadScript) {
  pyReady ??= (async () => {
    await loadScript(PY_BASE + 'pyodide.js');
    const py = await loadPyodide({ indexURL: PY_BASE });
    await py.runPythonAsync(PY_SETUP);
    return py;
  })();
  pyReady.catch(() => { pyReady = undefined; });
  return pyReady;
}

async function runPython(code, loadScript, status) {
  status('loading');
  const py = await bootPython(loadScript);
  status('packages');
  await py.loadPackagesFromImports(code);
  if (code.includes('zoneinfo')) await py.loadPackage('tzdata');
  status('running');
  const result = await py.globals.get('_run')(code);
  const [ok, text] = result.toJs();
  result.destroy();
  return { ok, text };
}

if (typeof WorkerGlobalScope !== 'undefined') {
  self.onmessage = async ({ data }) => {
    try {
      const r = await runPython(data.code, async u => importScripts(u), s => postMessage({ status: s }));
      postMessage({ done: true, ...r });
    } catch (e) {
      postMessage({ failed: String(e?.message || e) });
    }
  };
}
