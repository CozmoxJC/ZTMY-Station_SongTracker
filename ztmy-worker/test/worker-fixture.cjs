const { DatabaseSync } = require("node:sqlite");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const vm = require("node:vm");
const { buildSync } = require("esbuild");
const root = resolve(__dirname, "..");
const read = file => readFileSync(resolve(root, file), "utf8");
const app = read("../app.js");
const data = JSON.parse(read("../data.json"));
const bundle = buildSync({
  stdin: { resolveDir: resolve(root, "src"), contents: read("src/index.js") + `
    export { liveNow, queueReminders, sendReminders, apiNext, cmdNext, loadRadio, cmdRadio, cmdRemind,
      broadcast, drainOutbox, queueOutbox, retryTranslations, saveTranslation, cleanup,
      listButton, planWatch, observerPlan, visitorReport, reportButtons, currentList, playingThen, segLabel, locate };
    export function mock(dm) { userDm = dm; }
  ` },
  bundle: true, write: false, format: "cjs"
}).outputFiles[0].text;

function worker() {
  const db = new DatabaseSync(":memory:");
  db.exec(read("schema.sql"));
  const env = { DB: { batch(statements) {
    db.exec("BEGIN");
    try {
      const results = Array.from(statements, s => s.execute());
      db.exec("COMMIT");
      return results;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }, prepare(sql) {
    const stmt = db.prepare(sql);
    const bind = (...args) => ({
      execute: () => stmt.columns().length ? { results: stmt.all(...args) } : { meta: stmt.run(...args) },
      first: () => stmt.get(...args),
      all: () => ({ results: stmt.all(...args) }),
      run: () => ({ meta: stmt.run(...args) })
    });
    return { ...bind(), bind };
  } } };
  const ctx = vm.createContext({ module: {}, console, now: 0, Response, Request, URL, URLSearchParams, AbortSignal, TextEncoder, crypto: require("node:crypto").webcrypto, fetch: async () => Response.json(data) });
  vm.runInContext("Date.now = () => now;", ctx);
  vm.runInContext(bundle, ctx);
  return { db, env, ctx, api: ctx.module.exports };
}

module.exports = { worker, read, app, data };
