const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(require.resolve("../app.js"), "utf8");
function fixture(width) {
  const c = {innerWidth: width, tab: "songs", chatOpen: false, renderWatch() {}, alignChat() {}, pushes: 0, backs: 0};
  c.history = {pushState() { c.pushes++; }, back() { c.backs++; }};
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

test("Mobile chat loads YouTube only on request and keeps the frame across redraws", () => {
  const c = fixture(375);
  let html = "", writes = 0;
  const box = {
    querySelector: sel => sel === "iframe" && html,
    set innerHTML(value) { html = value; writes++; },
    replaceChildren() { html = ""; }
  };
  c.chatSrc = () => "https://www.youtube.com/live_chat?v=test&embed_domain=example.test";
  vm.runInNewContext(source.slice(source.indexOf("function renderChatBody"), source.indexOf("function layoutChat")), c);
  c.renderChatBody(box);
  assert.equal(writes, 0);
  c.chatOpen = true;
  c.renderChatBody(box);
  assert.ok(html.includes('src="' + c.chatSrc() + '"'));
  c.renderChatBody(box);
  assert.equal(writes, 1);
  c.chatOpen = false;
  c.renderChatBody(box);
  assert.equal(html, "");
});

function navigation(width) {
  const c = fixture(width);
  const nodes = {};
  const $ = id => nodes[id] ??= { getBoundingClientRect: () => ({top: 10}) };
  const buttons = ["songs","owner"].map(t => ({
    dataset: {t}, classList: {toggle() {}}, setAttribute() {}, removeAttribute() {},
    click() { this.onclick(); }
  }));
  let frame = null, writes = 0;
  const box = {
    querySelector: sel => sel === ".chatfb" ? null : frame,
    set innerHTML(html) { frame = {html}; writes++; },
    replaceChildren() { frame = null; }
  };
  Object.assign(c, {
    $, autoPinned:false, playerPinned:false, splitLook:()=>false, render() {}, renderOwner() {},
    getComputedStyle:()=>({getPropertyValue:()=>""}), CHAT_URL:"", icon:()=>"",
    document: {querySelectorAll:()=>buttons, querySelector:q=>q==="nav"?{}:buttons.find(b=>q.includes(b.dataset.t))},
    renderWatch:()=>c.renderChatBody(box), chatSrc:()=>"https://www.youtube.com/live_chat?v=test"
  });
  vm.runInNewContext(source.slice(source.indexOf("function chatNav"),source.indexOf("function setChat")),c);
  vm.runInNewContext(source.slice(source.indexOf("function mountChat"),source.indexOf("function layoutChat")),c);
  vm.runInNewContext(source.match(/document\.querySelectorAll\("nav button"\)\.forEach\(b => b\.onclick = .*$/m)[0],c);
  c.mountChat({insertAdjacentHTML() {}});
  return {c, $, owner:buttons[1], frame:()=>frame, writes:()=>writes};
}

test("Chat viewport detects keyboard shrink but ignores browser chrome, zoom and desktop", () => {
  const c = fixture(375);
  vm.runInNewContext(source.slice(source.indexOf("let chatMax"),source.indexOf("function mountChat")),c);
  const vp = {height:390,offsetTop:93,scale:1};
  const result = c.chatViewport(375,760,vp,760,false);
  assert.equal(result.keyboard,true);
  assert.equal(result.top,93);
  assert.equal(result.height,390);
  assert.equal(c.chatViewport(375,390,vp,760,true).keyboard,true);
  assert.equal(c.chatViewport(375,760,{...vp,height:680},760,true).keyboard,false);
  assert.equal(c.chatViewport(375,760,{...vp,scale:2},760,true).keyboard,false);
  assert.equal(c.chatViewport(960,760,vp,760,true).keyboard,false);
  assert.equal(c.chatViewport(375,760,null,760,false).keyboard,false);
});

test("Keyboard expansion restores automatically, manual expansion persists until restored or closed", () => {
  const {c,$,owner,writes,frame}=navigation(375);
  const classes=new Set(), vp={height:812,scale:1,offsetTop:0};
  Object.assign(c,{window:{visualViewport:vp},innerHeight:812,T:s=>s,clearTimeout(){},setTimeout(){return 1;}});
  $("stage").classList={contains:k=>classes.has(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)};
  $("stage").style={setProperty(){},removeProperty(){}};
  $("chatMax").setAttribute=function(k,v){this[k]=v;};
  $("wchat").querySelector=frame;
  $("pin").scrollHeight=500;
  vm.runInNewContext(source.slice(source.indexOf("let chatMax"),source.indexOf("function mountChat")),c);
  owner.click();
  $("chatLive").onclick();
  c.syncChatViewport();
  const original=frame();
  vp.height=370;
  c.syncChatViewport();
  assert.ok(classes.has("chatFocus"));
  assert.ok(classes.has("chatMax"));
  assert.equal($("chatMax")["aria-pressed"],"true");
  vp.height=812;
  c.syncChatViewport();
  assert.ok(!classes.has("chatFocus") && !classes.has("chatMax"));
  vp.height=370;
  c.syncChatViewport();
  $("pin").scrollTop=0;
  $("chatMax").onclick();
  assert.ok(classes.has("chatFocus") && !classes.has("chatMax"));
  // Restored with the keyboard open: the chat input stays on screen even when player + chat are taller than the view.
  assert.equal($("pin").scrollTop,500);
  c.syncChatViewport();
  assert.ok(!classes.has("chatMax"));
  $("chatMax").onclick();
  vp.height=812;
  c.syncChatViewport();
  assert.ok(classes.has("chatMax"));
  $("chatMax").onclick();
  assert.ok(!classes.has("chatFocus"));
  assert.equal(frame(),original);
  assert.equal(writes(),1);
  $("chatMax").onclick();
  $("chatArchive").onclick();
  c.syncChatViewport();
  assert.ok(!classes.has("chatMax") && !classes.has("chatFocus"));
});

test("Rotating with the keyboard open keeps each orientation's height baseline", () => {
  const {c,$,owner,writes,frame}=navigation(375);
  const classes=new Set(), vp={height:812,scale:1,offsetTop:0};
  Object.assign(c,{window:{visualViewport:vp},innerHeight:812,T:s=>s,clearTimeout(){},setTimeout(){return 1;}});
  $("stage").classList={contains:k=>classes.has(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)};
  $("stage").style={setProperty(){},removeProperty(){}};
  $("chatMax").setAttribute=function(k,v){this[k]=v;};
  $("wchat").querySelector=frame;
  vm.runInNewContext(source.slice(source.indexOf("let chatMax"),source.indexOf("function mountChat")),c);
  owner.click();
  $("chatLive").onclick();
  c.document.activeElement=frame();
  // A browser that resizes the page for the keyboard: innerHeight shrinks with the visible height.
  const view=(w,h)=>{ c.innerWidth=w; c.innerHeight=h; vp.height=h; c.syncChatViewport(); };
  view(375,812);
  view(812,375);
  assert.ok(!classes.has("chatFocus"));
  // Back to portrait with the keyboard already open: the portrait baseline is still known.
  view(375,450);
  assert.ok(classes.has("chatFocus") && classes.has("chatMax"));
  view(375,812);
  assert.ok(!classes.has("chatFocus") && !classes.has("chatMax"));
  // Landscape again with the keyboard open, then closed: back to normal, baseline restored.
  view(812,215);
  assert.ok(classes.has("chatFocus"));
  view(812,375);
  assert.ok(!classes.has("chatFocus"));
  // Past 959 px the phone layout is off, and back below it works again.
  view(1024,600);
  assert.ok(!classes.has("chatFocus"));
  view(375,450);
  assert.ok(classes.has("chatFocus"));
  view(375,812);
  assert.ok(!classes.has("chatFocus"));
  assert.equal(writes(),1);
});

test("Back on a phone closes the chat keyboard first, then the live chat, before leaving the site", () => {
  const {c,$,owner,frame}=navigation(375);
  const classes=new Set(), vp={height:812,scale:1,offsetTop:0};
  Object.assign(c,{window:{visualViewport:vp},innerHeight:812,T:s=>s,clearTimeout(){},setTimeout(){return 1;}});
  $("stage").classList={contains:k=>classes.has(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)};
  $("stage").style={setProperty(){},removeProperty(){}};
  $("chatMax").setAttribute=function(k,v){this[k]=v;};
  $("wchat").querySelector=frame;
  let liveFocus=0;
  $("chatLive").focus=()=>{ liveFocus++; c.document.activeElement=$("chatLive"); };
  vm.runInNewContext(source.slice(source.indexOf("let chatMax"),source.indexOf("function mountChat")),c);
  c.renderWatch=()=>{ c.renderChatBody({querySelector:()=>frame(),set innerHTML(v){},replaceChildren(){}}); c.syncChatViewport(); };
  owner.click();
  $("chatLive").onclick();
  c.syncChatViewport();
  assert.equal(c.pushes,1);
  // Typing in the chat: Back only moves focus out of the frame (closing the keyboard) and keeps the chat.
  c.document.activeElement=frame();
  c.chatBack();
  assert.equal(c.chatOpen,true);
  assert.equal(liveFocus,1);
  assert.equal(c.pushes,2);
  assert.equal(c.backs,0);
  // Keyboard closed: Back leaves the live chat for the previous tab.
  c.chatBack();
  assert.equal(c.chatOpen,false);
  assert.equal(c.tab,"songs");
  assert.equal(c.backs,0);
  // Closing with the ✕ removes the entry; the popstate that follows changes nothing.
  c.setChat(true);
  assert.equal(c.pushes,3);
  $("chatExit").onclick();
  assert.equal(c.chatOpen,false);
  assert.equal(c.backs,1);
  c.chatBack();
  assert.equal(c.chatOpen,false);
  assert.equal(c.pushes,3);
});

test("Narrow fourth tab opens the archive without an iframe until Live chat is pressed", () => {
  for (const width of [375,959]) {
    const {c,$,owner,writes,frame}=navigation(width);
    owner.click();
    assert.equal(c.chatMode(c.chatOpen,true,c.tab),"archive");
    assert.equal(writes(),0);
    $("chatLive").onclick();
    assert.match(frame().html,/youtube\.com\/live_chat/);
    assert.equal(writes(),1);
    const shortcut = source.match(/const k = "1234".*?nb\.click\(\); }/)[0];
    vm.runInNewContext('((e)=>{'+shortcut+'})({key:"4"})',c);
    assert.equal(frame(),null);
    assert.equal(writes(),1);
    assert.equal(c.tab,"owner");
    c.setChat(false);
    assert.equal(c.tab,"songs");
    c.setChat(true);
    assert.equal(c.tab,"owner");
    assert.equal(writes(),2);
    $("chatArchive").onclick();
    assert.equal(frame(),null);
  }
});

test("Live chat keeps a focusable pressed button and Exit focuses the return tab", () => {
  const {c,$,owner,writes}=navigation(375);
  const query=c.document.querySelector;
  let focused=false;
  c.document.querySelector=q=>q==='nav button[aria-current="page"]'
    ? {focus(){ focused=c.tab==="songs"; }} : query(q);
  Object.assign(c,{T:s=>s,STATION_URL:""});
  $("stage").classList={toggle(){}};
  $("wchat").querySelector=()=>null;
  for(const id of ["chatLive","chatArchive","chatMC","chatExit","chatOut"])
    $(id).setAttribute=function(k,v){this[k]=v;};
  vm.runInNewContext(source.match(/function layoutChat\(\) \{[\s\S]*?\n\}/)[0],c);
  owner.click();
  $("chatLive").onclick();
  c.layoutChat();
  assert.equal($("chatLive").disabled,false);
  assert.equal($("chatLive")["aria-pressed"],"true");
  $("chatLive").onclick();
  assert.equal(writes(),1);
  $("chatExit").onclick();
  assert.equal(focused,true);
});

test("Chat always shows a YouTube link above the frame, opening the watch page on phones", () => {
  for (const [width, url] of [[375, "watch"], [959, "watch"], [960, "popout"]]) {
    const c = fixture(width);
    const p = {firstChild: {}, lastChild: {}};
    let html = "";
    const box = {
      querySelector: sel => sel === ".chatfb" ? (html && p) : sel === "iframe" && html,
      set innerHTML(value) { html = value; },
      replaceChildren() { html = ""; }
    };
    Object.assign(c, {T: s => "T:" + s, STATION_URL: "watch", CHAT_URL: "popout", chatSrc: () => "https://www.youtube.com/live_chat?v=test"});
    vm.runInNewContext(source.slice(source.indexOf("function renderChatBody"), source.indexOf("function layoutChat")), c);
    c.chatOpen = true;
    c.renderChatBody(box);
    assert.ok(html.indexOf('class="chatfb"') < html.indexOf("<iframe"));
    assert.match(html, /<a target="_blank" rel="noopener noreferrer">/);
    assert.equal(p.firstChild.textContent, "T:聊天室沒有顯示？");
    assert.equal(p.lastChild.textContent, "T:到 YouTube 看聊天室");
    assert.equal(p.lastChild.href, url);
  }
});

test("Shrinking an open desktop chat keeps its iframe", () => {
  const {c,frame,writes}=navigation(960);
  c.setChat(true);
  const original=frame();
  assert.ok(original);
  c.innerWidth=959;
  const resize=source.split('matchMedia("(min-width:960px)").addEventListener("change", () => {')[1].split("});")[0];
  vm.runInNewContext("(()=>{"+resize+"})()",c);
  assert.equal(c.tab,"owner");
  assert.equal(frame(),original);
  assert.equal(writes(),1);
});
