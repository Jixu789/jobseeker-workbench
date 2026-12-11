/* ============================================================
   API KEY 保险箱 —— 口令经 PBKDF2 派生，AES-256-GCM 加密后存本机
   密文放 settings.apiKeyVault；明文 apiKey 在加密后立即删除。
   会话密钥只在内存里：刷新或关闭标签页即锁定，需重新输入口令。
   ============================================================ */
const KEYVAULT_AAD = new TextEncoder().encode("qicheng-keyvault-v1");
const KEYVAULT_ITER = 150000;
let vaultSession = { apiKey:"", key:null };

function vaultOf(){ return (data.settings && data.settings.apiKeyVault) || null; }
function keyVaultUnlocked(){ return !!(vaultSession && vaultSession.apiKey); }
function getApiKey(){
  /* 有保险箱就只认会话密钥：锁定时不再回退到可能残留的明文 */
  if(vaultOf()) return keyVaultUnlocked() ? vaultSession.apiKey : "";
  return (data.settings && data.settings.apiKey) || "";
}
function hasApiKey(){ return !!getApiKey(); }
function keyState(){
  if(vaultOf()) return keyVaultUnlocked() ? "unlocked" : "locked";
  return (data.settings && data.settings.apiKey) ? "plain" : "none";
}
function keyStateText(){
  return { none:"未配置", plain:"明文保存", locked:"已加密 · 已锁定", unlocked:"已加密 · 已解锁" }[keyState()];
}
async function vaultSealWith(key, apiKey){
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify({ apiKey }));
  const ct = await crypto.subtle.encrypt({ name:"AES-GCM", iv, additionalData:KEYVAULT_AAD }, key, plain);
  return { iv:b64enc(iv), data:b64enc(new Uint8Array(ct)) };
}
async function vaultOpenWith(key, v){
  const pt = await crypto.subtle.decrypt(
    { name:"AES-GCM", iv:b64dec(v.iv), additionalData:KEYVAULT_AAD }, key, b64dec(v.data));
  const o = JSON.parse(new TextDecoder().decode(pt));
  return String((o && o.apiKey) || "");
}
/* 用口令新建保险箱（首次加密 / 更换口令） */
async function setApiKeyEncrypted(apiKey, pw){
  if(!(window.crypto && crypto.subtle)) throw new Error("当前浏览器不支持本地加密");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(pw, salt, KEYVAULT_ITER);
  const sealed = await vaultSealWith(key, apiKey);
  data.settings.apiKeyVault = {
    app:"qicheng", kind:"api-key", v:1, enc:"AES-256-GCM", at:nowISO(),
    kdf:{ name:"PBKDF2", hash:"SHA-256", iter:KEYVAULT_ITER, salt:b64enc(salt) },
    iv:sealed.iv, data:sealed.data,
  };
  delete data.settings.apiKey;
  data.settings.engine = "api";
  vaultSession = { apiKey, key };
  store.save();
}
/* 已解锁时改 Key：沿用内存里的会话密钥，不要求再输口令 */
async function reencryptApiKey(apiKey){
  if(!vaultSession || !vaultSession.key) throw new Error("先解锁再修改");
  const v = vaultOf(); if(!v) throw new Error("还没有加密保存的 Key");
  const sealed = await vaultSealWith(vaultSession.key, apiKey);
  v.iv = sealed.iv; v.data = sealed.data; v.at = nowISO();
  delete data.settings.apiKey;
  vaultSession.apiKey = apiKey;
  store.save();
}
async function unlockKeyVault(pw){
  const v = vaultOf(); if(!v) throw new Error("还没有加密保存的 Key");
  if(!(window.crypto && crypto.subtle)) throw new Error("当前浏览器不支持本地解密");
  const iter = (v.kdf && v.kdf.iter) || KEYVAULT_ITER;
  const key = await deriveKey(pw, b64dec(v.kdf.salt), iter);
  const apiKey = await vaultOpenWith(key, v);
  if(!apiKey) throw new Error("解密结果为空");
  vaultSession = { apiKey, key };
  return apiKey;
}
function lockKeyVault(){ vaultSession = { apiKey:"", key:null }; }
function removeKeyVault(){
  if(data.settings){ delete data.settings.apiKeyVault; delete data.settings.apiKey; data.settings.engine = "local"; }
  vaultSession = { apiKey:"", key:null };
  store.save();
}

/* ---------- 导出弹窗：选范围、选档案、选明文/加密 ---------- */
function openExportDialog(){
  const allMods = BACKUP_MODULES.map(m=>m.key);
  let picked = allMods.filter(k=>k!=="trash");
  let all = false, enc = false;
  const ov = openModal(`<h3>导出备份</h3>
    <div class="sub">备份含手机号、邮箱与简历原文。要发给别人就先选加密；明文备份只留给自己。</div>
    <div class="mt12"><div class="tiny">导出范围</div>
      <div class="chips mt8" id="exp-mods">${BACKUP_MODULES.map(m=>
        `<button class="chip click ${picked.indexOf(m.key)>=0?"on":""}" type="button" data-mod="${m.key}">${esc(m.label)} ${moduleCount(data,m.key)}</button>`).join("")}</div>
      <div class="tiny mt8" id="exp-modhint">回收站默认不导出；需要时单独勾上。</div>
    </div>
    <div class="mt12"><div class="tiny">档案</div>
      <div class="chips mt8" id="exp-scope">
        <button class="chip click on" type="button" data-all="0">当前档案「${esc(activeProfile().name)}」</button>
        <button class="chip click" type="button" data-all="1">全部档案（${profiles().filter(profileStored).length}）</button>
      </div>
    </div>
    <div class="mt12"><div class="tiny">方式</div>
      <div class="chips mt8" id="exp-way">
        <button class="chip click on" type="button" data-enc="0">明文 JSON</button>
        <button class="chip click" type="button" data-enc="1">加密（AES-256）</button>
      </div>
    </div>
    <div class="field" id="exp-pw-wrap" style="display:none"><label for="exp-pw">备份密码</label>
      <input id="exp-pw" type="password" placeholder="至少 6 位，忘记无法找回"/></div>
    <div class="alert info mt12" id="exp-sum"></div>
    <div class="modal-actions"><div class="spacer"></div><button class="btn ghost" id="exp-cancel">取消</button>
      <button class="btn" id="exp-go">导出</button></div>`, true);

  const box = ov.querySelector(".modal");
  const sum = box.querySelector("#exp-sum");
  function buildPayload(){ return all ? exportAllPayload() : exportPayload({ modules:picked }); }
  function refresh(){
    const p = buildPayload();
    const bytes = new Blob([JSON.stringify(p)]).size;
    if(all){
      sum.textContent = `全部 ${p.profiles.length} 个档案 · 约 ${fmtSize(bytes)} · 不含 API Key`;
    }else{
      const n = picked.reduce((s,k)=>s+moduleCount(data,k),0);
      sum.textContent = `选中 ${picked.length} 类 / ${n} 条记录 · 约 ${fmtSize(bytes)} · 不含 API Key`;
    }
  }
  box.querySelectorAll("#exp-mods .chip").forEach(b=>b.onclick=()=>{
    if(all) return;
    const k = b.dataset.mod;
    if(picked.indexOf(k)>=0) picked = picked.filter(x=>x!==k);
    else picked.push(k);
    b.classList.toggle("on", picked.indexOf(k)>=0);
    refresh();
  });
  box.querySelectorAll("#exp-scope .chip").forEach(b=>b.onclick=()=>{
    all = b.dataset.all === "1";
    box.querySelectorAll("#exp-scope .chip").forEach(x=>x.classList.toggle("on", x===b));
    box.querySelectorAll("#exp-mods .chip").forEach(x=>{
      x.disabled = all;
      x.style.opacity = all ? .45 : 1;
    });
    box.querySelector("#exp-modhint").textContent = all
      ? "全档案包会带上每个档案的完整内容（仍不含 API Key）。"
      : "回收站默认不导出；需要时单独勾上。";
    refresh();
  });
  box.querySelectorAll("#exp-way .chip").forEach(b=>b.onclick=()=>{
    enc = b.dataset.enc === "1";
    box.querySelectorAll("#exp-way .chip").forEach(x=>x.classList.toggle("on", x===b));
    box.querySelector("#exp-pw-wrap").style.display = enc ? "" : "none";
    if(enc) setTimeout(()=>{ const i=box.querySelector("#exp-pw"); if(i) i.focus(); }, 20);
    refresh();
  });
  refresh();

  box.querySelector("#exp-cancel").onclick = ()=>ov.remove();
  box.querySelector("#exp-go").onclick = async ()=>{
    const btn = box.querySelector("#exp-go");
    if(!all && !picked.length){ toast("至少勾一类内容再导出"); return; }
    let payload = buildPayload();
    const pw = ((box.querySelector("#exp-pw")||{}).value||"").trim();
    if(enc && pw.length < 6){ toast("密码至少 6 位"); box.querySelector("#exp-pw").focus(); return; }
    if(enc){
      btn.disabled = true; btn.textContent = "加密中…";
      try{ payload = await encryptObject(payload, pw); }
      catch(e){ toast("加密失败："+e.message); btn.disabled=false; btn.textContent="导出"; return; }
    }
    const name = `启程-${all?"全档案":"备份"}-${enc?"加密-":""}${isoToday()}.json`;
    const text = JSON.stringify(payload, null, 2);
    downloadText(name, text);
    markExported(all ? `全档案 ${profiles().filter(profileStored).length} 个` : `${picked.length} 类内容` + (enc?" · 加密":""));
    ov.remove(); render();
    toast(`已导出 ${name} · ${fmtSize(new Blob([text]).size)}`);
  };
}

