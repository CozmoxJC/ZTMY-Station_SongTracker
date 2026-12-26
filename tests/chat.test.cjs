const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(require.resolve("../app.js"), "utf8");
function fixture(width) {
  const c = {innerWidth: width, tab: "songs", chatOpen: false, renderWatch() {}, alignChat() {}, pushes: 0, backs: 0, $: () => ({}), document: {querySelector: () => null}};
  c.history = {state:null, pushState(state) { this.state=state; c.pushes++; }, back() { c.backs++; }};
  c.matchMedia = () => ({matches:true});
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
    $, autoPinned:false, playerPinned:false, watchOpen:false, pinWanted:()=>true, splitLook:()=>false, render() {}, renderOwner() {},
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

function historyChat() {
  const nav=navigation(375);
  const {c,$,owner,frame}=nav;
  const classes=new Set(), vp={height:812,scale:1,offsetTop:0};
  Object.assign(c,{window:{visualViewport:vp},innerHeight:812,T:s=>s,clearTimeout(){},setTimeout(){return 1;}});
  $("stage").classList={contains:k=>classes.has(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)};
  $("stage").style={setProperty(){},removeProperty(){}};
  $("chatMax").setAttribute=function(k,v){this[k]=v;};
  $("wchat").querySelector=frame;
  $("chatLive").focus=()=>{ c.document.activeElement=$("chatLive"); };
  vm.runInNewContext(source.slice(source.indexOf("let chatMax"),source.indexOf("function mountChat")),c);
  const render=c.renderWatch;
  c.renderWatch=()=>{ render(); c.syncChatViewport(); };
  const entries=[null];
  let index=0,pending=false;
  const move=step=>{
    index+=step;
    assert.ok(index>=0 && index<entries.length,"navigation left the site");
    c.history.state=entries[index];
    c.chatBack();
  };
  c.history.pushState=state=>{
    entries.splice(index+1,Infinity,state);
    c.history.state=entries[++index];
    c.pushes++;
  };
  c.history.back=()=>{
    assert.ok(index>0 && !pending,"only one owned entry can be removed");
    pending=true;
    c.backs++;
  };
  owner.click();
  $("chatLive").onclick();
  c.syncChatViewport();
  return {...nav,vp,move,index:()=>index,finish(){
    assert.ok(pending);
    pending=false;
    move(-1);
  }};
}

test("Back on a phone closes the chat keyboard first, then the live chat, before leaving the site", () => {
  const {c,$,frame,move,finish,vp}=historyChat();
  assert.equal(c.pushes,1);
  // Typing in the chat: Back only moves focus out of the frame (closing the keyboard) and keeps the chat.
  c.document.activeElement=frame();
  vp.height=390;
  c.syncChatViewport();
  move(-1);
  assert.equal(c.chatOpen,true);
  assert.equal(c.document.activeElement,$("chatLive"));
  assert.equal(c.pushes,2);
  assert.equal(c.backs,0);
  // The keyboard animation can still be in progress.
  move(-1);
  assert.equal(c.chatOpen,false);
  assert.equal(c.tab,"songs");
  assert.equal(c.backs,0);
  // Closing with the ✕ removes the entry; the popstate that follows changes nothing.
  c.setChat(true);
  assert.equal(c.pushes,3);
  $("chatExit").onclick();
  assert.equal(c.chatOpen,false);
  assert.equal(c.backs,1);
  finish();
  assert.equal(c.chatOpen,false);
  assert.equal(c.pushes,3);
});

for (const mode of ["manual", "auto"]) {
  test(`Changing the ${mode} theme leaves chat history intact until reopen`, () => {
    const {c,$,frame,writes,index,finish}=historyChat();
    $("chatExit").onclick();
    finish();
    let preference=mode==="auto" ? "auto" : "light";
    c.document.documentElement={dataset:{}};
    const query=c.document.querySelector;
    c.document.querySelector=q=>q==="#wchat iframe" ? frame() : query(q);
    Object.assign(c,{
      THEME:"light", STATION_ID:"test", location:{hostname:"example.test"},
      mqDark:{matches:false}, localStorage:{getItem:()=>preference}
    });
    vm.runInNewContext(source.match(/function resolveTheme\(\).*$/m)[0]+"\n"+
      source.slice(source.indexOf("const chatSrc ="),source.indexOf("let autoPinned")),c);
    c.setChat(true);
    const original=frame(), initialWrites=writes(), initialPushes=c.pushes;
    const src=original.html.match(/src="([^"]+)"/)[1];
    assert.doesNotMatch(src,/dark_theme/);
    original.getAttribute=()=>src;
    Object.defineProperty(original,"src",{set(){assert.fail("iframe navigation adds a history entry");}});
    if(mode==="auto") c.mqDark.matches=true;
    else preference="dark";
    c.applyTheme();
    if(mode==="manual") c.renderWatch();
    assert.equal(c.document.documentElement.dataset.theme,"dark");
    assert.equal(frame(),original);
    assert.equal(writes(),initialWrites);
    assert.equal(c.pushes,initialPushes);
    assert.equal(index(),1);
    $("chatExit").onclick();
    finish();
    assert.equal(index(),0);
    c.setChat(true);
    assert.match(frame().html,/dark_theme=1/);
  });
}

