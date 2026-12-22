"use strict";

/* ================= EKRAN: CMENTARZ ================= */
function renderCemetery(){
  const dead=S.sims.filter(isDeadSim).sort((a,b)=>(+b.diedRound||0)-(+a.diedRound||0));
  app.innerHTML=`<div class="wrap"><div class="panel">
  <div class="row between"><div><h1>Cmentarz</h1><span class="muted small">${dead.length} ${dead.length===1?"zmarły Sim":"zmarłych Simów"}</span></div><button class="btn blue" data-act="newDead">+ Dodaj zmarłego</button></div>
  <div class="list">${dead.length?dead.map(s=>`<button class="item" data-act="openSim" data-id="${s.id}" style="border:0;text-align:left;cursor:pointer;width:100%">
    <span style="filter:grayscale(1)">${avatar(s)}</span><span class="grow"><b>${esc(full(s))} †</b><br><span class="muted small">${esc(s.cause||"Przyczyna nieznana")}${fam(s.fam)?" · "+esc(fam(s.fam).name):""}</span><br><span class="small">${esc(s.grave||"Brak informacji o grobie")}</span></span>
    <span class="muted small" style="white-space:nowrap">${s.diedRound?"Runda "+esc(s.diedRound):""}</span></button>`).join(""):`<p class="muted" style="margin:0">Nikt jeszcze nie zmarł. Gdy Sim umrze, zaznacz to w jego karcie albo dodaj go tutaj.</p>`}</div>
  </div></div>`;
}

/* ================= EKRAN: NOTATNIK ================= */
function renderNotes(){
  app.innerHTML=`<div class="wrap">
  <div class="panel"><h1>Notatnik</h1>
    <label class="f">Nazwa otoczenia<input type="text" id="hood" data-bind="hood" value="${esc(S.hood)}"></label>
    <label class="f">Zasady otoczenia<textarea id="rules" rows="6" data-bind="rules">${esc(S.rules)}</textarea></label>
  </div>
  <div class="panel"><h2>Kopia danych</h2>
    <p class="muted small" style="margin:0">Dane są zapisywane na serwerze (z codzienną kopią) i na tym telefonie, więc aplikacja działa też bez internetu. Plik kopii przyda się jako dodatkowe zabezpieczenie lub do przeniesienia danych.</p>
    <div class="row between"><b class="small" id="syncInfo" role="status" style="flex:1">${syncText()}</b><button class="btn blue" id="syncNow" data-act="syncNow" ${SY.dirty?"":"hidden"}>Wyślij teraz</button></div>
    <div class="row"><button class="btn" data-act="export">Pobierz kopię</button><label class="btn" for="importFile" style="cursor:pointer">Wczytaj kopię</label><input type="file" id="importFile" accept="application/json,.json" hidden></div>
    <div class="row"><button class="btn danger" data-act="clearAll" data-confirm="0">Wyczyść wszystko</button></div>
  </div>
  <div class="panel"><h2>Kopie na tym telefonie</h2>
    <p class="muted small" style="margin:0">Powstają automatycznie przed każdym nadpisaniem danych lub usunięciem danych (wczytanie z serwera, import, czyszczenie, przywrócenie, usunięcie rodziny lub Sima, koniec rundy). Trzymanych jest ${MAX_BACKUPS} ostatnich.</p>
    <div class="list" id="bkList"><span class="muted small">Wczytuję…</span></div></div>
  <div class="panel"><div class="row between"><span><b>Wersja aplikacji</b><br><span class="muted small">Kompilacja ${BUILD}</span></span>
    <button class="btn blue" data-act="update">↻ Odśwież do najnowszej</button></div></div></div>`;
  fillBackups();
}
async function fillBackups(){const l=(await idbGet("backups"))||[],el=$("#bkList");if(!el)return;
  el.innerHTML=l.length?l.map((b,i)=>`<div class="item small"><span class="grow"><b>${esc(fmtDate(b.at))}</b><br><span class="muted">${esc(b.why||"")} · runda ${esc(b.round)} · ${esc(b.n)} rodzin</span></span>
    <button class="btn ghost" data-act="exportBackup" data-i="${i}" style="min-height:36px">Pobierz</button><button class="btn" data-act="restoreBackup" data-i="${i}" data-confirm="0" style="min-height:36px">Przywróć</button></div>`).join("")
    :`<span class="muted small">Brak kopii — na razie nic nie zostało nadpisane.</span>`;}