/* ---------- 导入弹窗：先预检摘要，再选覆盖 / 合并 / 新档案 ---------- */
function openImportDialog(){
  const ov = openModal(`<h3>导入备份</h3>
    <div class="sub">先读一遍内容、看清摘要，再决定怎么写入。点「开始导入」前不会改动任何数据。</div>
    <div class="field mt12"><label for="imp-file">备份文件</label><input id="imp-file" type="file" accept=".json,application/json"/></div>
    <div class="field"><label for="imp-text">或粘贴内容</label><textarea id="imp-text" placeholder="把备份 JSON 粘到这里"></textarea></div>
    <div class="field" id="imp-pw-wrap" style="display:none"><label for="imp-pw">备份密码</label><input id="imp-pw" type="password" placeholder="加密备份需要密码"/></div>
    <div class="tiny" id="imp-state"></div>
    <div class="modal-actions"><div class="spacer"></div><button class="btn ghost" id="imp-cancel">取消</button>
      <button class="btn" id="imp-read">读取备份</button></div>`, true);

  const state = ov.querySelector("#imp-state");
  ov.querySelector("#imp-cancel").onclick = ()=>ov.remove();
  ov.querySelector("#imp-file").onchange = e=>{
    const f = e.target.files[0]; if(!f) return;
    if(f.size > 8*1024*1024){ state.textContent = "文件超过 8 MB，看起来不是备份文件"; return; }
    const rd = new FileReader();
    rd.onload = ()=>{ ov.querySelector("#imp-text").value = rd.result; state.textContent = `已读取「${f.name}」（${fmtSize(f.size)}）`; };
    rd.readAsText(f);
  };

  function step2(obj, an){
    const isPack = an.kind === "profiles";
    const items = isPack
      ? `${an.profiles} 个档案 · 岗位 ${an.counts.jobs} · 简历 ${an.counts.resumes} · 其他 ${an.counts.others} 条`
      : (BACKUP_MODULES.filter(m=>an.counts[m.key]).map(m=>`${m.label} ${an.counts[m.key]}`).join(" · ") || "没有可导入的内容");
    const modes = isPack ? [
      { k:"new", label:"还原为新档案", desc:"原有档案一行不动，导入的会作为新档案出现在列表里。" },
      { k:"overwrite", label:"用第一个档案覆盖当前", desc:"当前档案会被整份替换，导入前自动存快照。" },
    ] : [
      { k:"overwrite", label:"覆盖当前档案", desc:"按备份内容整份替换当前档案，导入前自动存快照。" },
      { k:"merge", label:"合并（只补缺的）", desc:"以本机为准，只补本机没有的条目，同 id 跳过。" },
      { k:"new", label:"导入为新档案", desc:"当前档案完全不动，导入的内容另存一份档案。" },
    ];
    let mode = modes[0].k;
    const appLabel = an.app === "qicheng" ? "启程备份" : (/jobseeker/i.test(an.app) ? "旧版备份" : String(an.app));
    ov.querySelector(".modal").setAttribute("aria-label", "确认导入");
    ov.querySelector(".modal").innerHTML = `
      <h3>确认导入</h3>
      <div class="sub">这一页只是预览；点「开始导入」才会真正写入。</div>
      <div class="cov-row">
        <span class="dot-pass" style="background:var(--accent)"></span>
        <div class="cv"><b>${esc(appLabel)}${an.profile ? " · " + esc(an.profile) : ""}</b>
          <div class="tiny">导出于 ${esc(String(an.at).replace("T"," ").slice(0,16) || "未记录")} · 格式 v${esc(String(an.v))} · ${fmtSize(an.bytes)}</div>
          <div class="tiny">${esc(items)}</div></div>
      </div>
      <div class="mt12"><div class="tiny">写入方式</div>
        <div class="chips mt8" id="imp-modes">${modes.map((m,i)=>
          `<button class="chip click ${i===0?"on":""}" type="button" data-mode="${m.k}">${esc(m.label)}</button>`).join("")}</div>
        <div class="tiny mt8" id="imp-modehint">${esc(modes[0].desc)}</div>
      </div>
      <div class="alert warn mt12" id="imp-warn">会整份替换当前档案；导入前自动存快照，导入后可撤销。</div>
      <div class="modal-actions"><div class="spacer"></div><button class="btn ghost" id="imp-back">取消</button>
        <button class="btn" id="imp-go">开始导入</button></div>`;
    const box = ov.querySelector(".modal");
    box.querySelectorAll("#imp-modes .chip").forEach(b=>b.onclick=()=>{
      mode = b.dataset.mode;
      box.querySelectorAll("#imp-modes .chip").forEach(x=>x.classList.toggle("on", x===b));
      const mm = modes.find(x=>x.k===mode) || modes[0];
      box.querySelector("#imp-modehint").textContent = mm.desc;
      const w = box.querySelector("#imp-warn");
      w.className = "alert mt12 " + (mode === "overwrite" ? "warn" : "info");
      w.textContent = mode === "overwrite"
        ? "会整份替换当前档案；导入前自动存快照，导入后可撤销。"
        : mode === "merge" ? "以本机为准，只补本机没有的条目；同 id 的条目会跳过。"
        : "当前档案完全不动，导入的内容会另存为一份新档案。";
    });
    box.querySelector("#imp-back").onclick = ()=>ov.remove();
    box.querySelector("#imp-go").onclick = ()=>{
      const btn = box.querySelector("#imp-go");
      btn.disabled = true; btn.textContent = "导入中…";
      try{
        if(isPack){
          const packs = (Array.isArray(obj.profiles) ? obj.profiles : []).filter(p=>p && p.data);
          if(!packs.length){ toast("这份包里没有可用的档案"); btn.disabled=false; btn.textContent="开始导入"; return; }
          if(mode === "new"){
            let first = null; const made = [];
            try{
              packs.forEach(p=>{
                const r = importAsNewProfile(p.data, p.name || ("导入 " + isoToday()));
                made.push(r.id); if(!first) first = r.id;
              });
            }catch(e){
              /* 中途写不进去就整批撤回，别留下半套档案 */
              made.forEach(id=>{ try{ localStorage.removeItem(STORE_BASE+"::"+id); }catch(_){} });
              saveProfiles(profiles().filter(p=>made.indexOf(p.id) < 0));
              toast("存储空间不足，导入已取消（原有档案未受影响）");
              btn.disabled = false; btn.textContent = "开始导入"; return;
            }
            setActivePid(first); location.reload(); return;
          }
          if(!snapshotSave()){ toast("本机存储空间不足，无法保存导入前快照，已取消导入"); btn.disabled = false; btn.textContent = "开始导入"; return; }
          const one = Object.assign({}, packs[0].data);
          if(!importPayload(one)){ toast("第一个档案内容不完整，换「还原为新档案」试试"); btn.disabled=false; btn.textContent="开始导入"; return; }
          ov.remove(); render();
          toast(`已用「${packs[0].name || "第一个档案"}」覆盖当前档案`, { action:"撤销导入", onAction:()=>snapshotBack() });
          return;
        }
        if(mode === "merge"){
          const r = mergeBackup(obj);
          if(r.snapFailed){ toast("本机存储空间不足，无法保存导入前快照，已取消导入"); btn.disabled=false; btn.textContent="开始导入"; return; }
          ov.remove(); render();
          toast(`合并完成：新增 ${r.added} 条，跳过 ${r.kept} 条重复`, { action:"撤销", onAction:()=>snapshotBack() });
          return;
        }
        if(mode === "new"){
          const r = importAsNewProfile(obj, an.profile || "");
          setActivePid(r.id); location.reload(); return;
        }
        if(!snapshotSave()){ toast("本机存储空间不足，无法保存导入前快照，已取消导入"); btn.disabled=false; btn.textContent="开始导入"; return; }
        if(!importPayload(obj)){ toast("备份内容不完整（缺少岗位列表）"); btn.disabled=false; btn.textContent="开始导入"; return; }
        ov.remove(); render();
        toast("导入完成，已覆盖当前档案", { action:"撤销导入", onAction:()=>snapshotBack() });
      }catch(e){
        toast("导入失败：" + e.message);
        btn.disabled = false; btn.textContent = "开始导入";
      }
    };
  }

  ov.querySelector("#imp-read").onclick = async ()=>{
    const raw = ov.querySelector("#imp-text").value.trim();
    if(!raw){ state.textContent = "先选一个备份文件，或把内容粘进来"; return; }
    let obj = parseJSON(raw);
    if(!obj){ state.textContent = "这不是有效的 JSON"; return; }
    if(obj.enc){
      ov.querySelector("#imp-pw-wrap").style.display = "";
      const pw = (ov.querySelector("#imp-pw").value || "").trim();
      if(!pw){ state.textContent = "这份备份已加密，请先输入密码"; ov.querySelector("#imp-pw").focus(); return; }
      state.textContent = "解密中…";
      try{ obj = await decryptBackup(obj, pw); }
      catch(e){ state.textContent = "密码不对，或文件已损坏"; return; }
    }
    const an = analyzeBackup(obj);
    if(!an){ state.textContent = "认不出这份文件：不是启程的备份"; return; }
    step2(obj, an);
  };
}

