"use strict";

/* ================= ARKUSZE ================= */
function sheet(html){closeSheet();const bg=document.createElement("div");bg.className="sheetBg";bg.innerHTML=`<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  const mark=e=>{if(e.target.closest("form"))bg.dataset.dirty="1";};bg.addEventListener("input",mark);bg.addEventListener("change",mark);
  bg.addEventListener("click",e=>{if(e.target===bg)askCloseSheet();});document.body.append(bg);syncHist();const h=bg.querySelector(".sheet");h.tabIndex=-1;h.focus({preventScroll:true});return bg;}
// Zamknięcie przypadkowe (tło, Escape, „Wstecz”): przy wpisanych danych najpierw pytamy.
function askCloseSheet(){if(document.querySelector('.sheetBg[data-dirty="1"]')&&!confirm("Zamknąć bez zapisywania? Wpisane dane przepadną."))return false;closeSheet();return true;}
function closeSheet(){document.querySelectorAll(".sheetBg").forEach(x=>x.remove());syncHist();}
// Po wczytaniu danych z serwera: zamknij tylko arkusze, których rekordu już nie ma (wpisane dane w pozostałych zostają).
function closeStaleSheets(){
  const ff=document.querySelector('form[data-form="family"]');
  const gone=(editing&&document.querySelector('form[data-form="sim"]')&&editing._existed&&!sim(editing.id))
    ||(ff&&ff.dataset.id&&!fam(ff.dataset.id))
    ||(document.querySelector('form[data-form="fe"]')&&!sim(treeSel))
    ||(document.querySelector("#pickQ")&&!fam(curFam));
  if(gone){closeSheet();toast("Edytowany rekord usunięto na innym urządzeniu.");}
  const rs=document.getElementById("roundSheet");if(rs)rs.remove();}

function familySheet(f){
  sheet(`<h2>${f?"Edytuj rodzinę":"Nowa rodzina"}</h2>
  <form data-form="family" data-id="${f?f.id:""}" style="display:flex;flex-direction:column;gap:12px">
  <label class="f">Nazwisko rodziny<input type="text" id="fName" required value="${esc(f?f.name:"")}" placeholder="np. Kowalscy"></label>
  <div class="f">Kolor<div class="row">${COLORS.map((c,i)=>`<label style="cursor:pointer"><input type="radio" name="fColor" value="${c}" ${(f?f.color:COLORS[S.families.length%COLORS.length])===c?"checked":""} style="position:absolute;opacity:0"><span class="av" style="--c:${c};width:36px;height:36px"></span></label>`).join("")}</div></div>
  <div class="row between"><button type="button" class="btn" data-act="closeSheet">Anuluj</button><button class="btn primary">Zapisz</button></div>
  ${f?`<button type="button" class="btn danger" data-act="delFamily" data-confirm="0">Usuń rodzinę</button>`:""}
  </form>`);
  document.querySelectorAll('input[name=fColor]').forEach(r=>{const mark=()=>document.querySelectorAll('input[name=fColor]').forEach(x=>x.nextElementSibling.style.outline=x.checked?"3px solid #16244a":"none");r.addEventListener("change",mark);mark();});
}

let editing=null,photoJob=null; // photoJob: zdjęcie w trakcie wczytywania ({ed: którego formularza dotyczy, p: obietnica})
const SIM_FORM_FIELDS=["first","last","fam","age","asp","gender","parents","dead","cause","grave","diedRound","photo"];
function simSheet(s){
  photoJob=null;
  editing=JSON.parse(JSON.stringify(s));
  Object.defineProperty(editing,"_existed",{value:!!sim(s.id),enumerable:false});
  const others=S.sims.filter(o=>o.id!==s.id);
  // Rodzicem nie może być potomek (ani dziecko, któremu właśnie dodajemy rodzica); już zapisana wartość zostaje widoczna.
  const no=noParents(s),pOpts=v=>opts(v,o=>!no.has(o.id)||o.id===v);
  const opts=(v,ok)=>`<option value="">— brak —</option>`+others.filter(o=>(!isDeadSim(o)||o.id===v)&&(!ok||ok(o))).map(o=>`<option value="${o.id}" ${v===o.id?"selected":""}>${esc(full(o))}</option>`).join("");
  const isNew=!sim(s.id);
  sheet(`<form data-form="sim" novalidate style="display:flex;flex-direction:column;gap:12px">
  <div class="row"><label class="photo" for="simPhoto" id="photoBtn" style="${avStyle(s.photo,simColor(s))}" aria-label="Zmień zdjęcie">${s.photo?"":esc(ini(s.first+" "+s.last))}</label>
  <input type="file" id="simPhoto" accept="image/*" hidden>
  <div style="min-width:0;flex:1"><h2>${isNew?"Nowy Sim":esc(full(s))}</h2><span class="muted small">Dotknij koła, by dodać zdjęcie</span>${s.photo?`<br><button type="button" class="btn ghost" data-act="rmPhoto" style="min-height:36px;margin-top:6px">Usuń zdjęcie</button>`:""}</div></div>
  <div class="row"><label class="f">Imię<input type="text" id="sFirst" required value="${esc(s.first)}"></label><label class="f">Nazwisko<input type="text" id="sLast" value="${esc(s.last)}"></label></div>
  <div class="row"><label class="f">Rodzina<select id="sFam"><option value="">— bez rodziny —</option>${S.families.map(f=>`<option value="${f.id}" ${s.fam===f.id?"selected":""}>${esc(f.name)}</option>`).join("")}</select></label>
  <label class="f">Wiek<select id="sAge">${AGES.map(a=>`<option ${s.age===a?"selected":""}>${a}</option>`).join("")}</select></label></div>
  <div class="row"><label class="f">Płeć<select id="sGender"><option value="">—</option><option value="K" ${s.gender==="K"?"selected":""}>Kobieta</option><option value="M" ${s.gender==="M"?"selected":""}>Mężczyzna</option></select></label>
  <label class="f">Aspiracja<select id="sAsp">${(ASP.includes(s.asp)?ASP:[s.asp,...ASP]).map(a=>`<option value="${esc(a)}" ${s.asp===a?"selected":""}>${esc(a)||"—"}</option>`).join("")}</select></label></div>
  <h2 style="margin-top:4px">Relacje</h2>
  <div class="row"><label class="f">Matka / rodzic 1<select id="sP1">${pOpts(s.parents[0])}</select></label><label class="f">Ojciec / rodzic 2<select id="sP2">${pOpts(s.parents[1])}</select></label></div>
  <label class="f">Małżonek<select id="sSpouse">${opts(s.spouse)}</select></label>
  <label class="check" style="flex:none"><input type="checkbox" id="sDead" ${isDeadSim(s)?"checked":""}><span>Sim nie żyje</span></label>
  <div id="deadBox" class="row" ${isDeadSim(s)?"":"hidden"}><label class="f">Przyczyna<input type="text" id="sCause" value="${esc(s.cause)}" placeholder="np. starość, pożar"></label>
  <label class="f" style="flex:0 1 110px">W rundzie<input type="number" id="sRound" min="1" max="${S.round}" step="1" inputmode="numeric" value="${esc(s.diedRound||(isDeadSim(s)?S.round:""))}"></label>
  <label class="f" style="flex-basis:100%">Grób / urna<input type="text" id="sGrave" value="${esc(s.grave)}" placeholder="np. grób na parceli Park"></label></div>
  <div class="row between"><button type="button" class="btn" data-act="closeSheet">Anuluj</button><button class="btn primary">Zapisz</button></div>
  ${isNew?"":`<button type="button" class="btn danger" data-act="delSim" data-confirm="0">Usuń Sima</button>`}
  </form>`);
  $("#sDead").addEventListener("change",e=>{const on=e.target.checked;$("#deadBox").hidden=!on;if(on&&!$("#sRound").value)$("#sRound").value=S.round;});
  $("#simPhoto").addEventListener("change",e=>{const file=e.target.files[0];if(!file)return;
    // Wynik trafia tylko do formularza, w którym wybrano zdjęcie, i tylko dla ostatnio wybranego pliku.
    const job={ed:editing};photoJob=job;job.p=resizePhoto(file).then(d=>{if(photoJob!==job||editing!==job.ed)return;job.ed.photo=d;const b=$("#photoBtn");if(b){b.style.setProperty("--c",`url('${d}')`);b.textContent="";}})
      .catch(()=>{if(photoJob===job)toast("Nie udało się wczytać zdjęcia. Spróbuj pliku JPG lub PNG.");}).finally(()=>{if(photoJob===job)photoJob=null;});
    e.target.value="";});
}
function resizePhoto(file){return new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>{const img=new Image();img.onload=()=>{const c=document.createElement("canvas"),z=256;c.width=c.height=z;const m=Math.min(img.width,img.height);c.getContext("2d").drawImage(img,(img.width-m)/2,(img.height-m)/2,m,m,0,0,z,z);res(c.toDataURL("image/jpeg",.82));};img.onerror=rej;img.src=r.result;};r.onerror=rej;r.readAsDataURL(file);});}

// Kto nie może być rodzicem Sima s: jego potomkowie, a dla nowego rodzica — jego przyszłe dziecko i potomkowie tego dziecka.
function noParents(s){const r=desSet(s.id),of=s._rel&&(s._rel.type==="mother"||s._rel.type==="father")&&s._rel.of;if(of){r.add(of);desSet(of).forEach(x=>r.add(x));}return r;}
function saveSim(){
  const e=editing;
  // Zdjęcie jeszcze się wczytuje — zapis poczeka na nie.
  if(photoJob&&photoJob.ed===e){const b=document.querySelector('form[data-form="sim"] .btn.primary');if(b){b.disabled=true;b.textContent="Wczytuję zdjęcie…";}
    photoJob.p.then(()=>{if(b&&b.isConnected&&editing===e){b.disabled=false;b.textContent="Zapisz";saveSim();}});return;}
  const p1=$("#sP1").value,p2=$("#sP2").value;
  if(p1&&p1===p2)return toast("Matka i ojciec to ta sama osoba — wybierz dwie różne.");
  const dr=$("#sRound").value;
  if($("#sDead").checked&&dr!==""&&!(Number.isInteger(+dr)&&+dr>=1&&+dr<=S.round))return toast(S.round>1?"Runda śmierci musi być od 1 do "+S.round+".":"Runda śmierci: trwa dopiero runda 1.");
  const no=noParents(e);if(no.has(p1)||no.has(p2))return toast("Potomek nie może być rodzicem: "+full(sim(no.has(p1)?p1:p2)));
  // Nielogiczne relacje (bliscy krewni, zbyt młody wiek): pytamy tylko o to, co się zmienia.
  const cur=sim(e.id),sp=$("#sSpouse").value,W=[],me={id:e.id,name:($("#sFirst").value.trim()+" "+$("#sLast").value.trim()).trim()||"Nowy Sim",age:$("#sAge").value,dead:$("#sDead").checked,parents:[p1,p2]};
  const chg=!cur||cur.age!==me.age,of=e._rel&&sim(e._rel.of);
  [p1,p2].forEach(p=>{if(p&&(chg||!cur.parents.includes(p)))W.push(warnParent(kinP(sim(p)),me));});
  if(sp&&(chg||cur.spouse!==sp)){W.push(warnSpouse(me,kinP(sim(sp))));if(of&&no.has(sp))W.push(`${me.name} i ${full(sim(sp))} to bliscy krewni.`);}
  if(of&&(e._rel.type==="mother"||e._rel.type==="father"))W.push(warnParent(me,kinP(of)));
  if(of&&e._rel.type==="s"&&sp!==of.id)W.push(warnSpouse(me,kinP(of)));
  if(!okWarn(W))return;
  e.first=$("#sFirst").value.trim();e.last=$("#sLast").value.trim();e.fam=$("#sFam").value;e.age=$("#sAge").value;e.asp=$("#sAsp").value;e.gender=$("#sGender").value;const rel=e._rel;delete e._rel;
  e.parents=[$("#sP1").value,$("#sP2").value];const isDead=$("#sDead").checked;e.dead=isDead;e.cause=isDead?$("#sCause").value.trim():"";e.grave=isDead?$("#sGrave").value.trim():"";e.diedRound=isDead?$("#sRound").value:"";
  const newSpouse=$("#sSpouse").value;
  const old=sim(e.id),oldSpouse=old?old.spouse:"";
  e.spouse=oldSpouse;
  // Istniejący Sim: zapisujemy tylko pola z formularza — reszta (bio, byli partnerzy, adopcja) mogła się zmienić w tle (synchronizacja).
  if(old)SIM_FORM_FIELDS.forEach(k=>{old[k]=e[k];});else S.sims.push(e);
  // Małżonek — tak samo jak w drzewie (setRel): zmiana na inną osobę przenosi dotychczasowych małżonków obu stron do „byłych”;
  // wyczyszczenie pola tylko zrywa powiązanie (np. poprawka pomyłki), bez dopisywania do byłych.
  if(newSpouse&&sim(newSpouse)){if(newSpouse!==oldSpouse||sim(newSpouse).spouse!==e.id)setRel(e.id,newSpouse,"s");}
  else{S.sims.forEach(o=>{if(o.spouse===e.id)o.spouse="";});sim(e.id).spouse="";} // zawsze czyści też jednostronne powiązania
  if(rel)applyRel(e,rel);
  if(view==="tree"&&!old){if(!treeSel)treeSel=e.id;centerNext=true;}
  save();closeSheet();render();toast("Zapisano: "+full(e));
}

/* Dodawanie istniejącego Sima do rodziny */
function pickSimSheet(){const f=fam(curFam);if(!f)return;
  sheet(`<h2>Dodaj do: ${esc(f.name)}</h2><input type="search" id="pickQ" placeholder="Szukaj Sima…" autocomplete="off"><div class="row" id="pickL">${pickList("")}</div>
  <button type="button" class="btn" data-act="closeSheet">Zamknij</button>`);
  $("#pickQ").addEventListener("input",e=>{$("#pickL").innerHTML=pickList(e.target.value);});}
function pickList(q){const n=norm(q).trim(),l=S.sims.filter(s=>s.fam!==curFam&&!isDeadSim(s)&&(!n||norm(full(s)).includes(n)));
  return l.length?l.map(s=>{const o=fam(s.fam);return `<button class="chip" data-act="pickSimDo" data-id="${s.id}">${avatar(s)}${esc(full(s))}${o?` <span class="muted small">(${esc(o.name)})</span>`:""}</button>`;}).join(""):`<span class="muted small">Brak Simów do dodania.</span>`;}
