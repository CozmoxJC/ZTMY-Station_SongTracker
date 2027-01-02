// Link previews (shared/language-pages.mjs): every page has a ready-made copy with its card in every language the site offers.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path"), { pathToFileURL } = require("url");
const at = f => path.join(__dirname, "..", f), LANGS = ["zh-TW", ...fs.readdirSync(at("i18n")).map(f => f.replace(".json", ""))].sort();
const load = () => import(pathToFileURL(at("shared/language-pages.mjs")).href);
test("each page has a card in each language, and nothing else changes", async () => {
  const { PAGES, page } = await load();
  for (const [file, p] of Object.entries(PAGES)) {
    assert.deepEqual(Object.keys(p.text).sort(), LANGS, file);
    const html = fs.readFileSync(at(file), "utf8"), strip = s => s.replace(/<html[^>]*>|<title>[^<]*<\/title>|<link rel="canonical"[^>]*>|<meta (name="description"|property="og:)[^>]*>/g, "");
    for (const l of LANGS) {
      const out = page(html, file, l), tag = k => out.match(new RegExp(`="${k}" content="([^"]*)"`))[1];
      assert.equal(strip(out), strip(html));
      assert.equal(tag("og:url"), `https://ztmy-station.pages.dev/${p.name(l)}`);
      if (p.card) assert.ok(fs.existsSync(at(new URL(tag("og:image")).pathname.slice(1))), tag("og:image"));
    }
  }
});
test("the language menu offers the same languages", () => { for (const [f, re] of [["app.js", /const LANG_CODES = (\[[^\]]+\])/]]) assert.deepEqual(JSON.parse(fs.readFileSync(at(f), "utf8").match(re)[1]).sort(), LANGS); });
test("the upload stops when a file is missing", async () => {
  const { PAGES, page, missing } = await load(), dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "ztmy-pages-"));
  try {
    for (const d of ["shared", "i18n", "lists"]) fs.cpSync(at(d), path.join(dir, d), { recursive: true });
    for (const f of ["index.html", "bot.html", "app.js", "style.css", "data.json"]) fs.copyFileSync(at(f), path.join(dir, f));
    for (const [file, p] of Object.entries(PAGES)) for (const l of LANGS) fs.writeFileSync(path.join(dir, p.name(l) + ".html"), page(fs.readFileSync(at(file), "utf8"), file, l));
    const lists = require("../data.json").previous_lists.map(l => l.file);
    assert.deepEqual(missing(dir, lists), []);
    const out = ["shared/share-ko.png", "shared/song-names.js", "i18n/ja.json", "bot-en.html", lists[0]];
    for (const f of out) fs.rmSync(path.join(dir, f));
    assert.deepEqual(missing(dir, lists).sort(), out.sort());
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test("an address keeps its other parts when the language changes, and a strange language code is not taken", () => {
  const vm = require("vm"), app = fs.readFileSync(at("app.js"), "utf8"), bot = fs.readFileSync(at("bot.html"), "utf8");
  const world = (href, stored) => { const c = { URL, URLSearchParams, Object, location: new URL(href), localStorage: { getItem: () => stored || null, setItem() {} }, document: { getElementById: () => ({}) }, byTz: () => "en", render() {} };
    c.history = { state: null, replaceState(_, __, u) { c.location = new URL(u, c.location); } }; return vm.createContext(c); };
  const a = world("https://x.dev/?lang=en&x=a&x=b#list");
  vm.runInContext(app.slice(app.indexOf("const LANG_CODES"), app.indexOf("const botUrl")) + ';setUrlLang("en")', a);
  assert.equal(a.location.href, "https://x.dev/en?x=a&x=b#list");
  const line = k => bot.split(/\r?\n/).find(l => l.startsWith(k));
  const code = 'const P = { en: 1, ja: 1 };' + line("const urlLang") + line("const has") + bot.slice(bot.indexOf("function pick"), bot.indexOf("function render")) + line("const show");
  const b = world("https://x.dev/bot?lang=en&x=1#demo"); vm.runInContext(code + ';show("ja", true)', b);
  assert.equal(b.location.href, "https://x.dev/bot-ja?x=1#demo");
  for (const p of ["bot?lang=constructor", "bot-constructor"]) assert.equal(vm.runInContext(code + ";pick()", world("https://x.dev/" + p, "toString")), "en");
});
test("the timetable works without the file of song names", () => {
  const app = fs.readFileSync(at("app.js"), "utf8").split(/\r?\n/), line = k => app.find(l => l.startsWith(k)), c = { LANG: "en", esc: String };
  assert.equal(require("vm").runInNewContext(line("globalThis.ZTMYSongNames ??=") + line("const trName") + 'trName("残機") + ZTMYSongNames.english("残機")', c), "");
});