function showPrivacyIntro(force){
  const ov = openModal(`<h3>三件与隐私有关的事</h3>
    <div class="sub">这个工作台不用注册，也没有服务器：你的内容只留在这台设备的浏览器里。</div>
    <div class="priv-list">
      <div class="priv-row"><b>1 数据只在本机</b><span>岗位、简历、面试记录存在浏览器本地存储。换设备、换浏览器、清理缓存都会看不到，请在「设置 → 本机数据」导出备份。</span></div>
      <div class="priv-row"><b>2 分享的是应用</b><span>把链接发给朋友，对方看到的是各自的空白工作台，看不到你的内容；你也看不到对方的。</span></div>
      <div class="priv-row"><b>3 共用设备要分档案</b><span>同一台电脑 / 手机同一个浏览器共用一份数据；多人使用请在「设置 → 本机档案」各建一份。</span></div>
    </div>
    <div class="modal-actions"><div class="spacer"></div><button class="btn" id="pv-ok">我知道了</button></div>`);
  ov.querySelector("#pv-ok").onclick = ()=>{
    if(data.settings && !data.settings.privacyAck){ data.settings.privacyAck = true; store.save(); }
    ov.remove();
    maybeOnboarding();
  };
}
function maybePrivacyIntro(){ if(!(data.settings && data.settings.privacyAck)) showPrivacyIntro(false); }
/* 微信内置浏览器提示（不能强制跳浏览器，只能引导） */
function wechatTip(){
  if(!/MicroMessenger/i.test(navigator.userAgent)) return;
  if(sessionStorage.getItem("jsw-wx-tip")==="1") return;
  const el = document.createElement("div"); el.className = "wxtip";
  el.innerHTML = `<span>微信内置浏览器：点右上角 ··· → 「在浏览器打开」更稳；微信清理缓存会连这里的数据一起清掉。</span>
    <button id="wxtip-x">知道了</button>`;
  document.body.appendChild(el);
  el.querySelector("#wxtip-x").onclick = ()=>{ sessionStorage.setItem("jsw-wx-tip","1"); el.remove(); };
}

/* ---------- PWA：安装入口 + 离线状态 ---------- */
let deferredInstall = null;
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault(); deferredInstall = e;
  const b = $("#set-install"); if(b) b.disabled = false;
});
window.addEventListener("appinstalled", () => { deferredInstall = null; toast("已安装到桌面"); });
function pwaState(){
  const installed = !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  const sw = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
  return { installed, sw };
}
function pwaInstall(){
  if(deferredInstall && deferredInstall.prompt){
    deferredInstall.prompt();
    deferredInstall.userChoice.then(()=>{ deferredInstall = null; }).catch(()=>{});
    return;
  }
  toast(pwaState().installed ? "已经是独立应用在运行" : "用浏览器菜单「安装应用 / 添加到主屏幕」");
}
/* ---------- 数据体检 ---------- */
const HEALTH_NAG_DAYS = 3;                 /* 同一条提醒最多每 3 天出现一次 */
const HEALTH_MIN_ITEMS = 3;                /* 数据太少不打扰新用户 */
const STORE_SIZE_REF = 5 * 1024 * 1024;    /* 浏览器 localStorage 常见上限 */

function healthBackupDays(){
  const at = (data.settings || {}).lastExportAt;
  if(!at) return null;
  const t = new Date(at).getTime();
  if(isNaN(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 86400000));
}
function healthDataCount(){
  /* 示例岗位 / 示例简历 / 内置种子条目都不算用户数据，避免新用户刚打开就被提醒 */
  const seedIds = new Set();
  (CONFIG.modules || []).forEach(m => (m.seed || []).forEach(x => seedIds.add(String(x.id))));
  const real = a => (a || []).filter(x => !x.demo && !seedIds.has(String(x.id))).length;
  return real(data.jobs) + real(data.resumes) + real(data.todo)
    + real(data.note) + real(data.sessions);
}
/* 体检结果只由本地数据算出：备份年龄 / 占用比例 / 回收站 / 资料完整度 */
function healthReport(){
  const rows = [];
  const days = healthBackupDays();
  const bytes = new Blob([JSON.stringify(data)]).size;
  const pct = Math.max(1, Math.round(bytes / STORE_SIZE_REF * 100));
  const trash = data.trash || [];
  const jobs = (data.jobs || []).filter(j => !j.demo);
  const res = (data.resumes || []).filter(r => !r.demo);

  if(days === null){
    rows.push({ level:"warn", title:"还没有导出过备份", act:"export", actText:"导出备份",
      desc:"数据只存在这台设备的浏览器里，清缓存或换设备都会丢，导出一份就能兜底。" });
  } else if(days > 30){
    rows.push({ level:"warn", title:`上次备份在 ${days} 天前`, act:"export", actText:"导出备份",
      desc:"建议每月导出一次；这期间的改动还没有任何离线副本。" });
  } else if(days >= 14){
    rows.push({ level:"info", title:`上次备份在 ${days} 天前`, act:"export", actText:"导出备份",
      desc:"离一个月还早，顺手再导出一份更安心。" });
  } else {
    rows.push({ level:"ok", title:`备份正常（${days} 天前）`, desc:"最近一个月内导出过备份，换设备时不会丢。" });
  }

  const kstate = keyState();
  if(kstate === "plain"){
    rows.push({ level:"warn", title:"API Key 仍是明文保存", act:"keysec", actText:"去加密",
      desc:"能打开本机浏览器存储的人可以直接读到 Key；设一个口令加密后，刷新页面就需要解锁。" });
  } else if(kstate === "locked" || kstate === "unlocked"){
    rows.push({ level:"ok", title:"API Key 已加密保存", desc:"密文存在本机，口令不落盘；刷新页面后自动锁定。" });
  }

  if(pct >= 80){
    rows.push({ level:"warn", title:`本机占用 ${fmtSize(bytes)}（约 ${pct}%）`,
      desc:"已经接近浏览器上限，新内容可能存不进去。导出备份后可清空回收站或删掉不再看的岗位。" });
  } else if(pct >= 60){
    rows.push({ level:"info", title:`本机占用 ${fmtSize(bytes)}（约 ${pct}%）`, desc:"还可以，注意别让回收站长期堆积。" });
  } else {
    rows.push({ level:"ok", title:`本机占用 ${fmtSize(bytes)}（约 ${pct}%）`, desc:"离浏览器给的上限还很远。" });
  }

  /* 写入失败与持久化：localStorage 是唯一存储，必须让用户看得见风险 */
  if(storageState.failed){
    rows.push({ level:"warn", title:"上次保存失败", act:"export", actText:"导出备份",
      desc:`${storageState.lastError}。先导出一份备份，再删掉不再看的岗位或清空回收站腾空间。` });
  } else if(storageState.persisted === false){
    rows.push({ level:"info", title:"存储未持久化", act:"persist", actText:"申请持久化",
      desc:"浏览器在空间紧张时可以回收本地数据；iPhone 上长期不打开也可能被清空。申请后系统会尽量保留。" });
  } else if(storageState.persisted === true){
    rows.push({ level:"ok", title:"存储已持久化", desc:"浏览器不会主动清理这些数据；清缓存、换设备仍会丢，备份照旧。" });
  }

  if(trash.length){
    const soon = trash.filter(t => trashDaysLeft(t) <= 3).length;
    rows.push({ level: soon ? "warn" : "info", act:"trash", actText:"查看回收站",
      title:`回收站 ${trash.length} 条${soon ? `，其中 ${soon} 条 3 天内清理` : ""}`,
      desc: soon ? "快到期的条目过期就找不回来了，需要的话先恢复。" : "过期会自动清理，不影响使用。" });
  } else {
    rows.push({ level:"ok", title:"回收站是空的", desc:"没有等着过期的删除内容。" });
  }

  const noJd = jobs.filter(j => !(j.jd || "").trim() && !(((j.parsed || {}).duties) || []).length).length;
  const noExp = res.filter(r => !(r.experience || []).length).length;
  if(noJd){
    rows.push({ level:"info", title:`${noJd} 个岗位还没有 JD 原文`, act:"jobs", actText:"去补全",
      desc:"没有 JD 时匹配分析只能靠标题猜，贴入岗位描述后再看匹配度更准。" });
  }
  if(noExp){
    rows.push({ level:"info", title:`${noExp} 份简历还没填工作经历`, act:"resumes", actText:"去补全",
      desc:"工作经历是匹配与模拟面试的主要依据，空着会明显拉低匹配分。" });
  }
  if(!noJd && !noExp && jobs.length && res.length){
    rows.push({ level:"ok", title:"岗位与简历资料齐全", desc:"JD 和工作经历都能参与匹配分析。" });
  }

  const warn = rows.filter(r => r.level === "warn").length;
  const info = rows.filter(r => r.level === "info").length;
  return { rows, warn, info, bytes, pct, days,
    status: warn ? "需要处理" : (info ? "基本正常" : "状态良好"),
    tone: warn ? "warn" : (info ? "" : "ok") };
}
/* 启动时提醒：只提醒真正的用户数据，且 3 天内不重复 */
function maybeHealthTip(){
  if(document.querySelector(".overlay")) return;
  if(healthDataCount() < HEALTH_MIN_ITEMS) return;
  const days = healthBackupDays();
  if(days !== null && days <= 30) return;
  const s = data.settings = data.settings || {};
  const last = s.healthTipAt ? new Date(s.healthTipAt).getTime() : 0;
  if(last && Date.now() - last < HEALTH_NAG_DAYS * 86400000) return;
  setTimeout(()=>{
    if(document.querySelector(".overlay")) return;   /* 正在看别的弹层，就下次再说 */
    s.healthTipAt = nowISO(); store.save();
    toast(days === null ? "还没有导出过备份，换设备或清缓存会丢数据" : `距上次备份已 ${days} 天，建议导出一份`,
      { action:"去备份", onAction:()=>go("settings") });
  }, 1500);
}

