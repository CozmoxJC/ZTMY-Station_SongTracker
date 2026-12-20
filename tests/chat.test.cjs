const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(require.resolve("../app.js"), "utf8");
function fixture(width) {
  const c = {innerWidth: width, tab: "songs", chatOpen: false, renderWatch() {}, alignChat() {}};
  vm.runInNewContext(source.slice(source.indexOf("let chatReturn"), source.indexOf("function alignChat")), c);
  c.chatNav = id => { c.tab = id; };
  return c;
}

test("Desktop chat is independent of the schedule or owner archive", () => {
  const c = fixture(960);
  c.setChat(true);
  assert.equal(c.tab, "songs");
  assert.equal(c.chatMode(c.chatOpen, false, c.tab), "live");
  c.setChat(false);
  assert.equal(c.chatMode(c.chatOpen, false, "owner"), "off");
});

test("Narrow chat uses the fourth tab and returns to the previous tab", () => {
  const c = fixture(959);
  vm.runInNewContext('chatReturn = "songs"', c);
  c.setChat(true);
  assert.equal(c.tab, "owner");
  assert.equal(c.chatMode(false, true, c.tab), "archive");
  c.setChat(false);
  assert.equal(c.tab, "songs");
  assert.equal(c.chatMode(false, true, c.tab), "off");
});

test("Demo reactions work locally and closing the panel clears them", () => {
  const c = fixture(375);
  const rows = [], controls = {};
  const feed = {append: row => rows.push(row)};
  const box = {
    querySelector: sel => sel === ".sampleFeed" ? feed : controls,
    replaceChildren: () => { rows.length = 0; }
  };
  Object.assign(c, {
    chatOpen: true, LANG: "en", STATION_URL: "about:blank",
    T: x => x, esc: x => x,
    document: {createElement: () => ({append(author, text) { this.message = text; }})}
  });
  vm.runInNewContext(source.slice(source.indexOf("function renderChatBody"), source.indexOf("function layoutChat")), c);
  c.renderChatBody(box);
  assert.doesNotMatch(box.innerHTML, /iframe/);
  controls.onclick({target: {matches: () => true, textContent: "🌙"}});
  assert.equal(rows.at(-1).message, "🌙");
  c.chatOpen = false;
  c.renderChatBody(box);
  assert.equal(rows.length, 0);
});
