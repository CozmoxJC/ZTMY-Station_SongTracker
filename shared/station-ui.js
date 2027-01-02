"use strict";
const StationUI = (() => {
// Local artwork for private mode and unavailable thumbnails.
function skyline(seed, miniature = false) {
  const palettes = [
    ['20194d','775ccc','ee77ad','ffb08a','ffe5ac','734b9d','372967','171636'],
    ['0a1741','234595','ab76b5','fc897f','ffd9a1','5e5695','212e61','0a1231'],
    ['13234c','176294','30b7c2','c9dcaa','fff6be','36829c','163e61','081b38'],
    ['37103b','a93965','fa7057','ffbb69','fff4c8','b34c59','63204b','210f33'],
    ['1a1645','553499','b599ec','f7b7cb','fff2cf','76519f','392474','120e31']
  ];
  const p = palettes[seed % palettes.length].map(v=>'#'+v);
  const id = 'sky' + seed;
  let r = seed + 7;
  const rand = n => { r = (r * 16807) % 2147483647; return Math.floor(r * n / 2147483647); };
  const rect = (x,y,w,h,c,o=1) => '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+c+'" opacity="'+o+'"/>';
  let s = '<svg aria-hidden="true" viewBox="0 0 400 225" preserveAspectRatio="xMidYMid slice" shape-rendering="crispEdges"><defs><linearGradient id="'+id+'" x2="0" y2="1">'+
    [0,1,2,3,4].map((i)=>'<stop offset="'+[0,37,63,78,100][i]+'%" stop-color="'+p[i]+'"/>').join('')+'</linearGradient></defs>';
  s += rect(0,0,400,225,'url(#'+id+')');
  const moon = miniature ? 90+rand(225) : 265;
  for(let i=0;i<(miniature?18:94);i++) s+=rect(rand(400),rand(103),1,1,'white',.25+rand(7)/10);
  for(const rad of [55,44,36,30]) s+='<circle cx="'+moon+'" cy="76" r="'+rad+'" fill="'+p[4]+'" opacity="'+(rad===30?1:.07)+'"/>';
  for(let i=0;i<16;i++){
    const x=rand(460)-60,y=40+rand(100);
    for(let j=0;j<7;j++)s+=rect(x+rand(32),y+rand(9),rand(58)+4,rand(3)+1,p[3],.15);
  }
  for(let i=0;i<3;i++)s+='<path d="M'+(120+rand(200))+' '+rand(45)+' l-34 18 12 -7z" fill="white"/>';
  for(let d=0;d<3;d++){
    const c=p[5+d],base=166+d*22;
    for(let x=-10;x<400;){
      const w=5+rand(12+d*11),h=rand(24+d*8)+6+Math.floor(Math.abs(x-240)/9),y=base-h;
      s+=rect(x,y,w,230-y,c)+rect(x+2,y-3,w/2,3,c);
      if(rand(3)===0)s+=rect(x+3,y-13,1,14,c)+rect(x+3,y-13,1,1,'#ff7982');
      if(!miniature)for(let j=3;j<w-2;j+=4)for(let k=4;k<h;k+=6)if(!rand(3))s+=rect(x+j,y+k,2,2,rand(2)?p[4]:p[2],.35+rand(6)/10);
      x+=w;
    }
  }
  if(!miniature){
    const ink=p[7];
    for(const [x,y] of [[38,16],[108,88],[161,129],[367,48]]){
      s+=rect(x,y,3,210-y,ink);
      for(let k=0;k<2;k++){
        s+=rect(x-12,y+7+k*10,28,2,ink);
        for(let a=-9;a<=12;a+=7)s+=rect(x+a,y+4+k*10,2,4,ink);
      }
    }
    for(const [y,w] of [[0,1],[5,.6],[12,1],[19,.7]])s+='<path d="M-10 9 Q25 25 39 21 Q70 83 108 93 Q135 130 161 135 Q289 156 368 54 L410 25" transform="translate(0 '+y+')" fill="none" stroke="'+ink+'" stroke-width="'+w+'" shape-rendering="geometricPrecision"/>';
    s+=rect(0,196,400,4,ink)+rect(0,207,400,20,ink);
    for(let i=0;i<400;i+=18)s+=rect(i,196,2,13,ink);
    s+=rect(184,181,133,5,ink)+rect(189,185,123,45,ink);
    s+='<path fill="'+ink+'" d="M228 182q-5-12 2-22l4-9-4-6 1-14 6 5 9-1 5-6 2 14-5 8 2 9q5 9 2 22z"/><path d="M233 178Q214 176 219 193T209 211" fill="none" stroke="'+ink+'" stroke-width="5"/>';
    for(let i=0;i<6;i++)s+=rect(274+i*5,190,3,2,i===5?'#ff676c':p[2]);
  }
  return s+'</svg>';
}

  const thumbs = new Map();
  let epoch = 0, dayKey = "", dateChoice = "";
  function landscape(id) {
    if (!thumbs.has(id)) {
      const svg = skyline(id * 17, true).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');
      thumbs.set(id, URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })));
    }
    return thumbs.get(id);
  }

  function thumbnailUrl(id, large = false) {
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{11}$/.test(id) || watchMode === "nc") return "";
    return "https://i.ytimg.com/vi/" + id + (large ? "/hqdefault.jpg" : "/mqdefault.jpg");
  }

  function thumb(video) {
    const id = Number(video.id) || 0;
    const src = thumbnailUrl(video.youtube_id) || thumbnailUrl(STATION_ID, true) || landscape(id);
    return `<img class="station-thumb" data-seed="${id}" alt="" loading="lazy" referrerpolicy="no-referrer" src="${src}">`;
  }

  function fallback(img) {
    if (img.classList.contains("station-cover")) img.remove();
    else if (img.classList.contains("station-thumb") && !img.src.startsWith("blob:")) {
      const station = thumbnailUrl(STATION_ID, true);
      img.src = station && img.src !== station ? station : landscape(Number(img.dataset.seed));
    }
  }

  function resetImages() {
    // Hidden tabs can still have pending lazy images.
    document.querySelectorAll("img.station-thumb, img.station-cover").forEach(fallback);
  }

  function mount(pin) {
    document.addEventListener("error", e => {
      if (e.target instanceof HTMLImageElement) fallback(e.target);
    }, true);
    const stage = document.createElement("div");
    stage.id = "stage";
    pin.before(stage);
    stage.before(document.querySelector("nav"));
    const program = document.createElement("div");
    program.id = "program";
    stage.append(pin, program);
    program.append(...document.querySelectorAll("main > section"));
    pin.insertAdjacentHTML("afterbegin", '<button id="artwork" hidden><span></span></button><div id="songRow"><button id="compactSong" hidden></button><button type="button" id="chatSync" aria-expanded="false" hidden></button></div>');
    $("artwork").onclick = openStation;
    $("compactSong").onclick = () => window.scrollTo(0, 0);
    const tools = document.createElement("div");
    $("next").before(tools);
    tools.id = "schedule-tools";
    tools.innerHTML = `<div class="schedule-head">
      <h2 id="upcoming"></h2>
      <button id="qbtn" aria-expanded="false" aria-controls="qbox"></button>
    </div>
    <div id="qbox" class="bar panel" hidden>${dtHtml("dt")}<button id="qgo"></button></div>
    <div id="previewBar" hidden><span id="previewAt" class="num"></span><button id="live"></button></div>
    <details id="daily"><summary></summary><div class="day-controls"><button data-shift="-1">‹</button><input type="date"><button data-shift="1">›</button><button data-shift="0"></button></div><div id="dayRows"></div></details>`;
    dtUi("dt");
    const day = $("daily"), input = day.querySelector("input");
    day.ontoggle = () => { if (day.open) refresh(); };
    input.onchange = () => { dateChoice = input.value; refresh(); };
    tools.onclick = e => {
      const b = e.target.closest("button");
      if (!b || PAUSE || !ready()) return;
      if (b.dataset.shift != null) {
        const n = Number(b.dataset.shift);
        dateChoice = n ? shiftDate(input.value, n) : toInput(now(), tz).slice(0, 10);
        refresh();
      } else if (b.dataset.at) preview(b);
    };
    $("next").addEventListener("click", e => {
      const b = e.target.closest("button[data-at]");
      if (b) preview(b);
    });
  }

  function preview(button) {
    const at = Number(button.dataset.at);
    if (PAUSE || !ready() || !Number.isFinite(at)) return;
    isLive = false;
    if (!$("qbox").hidden) $("qbtn").click();
    // Sample inside the requested segment to avoid fractional boundary drift.
    qms = Math.round(at) + 1;
    dtSet("dt", toInput(qms, tz), true);
    render();
    $("stick").querySelector("[data-live]")?.focus({preventScroll:true});
    window.scrollTo(0, 0);
  }

  function cover(open) {
    const art = $("artwork");
    if (!art) return;
    art.hidden = open || (!splitLook() && !$("stage").classList.contains("conversation"));
    if (!art.hidden && !art.querySelector("svg")) art.insertAdjacentHTML("afterbegin", skyline(21));
    if (!art.hidden && !art.querySelector("img")) {
      const url = thumbnailUrl(STATION_ID, true);
      if (url) art.querySelector("span").insertAdjacentHTML("beforebegin",
        `<img class="station-cover" alt="" loading="lazy" referrerpolicy="no-referrer" src="${url}">`);
    }
    art.querySelector("span").textContent = "▶ " + T("收看電台");
    art.title = T("收看電台");
    $("compactSong").hidden = !open;
  }

  // Use real boundaries from the prepared schedule. Never infer an unknown start.
  function segments(from, until) {
    const items = [];
    for (let cursor = from; cursor < until;) {
      // Probe inside the interval. Floating-point loop arithmetic can otherwise
      // put an exact millisecond boundary back into the previous track.
      const probe = cursor + 1;
      const L = locate(probe), v = L.v;
      const base = probe - L.within * 1000;
      const next = v.tracks.find((t, k) => k > L.k && t.start != null && t.start > L.within);
      // A track may start after the end: the video is shorter on the radio now than when its tracks were timed
      const end = Math.min(until, Math.round(base + Math.min(next?.start ?? v.duration, v.duration) * 1000));
      if (!(end > cursor)) break;
      const name = !L.track || !L.track.name || L.fuzzy ? T("曲目起點未知") :
        (RADIO.isSong(L.track) ? L.track.name : segLabel(L.track.name)) + RADIO.partLabel(L.track, LANG);
      items.push({ start: cursor, end, name, video: v, trackIndex: L.k });
      cursor = end;
    }
    return items;
  }

  function edition(title) {
    if (/\bAudio Track\b/i.test(title)) return "Audio Track";
    if (/』\s*MV\b/i.test(title)) return "MV";
    if (/\bLyric Video\b/i.test(title)) return "Lyric Video";
    if (/\bSpecial Movie\b/i.test(title)) return "Special Movie";
    if (/\bAbout Songwriting\b/i.test(title)) return "About Songwriting";
    if (/\b(?:LIVE Blu-ray|Live Performance|MTV Unplugged)\b/i.test(title) ||
        /[（(]from\s*[｢「]?(?:ROAD GAME|永遠深夜万博|ZUTOMAYO FACTORY|坐・ZOMBIE CRAB LABO|本格中華喫茶|やきやきヤンキーツアー)/i.test(title)) return "LIVE";
    return "";
  }

  function shiftDate(date, by) {
    const d = new Date(date + "T12:00Z");
    d.setUTCDate(d.getUTCDate() + by);
    return d.toISOString().slice(0,10);
  }

  function remainingTime(seconds) {
    return hms(Math.max(0, Math.ceil(Math.round(seconds * 1000) / 1000)));
  }

  function refresh() {
    const tools = $("schedule-tools"), compact = $("compactSong");
    if (!tools) return;
    const valid = ready() && !PAUSE;
    if (compact && ((watchOpen && playerPinned) || $("stage").classList.contains("conversation"))) {
      let label = T("時刻表暫停");
      let remaining = "";
      let video = "";
      if (valid) {
        const L = locate(qms);
        label = L.track && !L.fuzzy ? nm(L.track) : esc(L.v.title);
        remaining = remainingTime(syncSeg(L).next - L.within);
        // With the chat open the card is hidden: name the video too, unless the first line already is its title.
        if (L.track && !L.fuzzy && $("stage").classList.contains("conversation")) video = `#${L.v.id} · ${L.v.title}`;
      }
      compact.innerHTML = `<strong>${label}${video ? `<span class="vt">${esc(video)}</span>` : ""}</strong><span class="num">${remaining}</span><small>↑ ${esc(T("展開"))}</small>`;
      if (compact.title !== video) compact.title = video;
    }
    tools.hidden = !valid || tab !== "next";
    if (!valid) {
      $("dayRows").replaceChildren();
      dayKey = "";
    }
    if (tools.hidden) return;
    const bar = $("previewBar");
    bar.hidden = isLive;
    if (!isLive) $("previewAt").textContent = T("查詢中：{t}", { t: fmt(qms) });
    const day = $("daily");
    const title = $("upcoming");
    if (title.textContent !== T("接下來")) title.textContent = T("接下來");
    const common = [epoch, LANG, tz, HOUR12, ANCH.ms, TOTAL].join("|");
    const summary = day.querySelector("summary");
    if (summary.textContent !== T("每日節目表")) summary.textContent = T("每日節目表");
    if (!day.open) return;
    const date = dateChoice || toInput(qms, tz).slice(0,10);
    if (dayKey === common + date) return;
    dayKey = common + date;
    const input = day.querySelector("input");
    input.value = date;
    input.setAttribute("aria-label", T("每日節目表"));
    day.querySelectorAll("[data-shift]").forEach((b,i) => {
      const text = T(["上一天","下一天","今天"][i]);
      b.setAttribute("aria-label",text);
      if (i === 2) b.textContent = text;
    });
    const begin = parseInTZ(date + "T00:00",tz);
    const end = parseInTZ(shiftDate(date,1) + "T00:00",tz);
    const format = new Intl.DateTimeFormat(LOCALE,{timeZone:tz,hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:HOUR12?"h12":"h23"});
    $("dayRows").innerHTML = segments(begin,end).map(x =>
      `<button data-at="${x.start}"><span class="num">${format.format(x.start)}</span><span>${esc(x.name)}${rowName(x)}<small>#${esc(x.video.id)} · ${esc(x.video.title)}</small></span></button>`).join("");
  }

  // the song's name in the page language, for a row that names a song
  function rowName(x) {
    const t = x.video.tracks[x.trackIndex];
    return t && t.name && RADIO.isSong(t) && x.name.startsWith(t.name) ? trName(t.song || t.name, t.name) : "";
  }

  function invalidate() {
    epoch++;
    for (const url of thumbs.values()) URL.revokeObjectURL(url);
    thumbs.clear();
  }
  return { mount, cover, refresh, thumb, resetImages, edition, remainingTime, segments, shiftDate, invalidate };
})();