function renderSettings(){
  const s = data.settings;
  const pwa = pwaState();
  const pf = activeProfile();
  const appUrl = location.href.split("?")[0].split("#")[0];
  const sizeBytes = new Blob([JSON.stringify(data)]).size;
  const lastBackup = s.lastExportAt ? String(s.lastExportAt).slice(0,10) : "从未备份";
  const hr = healthReport();
  const snap = snapshotGet();
  const ks = keyState();
  const keyBadge = ks==="plain" ? "warn" : (ks==="unlocked" ? "ok" : "");
  const keyDesc = {
    none:"填入 Key 后可设口令加密；不加密就只保存在本机存储里。",
    plain:"明文保存在本机存储里，能打开本机浏览器存储的人可以直接看到。建议设口令加密。",
    locked:"密文已保存。刷新页面后需输入口令解锁，才能调用 AI 接口。",
    unlocked:"本次页面会话内已解锁；刷新或关闭标签页后自动锁定。",
  }[ks];
  const keyInputValue = ks==="locked" ? "" : (ks==="unlocked" ? vaultSession.apiKey : (s.apiKey||""));
  const keyPlaceholder = ks==="locked" ? "已加密保存 · 解锁后可修改" : "sk-...";
  const profRows = profiles().map(p=>{
    const isCur = p.id===activePid();
    let n = 0;
    if(isCur) n = (data.jobs||[]).length + (data.resumes||[]).length;
    else { try{ const o=JSON.parse(localStorage.getItem(STORE_BASE+"::"+p.id)||"null"); n=o?((o.jobs||[]).length+(o.resumes||[]).length):0; }catch(e){} }
    return `<div class="cov-row"><span class="dot-pass" style="background:${isCur?"var(--accent)":"var(--border-input)"}"></span>
      <div class="cv"><b>${esc(p.name)}</b><div class="tiny">${isCur?"当前档案":"其他档案"} · ${n} 条记录</div></div>
      ${isCur?`<span class="tiny">使用中</span>`:`<button class="btn ghost sm js-pf-sw" data-id="${attr(p.id)}">切换</button>`}</div>`;
  }).join("");
  const promptRows = Object.keys(PROMPTS).map(k=>{
    const p = PROMPTS[k];
    return `<div class="cov-row"><span class="dot-pass" style="background:var(--accent)"></span>
      <div class="cv"><b>${esc(p.name)}</b><div class="tiny">${esc(p.desc)}</div></div>
      <button class="btn ghost sm js-prompt" data-key="${k}">生成提示词</button></div>`;
  }).join("");

  $("#screen").innerHTML = headHTML("设置","外观、引擎、提示词工坊与数据管理")
    + `<div class="split">
        <div class="panel-lg">
          <h3>${icon("spark",16)} 分析引擎</h3>
          <div class="ph-sub">本地规则完全离线；API 模式能生成更细的改写与追问</div>
          <div class="chips mt12">
            <span class="chip click ${s.engine==="local"?"on":""}" data-engine="local">本地规则（离线）</span>
            <span class="chip click ${s.engine==="api"?"on":""}" data-engine="api">API 直连（需 Key）</span>
          </div>
          <div class="alert info mt12">${icon("alert",14)} 不填 Key 也能跑完整个流程：匹配、改写、面试、反问都有本地算法兜底，只是追问不会那么灵活。</div>
        </div>
        <div class="panel-lg" id="set-keysec">
          <h3>${icon("settings",16)} API 配置</h3>
          <div class="ph-sub">兼容 OpenAI 协议的任意服务（官方 / 中转 / 通义 / DeepSeek）</div>
          <div class="field mt12"><label for="set-base">接口地址</label><input id="set-base" value="${attr(s.baseUrl)}" placeholder="https://api.openai.com/v1"/></div>
          <div class="field-row mt12">
            <div class="field"><label for="set-model">模型</label><input id="set-model" value="${attr(s.model)}" placeholder="gpt-4o-mini"/></div>
            <div class="field"><label for="set-key">API Key</label><input id="set-key" type="password" value="${attr(keyInputValue)}" placeholder="${attr(keyPlaceholder)}" autocomplete="off"${ks==="locked"?" disabled":""}/></div>
          </div>
          <div class="flex mt12"><button class="btn sm" id="set-save">保存</button>
            <button class="btn line sm" id="set-test">测试连接</button>
            <span class="tiny" id="set-state" aria-live="polite"></span></div>
          <div class="help">Key 只存在你本机浏览器的存储里，不会上传到任何服务器。公共电脑上用完建议清空。</div>

          <div class="keysec">
            <div class="keysec-head">
              <span class="badge ${keyBadge}">${esc(keyStateText())}</span>
              <span class="tiny">${esc(keyDesc)}</span>
            </div>
            ${ks==="locked" ? `
            <div class="keysec-row">
              <div class="field"><label for="kv-pw">口令</label><input id="kv-pw" type="password" placeholder="输入加密口令" autocomplete="current-password"/></div>
              <button class="btn sm" id="kv-main">解锁</button>
            </div>` : `
            <div class="keysec-row">
              <div class="field"><label for="kv-pw">${ks==="unlocked"?"新口令":"设置口令"}</label><input id="kv-pw" type="password" placeholder="至少 6 位" autocomplete="new-password"/></div>
              <div class="field"><label for="kv-pw2">确认口令</label><input id="kv-pw2" type="password" placeholder="再输一次" autocomplete="new-password"/></div>
              <button class="btn sm" id="kv-main">${ks==="unlocked"?"更换口令":"加密保存"}</button>
            </div>`}
            <div class="flex mt8 wrap">
              ${ks==="unlocked"?`<button class="btn ghost sm" id="kv-lock">立即锁定</button>`:""}
              ${ks!=="none"?`<button class="btn ghost sm" id="kv-remove">移除密钥</button>`:""}
              <span class="tiny" id="kv-state" aria-live="polite"></span>
            </div>
            <div class="help mt8">加密用 PBKDF2（15 万次）派生密钥、AES-256-GCM 加密；口令不落盘。忘记口令只能移除后重填，岗位与简历数据不受影响。</div>
          </div>
        </div>
      </div>

      <div class="panel-lg mt18">
        <h3>${icon("spark",16)} 提示词工坊</h3>
        <div class="ph-sub">7 类提示词都自动带入当前岗位与简历，可复制到任意 AI 聊天工具使用</div>
        ${promptRows}
      </div>

      <div class="panel-lg mt18">
        <h3>${icon("help",16)} 分享与隐私</h3>
        <div class="ph-sub">分享出去的是这个应用本身，不是你的数据；每个人打开都是各自的空白工作台。</div>
        <div class="priv-list">
          <div class="priv-row"><b>好友看到什么</b><span>一个空工作台。岗位、简历、面试记录都只存在各自设备的浏览器里，不会上传，也不会互相可见。</span></div>
          <div class="priv-row"><b>会共享什么</b><span>只有这个页面（含内置的示例岗位与示例简历）。你的填写内容不会被一起带走。</span></div>
          <div class="priv-row"><b>微信里打开</b><span>点右上角 ··· → 「在浏览器打开」更稳；微信清理缓存会把内置浏览器的本地数据一起清掉。</span></div>
          <div class="priv-row"><b>同一台设备</b><span>同一个浏览器共用一份数据。多人共用时，在下面「本机档案」各建一份，或用不同的浏览器 / 无痕窗口。</span></div>
          <div class="priv-row"><b>备份文件</b><span>备份含手机号、邮箱、简历原文。发给别人前用「加密备份」设密码，明文备份只留给自己。</span></div>
          <div class="priv-row"><b>网络请求</b><span>除你填的 AI 接口外，只有岗位雷达向 jsDelivr 拉取公开岗位数据；没有统计、广告或第三方脚本。</span></div>
        </div>
        <div class="flex mt12 wrap">
          <button class="btn line sm" id="set-copyurl">复制应用链接</button>
          <button class="btn ghost sm" id="set-privacy">再看隐私说明</button>
        </div>
        <div class="pw-hint">链接：<span class="mono">${esc(appUrl)}</span></div>
      </div>

      <div class="panel-lg mt18">
        <h3>${icon("check",16)} 数据体检 <span class="badge ${hr.tone}">${esc(hr.status)}</span></h3>
        <div class="ph-sub">备份、占用、回收站与资料完整度一起检查；有问题的会给一条能直接点的建议</div>
        <div class="mt12">${hr.rows.map(r=>`
          <div class="cov-row">
            <span class="dot-pass" style="background:${r.level==="warn"?"var(--warning)":r.level==="info"?"var(--text-tertiary)":"var(--success)"}"></span>
            <div class="cv"><b>${esc(r.title)}</b><div class="tiny">${esc(r.desc)}</div></div>
            ${r.act?`<button class="btn ghost sm js-health" data-act="${attr(r.act)}">${esc(r.actText||"处理")}</button>`:""}
          </div>`).join("")}</div>
      </div>

      <div class="panel-lg mt18">
        <h3>${icon("download",16)} 导入与导出</h3>
        <div class="ph-sub">当前档案「${esc(pf.name)}」 · 占用 ${fmtSize(sizeBytes)} · 上次备份 ${esc(lastBackup)}${s.lastExportNote?`（${esc(s.lastExportNote)}）`:""}</div>
        <div class="flex mt12 wrap">
          <button class="btn sm" id="set-export">导出备份…</button>
          <button class="btn line sm" id="set-import">导入备份…</button>
          <button class="btn line sm" id="set-reset">清空当前档案</button>
        </div>
        <div class="cov-row mt12">
          <span class="dot-pass" style="background:${snap?"var(--accent)":"var(--border-input)"}"></span>
          <div class="cv"><b>导入前快照</b><div class="tiny">${snap
            ? `${esc(String(snap.at||"").replace("T"," ").slice(0,16))} 的完整内容，只保留最近一份`
            : "还没有快照；覆盖或合并导入时会自动生成"}</div></div>
          ${snap?`<button class="btn ghost sm" id="set-snapback">恢复这份</button>`:""}
        </div>
        <div class="alert warn mt12">备份不含 API Key。换设备、换浏览器或清理缓存都会丢数据，建议每月导出一次；给别人前用加密备份。</div>
      </div>

      <div class="panel-lg mt18" id="set-trash-panel">
        <h3>${icon("trash",16)} 回收站${(data.trash||[]).length?` <span class="badge">${(data.trash||[]).length}</span>`:""}</h3>
        <div class="ph-sub">删除的岗位、简历与记录先放这里，保留 30 天，随时可恢复；过期自动清理。</div>
        ${(data.trash||[]).length ? (data.trash||[]).map(t=>`
          <div class="trash-row">
            <span class="badge">${esc(trashLabel(t))}</span>
            <span class="grow" style="min-width:0"><b class="rt">${esc(trashName(t))}</b>
              <span class="tiny">删除于 ${esc(String(t.at||"").slice(0,10))} · ${trashDaysLeft(t)} 天后自动清理</span></span>
            <span class="trash-acts">
              <button class="btn line sm js-trash-restore" data-id="${attr(t.id)}">恢复</button>
              <button class="link-danger js-trash-purge" data-id="${attr(t.id)}">彻底删除</button>
            </span>
          </div>`).join("") : `<div class="empty-inline">回收站是空的；删除内容后可在这里找回。</div>`}
        ${(data.trash||[]).length?`<div class="flex mt12"><button class="btn ghost sm" id="set-trash-clear">清空回收站</button></div>`:""}
      </div>

      <div class="panel-lg mt18">
        <h3>${icon("download",16)} 安装与离线</h3>
        <div class="ph-sub">装到桌面后像 App 一样全屏打开；断网时仍可查看已加载的页面</div>
        <div class="cov-row">
          <span class="dot-pass" style="background:${pwa.installed?"var(--accent)":"var(--border-input)"}"></span>
          <div class="cv"><b>${pwa.installed?"已作为独立应用运行":"当前在浏览器标签页中运行"}</b>
            <div class="tiny">${pwa.sw?"离线缓存已就绪":"离线缓存未启用（需用 http/https 打开）"}</div></div>
          <button class="btn line sm" id="set-install">安装到桌面</button>
        </div>
        <div class="help">iOS Safari：分享 → 添加到主屏幕；Android Chrome：菜单 → 安装应用；电脑 Chrome / Edge：地址栏右侧的安装图标。</div>
      </div>

      <div class="panel-lg mt18">
        <h3>${icon("file",16)} 本机档案</h3>
        <div class="ph-sub">同一台设备上给不同的人各建一份，数据互不可见；切换后页面会重新加载</div>
        ${profRows}
        <div class="flex mt12 wrap">
          <button class="btn line sm" id="set-pf-new">新建档案</button>
          <button class="btn ghost sm" id="set-pf-rename">重命名当前档案</button>
        </div>
      </div>`;
  wireSettings();
}
function wireSettings(){
  $("#screen").querySelectorAll("[data-engine]").forEach(el=>el.onclick=()=>{
    data.settings.engine = el.dataset.engine; store.save(); render();
  });
  const save = $("#set-save");
  if(save) save.onclick = async ()=>{
    const ks = keyState();
    if(ks === "locked"){ toast("密钥已锁定，先在下方解锁"); return; }
    data.settings.baseUrl = $("#set-base").value.trim();
    data.settings.model = $("#set-model").value.trim();
    const typed = $("#set-key").value.trim();
    if(ks === "unlocked"){
      if(typed && typed !== vaultSession.apiKey){
        try{ await reencryptApiKey(typed); }
        catch(e){ toast("保存失败：" + e.message); return; }
      }
    } else {
      data.settings.apiKey = typed;
      if(typed) data.settings.engine = "api";
    }
    store.save(); toast("已保存"); render();
  };
  const test = $("#set-test");
  if(test) test.onclick = async ()=>{
    const st = $("#set-state");
    if(keyState() === "locked"){ st.textContent = "密钥已锁定，先在下方解锁"; return; }
    const base = $("#set-base").value.trim(), model = $("#set-model").value.trim();
    const key = $("#set-key").value.trim() || getApiKey();
    if(!key){ st.textContent = "先填 Key"; return; }
    const unlocked = keyState() === "unlocked";
    data.settings.baseUrl = base; data.settings.model = model;
    if(!unlocked) data.settings.apiKey = key;
    store.save();
    st.textContent = "测试中…";
    try{
      /* 解锁态输入了新 Key 时，按输入的 Key 测试，而不是内存里的旧 Key */
      const r = await aiChat([{role:"user",content:"只回复两个字：可用"}], unlocked ? { apiKey:key } : null);
      st.textContent = "连接正常 · " + r.slice(0,20);
    }catch(e){ st.textContent = "失败：" + e.message; }
  };
  /* 密钥保险箱：加密 / 解锁 / 更换口令 / 立即锁定 / 移除 */
  const kvMain = $("#kv-main");
  if(kvMain) kvMain.onclick = async ()=>{
    const st = $("#kv-state");
    const pw = (($("#kv-pw")||{}).value || "").trim();
    const pw2 = (($("#kv-pw2")||{}).value || "").trim();
    const ks = keyState();
    if(!pw || pw.length < 6){ st.textContent = "口令至少 6 位"; return; }
    if(ks === "locked"){
      st.textContent = "解锁中…";
      try{
        await unlockKeyVault(pw);
        render();
        const s2 = $("#set-state"); if(s2) s2.textContent = "已解锁，可测试连接";
        toast("已解锁");
      }catch(e){ st.textContent = "口令不正确或密钥数据损坏"; }
      return;
    }
    if(pw !== pw2){ st.textContent = "两次口令不一致"; return; }
    const keyInput = $("#set-key");
    let apiKey = keyInput ? keyInput.value.trim() : "";
    if(!apiKey) apiKey = getApiKey();
    if(!apiKey){ st.textContent = "先在上方填入 API Key"; if(keyInput) keyInput.focus(); return; }
    st.textContent = "加密中…";
    try{
      await setApiKeyEncrypted(apiKey, pw);
      toast(ks === "unlocked" ? "口令已更新" : "已加密保存");
      render();
    }catch(e){ st.textContent = "加密失败：" + e.message; }
  };
  const kvLock = $("#kv-lock");
  if(kvLock) kvLock.onclick = ()=>{
    lockKeyVault(); render(); toast("已锁定，需要口令才能再调用接口");
  };
  const kvRemove = $("#kv-remove");
  if(kvRemove) kvRemove.onclick = ()=>{
    if(!confirm("移除本机保存的 API Key？接口调用会立即停用，岗位与简历数据不受影响。")) return;
    removeKeyVault(); render(); toast("已移除 API Key");
  };
  $("#screen").querySelectorAll(".js-prompt").forEach(b=>b.onclick=()=>openPromptStudio(b.dataset.key));
  const inst = $("#set-install");
  if(inst) inst.onclick = pwaInstall;
  const url = location.href.split("?")[0].split("#")[0];
  const cp = $("#set-copyurl");
  if(cp) cp.onclick = ()=>copyText(url);
  const pv = $("#set-privacy");
  if(pv) pv.onclick = ()=>showPrivacyIntro(true);

  /* 回收站：恢复 / 彻底删除 / 清空 */
  $("#screen").querySelectorAll(".js-trash-restore").forEach(b=>b.onclick=()=>{
    const r=trashRestore(b.dataset.id);
    if(r==="dup") toast("已恢复（原条目已存在）");
    else if(r===true) toast("已恢复");
    else toast("这条已不在回收站");
    render();
  });
  $("#screen").querySelectorAll(".js-trash-purge").forEach(b=>b.onclick=()=>{
    trashPurge(b.dataset.id); render(); toast("已彻底删除，无法恢复");
  });
  const tclr = $("#set-trash-clear");
  if(tclr) tclr.onclick = ()=>{
    if(!(data.trash||[]).length) return;
    if(!confirm(`彻底删除回收站里的 ${(data.trash||[]).length} 条内容？此操作不可恢复。`)) return;
    data.trash=[]; store.save(); render(); toast("回收站已清空");
  };

  /* 体检条目上的动作：直接跳到对应的处理入口，不用自己找 */
  $("#screen").querySelectorAll(".js-health").forEach(b=>b.onclick=()=>{
    const a = b.dataset.act;
    if(a === "export"){ const x = $("#set-export"); if(x) x.click(); return; }
    if(a === "persist"){
      requestPersistentStorage(true).then(ok=>{
        renderSettings();
        toast(ok
          ? "已申请持久化存储，浏览器会尽量保留这份数据"
          : "浏览器没有授予持久化；把它加到主屏幕更容易通过，备份仍要定期做",
          { action:"去备份", onAction:()=>{ const x = $("#set-export"); if(x) x.click(); } });
      });
      return;
    }
    if(a === "keysec"){
      const t = $("#set-keysec");
      if(t){ t.scrollIntoView({ behavior:"smooth", block:"center" });
        const f = t.querySelector("#kv-pw");
        if(f) setTimeout(()=>{ try{ f.focus({preventScroll:true}); }catch(e){} }, 260);
      }
      return;
    }
    if(a === "trash"){
      const t = $("#set-trash-panel");
      if(t){ t.scrollIntoView({ behavior:"smooth", block:"center" });
        const f = t.querySelector(".js-trash-restore, #set-trash-clear");
        if(f) setTimeout(()=>{ try{ f.focus({preventScroll:true}); }catch(e){} }, 260);
      }
      return;
    }
    if(a === "jobs" || a === "resumes") go(a);
  });

  const ex = $("#set-export");
  if(ex) ex.onclick = ()=>openExportDialog();

  const im = $("#set-import");
  if(im) im.onclick = ()=>openImportDialog();

  const sb = $("#set-snapback");
  if(sb) sb.onclick = ()=>{
    if(!confirm("用快照覆盖当前档案？当前内容会被替换成上一次导入前的样子。")) return;
    snapshotBack();
  };

  const rs = $("#set-reset");
  rs.onclick = ()=>{
    if(!confirm("清空当前档案？岗位、简历、面试记录都会删除，其他档案不受影响，且无法恢复。")) return;
    localStorage.removeItem(storeKey());
    location.reload();
  };

  $("#screen").querySelectorAll(".js-pf-sw").forEach(b=>b.onclick=()=>{
    if(b.dataset.id===activePid()) return;
    setActivePid(b.dataset.id); location.reload();
  });
  const pn = $("#set-pf-new");
  if(pn) pn.onclick = async ()=>{
    const name = await askInput("新建本机档案", "给这份档案起个名字（比如「小李」）。档案之间数据完全隔离，切换后页面会重新加载。", {label:"档案名", type:"text", placeholder:"最多 20 字"});
    if(!name) return;
    const list = profiles();
    const id = "p" + Date.now().toString(36);
    list.push({ id, name:name.slice(0,20) });
    saveProfiles(list); setActivePid(id); location.reload();
  };
  const pr = $("#set-pf-rename");
  if(pr) pr.onclick = async ()=>{
    const name = await askInput("重命名当前档案", "只改名称，不影响档案里的数据。", {label:"新名称", type:"text", placeholder:"最多 20 字", okText:"保存"});
    if(!name) return;
    const list = profiles().map(p=>p.id===activePid()?{...p,name:name.slice(0,20)}:p);
    saveProfiles(list); render();
  };
}

