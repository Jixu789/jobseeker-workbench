/* ============================================================
   JOBSEARCH · 个人知识库（经历卡片 → 简历排版）
   ------------------------------------------------------------
   定位：把「一段经历」存成一张卡片，只写一次，之后按岗位勾选复用。
   1) 左侧个人档案：头像 / 基本信息 / 教育经历 / 个人奖项 / 社交账号
   2) 右侧经历卡片：分类筛选、搜索、拖动排序、增删改、批量选择
   3) 勾选卡片 → 按常见简历模板（经典单栏 / 左右双栏 / 紧凑一页）排版，可直接打印成 PDF
   数据只存本机 localStorage（data.kb），不上传；生成的排版稿不改动简历库。
   ============================================================ */

const KB_CATS = [
  { key:"intern",   label:"实习经历" },
  { key:"work",     label:"工作经历" },
  { key:"project",  label:"项目 / 科研" },
  { key:"campus",   label:"校园经历" },
  { key:"practice", label:"实践经历" },
  { key:"skill",    label:"技能" },
  { key:"honor",    label:"荣誉" },
  { key:"other",    label:"其他" },
];
const KB_CAT_LABEL = k => (KB_CATS.find(c=>c.key===k)||{}).label || "其他";
const KB_TPL = [
  { key:"classic", label:"经典单栏", desc:"最常见的中文简历版式，ATS 友好" },
  { key:"side",    label:"左右双栏", desc:"左侧放联系方式与技能，右侧放经历" },
  { key:"compact", label:"紧凑一页", desc:"字号收紧，内容多时压到一页" },
];
/* 页面级临时状态（不落盘）：当前分类、搜索词、拖动中的卡片 */
const KB_VIEW = { cat:"all", q:"", drag:null };

/* ---------- 数据整形 ---------- */
function kbEnsure(){
  if(!data.kb || typeof data.kb!=="object") data.kb = {};
  const k = data.kb;
  k.v = 1;
  k.profile = Object.assign({ name:"", target:"", phone:"", email:"", city:"", site:"", summary:"", avatar:"", edu:[], honors:"", links:[] }, k.profile||{});
  const p = k.profile;
  if(!Array.isArray(p.edu)) p.edu = [];
  if(!Array.isArray(p.links)) p.links = [];
  if(typeof p.honors!=="string") p.honors = String(p.honors||"");
  if(!Array.isArray(k.items)) k.items = [];
  if(!Array.isArray(k.sel)) k.sel = [];
  if(!k.tpl || !KB_TPL.some(t=>t.key===k.tpl)) k.tpl = "classic";
  k.items.forEach(it=>{
    if(!it) return;
    if(!it.id) it.id = uid("kb");
    if(!Array.isArray(it.bullets)) it.bullets = [];
    if(!Array.isArray(it.tags)) it.tags = [];
    if(!it.cat || !KB_CATS.some(c=>c.key===it.cat)) it.cat = "other";
  });
  /* 选择集里可能有已删除的卡片，读的时候顺手清掉 */
  k.sel = k.sel.filter(id=>k.items.some(i=>i.id===id));
  return k;
}
function kbItem(id){ return (kbEnsure().items||[]).find(i=>i.id===id)||null; }
function kbSelected(){ const k=kbEnsure(); const s=new Set(k.sel); return k.items.filter(i=>s.has(i.id)); }
/* 写盘失败（配额满 / 无痕 / Safari 回收）必须让用户知道，不能提示「已保存」 */
function kbSave(okMsg){
  if(!store.save()){ toast("本机存储写不进去，这次修改没有保存"); return false; }
  if(okMsg) toast(okMsg);
  return true;
}

/* ---------- 简历素材拼装（只复述卡片与档案，不生成没写过的内容） ---------- */
function kbParsePeriod(s){
  const t=String(s||"");
  const m=t.match(/(19|20)\d{2}(?:[.\-/年]\s*\d{1,2})?/g);
  if(!m||!m.length) return 0;
  const last=m[m.length-1].replace(/[年]/,"-").replace(/[.]/g,"-");
  const [y,mo]=last.split("-");
  return (+y||0)*100 + (+mo||0);
}
function kbGuessCat(title, org){
  const s=`${title||""} ${org||""}`;
  if(/实习|intern/i.test(s)) return "intern";
  if(/竞赛|大赛|奖项|奖学金|荣誉|证书|称号/.test(s)) return "honor";
  if(/学生会|社团|班级|团支部|志愿|支教|班长|部长|主席/.test(s)) return "campus";
  if(/技能|技术栈|工具|语言|框架|证书/.test(s)) return "skill";
  if(/项目|系统|平台|小程序|APP|论文|科研|课题|实验/.test(s)) return "project";
  return "other";
}
function kbDocData(items){
  const k = kbEnsure();
  const p = k.profile;
  const res = activeResume();
  const name = p.name || (res&&res.name) || "姓名待填";
  const target = p.target || (res&&res.target) || "";
  const contacts = [p.phone, p.email, p.city, p.site].filter(Boolean);
  const edu = (p.edu||[]).map(e=>({
    title: [e.school, e.major].filter(Boolean).join(" · ") || "未填学校",
    sub: [e.degree, e.gpa?`GPA ${e.gpa}`:""].filter(Boolean).join(" · "),
    right: e.period||"",
    bullets: [],
  }));
  if(!edu.length && res&&res.education){
    edu.push({ title: res.education, sub:"", right:"", bullets:[] });
  }
  /* 简历里的「标题」优先用单位/组织；只有和标题不重复时才补职务，避免「公司 · 公司 · 岗位」 */
  const conv = i=>{
    const t=(i.title||"").trim(), o=(i.org||"").trim(), r=(i.role||"").trim();
    const subParts = [];
    if(o && t && t!==o) subParts.push(t);
    if(r && r!==t && r!==o) subParts.push(r);
    return {
      title: o || t || "未命名",
      sub: subParts.join(" · "),
      right: i.period||"",
      bullets: (i.bullets||[]).filter(Boolean),
    };
  };
  const byCat = c => items.filter(i=>i.cat===c);
  const sec = {};
  ["intern","work","project","campus","practice","other"].forEach(c=>{ sec[c] = byCat(c).map(conv); });
  /* 技能与荣誉：卡片里的标签 / 要点都算素材，去重后按出现顺序排 */
  const skills = [];
  byCat("skill").forEach(i=>{
    (i.tags||[]).forEach(t=>skills.push(t));
    (i.bullets||[]).forEach(b=>skills.push(b));
    if(!(i.tags||[]).length && !(i.bullets||[]).length && i.title) skills.push(i.title);
  });
  const honors = String(p.honors||"").split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  byCat("honor").forEach(i=>{
    if(i.title) honors.push(i.title);
    (i.bullets||[]).forEach(b=>honors.push(b));
  });
  const byCatOther = byCat("other").map(conv);
  const uniq = list => [...new Set(list.map(s=>String(s).trim()).filter(Boolean))];
  const summary = p.summary || (res&&!res.parentId?res.summary:"") || "";
  const links = (p.links||[]).filter(l=>l && (l.label||l.url)).map(l=>({ label:l.label||"链接", url:l.url||"" }));
  return {
    name, target, contacts, edu, summary,
    photo: p.avatar||"",
    sec, other: byCatOther, links,
    skills: uniq(skills).slice(0, 24),
    honors: uniq(honors).slice(0, 14),
  };
}