test("Manual maximize without typing cannot trap Back", () => {
  const {c,$,move,index}=historyChat();
  $("chatMax").onclick();
  move(-1);
  assert.equal(c.tab,"songs");
  assert.equal(index(),0);
});

test("Close and reopen waits for the previous traversal, including breakpoint changes", () => {
  for(const resize of [false,true]){
    const {c,$,finish,index,frame}=historyChat();
    const original=frame();
    if(resize){
      c.innerWidth=960; c.syncChatViewport();
      c.innerWidth=959; c.syncChatViewport();
      assert.equal(frame(),original);
    }else{
      $("chatArchive").onclick();
      $("chatLive").onclick();
    }
    assert.equal(c.pushes,1);
    finish();
    assert.equal(index(),1);
    assert.equal(c.chatOpen,true);
    $("chatExit").onclick();
    finish();
    assert.equal(index(),0);
    assert.equal(c.tab,"songs");
  }
});

test("Forward opens only the archive and reuses its entry for live chat", () => {
  const {c,$,move,index,frame,finish,writes}=historyChat();
  move(-1); move(1);
  assert.equal(c.tab,"owner");
  assert.equal(frame(),null);
  assert.equal(writes(),1);
  move(-1);
  assert.equal(c.tab,"songs");
  move(1);
  $("chatLive").onclick();
  assert.equal(index(),1);
  $("chatExit").onclick(); finish();
  assert.equal(index(),0);
});

test("The last close wins when a reopen is cancelled before popstate", () => {
  const {c,$,finish,index}=historyChat();
  $("chatArchive").onclick();
  $("chatLive").onclick();
  $("chatExit").onclick();
  finish();
  assert.equal(c.backs,1);
  assert.equal(c.pushes,1);
  assert.equal(index(),0);
  assert.equal(c.chatOpen,false);
  assert.equal(c.tab,"songs");
});

test("Exit does not traverse a history entry that no longer belongs to the chat", () => {
  const {c,$}=historyChat();
  c.history.state={other:true};
  $("chatExit").onclick();
  assert.equal(c.backs,0);
  assert.equal(c.tab,"songs");
});

test("A desktop window getting shorter with chat focused is not a keyboard", () => {
  const {c,$,frame,vp}=historyChat();
  // A laptop can have a touchscreen in addition to its primary mouse.
  c.matchMedia=query=>({matches:query==="(any-pointer: coarse)"});
  c.document.activeElement=frame();
  c.innerWidth=800;
  c.syncChatViewport();
  vp.height=c.innerHeight=620;
  c.syncChatViewport();
  assert.equal($("chatMax")["aria-pressed"],"false");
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

test("The chat's YouTube link sits beside the chat's name on wide screens, above the frame on phones, and goes with the chat", () => {
  const c = fixture(960), log = [];
  const box = {name:"box", kids:[], querySelector: s => box.kids.find(k => s === ".chatfb" ? k === p : k === "frame") || null,
    prepend(x) { tools.kids = tools.kids.filter(k => k !== x); box.kids.unshift(x); x.parentNode = box; log.push("box"); }, replaceChildren() { box.kids = []; }};
  const tools = {kids:[]};
  const p = {firstChild:{}, lastChild:{}, parentNode:box, remove() { tools.kids = tools.kids.filter(k => k !== p); p.parentNode = null; }};
  box.kids = [p, "frame"];
  const live = {after(x) { box.kids = box.kids.filter(k => k !== x); tools.kids.push(x); x.parentNode = tools; log.push("tools"); }};
  Object.assign(c, {T:s=>s, STATION_URL:"watch", CHAT_URL:"popout", chatSrc:()=>"", $:id => id === "chatTools" ? tools : live,
    document:{querySelector:s => { assert.equal(s, "#chatTools .chatfb"); return tools.kids[0] || null; }}});
  vm.runInNewContext(source.slice(source.indexOf("function renderChatBody"), source.indexOf("function layoutChat")), c);
  c.chatOpen = true;
  c.renderChatBody(box); c.renderChatBody(box);
  assert.deepEqual(log, ["tools"]); assert.equal(p.lastChild.href, "popout"); assert.deepEqual(box.kids, ["frame"]);
  c.innerWidth = 375;
  c.renderChatBody(box);
  assert.equal(p.parentNode, box); assert.equal(p.lastChild.href, "watch"); assert.equal(box.kids[0], p);
  c.innerWidth = 960; c.renderChatBody(box); c.chatOpen = false; c.renderChatBody(box);
  assert.equal(tools.kids.length, 0); assert.equal(box.kids.length, 0);
});