/* ============================================================
   本机账号 —— 邮箱 / 手机号 + 密码，把数据绑到一个账号上
   ------------------------------------------------------------
   没有服务器，所以这不是云端账号：口令经 PBKDF2-SHA256（15 万次）派生校验值，
   只存校验值，密码本身不落盘、不上传；账号只负责「绑定档案 + 换人用时挡一下」。
   数据仍是本机 localStorage，能打开开发者工具的人照样读得到 —— 这点在页面上写清楚。
   ============================================================ */
const ACCOUNT_KEY = "qicheng-accounts-v1";
const ACCOUNT_ITER = 150000;
const ACCOUNT_GUEST_FLAG = "qc-guest-open";
const QC_BUILD = "2026-12-12";
const QC_ISSUES = "https://github.com/Jixu789/jobseeker-workbench/issues/new";

function accountStore(){
  try{
    const o = JSON.parse(localStorage.getItem(ACCOUNT_KEY) || "null");
    if(o && Array.isArray(o.list)) return { v:1, list:o.list, current:o.current||null, keep:o.keep!==false, consentAt:o.consentAt||null };
  }catch(e){}
  return { v:1, list:[], current:null, keep:true, consentAt:null };
}
function accountSave(st){
  try{ localStorage.setItem(ACCOUNT_KEY, JSON.stringify(st)); return true; }
  catch(e){ toast("本机存储写不进去，账号状态没有保存"); return false; }
}
function accountCurrent(){
  const st = accountStore();
  return st.list.find(a=>a.id===st.current) || null;
}
function acctTypeLabel(a){ return a && a.type==="phone" ? "手机号" : "邮箱"; }
function accountMask(a){
  if(!a) return "";
  const v = String(a.account||"");
  if(a.type==="phone") return v.replace(/^(\d{3})\d{4}(\d{4})$/, "$1****$2");
  const at = v.indexOf("@");
  if(at < 0) return v;
  const name = v.slice(0,at), host = v.slice(at);
  const keep = name.length <= 3 ? name.slice(0,1) : name.slice(0,4);
  return keep + "***" + host;
}
function acctValid(type, v){
  if(type==="phone") return /^1[3-9]\d{9}$/.test(v);
  return /^[\w.+-]+@[\w-]+\.[\w.-]{2,}$/.test(v);
}
/* 只派生校验值：不能反推密码，也不用于加密数据 */
async function acctDerive(pw, saltB64, iter){
  if(!(window.crypto && crypto.subtle)) throw new Error("当前环境不支持本地加密（需要 https 或 localhost）");
  const km = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), { name:"PBKDF2" }, false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name:"PBKDF2", salt:b64dec(saltB64), iterations:iter||ACCOUNT_ITER, hash:"SHA-256" }, km, 256);
  return b64enc(new Uint8Array(bits));
}
function acctNewProfileId(){ return "p" + Date.now().toString(36); }