/* ---------- 简历版式 ---------- */
function kbItemHTML(it){
  return `<div class="kd-item">
    <div class="kd-row">
      <span class="kd-t">${esc(it.title)}${it.sub?`<span class="kd-sub"> · ${esc(it.sub)}</span>`:""}</span>
      ${it.right?`<span class="kd-d">${esc(it.right)}</span>`:""}
    </div>
    ${(it.bullets||[]).map(b=>`<div class="kd-b">${esc(b)}</div>`).join("")}
  </div>`;
}
function kbSecHTML(label, body){
  return body?`<section class="kd-sec"><h4>${esc(label)}</h4>${body}</section>`:"";
}
function kbDocHTML(items, tpl, opt){
  const d = kbDocData(items);
  const o = opt||{};
  const photo = o.photo && d.photo ? `<img class="kb-photo" src="${attr(d.photo)}" alt="证件照">` : "";
  const contactAll = [...d.contacts, ...d.links.map(l=>l.url)].filter(Boolean);
  const head = `<header class="kd-head">
      ${photo}
      <div class="kd-id">
        <h1>${esc(d.name)}</h1>
        ${d.target?`<div class="kd-pos">${esc(d.target)}</div>`:""}
        ${contactAll.length?`<div class="kd-meta">${contactAll.map(c=>esc(c)).join(" ｜ ")}</div>`:""}
      </div>
    </header>`;
  const eduHTML = d.edu.length?d.edu.map(kbItemHTML).join(""):"";
  const expHTML = c => d.sec[c].length?d.sec[c].map(kbItemHTML).join(""):"";
  const skillHTML = d.skills.length?`<div class="kd-skills">${d.skills.map(s=>`<span>${esc(s)}</span>`).join("")}</div>`:"";
  const honorHTML = d.honors.length?`<div class="kd-honors">${d.honors.map(s=>`<div class="kd-b">${esc(s)}</div>`).join("")}</div>`:"";
  const secOrder = [
    ["intern","实习经历"], ["work","工作经历"], ["project","项目与科研"],
    ["campus","校园经历"], ["practice","实践经历"], ["other","其他经历"],
  ];

  if(tpl==="side"){
    const left = [
      `<div class="kd-block">${photo}<h1>${esc(d.name)}</h1>${d.target?`<div class="kd-pos">${esc(d.target)}</div>`:""}</div>`,
      d.contacts.length?`<div class="kd-block"><h5>联系方式</h5>${d.contacts.map(c=>`<div class="kd-line">${esc(c)}</div>`).join("")}</div>`:"",
      d.links.length?`<div class="kd-block"><h5>主页 / 账号</h5>${d.links.map(l=>`<div class="kd-line">${esc(l.label)}：${esc(l.url)}</div>`).join("")}</div>`:"",
      eduHTML?`<div class="kd-block"><h5>教育背景</h5>${eduHTML}</div>`:"",
      skillHTML?`<div class="kd-block"><h5>专业技能</h5>${skillHTML}</div>`:"",
      honorHTML?`<div class="kd-block"><h5>荣誉奖项</h5>${honorHTML}</div>`:"",
    ].filter(Boolean).join("");
    const right = [
      d.summary?kbSecHTML("个人简介",`<p class="kd-p">${esc(d.summary)}</p>`):"",
      ...secOrder.map(([c,l])=>kbSecHTML(l, expHTML(c))),
    ].filter(Boolean).join("");
    return `<div class="kb-doc tpl-side"><aside class="kd-left">${left}</aside><div class="kd-right">${right}</div></div>`;
  }

  const body = [
    d.summary?kbSecHTML("个人简介",`<p class="kd-p">${esc(d.summary)}</p>`):"",
    eduHTML?kbSecHTML("教育背景", eduHTML):"",
    ...secOrder.map(([c,l])=>kbSecHTML(l, expHTML(c))),
    skillHTML?kbSecHTML("专业技能", skillHTML):"",
    honorHTML?kbSecHTML("荣誉奖项", honorHTML):"",
  ].filter(Boolean).join("");
  return `<div class="kb-doc tpl-${tpl==="compact"?"compact":"classic"}">${head}${body||'<p class="kd-p tiny">勾选的卡片里还没有可展示的内容。</p>'}</div>`;
}
function kbDocText(items){
  const d = kbDocData(items);
  const L = [];
  L.push(d.name + (d.target?`｜${d.target}`:""));
  const contactAll=[...d.contacts, ...d.links.map(l=>l.url)].filter(Boolean);
  if(contactAll.length) L.push(contactAll.join(" ｜ "));
  if(d.summary) L.push("", "【个人简介】", d.summary);
  if(d.edu.length){ L.push("", "【教育背景】"); d.edu.forEach(e=>L.push(`${e.title}${e.sub?`｜${e.sub}`:""}${e.right?`｜${e.right}`:""}`)); }
  const secOrder = [["intern","实习经历"],["work","工作经历"],["project","项目与科研"],["campus","校园经历"],["practice","实践经历"],["other","其他经历"]];
  secOrder.forEach(([c,l])=>{
    if(!d.sec[c].length) return;
    L.push("", `【${l}】`);
    d.sec[c].forEach(it=>{ L.push(`${it.title}${it.sub?` · ${it.sub}`:""}${it.right?`｜${it.right}`:""}`); it.bullets.forEach(b=>L.push("· "+b)); });
  });
  if(d.skills.length){ L.push("", "【专业技能】"); L.push(d.skills.join(" · ")); }
  if(d.honors.length){ L.push("", "【荣誉奖项】"); d.honors.forEach(h=>L.push("· "+h)); }
  return L.join("\n");
}

