{
  const FOLDER = "__FOLDER__";
  const LOST_AFTER_MS = 3 * 60_000;
  const RUN_TTL_MS = 10_000;
  const QUIET_TTL_MS = 60_000;
  const READ_TIMEOUT_MS = 15_000;
  const READ_TRIES = 3;
  const LOGS_TTL_MS = 20_000;
  const LIST_TTL_MS = 30_000;
  const RUNS_SHOWN = 6;
  const FIRST_PORT = 4100;
  const LIVE = ["running", "integrating"];

  const note = document.getElementById("mirror");
  const say = (text, tone = "") => {
    note.textContent = text;
    note.className = `mirror ${tone}`;
  };
  const connect = window.claude?.use("files") ?? Promise.resolve(null);
  const never = () => new Promise(() => {});
  const cache = new Map();
  const ports = new Map();
  let shown = null;

  const explain = (error) => {
    if (error?.code === "not_granted") return "This page needs your permission to read this project's files. Reload it and choose Allow.";
    if (error?.code === "not_found") return "No AFK run has reported here yet. The next epic that runs in this project's cloud shows up on its own.";
    return "Can't read the project's files right now. Trying again.";
  };

  const cached = async (key, ttl, load) => {
    const hit = cache.get(key);
    if (hit?.loading) return hit.value ?? hit.loading;
    if (hit && Date.now() - hit.at < (typeof ttl === "function" ? ttl(hit.value) : ttl)) return hit.value;
    const loading = load().then(
      (value) => { cache.set(key, { at: Date.now(), value }); return value; },
      (error) => {
        if (hit?.value === undefined || error?.code === "not_granted") { cache.delete(key); throw error; }
        cache.set(key, { at: Date.now(), value: hit.value });
        return hit.value;
      },
    );
    cache.set(key, { ...hit, loading });
    if (hit?.value === undefined) return loading;
    loading.catch(() => {});
    return hit.value;
  };

  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const inTime = (call) => Promise.race([call, wait(READ_TIMEOUT_MS).then(() => { throw { code: "unavailable" }; })]);
  const passing = (error) => ["changed", "rate_limited"].includes(error?.code) || error?.name === "SyntaxError";
  let queue = Promise.resolve();
  const inTurn = (work) => {
    const turn = queue.then(work);
    queue = turn.catch(() => {});
    return turn;
  };
  const readJson = (path) => inTurn(async () => {
    const files = await connect;
    for (let tried = 1; ; tried += 1) {
      try {
        const { bytes } = await inTime(files.read(path));
        return JSON.parse(new TextDecoder().decode(bytes));
      } catch (error) {
        if (tried === READ_TRIES || !passing(error)) throw error;
        await wait(error.retryAfterMs ?? 1_000);
      }
    }
  });
  const runPaths = () => cached("list", LIST_TTL_MS, () => inTurn(async () => {
    const files = await connect;
    const paths = [];
    let cursor;
    do {
      const page = await inTime(files.list({ path: FOLDER, ...(cursor ? { cursor } : {}) }));
      paths.push(...page.entries.filter((entry) => !entry.isDirectory && /\.json$/.test(entry.path) && !/\.logs\.json$/.test(entry.path)).map((entry) => entry.path));
      cursor = page.cursor;
    } while (cursor);
    return paths;
  }));
  const readRun = (path) => cached(path, (run) => (reporting(run) ? RUN_TTL_MS : QUIET_TTL_MS), () => readJson(path));
  const readLogs = (path) => cached(`${path}:logs`, LOGS_TTL_MS, () => readJson(path.replace(/\.json$/, ".logs.json")));

  const ageOf = (run) => Date.now() - Date.parse(run.at);
  const reporting = (run) => !run.final && ageOf(run) < LOST_AFTER_MS;
  const isLive = (run) => reporting(run) && run.state.runtime?.orchestrator?.alive === true;
  const portOf = (path) => {
    if (!ports.has(path)) ports.set(path, FIRST_PORT + ports.size);
    return ports.get(path);
  };

  const allRuns = async () => {
    const settled = await Promise.allSettled((await runPaths()).map(async (path) => ({ path, run: await readRun(path) })));
    const runs = settled.filter((one) => one.status === "fulfilled").map((one) => one.value);
    const unread = settled.find((one) => one.status === "rejected")?.reason;
    if (unread && !shown && !runs.some(({ run }) => isLive(run))) throw unread;
    if (!runs.length) throw unread ?? { code: "not_found" };
    return runs.sort((a, b) => isLive(b.run) - isLive(a.run) || b.run.at.localeCompare(a.run.at)).slice(0, RUNS_SHOWN);
  };

  const pathFor = async (origin) => {
    const picked = [...ports].find(([, port]) => origin === `http://127.0.0.1:${port}`)?.[0];
    if (picked) return picked;
    const runs = await allRuns();
    const current = runs.find((one) => one.path === shown);
    if (!current || (!isLive(current.run) && isLive(runs[0].run))) shown = runs[0].path;
    return shown;
  };

  const clock = (iso) => new Date(iso).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
  const ageText = (ms) => (ms < 60_000 ? `${Math.max(0, Math.round(ms / 1000))} seconds` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} minutes` : `${Math.round(ms / 3_600_000)} hours`);
  const announce = (run) => {
    if (isLive(run)) say(`Live from the cloud. Reported ${ageText(ageOf(run))} ago.`, "live");
    else if (reporting(run)) say(`The runner is not running. Its dashboard reported ${ageText(ageOf(run))} ago.`);
    else if (run.final) say(`This run stopped on ${clock(run.at)}. This is how it ended.`);
    else say(`Nothing heard since ${clock(run.at)}, ${ageText(ageOf(run))} ago. The cloud machine has paused or stopped. This is the last thing it reported.`, "lost");
  };

  const honest = (run) => {
    if (isLive(run)) return run.state;
    const tasks = run.state.tasks.map((task) => (LIVE.includes(task.status) ? { ...task, staleFrom: task.status, status: "stale", live: null } : task));
    const runtime = run.state.runtime ?? {};
    return {
      ...run.state,
      tasks,
      runtime: {
        ...runtime,
        orchestrator: { ...runtime.orchestrator, alive: false },
        liveWorkers: 0,
        activeIntegrator: null,
        worktrees: (runtime.worktrees ?? []).map((one) => (one.state === "running" ? { ...one, state: "stale" } : one)),
        staleTasks: tasks.filter((task) => task.status === "stale").map((task) => task.id),
      },
    };
  };

  const answers = {
    "/state": async (origin) => {
      const run = await readRun(await pathFor(origin));
      announce(run);
      return honest(run);
    },
    "/log": async (origin) => (await readRun(await pathFor(origin))).log,
    "/agents": async (origin) => {
      const run = await readRun(await pathFor(origin));
      return isLive(run) ? run.agents : run.agents.map((agent) => ({ ...agent, recent: false }));
    },
    "/task-log": async (origin, query) => {
      const task = (await readLogs(await pathFor(origin))).tasks[query.get("id")];
      return task?.attempts[query.get("attempt") || task.newest] ?? { error: "This ticket has no log yet." };
    },
    "/agent-log": async (origin, query) =>
      (await readLogs(await pathFor(origin))).agents[query.get("id")] ?? { error: "This agent has no log yet." },
    "/peers": async () => {
      const home = await pathFor(null);
      return (await allRuns()).map(({ path, run }) => ({
        ...run.health,
        status: reporting(run) ? run.health.status : "idle",
        root: "",
        port: portOf(path),
        self: path === home,
      }));
    },
  };

  window.fetch = async (address) => {
    const url = new URL(address, "http://127.0.0.1:4041");
    try {
      if (!(await connect)) {
        say("This page works only for members of its project, signed in to claude.ai.", "lost");
        return never();
      }
      const body = await answers[url.pathname](url.origin, url.searchParams);
      return { ok: true, status: 200, json: async () => body, text: async () => String(body) };
    } catch (error) {
      const problem = explain(error);
      say(problem, error?.code === "not_found" ? "" : "lost");
      return url.pathname.endsWith("-log") ? { ok: false, status: 503, json: async () => ({ error: problem }) } : never();
    }
  };
}