/* ---------- 页面 ---------- */
function acctFactsHTML(){
  return `<ul class="acct-facts">
    <li><b>不联网校验</b><span>密码经 PBKDF2-SHA256（15 万次）派生校验值后存本机，密码本身不落盘，也不会发到任何服务器。</span></li>
    <li><b>不是云端账号</b><span>换设备、换浏览器都看不到这里的数据；真正的云端账号与同步需要后端，属于后续计划。</span></li>
    <li><b>是门槛不是保险箱</b><span>账号挡住「顺手点开」，但挡不住能打开开发者工具的人：本机数据没有整库加密。</span></li>
    <li><b>忘记密码找不回</b><span>没有找回通道；只能删掉账号重新绑定，档案里的数据不会跟着消失。</span></li>
  </ul>`;
}
function acctFeedbackHTML(){
  return `<div class="panel-lg acct-fb">
    <h3>${icon("chat",16)} 反馈与联系</h3>
    <div class="ph-sub">一个人维护的项目，没有客服团队；下面两个渠道都是真的，能收到。</div>
    <div class="fb-row">
      <div><b>提交问题 / 建议</b><span>公开仓库的 Issues：可以附截图，也能看到处理进度。</span></div>
      <a class="btn line sm" href="${attr(QC_ISSUES)}" target="_blank" rel="noopener">去 GitHub 反馈</a>
    </div>
    <div class="fb-row">
      <div><b>复制诊断信息</b><span>浏览器版本、占用空间、账号类型、各模块条数；粘贴到反馈里能省一轮来回。</span></div>
      <button type="button" class="btn line sm" id="acct-diag">${icon("copy",14)} 复制诊断信息</button>
    </div>
    <div class="fb-row">
      <div><b>没有邮件 / 微信客服</b><span>本项目不设运营邮箱，也不承诺响应时限；紧急问题请在 Issues 里写明复现步骤。</span></div>
    </div>
    <div class="tiny" style="margin-top:8px">诊断信息只包含本机统计，不含简历正文、岗位内容与 API Key。</div>
  </div>`;
}
function acctGuestHTML(st){
  return `<div class="acct-wrap">
    <section class="acct-hero">
      <h3>${icon("user",16)} 本机账号</h3>
      <p class="acct-intro">把数据绑到一个邮箱或手机号上：换人用这台设备时能分开，打开时先确认是谁。</p>
      ${acctFactsHTML()}
      <button type="button" class="btn line sm" id="acct-read">先看安全与隐私说明</button>
    </section>
    <section class="panel-lg acct-card">
      <div class="acct-tabs" role="tablist" aria-label="登录或注册">
        <button type="button" class="acct-tab on" data-mode="login" role="tab" aria-selected="true">登录</button>
        <button type="button" class="acct-tab" data-mode="reg" role="tab" aria-selected="false">注册</button>
      </div>
      <p class="acct-lead" id="acct-lead">欢迎回来，用注册时的邮箱或手机号登录</p>
      <div class="field"><label>账号类型</label>
        <div class="seg" id="acct-type">
          <div class="opt on" data-type="email">邮箱</div>
          <div class="opt" data-type="phone">手机号</div>
        </div>
      </div>
      <div class="field"><label for="acct-id">邮箱</label>
        <input id="acct-id" inputmode="email" autocomplete="username" placeholder="you@example.com" aria-label="邮箱或手机号"/></div>
      <div class="field"><label for="acct-pw">密码</label>
        <input id="acct-pw" type="password" autocomplete="current-password" placeholder="至少 8 位" aria-label="密码"/></div>
      <div class="field" id="acct-pw2-wrap" style="display:none"><label for="acct-pw2">确认密码</label>
        <input id="acct-pw2" type="password" autocomplete="new-password" aria-label="确认密码"/></div>
      <div class="acct-row">
        <label class="acct-check"><input type="checkbox" id="acct-remember" checked/> 记住登录状态</label>
        <button type="button" class="acct-link" id="acct-forgot">忘记密码？</button>
      </div>
      <label class="acct-agree"><input type="checkbox" id="acct-agree"/>
        我已阅读并同意
        <button type="button" class="acct-link" id="acct-terms">《本机账号说明》</button>与
        <button type="button" class="acct-link" id="acct-priv">《隐私说明》</button>
        <span class="acct-req" aria-hidden="true">*</span></label>
      <button type="button" class="btn acct-submit" id="acct-submit">登录</button>
      <div class="acct-foot" id="acct-foot">还没有账号？<button type="button" class="acct-link" id="acct-switch">立即注册</button></div>
      <div class="acct-note" id="acct-note">${st.list.length?`这台设备已注册 ${st.list.length} 个本机账号，登录后可切换档案。`:"注册只需要邮箱或手机号 + 一个不少于 8 位的密码，不发验证码、不填身份证。"}</div>
    </section>
  </div>`;
}
function acctSignedHTML(cur){
  const p = profiles().find(x=>x.id===cur.profileId);
  const st = accountStore();
  return `<div class="acct-wrap">
    <section class="panel-lg acct-signed">
      <div class="acct-avatar" aria-hidden="true">${esc(String(cur.account||"启").slice(0,1).toUpperCase())}</div>
      <div style="min-width:0">
        <div class="acct-mail">${esc(accountMask(cur))}</div>
        <div class="tiny">${esc(acctTypeLabel(cur))}账号 · 创建于 ${esc(String(cur.createdAt||"").slice(0,10))}${cur.lastLoginAt?` · 上次登录 ${esc(String(cur.lastLoginAt).replace("T"," ").slice(5,16))}`:""}</div>
      </div>
      <div class="acct-bind">绑定档案：<b>${esc(p?p.name:"未绑定")}</b>${p&&p.id===activePid()?' <span class="badge ok">当前</span>':""}</div>
      <div class="acct-acts">
        <button type="button" class="btn line sm" id="acct-chpw">修改密码</button>
        <button type="button" class="btn line sm" id="acct-lock">退出登录</button>
        <button type="button" class="btn ghost sm" id="acct-del">删除账号</button>
      </div>
      <div class="acct-note">退出登录后会回到登录页，可输入密码或用「游客继续」打开；档案数据不会被删除。想换人用这台设备，建议在设置里新建一个档案后注册新账号。</div>
      <div class="tiny" style="margin-top:8px">已注册 ${st.list.length} 个账号${st.list.length>1?`：${st.list.map(a=>esc(accountMask(a))).join("、")}`:""}。</div>
    </section>
    <section class="acct-hero acct-hero-sm">
      <h3>${icon("check",16)} 这个账号做了什么</h3>
      ${acctFactsHTML()}
      <button type="button" class="btn line sm" id="acct-read">再看一遍安全与隐私说明</button>
    </section>
  </div>`;
}
function renderAccount(){
  const cur = accountCurrent();
  $("#screen").innerHTML = headHTML("账号与安全","本机账号：邮箱或手机号 + 密码，用来区分档案、换人时挡一下",
      `<span class="badge ${cur?"ok":""}">${cur?"已登录":"未登录"}</span>`)
    + (cur ? acctSignedHTML(cur) : acctGuestHTML(accountStore()))
    + acctFeedbackHTML();
  wireAccount();
}