/* ---------- 页面 ---------- */
function kbProfileRows(){
  const p = kbEnsure().profile;
  const basic = [p.name, p.phone||p.email].filter(Boolean).join(" · ");
  return [
    { key:"basic", label:"基本信息", value: basic||"姓名、电话、邮箱、城市", done: !!(p.name && (p.phone||p.email)) },
    { key:"edu",   label:"教育经历", value: (p.edu||[]).length?`${p.edu.length} 段`: "学校、专业、学历、时间", done: (p.edu||[]).length>0 },
    { key:"honor", label:"个人奖项", value: String(p.honors||"").split(/\r?\n/).filter(Boolean).length?`${String(p.honors||"").split(/\r?\n/).filter(Boolean).length} 条` : "奖学金、竞赛、证书", done: !!String(p.honors||"").trim() },
    { key:"link",  label:"社交账号", value: (p.links||[]).length?`${p.links.length} 个` : "GitHub、博客、作品集", done: (p.links||[]).length>0 },
  ];
}
function kbSideHTML(){
  const p = kbEnsure().profile;
  const rows = kbProfileRows();
  const done = rows.filter(r=>r.done).length + (p.avatar?1:0);
  const initial = (p.name||"").trim().slice(0,1) || "";
  return `<div class="panel-lg kb-side">
    <h3>${icon("user",16)} 个人档案</h3>
    <div class="ph-sub">生成简历时自动带入页眉、教育背景与荣誉；缺哪块点哪块补。</div>
    <div class="kb-ava">
      <button type="button" class="kb-ava-btn" id="kb-ava" aria-label="上传或更换头像">
        ${p.avatar?`<img src="${attr(p.avatar)}" alt="头像">`:`<span>${esc(initial)||icon("camera",20)}</span>`}
      </button>
      <div style="min-width:0">
        <b>${esc(p.name||"未填姓名")}</b>
        <div class="tiny">${esc(p.target||"未填目标岗位")}</div>
        <div class="tiny" style="margin-top:3px">已完善 ${done} / ${rows.length+1} 项</div>
      </div>
    </div>
    <div class="kb-plist">
      ${rows.map(r=>`<button type="button" class="kb-pitem" data-kb-p="${r.key}">
        <span class="kb-pk">${esc(r.label)}</span>
        <span class="kb-pv">${esc(r.value)}</span>
        ${r.done?'<span class="badge ok">已完善</span>':'<span class="badge warn">待完善</span>'}
      </button>`).join("")}
    </div>
    <div class="tiny" style="margin-top:10px;line-height:1.7">照片与资料只存在本机浏览器；简历里是否放照片由生成时勾选决定。</div>
  </div>`;
}
function kbCardHTML(it, sel){
  const bullets = (it.bullets||[]).filter(Boolean);
  const shown = bullets.slice(0,4);
  const tags = (it.tags||[]).filter(Boolean).slice(0,4);
  const meta = [it.org, it.role, it.period].filter((x,i,a)=>x && x!==it.title && a.indexOf(x)===i);
  return `<article class="kb-card${sel.has(it.id)?" on":""}" data-kb="${attr(it.id)}">
    <div class="kb-chead">
      <label class="kb-check" title="勾选后可用于生成简历">
        <input type="checkbox" data-pick="${attr(it.id)}" ${sel.has(it.id)?"checked":""} aria-label="选中「${attr(it.title||"未命名经历")}」"/>
      </label>
      <span class="kb-t">${esc(it.title||"未命名经历")}</span>
      <span class="kb-cat kb-cat-${esc(it.cat)}">${esc(KB_CAT_LABEL(it.cat))}</span>
      <button type="button" class="kb-drag" title="拖动排序（键盘可用 ↑ ↓）" aria-label="拖动排序">⋮⋮</button>
    </div>
    <div class="kb-sub">${meta.length?meta.map(x=>esc(x)).join(" · "):'<span class="tiny">未填组织 / 时间</span>'}</div>
    <ul class="kb-ul">${shown.length?shown.map(b=>`<li>${esc(b)}</li>`).join(""):'<li class="tiny">还没有要点：点开这张卡片，补两条「做了什么 + 结果」。</li>'}</ul>
    ${bullets.length>shown.length?`<div class="tiny">还有 ${bullets.length-shown.length} 条要点，点开可见</div>`:""}
    <div class="kb-foot">
      <span class="kb-tags">${tags.map(t=>`<span class="chip">${esc(t)}</span>`).join("")}</span>
      <span class="kb-acts">
        <button type="button" class="iconbtn js-kb-edit" data-id="${attr(it.id)}" aria-label="编辑「${attr(it.title||"经历")}」">${icon("pen",14)}</button>
        <button type="button" class="iconbtn js-kb-del" data-id="${attr(it.id)}" aria-label="删除「${attr(it.title||"经历")}」">${icon("trash",14)}</button>
      </span>
    </div>
  </article>`;
}
function kbPool(){
  const k = kbEnsure();
  const q = KB_VIEW.q.trim().toLowerCase();
  return k.items.filter(it=>{
    if(KB_VIEW.cat!=="all" && it.cat!==KB_VIEW.cat) return false;
    if(!q) return true;
    const hay=`${it.title||""} ${it.org||""} ${it.role||""} ${it.period||""} ${(it.tags||[]).join(" ")} ${(it.bullets||[]).join(" ")}`.toLowerCase();
    return hay.includes(q);
  });
}
function renderKb(){
  const k = kbEnsure();
  const all = k.items;
  const sel = new Set(k.sel);
  const cnt = {};
  all.forEach(it=>{ cnt[it.cat]=(cnt[it.cat]||0)+1; });
  /* 当前筛选的分类可能已经空了（删掉最后一张 / 自动整理改了分类），回落到「全部」 */
  if(KB_VIEW.cat!=="all" && !cnt[KB_VIEW.cat]) KB_VIEW.cat="all";
  const pool = kbPool();
  const chip = (key,label,n)=>`<span class="chip click ${KB_VIEW.cat===key?"on":""}" data-kbc="${key}">${label} ${n}</span>`;
  const tabs = chip("all","全部",all.length) + KB_CATS.filter(c=>cnt[c.key]).map(c=>chip(c.key,c.label,cnt[c.key])).join("");
  const selN = sel.size;
  $("#screen").innerHTML = headHTML("个人知识库","一段经历只写一次：这里存卡片，按岗位勾选后直接排版成简历",
      `<span class="badge">${all.length} 条卡片</span><button class="btn sm" id="kb-new" style="margin-left:10px">${icon("plus",15,2.4)} 新增经历</button>`)
    + `<div class="kb-wrap">
        ${kbSideHTML()}
        <section class="kb-main">
          <div class="panel-lg">
            <div class="chips kb-tabs" id="kb-tabs">${tabs}</div>
            <div class="kb-bar">
              <div class="search-box">${icon("search",15,2.2)}<input id="kb-q" placeholder="搜索经历 / 单位 / 技能" value="${attr(KB_VIEW.q)}" aria-label="搜索知识库"/></div>
              <span class="spacer"></span>
              <button class="btn line sm" id="kb-import" title="把简历库里的经历拆成卡片">${icon("download",14)} 从简历库导入</button>
              <button class="btn line sm" id="kb-tidy" title="合并重复卡片并按时间重排">${icon("spark",14)} 自动整理</button>
              <button class="btn ghost sm" id="kb-all">全选本页</button>
            </div>
            ${all.length
              ? (pool.length
                  ? `<div class="kb-list" id="kb-list">${pool.map(it=>kbCardHTML(it,sel)).join("")}</div>`
                  : `<div class="kb-empty">${icon("search",20)}<b>没有匹配的卡片</b><span>换个关键词，或点「全部」看所有经历。</span></div>`)
              : `<div class="kb-empty">${icon("archive",22)}<b>知识库还是空的</b><span>点右上角「新增经历」写第一条，或从简历库一键拆成卡片。</span>
                   <button class="btn sm mt12" id="kb-empty-import">${icon("download",14)} 从简历库导入</button></div>`}
            <div class="kb-selbar${selN?" on":""}" id="kb-selbar">
              <span>已选 <b>${selN}</b> 条</span>
              <span class="tiny">生成的是排版稿，不改动卡片与简历库</span>
              <span class="spacer"></span>
              <button class="btn ghost sm" id="kb-clear"${selN?"":" disabled"}>清空选择</button>
              <button class="btn sm" id="kb-gen"${selN?"":" disabled"}>${icon("file",14)} 生成简历</button>
            </div>
          </div>
        </section>
      </div>`;
  wireKb();
}
function wireKb(){
  const nb=$("#kb-new"); if(nb) nb.onclick=()=>kbOpenForm(null);
  const q=$("#kb-q");
  if(q){
    /* 中文输入法组合期间不重绘，否则输入框被销毁会丢候选字 */
    let composing=false;
    q.addEventListener("compositionstart",()=>{ composing=true; });
    q.addEventListener("compositionend",()=>{ composing=false; KB_VIEW.q=q.value; renderKb(); });
    q.oninput=()=>{
      if(composing) return;
      KB_VIEW.q=q.value; const pos=q.selectionStart;
      renderKb();
      const n=$("#kb-q"); if(n){ n.focus(); n.setSelectionRange(pos,pos); }
    };
  }
  $("#screen").querySelectorAll("[data-kbc]").forEach(el=>el.onclick=()=>{ KB_VIEW.cat=el.dataset.kbc; renderKb(); });
  const allBtn=$("#kb-all");
  if(allBtn) allBtn.onclick=()=>{
    const k=kbEnsure(), pool=kbPool();
    const allOn = pool.length>0 && pool.every(it=>k.sel.includes(it.id));
    pool.forEach(it=>{
      const i=k.sel.indexOf(it.id);
      if(allOn && i>=0) k.sel.splice(i,1);
      if(!allOn && i<0) k.sel.push(it.id);
    });
    store.save(); renderKb();
  };
  const clr=$("#kb-clear"); if(clr) clr.onclick=()=>{ kbEnsure().sel=[]; store.save(); renderKb(); };
  const gen=$("#kb-gen"); if(gen) gen.onclick=kbOpenPreview;
  const tidy=$("#kb-tidy"); if(tidy) tidy.onclick=kbTidy;
  const imp=$("#kb-import"); if(imp) imp.onclick=kbImportResume;
  const imp2=$("#kb-empty-import"); if(imp2) imp2.onclick=kbImportResume;
  const ava=$("#kb-ava"); if(ava) ava.onclick=kbPickAvatar;
  $("#screen").querySelectorAll("[data-kb-p]").forEach(el=>el.onclick=()=>kbOpenProfile(el.dataset.kbP));
  const list=$("#kb-list");
  if(list){
    list.querySelectorAll("input[data-pick]").forEach(cb=>cb.onchange=()=>{
      const k=kbEnsure(), id=cb.dataset.pick;
      const i=k.sel.indexOf(id);
      if(cb.checked && i<0) k.sel.push(id);
      if(!cb.checked && i>=0) k.sel.splice(i,1);
      store.save();
      cb.closest(".kb-card").classList.toggle("on", cb.checked);
      const bar=$("#kb-selbar");
      if(bar){
        bar.classList.toggle("on", k.sel.length>0);
        bar.querySelector("b").textContent=String(k.sel.length);
        const g=$("#kb-gen"), c=$("#kb-clear");
        if(g) g.disabled=!k.sel.length;
        if(c) c.disabled=!k.sel.length;
      }
    });
    list.querySelectorAll(".js-kb-edit").forEach(b=>b.onclick=e=>{ e.stopPropagation(); kbOpenForm(kbItem(b.dataset.id)); });
    list.querySelectorAll(".js-kb-del").forEach(b=>b.onclick=e=>{ e.stopPropagation(); kbDelete(b.dataset.id); });
    list.querySelectorAll(".kb-card").forEach(card=>{
      card.onclick=e=>{ if(e.target.closest("input,button,label")) return; kbOpenForm(kbItem(card.dataset.kb)); };
    });
    kbWireDrag();
  }
}