/* ---------- 交互 ---------- */
function wireAccount(){
  const diag = $("#acct-diag");
  if(diag) diag.onclick = ()=>copyText(acctDiagnostics());
  const read = $("#acct-read");
  if(read) read.onclick = ()=>showAuthConsent(true);
  const cur = accountCurrent();
  if(cur){
    const chpw = $("#acct-chpw"); if(chpw) chpw.onclick = acctChangePw;
    const lock = $("#acct-lock"); if(lock) lock.onclick = acctLogout;
    const del = $("#acct-del"); if(del) del.onclick = acctDelete;
    return;
  }
  let mode = "login", type = "email";
  const elId = $("#acct-id"), elPw = $("#acct-pw"), elPw2 = $("#acct-pw2");
  const lead = $("#acct-lead"), submit = $("#acct-submit"), foot = $("#acct-foot"), note = $("#acct-note");
  const typeLabel = ()=> type==="phone" ? "手机号" : "邮箱";
  const syncUi = ()=>{
    document.querySelectorAll("#acct-type .opt").forEach(o=>o.classList.toggle("on", o.dataset.type===type));
    document.querySelectorAll(".acct-tab").forEach(b=>{
      const on = b.dataset.mode===mode;
      b.classList.toggle("on", on); b.setAttribute("aria-selected", on?"true":"false");
    });
    const l = elId.previousElementSibling;
    if(l) l.textContent = typeLabel();
    elId.placeholder = type==="phone" ? "13800000000" : "you@example.com";
    elId.setAttribute("inputmode", type==="phone"?"tel":"email");
    elPw.setAttribute("autocomplete", mode==="reg"?"new-password":"current-password");
    const w = $("#acct-pw2-wrap"); if(w) w.style.display = mode==="reg" ? "" : "none";
    lead.textContent = mode==="reg" ? "注册后，这台设备上的数据会归到这个账号下" : "欢迎回来，用注册时的邮箱或手机号登录";
    submit.textContent = mode==="reg" ? "注册并登录" : "登录";
    foot.innerHTML = mode==="reg"
      ? `已经有账号？<button type="button" class="acct-link" id="acct-switch">去登录</button>`
      : `还没有账号？<button type="button" class="acct-link" id="acct-switch">立即注册</button>`;
    const sw = $("#acct-switch");
    if(sw) sw.onclick = ()=>{ mode = mode==="reg" ? "login" : "reg"; syncUi(); };
    if(note && mode==="reg") note.textContent = "不需要验证码：这是本机账号，不会给你发短信；密码不少于 8 位。";
  };
  document.querySelectorAll(".acct-tab").forEach(b=>b.onclick=()=>{ mode=b.dataset.mode; syncUi(); });
  document.querySelectorAll("#acct-type .opt").forEach(o=>o.onclick=()=>{ type=o.dataset.type; syncUi(); });
  const forgot = $("#acct-forgot");
  if(forgot) forgot.onclick = acctForgot;
  const terms = $("#acct-terms");
  if(terms) terms.onclick = showAcctTerms;
  const priv = $("#acct-priv");
  if(priv) priv.onclick = ()=>showAuthConsent(true);
  syncUi();
  submit.onclick = async ()=>{
    const v = elId.value.trim();
    const pw = elPw.value;
    if(!acctValid(type, v)){ toast(type==="phone"?"手机号格式不对（11 位，1 开头）":"邮箱格式不对"); elId.focus(); return; }
    if(pw.length < 8){ toast("密码至少 8 位"); elPw.focus(); return; }
    const agree = $("#acct-agree");
    if(!agree || !agree.checked){ toast("先勾选同意《本机账号说明》与《隐私说明》"); return; }
    const st = accountStore();
    const remember = $("#acct-remember") ? $("#acct-remember").checked : true;
    /* 第一次在这台设备上登录/注册：先过一遍安全与隐私说明，再继续 */
    if(!st.consentAt){ showAuthConsent(false, ()=>submit.click()); return; }
    const exists = st.list.find(a=>a.type===type && a.account===v);
    if(mode==="login"){
      if(!exists){ toast("这台设备上没有这个账号，先点「注册」"); return; }
      submit.disabled = true; submit.textContent = "校验中…";
      try{
        const h = await acctDerive(pw, exists.salt, exists.iter);
        if(h !== exists.hash){ toast("密码不对"); submit.disabled=false; syncUi(); elPw.select(); return; }
        st.current = remember ? exists.id : null;
        st.keep = remember;
        exists.lastLoginAt = nowISO();
        accountSave(st);
        sessionStorage.setItem(ACCOUNT_GUEST_FLAG, "0");
        sessionStorage.setItem("qc-session", "1");
        setActivePid(exists.profileId || activePid());
        location.reload();
      }catch(e){
        submit.disabled=false; syncUi();
        toast("本机加密不可用：" + e.message);
      }
      return;
    }
    /* 注册 */
    if(exists){ toast("这个账号已经注册过，直接登录即可"); return; }
    if(elPw2 && elPw2.value !== pw){ toast("两次输入的密码不一致"); elPw2.focus(); return; }
    submit.disabled = true; submit.textContent = "创建中…";
    try{
      const salt = b64enc(crypto.getRandomValues(new Uint8Array(16)));
      const hash = await acctDerive(pw, salt, ACCOUNT_ITER);
      /* 第一个账号沿用当前档案，避免已有的岗位/简历凭空消失；之后再注册各建一份 */
      let pid = activePid(), pname = activeProfile().name;
      if(st.list.length){
        pid = acctNewProfileId();
        pname = accountMask({ type, account:v });
        const list = profiles(); list.push({ id:pid, name:pname }); saveProfiles(list);
      }
      const acc = { id:uid("acc"), type, account:v, salt, iter:ACCOUNT_ITER, hash,
        profileId:pid, profileName:pname, createdAt:nowISO(), lastLoginAt:nowISO() };
      st.list.push(acc);
      st.current = remember ? acc.id : null;
      st.keep = remember;
      st.consentAt = st.consentAt || nowISO();
      if(!accountSave(st)){ submit.disabled=false; syncUi(); return; }
      sessionStorage.setItem("qc-session", "1");
      setActivePid(pid);
      location.reload();
    }catch(e){
      submit.disabled=false; syncUi();
      toast("注册失败：" + (e.message||e));
    }
  };
}

/* ---------- 登录前：安全与隐私说明 ---------- */
function showAuthConsent(force, next){
  const st = accountStore();
  const ov = openModal(`<h3>登录前的安全与隐私说明</h3>
    <div class="sub">看完再决定用哪种方式继续；这些说明和代码行为一致，不写做不到的承诺</div>
    <div class="priv-list">
      <div class="priv-row"><b>1 数据存在哪</b><span>岗位、简历、知识库卡片、面试记录都写在你这台设备的浏览器里（localStorage）。没有账号服务器，也没有云端副本。</span></div>
      <div class="priv-row"><b>2 什么时候联网</b><span>只有三件事会联网：抓公开校招岗位、打开职位 / 公司官网链接、你主动配了 API Key 后调用模型接口。其余都在本机完成。</span></div>
      <div class="priv-row"><b>3 账号和密码怎么处理</b><span>密码用 PBKDF2-SHA256（15 万次）派生校验值，只存校验值；密码本身不落盘、不上传。忘记密码无法找回，只能删掉账号重新绑定。</span></div>
      <div class="priv-row"><b>4 怎么彻底删除</b><span>「设置 → 本机数据 → 清空本机数据」，或删除浏览器的站点数据。删除后不可恢复，重要内容先导出备份。</span></div>
    </div>
    <div class="modal-actions"><div class="spacer"></div>
      <button class="btn ghost" id="ac-close">先不用</button>
      <button class="btn" id="ac-ok">我已了解，继续</button></div>`);
  ov.querySelector("#ac-close").onclick = ()=>ov.remove();
  ov.querySelector("#ac-ok").onclick = ()=>{
    if(!st.consentAt){ st.consentAt = nowISO(); accountSave(st); }
    ov.remove();
    if(next) next();
  };
  if(force) ov.querySelector("#ac-close").textContent = "关闭";
}
function showAcctTerms(){
  const ov = openModal(`<h3>本机账号说明</h3>
    <div class="sub">这不是云端账号，请按「本机口令」理解它</div>
    <div class="priv-list">
      <div class="priv-row"><b>能做什么</b><span>把当前档案绑定到一个邮箱 / 手机号；同一台设备上区分多个人的档案；打开时先要求输入密码。</span></div>
      <div class="priv-row"><b>不能做什么</b><span>不能跨设备同步，不能找回密码，不能防止能操作这台设备的人读取浏览器存储；不提供任何在线服务。</span></div>
      <div class="priv-row"><b>我们会存什么</b><span>账号（邮箱/手机号）、密码的校验值、创建与最近登录时间、绑定哪个档案。仅有这些，没有验证码、没有实名信息。</span></div>
      <div class="priv-row"><b>你可以随时</b><span>在「账号与安全」修改密码、退出登录、删除账号；删除账号不会删除档案数据。</span></div>
    </div>
    <div class="modal-actions"><div class="spacer"></div><button class="btn" id="at-ok">知道了</button></div>`);
  ov.querySelector("#at-ok").onclick = ()=>ov.remove();
}