/* ---------- 新增 / 编辑卡片 ---------- */
function kbOpenForm(item){
  const d = item || { cat: kbGuessCat("", ""), title:"", org:"", role:"", period:"", bullets:[], tags:[] };
  const seg = KB_CATS.map(c=>`<div class="opt ${c.key===(d.cat||"other")?"on":""}" data-v="${c.key}">${c.label}</div>`).join("");
  const ov = openModal(`<h3>${item?"编辑经历":"新增经历"}</h3>
    <div class="sub">一条卡片 = 简历里的一段；要点写「做了什么 + 结果」，生成简历时原样排版</div>
    <div class="field"><label>分类</label><div class="seg kb-seg" id="kbf-cat">${seg}</div></div>
    <div class="field-row three">
      <div class="field"><label>标题</label><input id="kbf-title" value="${attr(d.title||"")}" placeholder="智能家居网关 / 学生会宣传部部长"/></div>
      <div class="field"><label>单位 / 组织</label><input id="kbf-org" value="${attr(d.org||"")}" placeholder="某某科技有限公司"/></div>
      <div class="field"><label>角色 / 职务</label><input id="kbf-role" value="${attr(d.role||"")}" placeholder="嵌入式开发实习生"/></div>
    </div>
    <div class="field-row">
      <div class="field"><label>起止时间</label><input id="kbf-period" value="${attr(d.period||"")}" placeholder="2025.05-2025.08"/></div>
      <div class="field"><label>标签</label><input id="kbf-tags" value="${attr((d.tags||[]).join("、"))}" placeholder="STM32、MATLAB、数据分析"/></div>
    </div>
    <div class="field"><label>要点（一行一条，2-4 条最好）</label>
      <textarea id="kbf-bullets" class="ta-lg" placeholder="负责网关固件开发，完成 MQTT 上报链路，弱网重连成功率从 82% 提到 99%">${esc((d.bullets||[]).join("\n"))}</textarea>
      <div class="modal-note">建议一条只写一件事，尽量带数字；没有数字就写清范围和结果。</div></div>
    <div class="modal-actions"><button class="link-danger" id="kbf-del"${item?"":" style=display:none"}>删除</button><div class="spacer"></div>
      <button class="btn ghost" id="kbf-cancel">取消</button>
      <button class="btn" id="kbf-save">${item?"保存":"添加卡片"}</button></div>`, true);
  ov.querySelectorAll("#kbf-cat .opt").forEach(o=>o.onclick=()=>{
    ov.querySelectorAll("#kbf-cat .opt").forEach(x=>x.classList.remove("on"));
    o.classList.add("on");
    ov.dataset.catTouched = "1";   // 手动选过就不再自动改
  });
  /* 没手动选分类时，按标题 / 单位的关键词自动落到最可能的分类 */
  if(item) ov.dataset.catTouched = "1";   // 编辑已有卡片：保留原分类
  const autoCat = ()=>{
    if(ov.dataset.catTouched) return;
    const guess = kbGuessCat(ov.querySelector("#kbf-title").value, ov.querySelector("#kbf-org").value);
    ov.querySelectorAll("#kbf-cat .opt").forEach(x=>x.classList.toggle("on", x.dataset.v===guess));
  };
  ["#kbf-title","#kbf-org"].forEach(sel=>{
    const el=ov.querySelector(sel); if(el) el.addEventListener("input", autoCat);
  });
  ov.querySelector("#kbf-cancel").onclick=()=>ov.remove();
  const del=ov.querySelector("#kbf-del");
  if(item) del.onclick=()=>{ ov.remove(); kbDelete(item.id); };
  ov.querySelector("#kbf-save").onclick=()=>{
    const k = kbEnsure();
    const title = ov.querySelector("#kbf-title").value.trim();
    if(!title){ toast("先给这段经历起个标题"); return; }
    const bullets = ov.querySelector("#kbf-bullets").value.split(/\r?\n/)
      .map(s=>s.replace(/^[-•·*]\s*/,"").replace(/^\d+[.、)]\s*/,"").trim()).filter(Boolean);
    const tags = ov.querySelector("#kbf-tags").value.split(/[、,，;；]/).map(s=>s.trim()).filter(Boolean);
    const cat = (ov.querySelector("#kbf-cat .opt.on")||{}).dataset?.v || "other";
    const rec = item || { id: uid("kb"), createdAt: nowISO() };
    Object.assign(rec, {
      cat, title,
      org: ov.querySelector("#kbf-org").value.trim(),
      role: ov.querySelector("#kbf-role").value.trim(),
      period: ov.querySelector("#kbf-period").value.trim(),
      bullets, tags, updatedAt: nowISO(),
    });
    if(!item) k.items.unshift(rec);
    /* 新卡片默认勾选：多数时候加完就想用它生成简历 */
    if(!item && !k.sel.includes(rec.id)) k.sel.push(rec.id);
    if(!store.save()) return;
    ov.remove();
    toast(item?"已保存修改":"已添加卡片，并勾选到生成列表");
    renderKb();
  };
}