/* ---------- 忘记密码 / 改密码 / 退出 / 删除 ---------- */
function acctForgot(){
  const st = accountStore();
  const has = st.list.length>0;
  const ov = openModal(`<h3>忘记密码</h3>
    <div class="sub">本机账号没有服务器，所以没有「发送重置邮件」这条路</div>
    <div class="note-line">能做的只有两件事：<br>
      1）删掉这个账号后重新注册，档案里的岗位 / 简历 / 知识库都还在；<br>
      2）如果你只是想继续用，点「游客继续」打开当前档案，数据一样在。</div>
    ${has?`<div class="field mt12"><label>要删除的账号</label><select id="af-acc">
      ${st.list.map(a=>`<option value="${attr(a.id)}">${esc(accountMask(a))}（绑定 ${esc(a.profileName||"档案")}）</option>`).join("")}
    </select></div>`:""}
    <div class="modal-actions"><div class="spacer"></div>
      <button class="btn ghost" id="af-cancel">取消</button>
      ${has?`<button class="btn line" id="af-guest">游客继续</button>
      <button class="btn" id="af-del">删除账号并重新注册</button>`:""}
    </div>`);
  ov.querySelector("#af-cancel").onclick = ()=>ov.remove();
  const g = ov.querySelector("#af-guest");
  if(g) g.onclick = ()=>{ sessionStorage.setItem(ACCOUNT_GUEST_FLAG,"1"); ov.remove(); if(!location.hash.startsWith("#/account")) go("account"); else renderAccount(); };
  const d = ov.querySelector("#af-del");
  if(d) d.onclick = ()=>{
    const sel = ov.querySelector("#af-acc");
    const id = sel ? sel.value : "";
    if(!confirm("删除这个账号记录？档案数据不会删除，之后可以用同一邮箱/手机号重新注册。")) return;
    const s2 = accountStore();
    s2.list = s2.list.filter(a=>a.id!==id);
    if(s2.current===id) s2.current = null;
    accountSave(s2); ov.remove();
    toast("账号已删除，档案数据保留");
    if(view==="account") renderAccount(); else render();
  };
}
function acctChangePw(){
  const cur = accountCurrent(); if(!cur) return;
  const ov = openModal(`<h3>修改密码</h3><div class="sub">${esc(accountMask(cur))} · 至少 8 位</div>
    <div class="field"><label for="cp-old">当前密码</label><input id="cp-old" type="password" autocomplete="current-password"/></div>
    <div class="field-row">
      <div class="field"><label for="cp-new">新密码</label><input id="cp-new" type="password" autocomplete="new-password"/></div>
      <div class="field"><label for="cp-new2">确认新密码</label><input id="cp-new2" type="password" autocomplete="new-password"/></div>
    </div>
    <div class="modal-actions"><div class="spacer"></div><button class="btn ghost" id="cp-cancel">取消</button>
      <button class="btn" id="cp-save">保存</button></div>`);
  ov.querySelector("#cp-cancel").onclick = ()=>ov.remove();
  ov.querySelector("#cp-save").onclick = async ()=>{
    const oldPw = ov.querySelector("#cp-old").value;
    const a = ov.querySelector("#cp-new").value, b = ov.querySelector("#cp-new2").value;
    if(a.length<8){ toast("新密码至少 8 位"); return; }
    if(a!==b){ toast("两次输入的新密码不一致"); return; }
    try{
      const h = await acctDerive(oldPw, cur.salt, cur.iter);
      if(h!==cur.hash){ toast("当前密码不对"); return; }
      const salt = b64enc(crypto.getRandomValues(new Uint8Array(16)));
      cur.salt = salt; cur.hash = await acctDerive(a, salt, ACCOUNT_ITER); cur.iter = ACCOUNT_ITER;
      const st = accountStore(); const i = st.list.findIndex(x=>x.id===cur.id);
      if(i>=0) st.list[i] = cur;
      accountSave(st); ov.remove(); toast("密码已更新"); renderAccount();
    }catch(e){ toast("本机加密不可用：" + e.message); }
  };
}
function acctLogout(){
  const st = accountStore();
  if(!confirm("退出登录？下次打开需要输入密码，或用「游客继续」。档案数据不会被删除。")) return;
  st.current = null;
  accountSave(st);
  sessionStorage.removeItem("qc-session");
  sessionStorage.removeItem(ACCOUNT_GUEST_FLAG);
  location.reload();
}
function acctDelete(){
  const cur = accountCurrent(); if(!cur) return;
  if(!confirm(`删除账号「${accountMask(cur)}」？\n档案「${cur.profileName||"当前档案"}」里的数据会保留，之后可以用同一邮箱/手机号重新注册。`)) return;
  const st = accountStore();
  st.list = st.list.filter(a=>a.id!==cur.id);
  st.current = null;
  accountSave(st);
  toast("账号已删除，数据仍在「" + (cur.profileName||"当前档案") + "」里");
  location.reload();
}

/* ---------- 诊断信息（反馈用） ---------- */
function acctDiagnostics(){
  const cur = accountCurrent();
  const bytes = new Blob([JSON.stringify(data)]).size;
  const pwa = pwaState();
  const kb = (data.kb && data.kb.items || []).length;
  return [
    `启程 · 反馈诊断信息（build ${QC_BUILD}）`,
    `页面：${location.origin}${location.pathname}`,
    `路由：${location.hash || "#/home"}`,
    `浏览器：${navigator.userAgent}`,
    `语言 / 视口：${navigator.language} / ${innerWidth}×${innerHeight} / dpr ${Math.round((window.devicePixelRatio||1)*100)/100}`,
    `账号：${cur ? acctTypeLabel(cur)+" "+accountMask(cur) : "未登录（游客）"}`,
    `本机档案：${activeProfile().name}（${activePid()}）`,
    `数据占用：${fmtSize(bytes)} · 持久化：${storageState.persisted===true?"已申请":"未知"}`,
    `PWA：${pwa.installed?"已安装":"浏览器"} / SW ${pwa.sw?"已接管":"未接管"}`,
    `内容：岗位 ${data.jobs.length} · 简历 ${data.resumes.length} · 知识卡 ${kb} · 面试 ${data.sessions.length} · 待办 ${data.todo.length}`,
    "（以上不含简历正文、岗位内容与 API Key）",
  ].join("\n");
}

/* ---------- 打开时的解锁层 ----------
   只有「注册过账号且已退出」才出现；游客模式不拦。
   返回 true 表示已显示解锁层（boot 里据此跳过隐私引导，避免两个弹层叠在一起）。 */
function authGate(){
  const st = accountStore();
  if(!st.list.length || st.current) return false;
  if(sessionStorage.getItem("qc-session")==="1") return false;
  if(sessionStorage.getItem(ACCOUNT_GUEST_FLAG)==="1") return false;
  const acc = st.list[st.list.length-1];
  const ov = document.createElement("div");
  ov.className = "overlay auth-gate";
  ov.innerHTML = `<div class="auth-gate-card" role="dialog" aria-modal="true" aria-label="解锁本机账号">
    <div class="ag-logo" aria-hidden="true">启</div>
    <h3>${esc(accountMask(acc))}</h3>
    <p class="tiny">这台设备上有本机账号，输入密码继续；也可以用游客身份打开，数据同样在本机。</p>
    <div class="field"><label for="ag-pw">密码</label>
      <input id="ag-pw" type="password" autocomplete="current-password" placeholder="输入密码"/></div>
    <div class="ag-err tiny" id="ag-err" role="status" aria-live="polite"></div>
    <button type="button" class="btn ag-btn" id="ag-ok">解锁</button>
    <div class="ag-alt">
      <button type="button" class="acct-link" id="ag-guest">游客继续</button>
      <span aria-hidden="true">·</span>
      <button type="button" class="acct-link" id="ag-more">忘记密码</button>
    </div>
  </div>`;
  document.body.appendChild(ov);
  const err = ov.querySelector("#ag-err");
  const pw = ov.querySelector("#ag-pw");
  setTimeout(()=>{ try{ pw.focus(); }catch(e){} }, 60);
  const unlock = async ()=>{
    const v = pw.value;
    if(!v){ err.textContent = "先输入密码"; return; }
    err.textContent = "校验中…";
    try{
      const h = await acctDerive(v, acc.salt, acc.iter);
      if(h !== acc.hash){ err.textContent = "密码不对"; pw.select(); return; }
      st.current = acc.id; acc.lastLoginAt = nowISO(); accountSave(st);
      setActivePid(acc.profileId || activePid());
      location.reload();
    }catch(e){ err.textContent = "本机加密不可用：" + e.message; }
  };
  ov.querySelector("#ag-ok").onclick = unlock;
  pw.addEventListener("keydown", e=>{ if(e.key==="Enter") unlock(); });
  ov.querySelector("#ag-guest").onclick = ()=>{
    sessionStorage.setItem(ACCOUNT_GUEST_FLAG,"1");
    ov.remove();
    maybePrivacyIntro();
  };
  ov.querySelector("#ag-more").onclick = ()=>{ ov.remove(); acctForgot(); };
  return true;
}