/* ---------- 头像 ---------- */
function kbPickAvatar(){
  const old=document.getElementById("kb-avatar-input");
  if(old) old.remove();
  const inp=document.createElement("input");
  inp.type="file"; inp.accept="image/*"; inp.id="kb-avatar-input";
  inp.style.cssText="position:fixed;left:-9999px;top:0";
  document.body.appendChild(inp);
  inp.onchange=()=>{
    const f=inp.files&&inp.files[0];
    if(!f){ inp.remove(); return; }
    if(!/^image\//.test(f.type)){ toast("选一张图片文件"); inp.remove(); return; }
    if(f.size>6*1024*1024){ toast("图片太大（超过 6 MB），换一张小一点的"); inp.remove(); return; }
    /* 一律缩到长边 512 再存：原图 base64 会把 localStorage 撑爆（5 MB 配额要放岗位/简历/面试记录） */
    const url=URL.createObjectURL(f);
    const img=new Image();
    const fail=()=>{ URL.revokeObjectURL(url); toast("这张图片读不出来，换一张试试"); inp.remove(); };
    img.onerror=fail;
    img.onload=()=>{
      try{
        const max=512, scale=Math.min(1, max/Math.max(img.width,img.height));
        const w=Math.max(1,Math.round(img.width*scale)), h=Math.max(1,Math.round(img.height*scale));
        const cv=document.createElement("canvas"); cv.width=w; cv.height=h;
        cv.getContext("2d").drawImage(img,0,0,w,h);
        const data=cv.toDataURL("image/jpeg",0.85);
        URL.revokeObjectURL(url);
        kbEnsure().profile.avatar=data;
        if(kbSave()){ renderKb(); toast(`头像已压缩到 ${w}×${h} 并保存在本机`); }
      }catch(e){ fail(); }
    };
    img.src=url;
    inp.remove();
  };
  inp.click();
}

/* ---------- 个人档案：基本信息 / 教育 / 奖项 / 社交 ---------- */
function kbOpenProfile(kind){
  const k = kbEnsure(), p = k.profile;
  if(kind==="basic"){
    const ov=openModal(`<h3>基本信息</h3><div class="sub">这些字段会出现在简历页眉，只存本机</div>
      <div class="field-row three">
        <div class="field"><label>姓名</label><input id="kbp-name" value="${attr(p.name)}" placeholder="张一鸣"/></div>
        <div class="field"><label>目标岗位</label><input id="kbp-target" value="${attr(p.target)}" placeholder="嵌入式软件工程师"/></div>
        <div class="field"><label>城市</label><input id="kbp-city" value="${attr(p.city)}" placeholder="南宁"/></div></div>
      <div class="field-row">
        <div class="field"><label>手机</label><input id="kbp-phone" value="${attr(p.phone)}" placeholder="13800000000"/></div>
        <div class="field"><label>邮箱</label><input id="kbp-email" value="${attr(p.email)}" placeholder="you@example.com"/></div></div>
      <div class="field"><label>个人主页 / GitHub</label><input id="kbp-site" value="${attr(p.site)}" placeholder="github.com/yourname"/></div>
      <div class="field"><label>个人简介（可留空）</label><textarea id="kbp-summary" placeholder="一句话定位 + 最硬的成果，例如：物联网工程本科，做过 3 个端到端嵌入式项目">${esc(p.summary)}</textarea></div>
      <div class="modal-actions"><div class="spacer"></div><button class="btn ghost" id="kbp-cancel">取消</button>
        <button class="btn" id="kbp-save">保存</button></div>`, true);
    ov.querySelector("#kbp-cancel").onclick=()=>ov.remove();
    ov.querySelector("#kbp-save").onclick=()=>{
      Object.assign(p,{
        name:ov.querySelector("#kbp-name").value.trim(), target:ov.querySelector("#kbp-target").value.trim(),
        city:ov.querySelector("#kbp-city").value.trim(), phone:ov.querySelector("#kbp-phone").value.trim(),
        email:ov.querySelector("#kbp-email").value.trim(), site:ov.querySelector("#kbp-site").value.trim(),
        summary:ov.querySelector("#kbp-summary").value.trim(),
      });
      if(!kbSave("基本信息已保存")) return; ov.remove(); renderKb();
    };
    return;
  }
  if(kind==="edu"){
    const text=(p.edu||[]).map(e=>[e.school,e.major,e.degree,e.period,e.gpa].map(x=>x||"").join("｜")).join("\n");
    const ov=openModal(`<h3>教育经历</h3><div class="sub">一行一段：学校｜专业｜学历｜起止｜GPA（后两项可留空）</div>
      <div class="field"><textarea id="kbp-edu" class="ta-lg" placeholder="广西民族大学｜物联网工程｜本科｜2021.09-2025.06｜3.6">${esc(text)}</textarea>
        <div class="modal-note">示例：广西民族大学｜物联网工程｜本科｜2021.09-2025.06｜3.6</div></div>
      <div class="modal-actions"><div class="spacer"></div><button class="btn ghost" id="kbp-cancel">取消</button>
        <button class="btn" id="kbp-save">保存</button></div>`, true);
    ov.querySelector("#kbp-cancel").onclick=()=>ov.remove();
    ov.querySelector("#kbp-save").onclick=()=>{
      p.edu = String(ov.querySelector("#kbp-edu").value||"").split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map(l=>{
        const a=l.split("｜").map(s=>s.trim());
        return { school:a[0]||"", major:a[1]||"", degree:a[2]||"", period:a[3]||"", gpa:a[4]||"" };
      });
      if(!kbSave("教育经历已保存")) return; ov.remove(); renderKb();
    };
    return;
  }
  if(kind==="honor"){
    const ov=openModal(`<h3>个人奖项与证书</h3><div class="sub">一行一条，按你希望出现的顺序写</div>
      <div class="field"><textarea id="kbp-honor" class="ta-lg" placeholder="国家励志奖学金（2024）&#10;全国大学生电子设计竞赛 省二等奖">${esc(p.honors)}</textarea></div>
      <div class="modal-actions"><div class="spacer"></div><button class="btn ghost" id="kbp-cancel">取消</button>
        <button class="btn" id="kbp-save">保存</button></div>`, true);
    ov.querySelector("#kbp-cancel").onclick=()=>ov.remove();
    ov.querySelector("#kbp-save").onclick=()=>{ p.honors=String(ov.querySelector("#kbp-honor").value||"").trim(); if(!kbSave("奖项已保存")) return; ov.remove(); renderKb(); };
    return;
  }
  /* 社交账号 */
  const text=(p.links||[]).map(l=>[l.label,l.url].join("｜")).join("\n");
  const ov=openModal(`<h3>社交账号</h3><div class="sub">一行一个：名称｜链接（会写进双栏模板的左栏）</div>
    <div class="field"><textarea id="kbp-link" placeholder="GitHub｜github.com/yourname&#10;博客｜yourblog.com">${esc(text)}</textarea></div>
    <div class="modal-actions"><div class="spacer"></div><button class="btn ghost" id="kbp-cancel">取消</button>
      <button class="btn" id="kbp-save">保存</button></div>`, true);
  ov.querySelector("#kbp-cancel").onclick=()=>ov.remove();
  ov.querySelector("#kbp-save").onclick=()=>{
    p.links = String(ov.querySelector("#kbp-link").value||"").split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map(l=>{
      const a=l.split("｜").map(s=>s.trim());
      return { label:a[0]||"链接", url:a[1]||a[0]||"" };
    });
    if(!kbSave("社交账号已保存")) return; ov.remove(); renderKb();
  };
}

/* ---------- 删除 ---------- */
function kbDelete(id){
  const k=kbEnsure();
  const it=kbItem(id); if(!it) return;
  const idx=k.items.findIndex(i=>i.id===id);
  k.items.splice(idx,1);
  k.sel=k.sel.filter(x=>x!==id);
  kbSave(); renderKb();
  /* 撤销时按 id 重新定位，避免这期间排序/增删导致下标失效插错位置 */
  toast(`「${it.title||"这段经历"}」已删除`, { action:"撤销", onAction:()=>{
    const cur=kbEnsure();
    if(cur.items.some(x=>x.id===it.id)) return;
    cur.items.splice(Math.min(idx,cur.items.length),0,it);
    kbSave(); renderKb(); toast("已恢复");
  }});
}

/* ---------- 拖动排序（指针 + 键盘） ---------- */
function kbMoveTo(id, targetId){
  const k=kbEnsure();
  const from=k.items.findIndex(i=>i.id===id);
  const to=k.items.findIndex(i=>i.id===targetId);
  if(from<0 || to<0 || from===to) return;
  const [rec]=k.items.splice(from,1);
  k.items.splice(to,0,rec);
  kbSave(); renderKb();
}
function kbStep(id, dir){
  const k=kbEnsure();
  const from=k.items.findIndex(i=>i.id===id);
  const to=from+dir;
  if(from<0 || to<0 || to>=k.items.length) return;
  const [rec]=k.items.splice(from,1);
  k.items.splice(to,0,rec);
  kbSave(); renderKb();
  const again=document.querySelector(`.kb-card[data-kb="${id}"] .kb-drag`);
  if(again) again.focus();
}
function kbWireDrag(){
  const list=$("#kb-list"); if(!list) return;
  list.querySelectorAll(".kb-drag").forEach(h=>{
    h.addEventListener("pointerdown", e=>{
      if(e.button!==undefined && e.button!==0) return;
      const card=h.closest(".kb-card"); if(!card) return;
      e.preventDefault();
      KB_VIEW.drag = { id:card.dataset.kb, startY:e.clientY, moved:false };
      card.classList.add("dragging");
      try{ h.setPointerCapture(e.pointerId); }catch(err){}
      const onMove=ev=>{
        if(!KB_VIEW.drag) return;
        if(Math.abs(ev.clientY-KB_VIEW.drag.startY)>6) KB_VIEW.drag.moved=true;
        const el=document.elementFromPoint(ev.clientX, ev.clientY);
        const over=el&&el.closest?el.closest(".kb-card"):null;
        list.querySelectorAll(".kb-card").forEach(c=>c.classList.toggle("drop", !!over && c===over && c!==card));
      };
      const onUp=ev=>{
        h.removeEventListener("pointermove",onMove);
        h.removeEventListener("pointerup",onUp);
        h.removeEventListener("pointercancel",onUp);
        const drag=KB_VIEW.drag; KB_VIEW.drag=null;
        card.classList.remove("dragging");
        list.querySelectorAll(".kb-card").forEach(c=>c.classList.remove("drop"));
        if(!drag || !drag.moved) return;
        const el=document.elementFromPoint(ev.clientX, ev.clientY);
        const over=el&&el.closest?el.closest(".kb-card"):null;
        if(over && over.dataset.kb!==drag.id) kbMoveTo(drag.id, over.dataset.kb);
      };
      h.addEventListener("pointermove",onMove);
      h.addEventListener("pointerup",onUp);
      h.addEventListener("pointercancel",onUp);
    });
    h.addEventListener("keydown", e=>{
      const card=h.closest(".kb-card"); if(!card) return;
      if(e.key==="ArrowUp"){ e.preventDefault(); kbStep(card.dataset.kb,-1); }
      if(e.key==="ArrowDown"){ e.preventDefault(); kbStep(card.dataset.kb,1); }
    });
  });
}

/* ---------- 自动整理：合并重复 + 按时间重排 + 补分类 ---------- */
function kbTidy(){
  const k=kbEnsure();
  if(k.items.length<2){ toast("至少两张卡片才需要整理"); return; }
  if(!confirm("自动整理会合并重复卡片、补全分类并按时间重排，确定继续？")) return;
  const before=k.items.length, selSet=new Set(k.sel);
  const map=new Map();
  let merged=0, sorted=0, recat=0;
  k.items.forEach(it=>{
    const key=[it.cat, (it.title||"").trim(), (it.org||"").trim()].join("|");
    const hit=map.get(key);
    if(!hit){ map.set(key,it); return; }
    const seen=new Set(hit.bullets||[]);
    (it.bullets||[]).forEach(b=>{ if(!seen.has(b)){ hit.bullets.push(b); seen.add(b); } });
    const tags=new Set(hit.tags||[]);
    (it.tags||[]).forEach(t=>tags.add(t));
    hit.tags=[...tags];
    if(!hit.period && it.period) hit.period=it.period;
    if(!hit.role && it.role) hit.role=it.role;
    if(selSet.has(it.id)){ selSet.delete(it.id); selSet.add(hit.id); }
    merged++;
  });
  k.items=[...map.values()];
  /* 分类兜底：只动「其他」，按标题关键词猜一次 */
  k.items.forEach(it=>{
    if(it.cat!=="other") return;
    const guess=kbGuessCat(it.title, it.org);
    if(guess!=="other"){ it.cat=guess; recat++; }
  });
  /* 时间倒序：有时间的在前，按结束时间排；完全没时间的保持原顺序 */
  const withT=k.items.filter(i=>kbParsePeriod(i.period)>0);
  const noT=k.items.filter(i=>kbParsePeriod(i.period)===0);
  if(withT.length>1){
    const old=withT.map(i=>i.id).join(",");
    withT.sort((a,b)=>kbParsePeriod(b.period)-kbParsePeriod(a.period));
    if(withT.map(i=>i.id).join(",")!==old) sorted=withT.length;
  }
  k.items=[...withT,...noT];
  k.sel=[...selSet].filter(id=>k.items.some(i=>i.id===id));
  kbSave(); renderKb();
  const bits=[merged?`合并 ${merged} 张重复卡片`:"", recat?`补全 ${recat} 张分类`:"", sorted?`按时间重排 ${sorted} 张`:"", `共 ${k.items.length} 张（原 ${before} 张）`];
  toast(bits.filter(Boolean).join("，"));
}

/* ---------- 从简历库导入 ---------- */
function kbImportResume(){
  const r=activeResume()||(data.resumes||[])[0];
  if(!r){ toast("简历库里还没有简历，先去录入一份"); go("resume"); return; }
  const k=kbEnsure();
  let add=0, dup=0;
  /* 判重带上角色：同一家公司实习转正 / 换岗是两段经历，不能算重复 */
  const exists=(cat,title,org,role)=>k.items.some(i=>i.cat===cat
    && (i.title||"").trim()===title.trim()
    && (i.org||"").trim()===(org||"").trim()
    && (i.role||"").trim()===(role||"").trim());
  const push=(cat,title,org,role,period,bullets,tags)=>{
    if(!title) return;
    if(exists(cat,title,org,role)){ dup++; return; }
    k.items.push({ id:uid("kb"), cat, title:title.trim(), org:(org||"").trim(), role:(role||"").trim(),
      period:(period||"").trim(), bullets:(bullets||[]).filter(Boolean), tags:(tags||[]).filter(Boolean),
      createdAt:nowISO(), updatedAt:nowISO() });
    add++;
  };
  (r.experience||[]).forEach(e=>{
    if(!e) return;
    const intern=/实习|intern/i.test(e.role||"");
    push(intern?"intern":"work", e.company||"未填公司", e.company, e.role, e.period, e.bullets, []);
  });
  (r.projects||[]).forEach(p=>{
    if(!p) return;
    const star=p.star||{};
    const bullets=[star.s?`背景：${star.s}`:"", star.a?`行动：${star.a}`:"", star.r?`结果：${star.r}`:""].filter(Boolean);
    const stack=String(p.stack||"").split(/[、,，/／|]/).map(s=>s.trim()).filter(Boolean);
    push("project", p.name||"未命名项目", "", p.role, "", bullets, stack);
  });
  if((r.skills||[]).length) push("skill","技术栈","","","",[],[...(r.skills||[])]);
  const honors=String(r.honor||"").split(/\r?\n|、/).map(s=>s.trim()).filter(Boolean);
  if(honors.length) push("honor","荣誉与证书","","","",honors,[]);
  /* 档案顺带补齐：只在空着的时候填，不覆盖用户填过的 */
  const p=k.profile;
  if(!p.name && r.name) p.name=r.name;
  if(!p.target && r.target) p.target=r.target;
  const contact=String(r.contact||"");
  if(!p.phone){ const m=contact.match(/1[3-9]\d{9}/); if(m) p.phone=m[0]; }
  if(!p.email){ const m=contact.match(/[\w.+-]+@[\w-]+\.[\w.-]+/); if(m) p.email=m[0]; }
  if(!(p.edu||[]).length && r.education){
    const a=String(r.education).split(/[·|｜]/).map(s=>s.trim());
    p.edu=[{ school:a[0]||"", major:a[1]||"", degree:a[2]||"", period:a[3]||"", gpa:"" }];
  }
  if(!p.summary && r.summary) p.summary=r.summary;
  if(!p.honors && honors.length) p.honors=honors.join("\n");
  kbSave(); renderKb();
  toast(add?`已从「${r.name}」导入 ${add} 张卡片${dup?`，跳过 ${dup} 张重复`:""}`:"没有新的内容可导入（都已在库里）");
}

/* ---------- 生成简历：预览 + 换模板 + 打印 ---------- */
function kbOpenPreview(){
  const items=kbSelected();
  if(!items.length){ toast("先勾选要放进简历的经历卡片"); return; }
  const k=kbEnsure();
  const ov=openModal(`<h3>生成简历</h3>
    <div class="sub">已选 ${items.length} 条 · 换模板只影响排版，不改动卡片内容</div>
    <div class="field"><label>模板</label><div class="seg" id="kbg-tpl">
      ${KB_TPL.map(t=>`<div class="opt ${k.tpl===t.key?"on":""}" data-v="${t.key}" title="${attr(t.desc)}">${esc(t.label)}</div>`).join("")}
    </div>
    <div class="tiny" style="margin-top:6px" id="kbg-desc">${esc((KB_TPL.find(t=>t.key===k.tpl)||KB_TPL[0]).desc)}</div></div>
    <label class="kb-opt"><input type="checkbox" id="kbg-photo" ${k.profile.avatar?"":"disabled"}/> 简历里放照片${k.profile.avatar?"":"（先在左侧上传头像）"}</label>
    <div class="kb-preview" id="kbg-preview">${kbDocHTML(items, k.tpl, {photo:false})}</div>
    <div class="modal-actions"><div class="spacer"></div>
      <button class="btn ghost" id="kbg-copy">${icon("copy",14)} 复制全文</button>
      <button class="btn line" id="kbg-print" title="在浏览器打印对话框里选「另存为 PDF」">${icon("download",14)} 打印 / 导出 PDF</button>
      <button class="btn" id="kbg-close">关闭</button></div>`, true);
  const box=ov.querySelector(".modal"); if(box) box.classList.add("kb-gen");
  let tpl=k.tpl, photo=false;
  const draw=()=>{ const box=ov.querySelector("#kbg-preview"); if(box) box.innerHTML=kbDocHTML(items, tpl, {photo}); };
  ov.querySelectorAll("#kbg-tpl .opt").forEach(o=>o.onclick=()=>{
    ov.querySelectorAll("#kbg-tpl .opt").forEach(x=>x.classList.remove("on"));
    o.classList.add("on"); tpl=o.dataset.v;
    const d=ov.querySelector("#kbg-desc");
    if(d) d.textContent=(KB_TPL.find(t=>t.key===tpl)||{}).desc||"";
    k.tpl=tpl; store.save(); draw();
  });
  const ph=ov.querySelector("#kbg-photo");
  if(ph) ph.onchange=()=>{ photo=ph.checked; draw(); };
  ov.querySelector("#kbg-close").onclick=()=>ov.remove();
  ov.querySelector("#kbg-copy").onclick=()=>copyText(kbDocText(items));
  ov.querySelector("#kbg-print").onclick=()=>kbPrint(kbDocHTML(items, tpl, {photo}));
}
/* 打印：复用 #print-root + body.printing，与简历库导出一致
   用自增 token 绑定这一次打印：500ms 内连点两次时，上一次的清理不能把新节点删掉 */
let KB_PRINT_SEQ = 0;
function kbPrint(html){
  const seq = ++KB_PRINT_SEQ;
  const old=document.getElementById("print-root"); if(old) old.remove();
  const root=document.createElement("div");
  root.id="print-root";
  root.innerHTML=html;
  document.body.appendChild(root);
  document.body.classList.add("printing");
  let cleaned=false;
  const done=()=>{
    if(cleaned) return; cleaned=true;
    if(seq !== KB_PRINT_SEQ) return;      // 已经有更新的一次打印，别动它的节点
    document.body.classList.remove("printing");
    if(root.parentNode) root.remove();
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  setTimeout(()=>{
    if(seq !== KB_PRINT_SEQ) return;
    try{ window.print(); }
    catch(e){ done(); toast("当前环境不支持打印，可以先用「复制全文」粘到文档里"); return; }
    setTimeout(done, 500);
  }, 80);
}
