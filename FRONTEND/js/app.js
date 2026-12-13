/**
 * CAMADA FRONTEND — Controlador Principal da Aplicação
 * Nenhuma senha ou regra de autenticação fica neste arquivo.
 */
(function (global) {
  "use strict";

  var $ = global.UiHelpers.$;
  var toast = global.UiHelpers.toast;
  var openModal = global.UiHelpers.openModal;
  var closeModal = global.UiHelpers.closeModal;
  var askConfirm = global.UiHelpers.askConfirm;
  var Att = global.AttendanceService;
  var Sec = global.AppSecurity;

  var db = global.DbRepository.baseVazia();
  var logged = false;
  var currentAdminUser = "";

  function partById(id) {
    for (var i = 0; i < db.participantes.length; i++) if (db.participantes[i].id === id) return db.participantes[i];
    return null;
  }

  function partByCode(code) {
    var norm = Att.normalizeCode(code);
    for (var i = 0; i < db.participantes.length; i++) {
      var pc = Att.normalizeCode(db.participantes[i].codigo);
      if (pc === norm || String(db.participantes[i].codigo || "").trim().toUpperCase() === String(code || "").trim().toUpperCase()) {
        return db.participantes[i];
      }
    }
    return null;
  }

  function tribos() { return db.tribos.slice().sort(function (a, b) { return a.localeCompare(b); }); }
  function nacoes() { return db.nacoes.slice().sort(function (a, b) { return a.localeCompare(b); }); }

  function persistDb() {
    return global.DbRepository.saveAll(db).catch(function (err) {
      toast((err && err.message) || "Erro ao salvar no banco de dados.");
      return false;
    });
  }

  function refreshDbFromServer() {
    return global.DbRepository.loadAll().then(function (data) {
      db = data;
      return db;
    }).catch(function (err) {
      toast((err && err.message) || "Não foi possível carregar os dados do Supabase.");
      return db;
    });
  }

  /* STATUS DE CONEXÃO SUPABASE */
  function updateConnPill() {
    var cfg = Sec.getSupabaseConfig();
    var pill = $("homeConnPill");
    if (!pill) return;
    if (cfg.configured && global.SupabaseService.isReady()) {
      pill.className = "pill pill-ok";
      pill.textContent = "Conectado ao Supabase · GitHub Pages";
    } else {
      pill.className = "pill pill-err";
      pill.textContent = "Supabase não configurado · clique em Configurar Banco";
    }
  }

  /* NAVEGAÇÃO ENTRE TELAS */
  function hideAllViews() {
    $("homeView").hidden = true;
    $("readerView").hidden = true;
    $("loginView").hidden = true;
    $("appView").hidden = true;
    document.body.classList.remove("printing");
  }

  function showHome() {
    stopCamera();
    hideAllViews();
    $("homeView").hidden = false;
    updateConnPill();
  }

  function updateReaderNetBar() {
    var bar = $("readerNetBar");
    if (!bar) return;
    var snap = global.NetworkGeoService.getSnapshot();
    var geoTxt = snap.geoStatus === "permitido" ? "GPS: " + snap.localizacao : "GPS: " + snap.localizacao;
    bar.innerHTML =
      '<span class="pill">IP: ' + Sec.escHtml(snap.ip) + "</span>" +
      '<span class="pill">' + Sec.escHtml(snap.rede || "Rede ativa") + "</span>" +
      '<span class="pill ' + (snap.geoStatus === "permitido" ? "pill-ok" : "") + '">' + Sec.escHtml(geoTxt) + "</span>";
  }

  function showReader() {
    hideAllViews();
    $("readerView").hidden = false;
    refreshDbFromServer().then(function () {
      $("readerMeetingSub").textContent = "Reunião: " + (db.preferencias.nomeReuniao || "Reunião Geral") + " · bloqueio de 6s por código";
      fillJustificativaPartSelect();
      renderRecentConfirmations();
    });
    updateReaderNetBar();
    global.NetworkGeoService.prepareOnReaderOpen().then(updateReaderNetBar);
  }

  function showApp() {
    stopCamera();
    hideAllViews();
    $("appView").hidden = false;
    var s = Sec.getSession();
    currentAdminUser = s ? s.username : "";
    if ($("adminUserBadge")) $("adminUserBadge").textContent = currentAdminUser || "ADMINISTRADOR";
    refreshDbFromServer().then(function () {
      setTab("part");
      renderAll();
    });
  }

  function showLogin() {
    stopCamera();
    hideAllViews();
    $("loginView").hidden = false;
    updateConnPill();
  }

  $("btnGoReader").addEventListener("click", showReader);
  $("btnGoAdmin").addEventListener("click", function () {
    global.AuthService.validateSession().then(function (ok) {
      logged = ok;
      if (ok) showApp();
      else showLogin();
    });
  });
  $("btnReaderHome").addEventListener("click", showHome);
  $("btnReaderToAdmin").addEventListener("click", function () {
    stopCamera();
    global.AuthService.validateSession().then(function (ok) {
      logged = ok;
      if (ok) showApp();
      else showLogin();
    });
  });
  $("btnLoginHome").addEventListener("click", showHome);
  $("btnLoginToReader").addEventListener("click", showReader);
  $("btnAdminHome").addEventListener("click", showHome);
  $("btnAdminToReader").addEventListener("click", showReader);

  /* CONFIGURAR SUPABASE (MODAL SIMPLES) */
  function openSupabaseModal() {
    var cfg = Sec.getSupabaseConfig();
    $("cfgSupaUrl").value = cfg.url || "";
    $("cfgSupaKey").value = cfg.key || "";
    openModal("modalSupabase");
  }
  if ($("btnConfigSupabase")) $("btnConfigSupabase").addEventListener("click", openSupabaseModal);
  if ($("btnLoginConfigSupabase")) $("btnLoginConfigSupabase").addEventListener("click", openSupabaseModal);
  if ($("formSupabase")) {
    $("formSupabase").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var u = $("cfgSupaUrl").value.trim();
      var k = $("cfgSupaKey").value.trim();
      if (!u || !k) { toast("Informe URL e Anon Key do Supabase."); return; }
      Sec.saveSupabaseOverride(u, k);
      global.SupabaseService.resetClient();
      closeModal($("modalSupabase"));
      updateConnPill();
      toast("Conexão Supabase salva neste navegador.");
    });
  }

  /* REGISTRAR PRESENÇA (QR + JUSTIFICATIVAS + REDE/IP/GPS) */
  var camStream = null, scanTimer = null, lastScanAt = {}, recentSession = [];
  var COOLDOWN_MS = (global.APP_INFRA_CONFIG && global.APP_INFRA_CONFIG.QR_COOLDOWN_MS) || 6000;
  var presencasEmEnvio = {};
  var justificativasEmEnvio = {};

  function setRegTab(w) {
    $("tabRegLeitura").setAttribute("aria-selected", w === "leitura" ? "true" : "false");
    $("tabRegJust").setAttribute("aria-selected", w === "just" ? "true" : "false");
    $("panelRegLeitura").hidden = w !== "leitura";
    $("panelRegJust").hidden = w !== "just";
    if (w === "just") {
      stopCamera();
      fillJustificativaPartSelect();
    }
  }
  $("tabRegLeitura").addEventListener("click", function () { setRegTab("leitura"); });
  $("tabRegJust").addEventListener("click", function () { setRegTab("just"); });

  function fillJustificativaPartSelect() {
    var sel = $("justPartSelect");
    if (!sel) return;
    var cur = sel.value;
    sel.innerHTML = '<option value="">Selecione o participante...</option>';
    db.participantes.slice().sort(function (a, b) { return a.nome.localeCompare(b.nome); }).forEach(function (p) {
      var o = document.createElement("option");
      o.value = p.id;
      o.textContent = p.tribo ? p.nome + " — " + p.tribo : p.nome;
      sel.appendChild(o);
    });
    if (cur) sel.value = cur;
  }

  function setReaderBanner(msg, kind) {
    var b = $("readerConfirm");
    b.hidden = false;
    b.className = "confirm-banner" + (kind === "warn" ? " warn" : kind === "err" ? " err-b" : "");
    b.textContent = msg;
  }

  function renderRecentConfirmations() {
    var box = $("recentListBox");
    box.innerHTML = "";
    if (!recentSession.length) {
      var p = document.createElement("p");
      p.style.cssText = "color:var(--muted);font-size:.86rem;margin:0";
      p.textContent = "Nenhum registro nesta sessão ainda.";
      box.appendChild(p);
      return;
    }
    recentSession.slice(0, 10).forEach(function (it) {
      var row = document.createElement("div");
      row.className = "recent-item";
      var left = document.createElement("div");
      var b = document.createElement("strong");
      b.textContent = it.nome;
      var s = document.createElement("span");
      s.style.cssText = "color:var(--muted);margin-left:6px;font-size:.82rem";
      s.textContent = it.codigo + " · " + it.tipo + " · Resp.: " + it.responsavel;
      left.appendChild(b); left.appendChild(s);
      var right = document.createElement("span");
      right.className = "mono";
      right.textContent = it.hora;
      row.appendChild(left); row.appendChild(right);
      box.appendChild(row);
    });
  }

  function getObrigatorioResponsavel() {
    var r = $("readerResp").value.trim();
    if (!r) {
      setReaderBanner("Informe o Responsável pela presença antes de registrar.", "err");
      toast("Responsável pela presença é obrigatório.");
      $("readerResp").focus();
      return null;
    }
    return r;
  }

  function buildNetworkPayload(part, tipo, resp, dataIso, hora) {
    var snap = global.NetworkGeoService.getSnapshot();
    return {
      data: dataIso,
      hora: hora,
      participanteId: part ? part.id : "",
      participanteNome: part ? part.nome : "",
      participanteCodigo: part ? part.codigo : "",
      responsavel: resp,
      tipo: tipo,
      ip: snap.ip,
      rede: snap.rede,
      localizacao: snap.localizacao,
      latitude: snap.latitude != null ? String(snap.latitude) : "",
      longitude: snap.longitude != null ? String(snap.longitude) : "",
      dispositivo: snap.dispositivo
    };
  }

  function handleDecodedQr(rawText, opts) {
    opts = opts || {};
    var resp = getObrigatorioResponsavel();
    if (!resp) return;
    var norm = Att.normalizeCode(rawText);
    if (!norm) { setReaderBanner("QR Code vazio ou inválido.", "err"); return; }

    var part = partByCode(norm);
    if (!part) {
      setReaderBanner("Código não encontrado: " + norm, "err");
      toast("Participante não encontrado.");
      return;
    }

    var dataHoje = Att.hojeStr(), hora = Att.horaStr();
    var rec = {
      id: Att.uid(),
      participanteId: part.id,
      codigo: part.codigo,
      data: dataHoje,
      hora: hora,
      responsavel: resp,
      reuniao: db.preferencias.nomeReuniao || "Reunião Geral"
    };

    var presencaLock = "presenca|" + part.id + "|" + dataHoje;
    if (Att.temPresencaNoDia(db, part.id, dataHoje)) {
      setReaderBanner("A PRESENÇA DE " + part.nome + " (" + part.codigo + ") JÁ FOI REGISTRADA NO DIA.", "warn");
      toast("Presença já registrada hoje.");
      return;
    }
    if (presencasEmEnvio[presencaLock]) {
      setReaderBanner("A PRESENÇA DE " + part.nome + " (" + part.codigo + ") JÁ ESTÁ SENDO REGISTRADA.", "warn");
      return;
    }

    presencasEmEnvio[presencaLock] = true;
    refreshDbFromServer().then(function () {
      if (Att.temPresencaNoDia(db, part.id, dataHoje)) {
        delete presencasEmEnvio[presencaLock];
        setReaderBanner("A PRESENÇA DE " + part.nome + " (" + part.codigo + ") JÁ FOI REGISTRADA NO DIA.", "warn");
        toast("Presença já registrada hoje.");
        return;
      }

      var now = Date.now(), last = lastScanAt[part.codigo] || 0;
      if (!opts.skipCooldown && now - last < COOLDOWN_MS) {
        var waitS = Math.ceil((COOLDOWN_MS - (now - last)) / 1000);
        delete presencasEmEnvio[presencaLock];
        setReaderBanner("Aguarde " + waitS + "s para ler " + part.nome + " (" + part.codigo + ") novamente.", "warn");
        return;
      }

      lastScanAt[part.codigo] = now;
      var netPayload = buildNetworkPayload(part, "Presença", resp, dataHoje, hora);
      global.DbRepository.registerPublicEntry("presenca", rec, netPayload).then(function () {
        delete presencasEmEnvio[presencaLock];
        db.presencas.push(rec);
        recentSession.unshift({ nome: part.nome, codigo: part.codigo, hora: hora, responsavel: resp, tipo: "Presença" });
        renderRecentConfirmations();
        var prefix = Att.isScheduledMeetingDay(db, dataHoje) ? "PRESENÇA CONFIRMADA: " : "PRESENÇA EM DIA EXTRA: ";
        setReaderBanner(prefix + part.nome + " (" + part.codigo + ") às " + hora, "ok");
        toast("Presença de " + part.nome + " salva!");
        if (opts.clearManual) $("manualCodeInput").value = "";
      }).catch(function (err) {
        delete presencasEmEnvio[presencaLock];
        delete lastScanAt[part.codigo];
        setReaderBanner((err && err.message) || "Erro ao salvar no banco: verifique a conexão.", "err");
      });
    });
  }

  $("btnSalvarJustReader").addEventListener("click", function () {
    var resp = getObrigatorioResponsavel();
    if (!resp) return;
    var pid = $("justPartSelect").value;
    var texto = $("justTexto").value.trim();
    if (!pid) { setReaderBanner("Selecione o participante para justificar.", "err"); return; }
    if (!texto) { setReaderBanner("Informe o texto da justificativa.", "err"); return; }
    var part = partById(pid);
    if (!part) return;

    var hoje = Att.hojeStr(), hora = Att.horaStr();
    var rec = {
      id: Att.uid(),
      participanteId: part.id,
      codigo: part.codigo,
      data: hoje,
      hora: hora,
      responsavel: resp,
      texto: texto,
      reuniao: db.preferencias.nomeReuniao || "Reunião Geral"
    };

    var justificativaLock = "justificativa|" + part.id + "|" + hoje;
    if (Att.temJustificativaNoDia(db, part.id, hoje)) {
      setReaderBanner("A JUSTIFICATIVA DE " + part.nome + " (" + part.codigo + ") JÁ FOI ENVIADA NO DIA.", "warn");
      toast("Justificativa já enviada hoje.");
      return;
    }
    if (justificativasEmEnvio[justificativaLock]) {
      setReaderBanner("A JUSTIFICATIVA DE " + part.nome + " (" + part.codigo + ") JÁ ESTÁ SENDO ENVIADA.", "warn");
      return;
    }

    justificativasEmEnvio[justificativaLock] = true;
    refreshDbFromServer().then(function () {
      if (Att.temJustificativaNoDia(db, part.id, hoje)) {
        delete justificativasEmEnvio[justificativaLock];
        setReaderBanner("A JUSTIFICATIVA DE " + part.nome + " (" + part.codigo + ") JÁ FOI ENVIADA NO DIA.", "warn");
        toast("Justificativa já enviada hoje.");
        return;
      }
      var netPayload = buildNetworkPayload(part, "Justificativa", resp, hoje, hora);
      global.DbRepository.registerPublicEntry("justificativa", rec, netPayload).then(function () {
        delete justificativasEmEnvio[justificativaLock];
        db.justificativas.push(rec);
        $("justTexto").value = "";
        recentSession.unshift({ nome: part.nome, codigo: part.codigo, hora: hora, responsavel: resp, tipo: "Justificativa" });
        renderRecentConfirmations();
        setReaderBanner("JUSTIFICATIVA REGISTRADA: " + part.nome + " (" + part.codigo + ")", "warn");
        toast("Justificativa salva.");
      }).catch(function (err) {
        delete justificativasEmEnvio[justificativaLock];
        setReaderBanner((err && err.message) || "Erro ao salvar justificativa.", "err");
      });
    });
  });

  function scanCameraTick() {
    if (!camStream) return;
    var v = $("readerVideo");
    if (v && v.readyState >= 2 && v.videoWidth && v.videoHeight) {
      global.QrService.decodeCanvasSource(v, v.videoWidth, v.videoHeight, $("readerCanvas")).then(function (txt) {
        if (txt) handleDecodedQr(txt, {});
      }).catch(function () {});
    }
    if (camStream) scanTimer = setTimeout(scanCameraTick, 350);
  }

  function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setReaderBanner("Câmera ao vivo indisponível aqui. Use 'Enviar foto do QR' ou digite o código.", "warn");
      return;
    }
    stopCamera();
    $("readerPh").innerHTML = "<span>Abrindo câmera...</span>";
    var req = navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false }).catch(function () {
      return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    });
    req.then(function (stream) {
      camStream = stream;
      var v = $("readerVideo");
      v.srcObject = stream;
      var p = v.play();
      if (p && p.catch) p.catch(function () {});
      $("readerPh").hidden = true;
      $("readerGuide").hidden = false;
      $("btnStartCam").hidden = true;
      $("btnStopCam").hidden = false;
      global.QrService.initBarcodeDetector();
      scanCameraTick();
    }).catch(function () {
      $("readerPh").hidden = false;
      $("readerPh").innerHTML = "<span>Não foi possível abrir a câmera. Verifique a permissão ou use <strong>Enviar foto do QR</strong>.</span>";
      setReaderBanner("Permissão de câmera negada ou câmera ocupada.", "err");
    });
  }

  function stopCamera() {
    if (scanTimer) { clearTimeout(scanTimer); scanTimer = null; }
    if (camStream) {
      try { camStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
      camStream = null;
    }
    var v = $("readerVideo");
    if (v) v.srcObject = null;
    if ($("readerGuide")) $("readerGuide").hidden = true;
    if ($("readerPh")) {
      $("readerPh").hidden = false;
      $("readerPh").innerHTML = "<span>Câmera pronta. Toque em <strong>Abrir câmera</strong> para ler QR Codes ao vivo.</span>";
    }
    if ($("btnStartCam")) $("btnStartCam").hidden = false;
    if ($("btnStopCam")) $("btnStopCam").hidden = true;
  }

  $("btnStartCam").addEventListener("click", startCamera);
  $("btnStopCam").addEventListener("click", stopCamera);

  $("readerImgFile").addEventListener("change", function () {
    var f = this.files && this.files[0];
    this.value = "";
    if (!f) return;
    var url;
    try { url = URL.createObjectURL(f); } catch (e) { setReaderBanner("Não foi possível abrir a imagem.", "err"); return; }
    var img = new Image();
    img.onload = function () {
      var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
      var max = 1200, sc = Math.min(1, max / Math.max(w, h));
      global.QrService.decodeCanvasSource(img, Math.max(1, Math.round(w * sc)), Math.max(1, Math.round(h * sc)), $("readerCanvas")).then(function (txt) {
        if (txt) handleDecodedQr(txt, { skipCooldown: true });
        else setReaderBanner("Nenhum QR Code encontrado na imagem.", "err");
      });
      setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
    };
    img.onerror = function () { URL.revokeObjectURL(url); setReaderBanner("Imagem inválida.", "err"); };
    img.src = url;
  });

  $("btnSubmitCode").addEventListener("click", function () { handleDecodedQr($("manualCodeInput").value, { clearManual: true }); });
  $("manualCodeInput").addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); $("btnSubmitCode").click(); } });

  /* LOGIN ADMINISTRADOR (VALIDADO NO SUPABASE) */
  $("loginForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var u = $("loginUser").value.trim();
    var p = $("loginPass").value;
    $("loginErr").classList.remove("show");
    $("btnLoginSubmit").disabled = true;
    global.AuthService.login(u, p).then(function (res) {
      $("btnLoginSubmit").disabled = false;
      if (res.ok) {
        logged = true;
        $("loginPass").value = "";
        showApp();
        toast("Bem-vindo, " + res.username + "!");
      } else {
        $("loginErr").textContent = res.error || "Usuário ou senha incorretos.";
        $("loginErr").classList.add("show");
      }
    });
  });

  $("btnLogout").addEventListener("click", function () {
    logged = false;
    global.AuthService.logout().then(function () { showLogin(); });
  });

  /* ABAS PRINCIPAIS */
  function setTab(w) {
    $("tabPart").setAttribute("aria-selected", w === "part" ? "true" : "false");
    $("tabSemana").setAttribute("aria-selected", w === "semana" ? "true" : "false");
    $("tabMensal").setAttribute("aria-selected", w === "mensal" ? "true" : "false");
    $("tabPres").setAttribute("aria-selected", w === "pres" ? "true" : "false");
    $("tabPref").hidden = w !== "pref";
    $("tabPref").setAttribute("aria-selected", w === "pref" ? "true" : "false");

    $("panelPart").hidden = w !== "part";
    $("panelSemana").hidden = w !== "semana";
    $("panelMensal").hidden = w !== "mensal";
    $("panelPres").hidden = w !== "pres";
    $("panelPref").hidden = w !== "pref";

    if (w === "pres") renderPresencas();
    if (w === "semana") renderSemana();
    if (w === "mensal") renderMensal();
    if (w === "pref") renderPreferencias();
  }
  $("tabPart").addEventListener("click", function () { setTab("part"); });
  $("tabSemana").addEventListener("click", function () { setTab("semana"); });
  $("tabMensal").addEventListener("click", function () { setTab("mensal"); });
  $("tabPres").addEventListener("click", function () { setTab("pres"); });
  $("tabPref").addEventListener("click", function () { setTab("pref"); });
  $("btnGoPref").addEventListener("click", function () { setTab("pref"); });
  $("btnVoltarPartPref").addEventListener("click", function () { setTab("part"); });

  /* SELECTS DINÂMICOS */
  function fillAllSelects() {
    var t = tribos();
    [["filtroTribo", "Todas"], ["filtroTriboPres", "Todas"], ["filtroTriboSemana", "Todas"], ["filtroTriboMensal", "Todas"]].forEach(function (pair) {
      var sel = $(pair[0]); if (!sel) return;
      var cur = sel.value;
      sel.innerHTML = '<option value="">' + pair[1] + "</option>";
      t.forEach(function (x) { var o = document.createElement("option"); o.value = x; o.textContent = x; sel.appendChild(o); });
      sel.value = cur;
    });

    var ns = nacoes();
    [["filtroNacaoPart", "Todas"], ["filtroNacaoSemana", "Todas"], ["filtroNacaoMensal", "Todas"], ["filtroNacaoPres", "Todas"]].forEach(function (pair) {
      var sel = $(pair[0]); if (!sel) return;
      var cur = sel.value;
      sel.innerHTML = '<option value="">' + pair[1] + "</option>";
      ns.forEach(function (x) { var o = document.createElement("option"); o.value = x; o.textContent = x; sel.appendChild(o); });
      sel.value = cur;
    });

    var selPartM = $("filtroPartMensal");
    if (selPartM) {
      var curPM = selPartM.value;
      selPartM.innerHTML = '<option value="">Todos</option>';
      db.participantes.slice().sort(function (a, b) { return a.nome.localeCompare(b.nome); }).forEach(function (p) {
        var o = document.createElement("option"); o.value = p.id; o.textContent = p.nome + " (" + p.codigo + ")"; selPartM.appendChild(o);
      });
      selPartM.value = curPM;
    }

    var rl = [], sr = {};
    db.presencas.forEach(function (pr) { var r = (pr.responsavel || "").trim(); if (r && !sr[r]) { sr[r] = 1; rl.push(r); } });
    db.justificativas.forEach(function (j) { var r = (j.responsavel || "").trim(); if (r && !sr[r]) { sr[r] = 1; rl.push(r); } });
    rl.sort(function (a, b) { return a.localeCompare(b); });
    [["filtroResp", "Todos"], ["filtroRespSemana", "Todos"], ["filtroRespMensal", "Todos"]].forEach(function (pair) {
      var rs = $(pair[0]); if (!rs) return;
      var curR = rs.value;
      rs.innerHTML = '<option value="">' + pair[1] + "</option>";
      rl.forEach(function (r) { var o = document.createElement("option"); o.value = r; o.textContent = r; rs.appendChild(o); });
      rs.value = curR;
    });
  }

  function renderStats() {
    var totPart = db.participantes.length;
    $("stTotal").textContent = totPart;
    var h = Att.hojeStr();
    var presHoje = db.presencas.filter(function (p) { return p.data === h; });
    $("stHoje").textContent = presHoje.length;
    var presentesSet = {};
    presHoje.forEach(function (p) { if (p.participanteId) presentesSet[p.participanteId] = 1; });
    $("stPresentesHoje").textContent = Object.keys(presentesSet).length;
    $("stPres").textContent = db.presencas.length;
    $("stMediaPart").textContent = totPart ? (db.presencas.length / totPart).toFixed(1) : "0.0";
    $("stTribos").textContent = tribos().length;
    $("stNacoes").textContent = nacoes().length;
    $("topReuniaoPill").textContent = "Reunião: " + (db.preferencias.nomeReuniao || "Reunião Geral");
  }

  /* PARTICIPANTES */
  function renderParticipantes() {
    var q = $("buscaPart").value.trim().toLowerCase(), tf = $("filtroTribo").value, nf = $("filtroNacaoPart").value;
    var cnt = {};
    db.presencas.forEach(function (pr) { cnt[pr.participanteId] = (cnt[pr.participanteId] || 0) + 1; });
    var list = db.participantes.filter(function (p) {
      if (tf && p.tribo !== tf) return false;
      if (nf && (p.nacao || "") !== nf) return false;
      if (q && p.nome.toLowerCase().indexOf(q) === -1 && p.codigo.toLowerCase().indexOf(q) === -1) return false;
      return true;
    }).sort(function (a, b) { return a.nome.localeCompare(b.nome); });

    var box = $("plist"); box.innerHTML = "";
    list.forEach(function (p) {
      var card = document.createElement("article"); card.className = "pcard";
      var ph = document.createElement("div"); ph.className = "pphoto";
      if (p.foto) { var im = document.createElement("img"); im.src = p.foto; im.alt = p.nome; ph.appendChild(im); }
      else { var d = document.createElement("div"); d.className = "ph"; d.textContent = Att.initials(p.nome); ph.appendChild(d); }

      var info = document.createElement("div"); info.className = "info";
      var h = document.createElement("h3"); h.textContent = p.nome;
      var cd = document.createElement("div"); cd.className = "code"; cd.textContent = p.codigo;
      var idd = Att.idadeDe(p);
      var mt = document.createElement("div"); mt.className = "meta";
      mt.textContent = [p.tribo, p.nacao, idd != null ? idd + " anos" : ""].filter(Boolean).join(" · ");

      var acts = document.createElement("div"); acts.className = "card-actions";
      var badge = document.createElement("span"); badge.className = "chip"; badge.textContent = (cnt[p.id] || 0) + " presenças";
      acts.appendChild(badge);

      [["QR Code", "btn-primary", function () { openQr(p); }],
       ["Editar", "btn-ghost", function () { openPartForm(p); }],
       ["Excluir", "btn-danger", function () {
         askConfirm("Excluir participante", "Excluir " + p.nome + " (" + p.codigo + ")?", function () {
           db.participantes = db.participantes.filter(function (x) { return x.id !== p.id; });
           db.presencas = db.presencas.filter(function (x) { return x.participanteId !== p.id; });
           db.justificativas = db.justificativas.filter(function (x) { return x.participanteId !== p.id; });
           db.observacoesDia = db.observacoesDia.filter(function (x) { return x.participanteId !== p.id; });
           persistDb().then(function () { renderAll(); toast("Participante excluído."); });
         });
       }]].forEach(function (b) {
        var btn = document.createElement("button"); btn.type = "button"; btn.className = "btn btn-sm " + b[1]; btn.textContent = b[0];
        btn.addEventListener("click", b[2]); acts.appendChild(btn);
      });
      info.appendChild(h); info.appendChild(cd); info.appendChild(mt); info.appendChild(acts);

      var qrt = document.createElement("div"); qrt.className = "qrthumb"; qrt.title = "Ampliar QR"; qrt.style.cursor = "pointer";
      qrt.innerHTML = global.QrService.qrSVG(p.codigo);
      qrt.addEventListener("click", function () { openQr(p); });
      card.appendChild(ph); card.appendChild(info); card.appendChild(qrt);
      box.appendChild(card);
    });
    $("partEmpty").hidden = list.length > 0;
  }
  ["buscaPart", "filtroTribo", "filtroNacaoPart"].forEach(function (id) {
    $(id).addEventListener("input", renderParticipantes);
    $(id).addEventListener("change", renderParticipantes);
  });

  var editingId = null;
  function formError(m) { var e = $("formErr"); e.textContent = m; e.classList.add("show"); }
  function fillPartFormSelects(curTribo, curNacao) {
    var selT = $("fTribo"); selT.innerHTML = '<option value="">Selecione a tribo...</option>';
    var tList = tribos();
    if (curTribo && tList.indexOf(curTribo) === -1) tList.push(curTribo);
    tList.forEach(function (x) { var o = document.createElement("option"); o.value = x; o.textContent = x; selT.appendChild(o); });
    selT.value = curTribo || "";

    var selN = $("fNacao"); selN.innerHTML = '<option value="">Selecione a nação...</option>';
    var nList = nacoes();
    if (curNacao && nList.indexOf(curNacao) === -1) nList.push(curNacao);
    nList.forEach(function (x) { var o = document.createElement("option"); o.value = x; o.textContent = x; selN.appendChild(o); });
    selN.value = curNacao || "";
  }

  function openPartForm(p) {
    editingId = p ? p.id : null;
    $("mpTitle").textContent = p ? "Editar participante" : "Novo participante";
    $("mpSub").textContent = p ? ("Código " + p.codigo) : "Código e QR gerados ao salvar.";
    global.UiHelpers.setPendingFoto(p && p.foto ? p.foto : "");
    fillPartFormSelects(p ? p.tribo : "", p ? p.nacao : "");
    $("fNome").value = p ? p.nome : "";
    $("fNasc").value = p ? (p.dataNascimento || "") : "";
    $("fEndereco").value = p ? (p.endereco || "") : "";
    $("fObs").value = p ? (p.observacoes || "") : "";
    $("formErr").classList.remove("show");
    global.UiHelpers.clearFotoErro();
    $("fFotoCamera").value = "";
    $("fFoto").value = "";
    global.UiHelpers.stopFotoCamera();
    openModal("modalPart");
  }
  $("btnNovo").addEventListener("click", function () { openPartForm(null); });

  $("formPart").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var nome = $("fNome").value.trim(), tribo = $("fTribo").value.trim(), nacao = $("fNacao").value.trim();
    var nasc = $("fNasc").value, endereco = $("fEndereco").value.trim(), obs = $("fObs").value.trim();
    if (!nome || !tribo || !nacao || !nasc || !endereco || !obs) {
      formError("Todos os campos (Nome Completo, Tribo, Nação, Data de Nascimento, Endereço e Observação) são obrigatórios.");
      return;
    }
    if (nasc > Att.hojeStr()) { formError("Data de Nascimento não pode ser no futuro."); return; }

    var campos = { nome: nome, tribo: tribo, nacao: nacao, foto: global.UiHelpers.getPendingFoto(), dataNascimento: nasc, endereco: endereco, observacoes: obs };
    if (editingId) {
      var p = partById(editingId);
      if (!p) { closeModal($("modalPart")); return; }
      Object.keys(campos).forEach(function (k) { p[k] = campos[k]; });
      persistDb().then(function () { closeModal($("modalPart")); renderAll(); toast("Participante atualizado."); });
    } else {
      var code = "PRES-" + ("000" + db.proximoNumero).slice(-4);
      db.proximoNumero++;
      var novo = Object.assign({ id: Att.uid(), codigo: code, criadoEm: Att.hojeStr() }, campos);
      db.participantes.push(novo);
      persistDb().then(function () { closeModal($("modalPart")); renderAll(); toast("Participante cadastrado (" + code + ")."); });
    }
  });

  var currentQrPart = null;
  function openQr(p) {
    currentQrPart = p;
    $("mqTitle").textContent = p.nome;
    $("mqSub").textContent = p.codigo + " · " + p.tribo + (p.nacao ? " · " + p.nacao : "");
    $("mqSvg").innerHTML = global.QrService.qrSVG(p.codigo);
    $("mqCode").textContent = p.codigo;
    var phBox = $("mqPhoto"); phBox.innerHTML = "";
    if (p.foto) { var im = document.createElement("img"); im.className = "qr-photo"; im.src = p.foto; phBox.appendChild(im); }
    else { var d = document.createElement("div"); d.className = "qr-photo-ph"; d.textContent = Att.initials(p.nome); phBox.appendChild(d); }
    var rows = [["Tribo", p.tribo], ["Nação", p.nacao], ["Nascimento", p.dataNascimento ? Att.fmtData(p.dataNascimento) : "—"], ["Endereço", p.endereco || "—"], ["Observação", p.observacoes || "—"]];
    var dl = $("mqDetails"); dl.innerHTML = "";
    rows.forEach(function (r) {
      var row = document.createElement("div"); row.className = "detail-row";
      var k = document.createElement("span"); k.className = "k"; k.textContent = r[0];
      var v = document.createElement("span"); v.className = "v"; v.textContent = r[1];
      row.appendChild(k); row.appendChild(v); dl.appendChild(row);
    });
    openModal("modalQr");
  }
  $("btnQrDown").addEventListener("click", function () { if (currentQrPart) global.UiHelpers.downloadQR(currentQrPart); });
  $("btnQrCard").addEventListener("click", function () { if (currentQrPart) global.UiHelpers.baixarCarteirinha(currentQrPart); });
  $("btnQrPrint").addEventListener("click", function () { if (currentQrPart) { closeModal($("modalQr")); showSheet([currentQrPart], "Carteirinha — " + currentQrPart.nome); } });

  function showSheet(list, title) {
    $("sheetTitle").textContent = title;
    var g = $("sheetGrid"); g.innerHTML = "";
    list.slice().sort(function (a, b) { return a.nome.localeCompare(b.nome); }).forEach(function (p) {
      var c = document.createElement("div"); c.className = "sheet-card";
      var sp = document.createElement("div"); sp.className = "sphoto";
      if (p.foto) { var im = document.createElement("img"); im.src = p.foto; sp.appendChild(im); }
      else { var d = document.createElement("div"); d.className = "ph"; d.textContent = Att.initials(p.nome); sp.appendChild(d); }
      var f = document.createElement("div"); f.className = "frame"; f.innerHTML = global.QrService.qrSVG(p.codigo);
      var nm = document.createElement("div"); nm.className = "nm"; nm.textContent = p.nome;
      var cd = document.createElement("div"); cd.className = "cd"; cd.textContent = p.codigo + " · " + p.tribo;
      c.appendChild(sp); c.appendChild(f); c.appendChild(nm); c.appendChild(cd); g.appendChild(c);
    });
    document.body.classList.add("printing");
  }
  $("btnImprimirTodos").addEventListener("click", function () {
    if (!db.participantes.length) { toast("Cadastre ao menos um participante."); return; }
    showSheet(db.participantes, "Carteirinhas (" + db.participantes.length + ")");
  });
  $("btnVoltarFolha").addEventListener("click", function () { document.body.classList.remove("printing"); });

  /* MODAL DETALHE / EDIÇÃO DO DIA */
  var modalDayState = { partId: null, iso: null };
  function abrirDetalhe(part, iso) {
    if (!part) return;
    modalDayState = { partId: part.id, iso: iso };
    var info = Att.getCellInfo(db, part, iso);
    $("mdParticipante").textContent = part.nome;
    $("mdCodigo").textContent = part.codigo;
    var ds = "";
    try { var d = Att.parseDataLocal(iso); ds = Att.DIAS[(d.getDay() + 6) % 7]; } catch (e) {}
    $("mdData").textContent = Att.fmtData(iso) + (ds ? " (" + ds + ")" : "");
    $("mdReuniao").textContent = info.reuniao;
    $("mdStatus").textContent = info.label;

    var box = $("mdLista"); box.innerHTML = "";
    if (!info.pres.length) {
      var emptyP = document.createElement("div");
      emptyP.style.cssText = "color:var(--muted);font-size:.86rem;margin-top:8px";
      emptyP.textContent = "Nenhuma presença registrada neste dia.";
      box.appendChild(emptyP);
    } else {
      info.pres.forEach(function (pr) {
        var item = document.createElement("div"); item.className = "detail-item";
        var left = document.createElement("div"); left.style.cssText = "display:flex;align-items:center;gap:10px";
        var av = document.createElement("span"); av.className = "resp-avatar";
        av.textContent = Att.initials(Att.respNome(pr) === "Não informado" ? "?" : Att.respNome(pr));
        var hr = document.createElement("span"); hr.className = "hr"; hr.textContent = pr.hora || "—";
        var txt = document.createElement("div");
        var lb = document.createElement("div"); lb.className = "lbl2"; lb.textContent = "Responsável";
        var rp = document.createElement("div"); rp.className = "rp"; rp.textContent = Att.respNome(pr);
        txt.appendChild(lb); txt.appendChild(rp);
        left.appendChild(av); left.appendChild(hr); left.appendChild(txt);

        var delBtn = document.createElement("button"); delBtn.type = "button"; delBtn.className = "btn btn-danger btn-sm"; delBtn.textContent = "Excluir";
        delBtn.addEventListener("click", function () {
          db.presencas = db.presencas.filter(function (x) { return x.id !== pr.id; });
          persistDb().then(function () { renderAll(); abrirDetalhe(part, iso); toast("Presença removida."); });
        });
        item.appendChild(left); item.appendChild(delBtn); box.appendChild(item);
      });
    }

    $("mdJustTexto").value = info.just ? info.just.texto : "";
    $("mdJustResp").value = info.just ? (info.just.responsavel || currentAdminUser || "Admin") : (currentAdminUser || "Admin");
    $("mdObsDiaTexto").value = info.obsDia || "";
    $("btnMdDelJust").hidden = !info.just;
    openModal("modalDetalhePresenca");
  }

  $("btnMdAddPres").addEventListener("click", function () {
    var part = partById(modalDayState.partId);
    if (!part || !modalDayState.iso) return;
    refreshDbFromServer().then(function () {
      if (Att.temPresencaNoDia(db, part.id, modalDayState.iso)) {
        toast("Presença já registrada neste dia.");
        return;
      }
      db.presencas.push({
        id: Att.uid(), participanteId: part.id, codigo: part.codigo, data: modalDayState.iso, hora: Att.horaStr(),
        responsavel: (currentAdminUser || "Admin") + " (gerencial)", reuniao: db.preferencias.nomeReuniao || "Reunião Geral"
      });
      persistDb().then(function () { renderAll(); abrirDetalhe(part, modalDayState.iso); toast("Presença incluída."); });
    });
  });

  $("btnMdSaveJustObs").addEventListener("click", function () {
    var part = partById(modalDayState.partId), iso = modalDayState.iso;
    if (!part || !iso) return;
    var jTxt = $("mdJustTexto").value.trim(), jResp = $("mdJustResp").value.trim() || currentAdminUser || "Admin", obsTxt = $("mdObsDiaTexto").value.trim();
    refreshDbFromServer().then(function () {
      var existing = Att.getJustificativa(db, part.id, iso);
      if (jTxt && !existing && Att.temJustificativaNoDia(db, part.id, iso)) {
        toast("Justificativa já registrada neste dia.");
        return;
      }
      if (jTxt) {
        if (existing) { existing.texto = jTxt; existing.responsavel = jResp; existing.reuniao = db.preferencias.nomeReuniao || "Reunião Geral"; }
        else {
          db.justificativas.push({
            id: Att.uid(), participanteId: part.id, codigo: part.codigo, data: iso, hora: Att.horaStr(),
            responsavel: jResp, texto: jTxt, reuniao: db.preferencias.nomeReuniao || "Reunião Geral"
          });
        }
      } else if (existing) {
        db.justificativas = db.justificativas.filter(function (x) { return !(x.participanteId === part.id && x.data === iso); });
      }
      Att.setObsDia(db, part.id, iso, obsTxt);
      persistDb().then(function () { renderAll(); abrirDetalhe(part, iso); toast("Justificativa e observação salvas."); });
    });
  });

  $("btnMdDelJust").addEventListener("click", function () {
    var part = partById(modalDayState.partId), iso = modalDayState.iso;
    if (!part || !iso) return;
    db.justificativas = db.justificativas.filter(function (x) { return !(x.participanteId === part.id && x.data === iso); });
    persistDb().then(function () { renderAll(); abrirDetalhe(part, iso); toast("Justificativa removida."); });
  });

  /* PLANILHA SEMANAL */
  var semanaOffset = 0;
  function irSemana(delta) { semanaOffset = Math.min(0, semanaOffset + delta); renderSemana(); }
  function semanaDias() {
    var hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    var seg = new Date(hoje); seg.setDate(hoje.getDate() - ((hoje.getDay() + 6) % 7) + semanaOffset * 7);
    var dias = [];
    for (var i = 0; i < 7; i++) { var d = new Date(seg); d.setDate(seg.getDate() + i); dias.push(Att.hojeStr(d)); }
    return dias;
  }
  function presencaMap() {
    var m = {};
    db.presencas.slice().sort(function (a, b) { return (a.data + " " + (a.hora || "")).localeCompare(b.data + " " + (b.hora || "")); }).forEach(function (pr) {
      var k = pr.participanteId + "|" + pr.data; if (!m[k]) m[k] = []; m[k].push(pr);
    });
    return m;
  }

  function renderResumo(dias, list) {
    var box = $("resumoRespSemana"); box.innerHTML = "";
    var ids = {}; list.forEach(function (p) { ids[p.id] = true; });
    var cont = {}, total = 0;
    db.presencas.forEach(function (pr) {
      if (dias.indexOf(pr.data) === -1 || !ids[pr.participanteId]) return;
      var r = Att.respNome(pr); cont[r] = (cont[r] || 0) + 1; total++;
    });
    var itens = Object.keys(cont).map(function (r) { return { resp: r, qtd: cont[r] }; }).sort(function (a, b) { return b.qtd - a.qtd || a.resp.localeCompare(b.resp); });
    if (!itens.length) { $("resumoRespWrap").hidden = true; return; }
    $("resumoRespWrap").hidden = false;
    var cur = $("filtroRespSemana").value;
    itens.forEach(function (it) {
      var b = document.createElement("button"); b.type = "button"; b.className = "resp-card";
      b.setAttribute("aria-pressed", cur === it.resp ? "true" : "false");
      var av = document.createElement("span"); av.className = "resp-avatar"; av.textContent = Att.initials(it.resp === "Não informado" ? "?" : it.resp);
      var tx = document.createElement("span");
      var nm = document.createElement("div"); nm.className = "resp-name"; nm.textContent = it.resp;
      var cn = document.createElement("div"); cn.className = "resp-count"; cn.textContent = it.qtd + (it.qtd === 1 ? " registro" : " registros") + " · " + Math.round(it.qtd * 100 / total) + "%";
      tx.appendChild(nm); tx.appendChild(cn); b.appendChild(av); b.appendChild(tx);
      b.addEventListener("click", function () { $("filtroRespSemana").value = (cur === it.resp) ? "" : it.resp; renderSemana(); });
      box.appendChild(b);
    });
  }

  function semanaParticipantesFiltrados() {
    var dias = semanaDias(), q = $("buscaSemana").value.trim().toLowerCase(), tf = $("filtroTriboSemana").value;
    var nf = $("filtroNacaoSemana").value, rf = $("filtroRespSemana").value, cf = $("filtroCorSemana").value, map = presencaMap();
    return db.participantes.filter(function (p) {
      if (tf && p.tribo !== tf) return false;
      if (nf && (p.nacao || "") !== nf) return false;
      if (q && p.nome.toLowerCase().indexOf(q) === -1 && p.codigo.toLowerCase().indexOf(q) === -1) return false;
      if (rf) {
        var hasR = dias.some(function (iso) {
          var arr = map[p.id + "|" + iso] || [], just = Att.getJustificativa(db, p.id, iso);
          return arr.some(function (pr) { return Att.respNome(pr) === rf; }) || (just && Att.respNome(just) === rf);
        });
        if (!hasR) return false;
      }
      if (cf) {
        var hasC = dias.some(function (iso) { return Att.getCellInfo(db, p, iso, map[p.id + "|" + iso] || []).cor === cf; });
        if (!hasC) return false;
      }
      return true;
    }).slice().sort(function (a, b) { return a.nome.localeCompare(b.nome); });
  }

  function renderSemana() {
    var dias = semanaDias(), ini = Att.parseDataLocal(dias[0]), fim = Att.parseDataLocal(dias[6]);
    $("semanaTitulo").textContent = ini.getDate() + " " + Att.MESES[ini.getMonth()].slice(0, 3) + " — " + fim.getDate() + " " + Att.MESES[fim.getMonth()].slice(0, 3) + " " + fim.getFullYear();

    var head = $("semanaHead"); head.innerHTML = "";
    var trh = document.createElement("tr"), th0 = document.createElement("th"); th0.textContent = "Participante"; trh.appendChild(th0);
    dias.forEach(function (iso, i) {
      var th = document.createElement("th"); th.className = "day-h";
      var n = document.createElement("span"); n.textContent = Att.DIAS[i];
      var dt = document.createElement("span"); dt.className = "dt"; dt.textContent = Att.fmtData(iso);
      th.appendChild(n); th.appendChild(dt);
      if (Att.isScheduledMeetingDay(db, iso)) {
        var mtTag = document.createElement("span");
        mtTag.className = "dt";
        mtTag.style.cssText = "color:var(--accent);font-weight:800";
        mtTag.textContent = "● Reunião";
        th.appendChild(mtTag);
      }
      trh.appendChild(th);
    });
    var thT = document.createElement("th"); thT.className = "total-c"; thT.textContent = "Total"; trh.appendChild(thT);
    head.appendChild(trh);

    var map = presencaMap(), list = semanaParticipantesFiltrados();
    renderResumo(dias, list);

    var body = $("semanaBody"); body.innerHTML = "";
    var tdia = [0, 0, 0, 0, 0, 0, 0], geral = 0;
    list.forEach(function (p) {
      var tr = document.createElement("tr"), tdW = document.createElement("td"), who = document.createElement("div"); who.className = "who-cell";
      if (p.foto) { var im = document.createElement("img"); im.src = p.foto; who.appendChild(im); }
      else { var ph = document.createElement("span"); ph.className = "ph"; ph.textContent = Att.initials(p.nome); who.appendChild(ph); }
      var txt = document.createElement("div");
      var nm = document.createElement("div"); nm.className = "nm"; nm.textContent = p.nome;
      var mt = document.createElement("div"); mt.className = "mt"; mt.textContent = [p.codigo, p.tribo, p.nacao].filter(Boolean).join(" · ");
      txt.appendChild(nm); txt.appendChild(mt);
      var cadRow = Att.cadastroEfetivo(db, p);
      if (cadRow) { var bdg = document.createElement("span"); bdg.className = "badge-sem-cad"; bdg.textContent = "Cadastro: " + Att.fmtData(cadRow); txt.appendChild(bdg); }
      who.appendChild(txt); tdW.appendChild(who); tr.appendChild(tdW);

      var total = 0, totalDiasCom = 0, totalDiasSem = 0;
      dias.forEach(function (iso, i) {
        var td = document.createElement("td"), arr = map[p.id + "|" + iso] || [], info = Att.getCellInfo(db, p, iso, arr);
        td.className = "day-c cell-" + info.cor; td.tabIndex = 0; td.setAttribute("role", "button");
        td.title = info.label + (info.just ? " · Just.: " + info.just.texto : "") + (info.obsDia ? " · Obs.: " + info.obsDia : "");

        if (info.cor === "verde" || info.cor === "azul") {
          total += arr.length; tdia[i] += arr.length; totalDiasCom++;
          var inner = document.createElement("span"); inner.className = "cell-inner";
          var cnt = document.createElement("span"); cnt.className = "cell-count"; cnt.textContent = arr.length + "×"; inner.appendChild(cnt);
          var times = arr.map(function (pr) { return pr.hora; }).filter(Boolean);
          if (times.length) { var tm = document.createElement("span"); tm.className = "cell-times"; tm.textContent = times.slice(0, 2).join(" "); inner.appendChild(tm); }
          var badge = document.createElement("span"); badge.className = "cell-resp";
          badge.textContent = arr.length === 1 ? Att.respCurto(arr[0]) : arr.map(function (pr) { return Att.initials(Att.respNome(pr)); }).join("/");
          inner.appendChild(badge); td.appendChild(inner);
        } else if (info.cor === "amarelo" || info.cor === "laranja") {
          var innerJ = document.createElement("span"); innerJ.className = "cell-inner";
          var cntJ = document.createElement("span"); cntJ.className = "cell-count"; cntJ.textContent = "JUST"; innerJ.appendChild(cntJ);
          var badgeJ = document.createElement("span"); badgeJ.className = "cell-resp"; badgeJ.textContent = Att.respCurto(info.just); innerJ.appendChild(badgeJ);
          td.appendChild(innerJ);
        } else {
          if (info.cor === "vermelho" || info.cor === "vinho") totalDiasSem++;
          td.textContent = info.short;
        }
        td.addEventListener("click", function () { abrirDetalhe(p, iso); });
        tr.appendChild(td);
      });

      geral += total;
      var tdT = document.createElement("td"); tdT.className = "total-c"; tdT.textContent = total + "× · " + totalDiasCom + "d";
      tr.appendChild(tdT); body.appendChild(tr);
    });

    var cardsBox = $("semanaCards");
    if (cardsBox) {
      cardsBox.innerHTML = "";
      list.forEach(function (p) {
        var card = document.createElement("div"); card.className = "semana-card";
        var headC = document.createElement("div"); headC.className = "semana-card-head";
        if (p.foto) { var im2 = document.createElement("img"); im2.src = p.foto; headC.appendChild(im2); }
        else { var ph2 = document.createElement("span"); ph2.className = "ph"; ph2.textContent = Att.initials(p.nome); headC.appendChild(ph2); }
        var tx = document.createElement("div");
        var nm2 = document.createElement("div"); nm2.className = "nm"; nm2.textContent = p.nome;
        var mt2 = document.createElement("div"); mt2.className = "mt"; mt2.textContent = [p.codigo, p.tribo, p.nacao].filter(Boolean).join(" · ");
        tx.appendChild(nm2); tx.appendChild(mt2); headC.appendChild(tx);

        var totP = 0, totCom = 0, totSem = 0;
        dias.forEach(function (iso) {
          var a = map[p.id + "|" + iso] || [], inf = Att.getCellInfo(db, p, iso, a);
          totP += a.length;
          if (a.length) totCom++; else if (inf.cor === "vermelho" || inf.cor === "vinho") totSem++;
        });
        var tot = document.createElement("div"); tot.className = "tot"; tot.textContent = totP + "×";
        var sm = document.createElement("small"); sm.textContent = totCom + " pres · " + totSem + " falt";
        tot.appendChild(sm); headC.appendChild(tot); card.appendChild(headC);

        var grid = document.createElement("div"); grid.className = "dias-grid";
        dias.forEach(function (iso, i) {
          var a = map[p.id + "|" + iso] || [], info = Att.getCellInfo(db, p, iso, a);
          var chip = document.createElement("button"); chip.type = "button"; chip.className = "dia-chip " + info.cor;
          var dow = document.createElement("span"); dow.className = "dow"; dow.textContent = Att.DIAS[i].slice(0, 3);
          var dt2 = document.createElement("span"); dt2.className = "dt2"; dt2.textContent = Att.fmtData(iso).slice(0, 5);
          var st = document.createElement("span"); st.className = "st"; st.textContent = info.short || "•";
          chip.appendChild(dow); chip.appendChild(dt2); chip.appendChild(st);
          if (a.length) { var tm2 = document.createElement("span"); tm2.className = "tm"; tm2.textContent = a[0].hora || ""; chip.appendChild(tm2); }
          chip.addEventListener("click", function () { abrirDetalhe(p, iso); });
          grid.appendChild(chip);
        });
        card.appendChild(grid); cardsBox.appendChild(card);
      });
    }

    $("semanaEmpty").hidden = list.length > 0;
    var foot = $("semanaFoot"); foot.innerHTML = "";
    var trf = document.createElement("tr"), f0 = document.createElement("td"); f0.textContent = "Presenças no dia"; trf.appendChild(f0);
    tdia.forEach(function (n) { var td = document.createElement("td"); td.textContent = n; trf.appendChild(td); });
    var fT = document.createElement("td"); fT.textContent = geral; trf.appendChild(fT);
    foot.appendChild(trf);
  }
  $("btnSemanaAnt").addEventListener("click", function () { irSemana(-1); });
  $("btnSemanaProx").addEventListener("click", function () { irSemana(1); });
  $("btnSemanaHoje").addEventListener("click", function () { semanaOffset = 0; renderSemana(); });
  $("btnSemanaPrevArrow").addEventListener("click", function () { irSemana(-1); });
  $("btnSemanaNextArrow").addEventListener("click", function () { irSemana(1); });
  ["buscaSemana", "filtroTriboSemana", "filtroNacaoSemana", "filtroRespSemana", "filtroCorSemana"].forEach(function (id) {
    $(id).addEventListener("input", renderSemana);
    $(id).addEventListener("change", renderSemana);
  });

  /* PLANILHA MENSAL */
  function initMesFiltro() { var inp = $("filtroMesAno"); if (inp && !inp.value) inp.value = Att.mesAtualStr(); }
  initMesFiltro();
  function getMesSelecionado() {
    initMesFiltro();
    var val = $("filtroMesAno").value || Att.mesAtualStr(), parts = val.split("-");
    var ano = parseInt(parts[0], 10), mes = parseInt(parts[1], 10) - 1, agora = new Date();
    if (ano > agora.getFullYear() || (ano === agora.getFullYear() && mes > agora.getMonth())) {
      ano = agora.getFullYear(); mes = agora.getMonth(); val = Att.mesAtualStr(); $("filtroMesAno").value = val;
    }
    return { ano: ano, mes: mes, ym: val };
  }
  function setMesSelecionado(ano, mes) {
    var d = new Date(ano, mes, 1), agora = new Date(), atual = new Date(agora.getFullYear(), agora.getMonth(), 1);
    if (d > atual) d = atual;
    $("filtroMesAno").value = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2);
    renderMensal();
  }
  $("btnMesAnt").addEventListener("click", function () { var m = getMesSelecionado(); setMesSelecionado(m.ano, m.mes - 1); });
  $("btnMesProx").addEventListener("click", function () { var m = getMesSelecionado(); setMesSelecionado(m.ano, m.mes + 1); });
  $("btnMesPrevArrow").addEventListener("click", function () { var m = getMesSelecionado(); setMesSelecionado(m.ano, m.mes - 1); });
  $("btnMesNextArrow").addEventListener("click", function () { var m = getMesSelecionado(); setMesSelecionado(m.ano, m.mes + 1); });
  $("btnMesHoje").addEventListener("click", function () { var now = new Date(); setMesSelecionado(now.getFullYear(), now.getMonth()); });
  ["filtroMesAno", "filtroTriboMensal", "filtroNacaoMensal", "filtroPartMensal", "filtroRespMensal", "filtroCorMensal"].forEach(function (id) {
    $(id).addEventListener("input", renderMensal);
    $(id).addEventListener("change", renderMensal);
  });

  function mensalDiasGrid(ano, mes) {
    var first = new Date(ano, mes, 1), startOffset = (first.getDay() + 6) % 7;
    var startDate = new Date(ano, mes, 1 - startOffset), last = new Date(ano, mes + 1, 0);
    var totalCells = Math.ceil((startOffset + last.getDate()) / 7) * 7, days = [];
    for (var i = 0; i < totalCells; i++) {
      var d = new Date(startDate); d.setDate(startDate.getDate() + i);
      days.push({ iso: Att.hojeStr(d), dayNum: d.getDate(), inMonth: d.getMonth() === mes });
    }
    return days;
  }

  function mensalParticipantesFiltrados() {
    var m = getMesSelecionado(), monthDays = mensalDiasGrid(m.ano, m.mes).filter(function (d) { return d.inMonth; }).map(function (d) { return d.iso; });
    var tf = $("filtroTriboMensal").value, nf = $("filtroNacaoMensal").value, pf = $("filtroPartMensal").value;
    var rf = $("filtroRespMensal").value, cf = $("filtroCorMensal").value, map = presencaMap();
    return db.participantes.filter(function (p) {
      if (tf && p.tribo !== tf) return false;
      if (nf && (p.nacao || "") !== nf) return false;
      if (pf && p.id !== pf) return false;
      if (rf) {
        var hasR = monthDays.some(function (iso) {
          var arr = map[p.id + "|" + iso] || [], just = Att.getJustificativa(db, p.id, iso);
          return arr.some(function (pr) { return Att.respNome(pr) === rf; }) || (just && Att.respNome(just) === rf);
        });
        if (!hasR) return false;
      }
      if (cf) {
        var hasC = monthDays.some(function (iso) { return Att.getCellInfo(db, p, iso, map[p.id + "|" + iso] || []).cor === cf; });
        if (!hasC) return false;
      }
      return true;
    }).slice().sort(function (a, b) { return a.nome.localeCompare(b.nome); });
  }

  function renderMensal() {
    var m = getMesSelecionado();
    $("mensalTitulo").textContent = Att.MESES[m.mes].charAt(0).toUpperCase() + Att.MESES[m.mes].slice(1) + " de " + m.ano;
    var grid = $("mensalGrid"); grid.innerHTML = "";
    Att.DIAS.forEach(function (dNome) {
      var h = document.createElement("div"); h.className = "teams-cal-hdr"; h.textContent = dNome; grid.appendChild(h);
    });
    var days = mensalDiasGrid(m.ano, m.mes), list = mensalParticipantesFiltrados(), map = presencaMap(), hoje = Att.hojeStr();
    days.forEach(function (cell) {
      var box = document.createElement("div");
      var noMeeting = cell.inMonth && !Att.isScheduledMeetingDay(db, cell.iso) && !Att.isExtraMeetingDay(db, cell.iso);
      box.className = "teams-day" + (cell.inMonth ? "" : " other-month") + (cell.iso === hoje ? " is-today" : "") + (noMeeting ? " no-meeting-day" : "");
      var top = document.createElement("div"); top.className = "teams-day-top";
      var num = document.createElement("span"); num.className = "teams-day-num"; num.textContent = cell.dayNum; top.appendChild(num);

      if (cell.inMonth) {
        var sched = Att.isScheduledMeetingDay(db, cell.iso), ext = Att.isExtraMeetingDay(db, cell.iso);
        if (sched || ext) {
          var tag = document.createElement("span"); tag.className = "teams-meeting-tag" + (ext ? " extra" : "");
          tag.textContent = (ext ? "[Extra] " : "") + (db.preferencias.nomeReuniao || "Reunião");
          top.appendChild(tag);
        }
      }
      box.appendChild(top);

      if (cell.inMonth) {
        var evList = document.createElement("div"); evList.className = "teams-ev-list";
        list.forEach(function (p) {
          var arr = map[p.id + "|" + cell.iso] || [], info = Att.getCellInfo(db, p, cell.iso, arr);
          var btn = document.createElement("button"); btn.type = "button"; btn.className = "teams-ev " + info.cor;
          btn.title = p.nome + " — " + info.label + (info.just ? " (" + info.just.texto + ")" : "");
          var spN = document.createElement("span"); spN.className = "nm"; spN.textContent = p.nome;
          var spS = document.createElement("span"); spS.textContent = info.short || "•";
          btn.appendChild(spN); btn.appendChild(spS);
          btn.addEventListener("click", function () { abrirDetalhe(p, cell.iso); });
          evList.appendChild(btn);
        });
        box.appendChild(evList);
      }
      grid.appendChild(box);
    });
    $("mensalEmpty").hidden = list.length > 0;
  }

  /* PRESENÇAS (TABELA EM LINHA) */
  function filteredPresencas() {
    var q = $("buscaPres").value.trim().toLowerCase(), de = $("filtroDe").value, ate = $("filtroAte").value;
    var tf = $("filtroTriboPres").value, nf = $("filtroNacaoPres").value, rf = $("filtroResp").value, sf = $("filtroStatusPres").value;
    return Att.registrosUnificados(db).filter(function (pr) {
      var part = partById(pr.participanteId), nome = part ? part.nome : "";
      if (pr.data > Att.hojeStr()) return false;
      if (q && nome.toLowerCase().indexOf(q) === -1 && String(pr.codigo).toLowerCase().indexOf(q) === -1) return false;
      if (de && pr.data < de) return false;
      if (ate && pr.data > ate) return false;
      if (tf && (!part || part.tribo !== tf)) return false;
      if (nf && (!part || (part.nacao || "") !== nf)) return false;
      if (rf && pr.responsavel !== rf) return false;
      if (sf && pr.status !== sf) return false;
      return true;
    }).sort(function (a, b) { return (b.data + " " + (b.hora || "")).localeCompare(a.data + " " + (a.hora || "")); });
  }

  function renderPresencas() {
    var list = filteredPresencas(), body = $("presBody"); body.innerHTML = "";
    $("presResumo").textContent = list.length + (list.length === 1 ? " registro encontrado" : " registros encontrados");
    list.forEach(function (pr) {
      var part = partById(pr.participanteId), tr = document.createElement("tr");
      var td1 = document.createElement("td"); td1.dataset.lbl = "Data"; td1.textContent = Att.fmtData(pr.data);
      var td2 = document.createElement("td"); td2.dataset.lbl = "Hora"; td2.textContent = pr.hora || "—";
      var td3 = document.createElement("td"); td3.dataset.lbl = "Participante"; td3.textContent = part ? part.nome : "(excluído)";
      var td4 = document.createElement("td"); td4.dataset.lbl = "Código"; td4.className = "mono"; td4.textContent = pr.codigo;
      var td5 = document.createElement("td"); td5.dataset.lbl = "Tribo"; td5.textContent = part ? part.tribo : "—";
      var td6 = document.createElement("td"); td6.dataset.lbl = "Responsável"; td6.textContent = pr.responsavel;
      var td7 = document.createElement("td"); td7.dataset.lbl = "Status / Tipo";
      var sp = document.createElement("span");
      sp.className = "chip" + (pr.status === "Justificativa" ? " chip-warn" : "");
      sp.textContent = pr.status;
      td7.appendChild(sp);
      var td8 = document.createElement("td"); td8.dataset.lbl = "No dia"; td8.textContent = pr.just ? "Just.: " + pr.just : (pr.obs || "—");
      var td9 = document.createElement("td");
      if (pr.kind !== "falta") {
        var del = document.createElement("button"); del.type = "button"; del.className = "btn btn-danger btn-sm"; del.textContent = "Excluir";
        del.addEventListener("click", function () {
          askConfirm("Excluir registro", "Remover este registro?", function () {
            if (pr.kind === "presenca") db.presencas = db.presencas.filter(function (x) { return x.id !== pr.id; });
            if (pr.kind === "justificativa") db.justificativas = db.justificativas.filter(function (x) { return x.id !== pr.id; });
            persistDb().then(function () { renderAll(); toast("Registro removido."); });
          });
        });
        td9.appendChild(del);
      }
      tr.appendChild(td1); tr.appendChild(td2); tr.appendChild(td3); tr.appendChild(td4); tr.appendChild(td5);
      tr.appendChild(td6); tr.appendChild(td7); tr.appendChild(td8); tr.appendChild(td9);
      body.appendChild(tr);
    });
    $("presEmpty").hidden = list.length > 0;
  }
  ["buscaPres", "filtroDe", "filtroAte", "filtroTriboPres", "filtroNacaoPres", "filtroResp", "filtroStatusPres"].forEach(function (id) {
    $(id).addEventListener("input", renderPresencas);
    $(id).addEventListener("change", renderPresencas);
  });
  $("btnLimparFiltrosPres").addEventListener("click", function () {
    ["buscaPres", "filtroDe", "filtroAte", "filtroTriboPres", "filtroNacaoPres", "filtroResp", "filtroStatusPres"].forEach(function (id) { $(id).value = ""; });
    renderPresencas();
  });

  $("btnManual").addEventListener("click", function () {
    if (!db.participantes.length) { toast("Cadastre participantes antes."); return; }
    var sel = $("mPart"); sel.innerHTML = "";
    db.participantes.slice().sort(function (a, b) { return a.nome.localeCompare(b.nome); }).forEach(function (p) {
      var o = document.createElement("option"); o.value = p.id; o.textContent = p.nome + " (" + p.codigo + ")"; sel.appendChild(o);
    });
    $("mData").value = Att.hojeStr(); $("mHora").value = Att.horaStr(); $("mResp").value = currentAdminUser || "Admin";
    openModal("modalManual");
  });
  $("formManual").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var p = partById($("mPart").value);
    if (!p) return;
    var data = $("mData").value || Att.hojeStr();
    refreshDbFromServer().then(function () {
      if (Att.temPresencaNoDia(db, p.id, data)) {
        toast("Presença já registrada neste dia.");
        return;
      }
      db.presencas.push({
        id: Att.uid(), participanteId: p.id, codigo: p.codigo, data: data,
        hora: $("mHora").value || Att.horaStr(), responsavel: $("mResp").value.trim() || currentAdminUser || "Admin",
        reuniao: db.preferencias.nomeReuniao || "Reunião Geral"
      });
      persistDb().then(function () { closeModal($("modalManual")); renderAll(); toast("Presença adicionada."); });
    });
  });

  /* PREFERÊNCIAS (REUNIÕES, AJUSTES, CADASTROS BASE, USUÁRIOS CRUD, REDE E LOCALIZAÇÃO) */
  var prefSubTabAtual = "reunioes";
  function setPrefSubTab(w) {
    prefSubTabAtual = w;
    var mapIds = {
      reunioes: ["subTabReunioes", "subPanelReunioes"],
      ajustes: ["subTabAjustes", "subPanelAjustes"],
      cadastros: ["subTabCadastros", "subPanelCadastros"],
      usuarios: ["subTabUsuarios", "subPanelUsuarios"],
      rede: ["subTabRede", "subPanelRede"]
    };
    Object.keys(mapIds).forEach(function (k) {
      var pair = mapIds[k];
      if ($(pair[0])) $(pair[0]).setAttribute("aria-selected", k === w ? "true" : "false");
      if ($(pair[1])) $(pair[1]).hidden = k !== w;
    });
    if (w === "usuarios") renderUsuariosAdmin();
    if (w === "rede") renderRegistrosRede();
  }
  $("subTabReunioes").addEventListener("click", function () { setPrefSubTab("reunioes"); });
  $("subTabAjustes").addEventListener("click", function () { setPrefSubTab("ajustes"); });
  $("subTabCadastros").addEventListener("click", function () { setPrefSubTab("cadastros"); });
  $("subTabUsuarios").addEventListener("click", function () { setPrefSubTab("usuarios"); });
  $("subTabRede").addEventListener("click", function () { setPrefSubTab("rede"); });

  function renderPreferencias() {
    var pref = db.preferencias;
    setPrefSubTab(prefSubTabAtual);
    $("prefNomeReuniao").value = pref.nomeReuniao || "Reunião Geral";
    $("prefDiaSemana").value = String(pref.diaSemana);
    $("prefRepetir").value = pref.repetir ? "sim" : "nao";
    $("prefAjusteDataLivreValor").max = Att.hojeStr();

    renderAjustesData();
    renderAjustesHistorico();
    renderConfiguracoesHistorico();

    var boxT = $("listaTribosPref"); boxT.innerHTML = "";
    tribos().forEach(function (t) {
      var pill = document.createElement("span"); pill.className = "tag-pill";
      var sp = document.createElement("span"); sp.textContent = t;
      var del = document.createElement("button"); del.type = "button"; del.textContent = "×";
      del.addEventListener("click", function () {
        db.tribos = db.tribos.filter(function (x) { return x !== t; });
        persistDb().then(function () { renderAll(); renderPreferencias(); toast("Tribo removida."); });
      });
      pill.appendChild(sp); pill.appendChild(del); boxT.appendChild(pill);
    });

    var boxN = $("listaNacoesPref"); boxN.innerHTML = "";
    nacoes().forEach(function (n) {
      var pill = document.createElement("span"); pill.className = "tag-pill";
      var sp = document.createElement("span"); sp.textContent = n;
      var del = document.createElement("button"); del.type = "button"; del.textContent = "×";
      del.addEventListener("click", function () {
        db.nacoes = db.nacoes.filter(function (x) { return x !== n; });
        persistDb().then(function () { renderAll(); renderPreferencias(); toast("Nação removida."); });
      });
      pill.appendChild(sp); pill.appendChild(del); boxN.appendChild(pill);
    });
  }

  function salvarConfiguracaoReuniao(nome, dia, repetir) {
    var pref = db.preferencias, hoje = Att.hojeStr();
    if (!pref.datasExcecao) pref.datasExcecao = {};
    if (!Array.isArray(pref.historicoAjustes)) pref.historicoAjustes = [];
    var cfg = pref.historicoAjustes.filter(function (h) { return h.tipo === "configuracao"; })[0];
    var antigas = cfg && Array.isArray(cfg.datasRetroativas) ? cfg.datasRetroativas : [];
    antigas.forEach(function (dt) {
      var ex = pref.datasExcecao[dt];
      if (ex && ex.origem === "configuracao") delete pref.datasExcecao[dt];
    });
    var novas = [];
    var inicio = new Date(); inicio.setHours(0, 0, 0, 0); inicio.setDate(inicio.getDate() - ((inicio.getDay() + 6) % 7));
    for (var i = 0; i < 7; i++) {
      var day = new Date(inicio); day.setDate(inicio.getDate() + i);
      var iso = Att.hojeStr(day);
      if (iso > hoje || day.getDay() !== Number(dia)) continue;
      var ajusteManual = pref.datasExcecao[iso] && pref.datasExcecao[iso].origem === "ajuste";
      if (!ajusteManual) {
        pref.datasExcecao[iso] = { tipo: "reuniao", origem: "configuracao" };
        novas.push(iso);
      }
    }
    if (!cfg) { cfg = { id: "config-reuniao", tipo: "configuracao" }; pref.historicoAjustes.push(cfg); }
    cfg.data = hoje; cfg.aplicadoEm = hoje; cfg.nome = nome; cfg.diaSemana = Number(dia); cfg.repetir = !!repetir; cfg.datasRetroativas = novas;
    pref.nomeReuniao = nome; pref.diaSemana = Number(dia); pref.repetir = !!repetir; pref.inicioVigencia = "";
    if (repetir) pref.semanasExcecao = {};
  }

  $("btnSalvarPrefReuniao").addEventListener("click", function () {
    var nome = $("prefNomeReuniao").value.trim(), dia = parseInt($("prefDiaSemana").value, 10), repetir = $("prefRepetir").value === "sim";
    if (!nome) { toast("Informe o nome da reunião."); return; }
    salvarConfiguracaoReuniao(nome, dia, repetir);
    persistDb().then(function () { renderAll(); renderPreferencias(); toast("Configuração salva e replicada."); });
  });

  var ajusteEditandoId = null, ajusteSelecionados = {};
  function datasPresencaExtraDisponiveis() {
    var set = {};
    db.presencas.forEach(function (pr) { if (pr.data <= Att.hojeStr() && !Att.isScheduledMeetingDay(db, pr.data)) set[pr.data] = true; });
    return Object.keys(set).sort();
  }
  function renderAjustesData() {
    var box = $("prefAjusteDiasAzuis"); if (!box) return; box.innerHTML = "";
    var dates = datasPresencaExtraDisponiveis();
    if (!dates.length) { var empty = document.createElement("span"); empty.style.color = "var(--muted)"; empty.textContent = "Nenhum dia azul disponível."; box.appendChild(empty); return; }
    dates.forEach(function (dt) {
      var label = document.createElement("label"); label.className = "ajuste-dia-azul";
      var cb = document.createElement("input"); cb.type = "checkbox"; cb.value = dt; cb.checked = !!ajusteSelecionados[dt];
      cb.addEventListener("change", function () { if (cb.checked) ajusteSelecionados[dt] = true; else delete ajusteSelecionados[dt]; });
      var txt = document.createElement("span"); txt.textContent = Att.fmtData(dt);
      label.appendChild(cb); label.appendChild(txt); box.appendChild(label);
    });
  }
  function renderAjustesHistorico() {
    var box = $("prefAjustesHistorico"); if (!box) return; box.innerHTML = "";
    var hist = (db.preferencias.historicoAjustes || []).filter(function (h) { return h.tipo === "data" || h.tipo === "semana"; }).slice().reverse();
    if (!hist.length) { box.textContent = "Nenhum ajuste registrado."; return; }
    hist.slice(0, 100).forEach(function (h) {
      var row = document.createElement("div"); row.className = "exc-item";
      var sp = document.createElement("span");
      sp.textContent = (h.tipo === "semana" ? "Semana " : "Data ") + Att.fmtData(h.data) + " · Reunião realizada · aplicado em " + Att.fmtData(h.aplicadoEm);
      row.appendChild(sp);
      if (h.tipo === "data") {
        var acts = document.createElement("span"); acts.style.cssText = "display:flex;gap:6px;flex-wrap:wrap";
        var edit = document.createElement("button"); edit.type = "button"; edit.className = "btn btn-ghost btn-sm"; edit.textContent = "Alterar";
        edit.addEventListener("click", function () {
          ajusteEditandoId = h.id; ajusteSelecionados = {}; toast("Selecione a nova data e clique em Salvar alteração.");
          $("btnAplicarAjusteData").textContent = "Salvar alteração"; renderAjustesData();
        });
        var del = document.createElement("button"); del.type = "button"; del.className = "btn btn-danger btn-sm"; del.textContent = "Excluir";
        del.addEventListener("click", function () {
          delete db.preferencias.datasExcecao[h.data];
          db.preferencias.historicoAjustes = db.preferencias.historicoAjustes.filter(function (x) { return x.id !== h.id; });
          persistDb().then(function () { renderAll(); renderPreferencias(); setPrefSubTab("ajustes"); toast("Ajuste excluído."); });
        });
        acts.appendChild(edit); acts.appendChild(del); row.appendChild(acts);
      }
      box.appendChild(row);
    });
  }
  function renderConfiguracoesHistorico() {
    var box = $("prefConfiguracoesHistorico"); if (!box) return; box.innerHTML = "";
    var hist = (db.preferencias.historicoAjustes || []).filter(function (h) { return h.tipo === "configuracao"; }).slice().reverse();
    if (!hist.length) { box.textContent = "Nenhuma alteração de configuração registrada."; return; }
    hist.forEach(function (h) {
      var row = document.createElement("div"); row.className = "exc-item";
      row.textContent = "Configuração da reunião · " + (h.nome || "") + " · " + (h.repetir ? "repetir semanalmente" : "não repetir") + " · alterada em " + Att.fmtData(h.aplicadoEm);
      box.appendChild(row);
    });
  }

  $("prefAjusteDataLivre").addEventListener("change", function () {
    var livre = this.checked;
    $("prefAjusteDataLivreValor").disabled = !livre;
    if (livre) { ajusteSelecionados = {}; $("prefAjusteTodos").checked = false; renderAjustesData(); }
  });
  $("prefAjusteTodos").addEventListener("change", function () {
    var all = this.checked; ajusteSelecionados = {};
    if (all) datasPresencaExtraDisponiveis().forEach(function (dt) { ajusteSelecionados[dt] = true; });
    renderAjustesData();
  });
  $("btnAplicarAjusteData").addEventListener("click", function () {
    var livre = $("prefAjusteDataLivre").checked;
    var dates = livre ? [$("prefAjusteDataLivreValor").value] : Object.keys(ajusteSelecionados).sort();
    if (!dates[0]) { toast(livre ? "Informe uma data retroativa." : "Selecione um dia azul ou marque todos."); return; }
    if (dates.some(function (dt) { return dt > Att.hojeStr(); })) { toast("A data livre precisa ser retroativa."); return; }
    if (ajusteEditandoId) {
      var hEdit = (db.preferencias.historicoAjustes || []).filter(function (x) { return x.id === ajusteEditandoId; })[0];
      if (hEdit) {
        delete db.preferencias.datasExcecao[hEdit.data];
        hEdit.data = dates[0]; hEdit.aplicadoEm = Att.hojeStr();
        db.preferencias.datasExcecao[dates[0]] = { tipo: "reuniao", ajusteId: hEdit.id, origem: "ajuste" };
      }
      ajusteEditandoId = null;
    } else {
      dates.forEach(function (dt) {
        var cur = db.preferencias.datasExcecao[dt];
        if (!cur || cur.origem !== "ajuste" || cur.tipo !== "reuniao") {
          var id = Att.uid();
          db.preferencias.datasExcecao[dt] = { tipo: "reuniao", ajusteId: id, origem: "ajuste" };
          db.preferencias.historicoAjustes.push({ id: id, tipo: "data", data: dt, acao: "reuniao", aplicadoEm: Att.hojeStr() });
        }
      });
    }
    ajusteSelecionados = {}; $("prefAjusteTodos").checked = false; $("prefAjusteDataLivre").checked = false;
    $("prefAjusteDataLivreValor").value = ""; $("prefAjusteDataLivreValor").disabled = true;
    $("btnAplicarAjusteData").textContent = "Adicionar ajuste";
    persistDb().then(function () { renderAll(); renderPreferencias(); setPrefSubTab("ajustes"); toast("Ajuste adicionado."); });
  });

  $("btnAddTribo").addEventListener("click", function () {
    var val = $("novaTriboInput").value.trim(); if (!val) return;
    if (db.tribos.some(function (x) { return x.toLowerCase() === val.toLowerCase(); })) { toast("Tribo já cadastrada."); return; }
    db.tribos.push(val); $("novaTriboInput").value = "";
    persistDb().then(function () { renderAll(); renderPreferencias(); toast("Tribo adicionada."); });
  });
  $("btnAddNacao").addEventListener("click", function () {
    var val = $("novaNacaoInput").value.trim(); if (!val) return;
    if (db.nacoes.some(function (x) { return x.toLowerCase() === val.toLowerCase(); })) { toast("Nação já cadastrada."); return; }
    db.nacoes.push(val); $("novaNacaoInput").value = "";
    persistDb().then(function () { renderAll(); renderPreferencias(); toast("Nação adicionada."); });
  });

  /* SUBABA USUÁRIOS (CRUD NO SUPABASE) */
  var editingUserId = null;
  function resetUserForm() {
    editingUserId = null;
    $("usrFormTitle").textContent = "Novo Usuário Administrador";
    $("usrNome").value = "";
    $("usrSenha").value = "";
    $("usrSenha").placeholder = "Mínimo 6 caracteres";
    $("usrAtivo").value = "true";
    $("btnUsrCancelar").hidden = true;
  }
  function renderUsuariosAdmin() {
    var box = $("listaUsuariosAdmin");
    if (!box) return;
    box.innerHTML = '<div style="color:var(--muted)">Carregando usuários...</div>';
    global.AuthService.listUsers().then(function (users) {
      box.innerHTML = "";
      if (!users.length) { box.textContent = "Nenhum usuário encontrado."; return; }
      users.forEach(function (u) {
        var row = document.createElement("div"); row.className = "exc-item";
        var info = document.createElement("span");
        info.innerHTML = "<strong>" + Sec.escHtml(u.username) + "</strong> · " +
          (u.ativo ? '<span class="chip">Ativo</span>' : '<span class="chip chip-warn">Inativo</span>');
        var acts = document.createElement("span"); acts.style.cssText = "display:flex;gap:6px;flex-wrap:wrap";
        var ed = document.createElement("button"); ed.type = "button"; ed.className = "btn btn-ghost btn-sm"; ed.textContent = "Editar";
        ed.addEventListener("click", function () {
          editingUserId = u.id;
          $("usrFormTitle").textContent = "Editar Usuário: " + u.username;
          $("usrNome").value = u.username;
          $("usrSenha").value = "";
          $("usrSenha").placeholder = "Deixe em branco para manter a senha atual";
          $("usrAtivo").value = u.ativo ? "true" : "false";
          $("btnUsrCancelar").hidden = false;
        });
        var del = document.createElement("button"); del.type = "button"; del.className = "btn btn-danger btn-sm"; del.textContent = "Excluir";
        del.addEventListener("click", function () {
          askConfirm("Excluir usuário", "Remover o acesso de " + u.username + "?", function () {
            global.AuthService.deleteUser(u.id).then(function (res) {
              if (!res.ok) { toast(res.error || "Não foi possível excluir."); return; }
              toast("Usuário excluído."); renderUsuariosAdmin();
            });
          });
        });
        acts.appendChild(ed); acts.appendChild(del);
        row.appendChild(info); row.appendChild(acts);
        box.appendChild(row);
      });
    }).catch(function (err) {
      box.textContent = (err && err.message) || "Erro ao carregar usuários.";
    });
  }
  if ($("btnUsrCancelar")) $("btnUsrCancelar").addEventListener("click", resetUserForm);
  if ($("formUsuarioAdmin")) {
    $("formUsuarioAdmin").addEventListener("submit", function (ev) {
      ev.preventDefault();
      var uname = $("usrNome").value.trim(), pwd = $("usrSenha").value, ativo = $("usrAtivo").value === "true";
      if (!uname) { toast("Informe o nome de usuário."); return; }
      var req = editingUserId
        ? global.AuthService.updateUser(editingUserId, uname, pwd, ativo)
        : global.AuthService.createUser(uname, pwd, ativo);
      req.then(function (res) {
        if (!res.ok) { toast(res.error || "Erro ao salvar usuário."); return; }
        toast(editingUserId ? "Usuário atualizado." : "Usuário criado.");
        resetUserForm();
        renderUsuariosAdmin();
      });
    });
  }

  /* SUBABA REDE E LOCALIZAÇÃO (DASHBOARD TABELA SIMPLES) */
  function renderRegistrosRede() {
    var body = $("redeBody");
    if (!body) return;
    body.innerHTML = '<tr><td colspan="7" style="color:var(--muted)">Carregando registros...</td></tr>';
    global.DbRepository.listNetworkLogs(250).then(function (rows) {
      body.innerHTML = "";
      $("redeEmpty").hidden = rows.length > 0;
      rows.forEach(function (r) {
        var tr = document.createElement("tr");
        var cells = [
          ["Data/Hora", Att.fmtData(r.data) + " " + (r.hora || "")],
          ["Participante", (r.participante_nome || "—") + (r.participante_codigo ? " (" + r.participante_codigo + ")" : "")],
          ["Tipo", r.tipo || "—"],
          ["Responsável", r.responsavel || "—"],
          ["IP", r.ip || "—"],
          ["Rede / Dispositivo", [r.rede, r.dispositivo].filter(Boolean).join(" · ") || "—"],
          ["Localização", r.localizacao || "—"]
        ];
        cells.forEach(function (pair, idx) {
          var td = document.createElement("td");
          td.dataset.lbl = pair[0];
          if (idx === 6 && r.latitude != null && r.longitude != null) {
            var a = document.createElement("a");
            a.href = "https://maps.google.com/?q=" + r.latitude + "," + r.longitude;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            a.textContent = pair[1] + " (Ver mapa)";
            td.appendChild(a);
          } else {
            td.textContent = pair[1];
          }
          tr.appendChild(td);
        });
        body.appendChild(tr);
      });
    }).catch(function () {
      body.innerHTML = '<tr><td colspan="7" style="color:var(--danger)">Erro ao carregar registros de rede.</td></tr>';
    });
  }
  if ($("btnAtualizarRede")) $("btnAtualizarRede").addEventListener("click", renderRegistrosRede);

  /* EXPORTAÇÕES EXCEL / CSV / PDF A4 */
  var pdfBuilderPending = null;
  function askPdfOrientation(builderFn) { pdfBuilderPending = builderFn; openModal("modalPdfOrient"); }
  $("btnPdfRetrato").addEventListener("click", function () { closeModal($("modalPdfOrient")); if (pdfBuilderPending) { var fn = pdfBuilderPending; pdfBuilderPending = null; fn("retrato"); } });
  $("btnPdfPaisagem").addEventListener("click", function () { closeModal($("modalPdfOrient")); if (pdfBuilderPending) { var fn = pdfBuilderPending; pdfBuilderPending = null; fn("paisagem"); } });

  function diasExportaveis(dias) {
    var hoje = Att.hojeStr();
    return dias.filter(function (iso) { return iso <= hoje && (Att.isScheduledMeetingDay(db, iso) || Att.isExtraMeetingDay(db, iso)); });
  }
  function textoExportacaoCelula(info, arr) {
    if (info.cor === "verde" || info.cor === "azul") return arr.length + "x (" + arr.map(function (pr) { return (pr.hora || "--:--") + " " + Att.respNome(pr); }).join("; ") + ")";
    if (info.cor === "amarelo" || info.cor === "laranja") return "JUST (" + (info.just ? info.just.texto : "") + ")";
    if (info.cor === "vermelho" || info.cor === "vinho") return "FALTA";
    return info.label || "-";
  }
  function buildSemanaRows() {
    var dias = diasExportaveis(semanaDias()), list = semanaParticipantesFiltrados(), map = presencaMap();
    var header = ["Participante", "Codigo", "Tribo", "Nacao"].concat(dias.map(function (iso) { return Att.fmtData(iso); })).concat(["Presencas", "Faltas"]);
    var rows = [header], totDias = dias.map(function () { return 0; }), totGeral = 0, totFaltas = 0;
    list.forEach(function (p) {
      var linha = [p.nome, p.codigo, p.tribo || "", p.nacao || ""], presC = 0, faltC = 0;
      dias.forEach(function (iso, i) {
        var arr = map[p.id + "|" + iso] || [], info = Att.getCellInfo(db, p, iso, arr);
        if (info.cor === "verde" || info.cor === "azul") { presC += arr.length; totDias[i] += arr.length; }
        if (info.cor === "vermelho" || info.cor === "vinho") faltC++;
        linha.push(textoExportacaoCelula(info, arr));
      });
      totGeral += presC; totFaltas += faltC; linha.push(presC, faltC); rows.push(linha);
    });
    rows.push(["TOTAL", "", "", ""].concat(totDias).concat([totGeral, totFaltas]));
    return rows;
  }
  function buildMensalRows() {
    var m = getMesSelecionado(), monthDays = diasExportaveis(mensalDiasGrid(m.ano, m.mes).filter(function (d) { return d.inMonth; }).map(function (d) { return d.iso; }));
    var list = mensalParticipantesFiltrados(), map = presencaMap();
    var header = ["Participante", "Codigo", "Tribo", "Nacao"].concat(monthDays.map(function (iso) { return Att.fmtData(iso); })).concat(["Presencas", "Faltas"]);
    var rows = [header], totDias = monthDays.map(function () { return 0; }), totG = 0, totF = 0;
    list.forEach(function (p) {
      var linha = [p.nome, p.codigo, p.tribo || "", p.nacao || ""], presC = 0, faltC = 0;
      monthDays.forEach(function (iso, i) {
        var arr = map[p.id + "|" + iso] || [], info = Att.getCellInfo(db, p, iso, arr);
        if (info.cor === "verde" || info.cor === "azul") { presC += arr.length; totDias[i] += arr.length; }
        if (info.cor === "vermelho" || info.cor === "vinho") faltC++;
        linha.push(textoExportacaoCelula(info, arr));
      });
      totG += presC; totF += faltC; linha.push(presC, faltC); rows.push(linha);
    });
    rows.push(["TOTAL", "", "", ""].concat(totDias).concat([totG, totF]));
    return rows;
  }
  function buildPresencasRows() {
    var list = filteredPresencas(), rows = [["Data", "Hora", "Participante", "Codigo", "Tribo", "Nacao", "Responsavel", "Status", "Detalhes"]];
    list.forEach(function (pr) {
      var part = partById(pr.participanteId);
      rows.push([Att.fmtData(pr.data), pr.hora || "-", part ? part.nome : "(excluido)", pr.codigo || "", part ? part.tribo : "-", part ? (part.nacao || "") : "-", pr.responsavel, pr.status, pr.just || pr.obs || ""]);
    });
    return rows;
  }

  $("btnExcelSemana").addEventListener("click", function () { Att.baixarBlob(Att.gerarExcelBlob([{ nome: "Planilha Semanal", linhas: buildSemanaRows(), totalUltima: true }]), "planilha-semanal-" + semanaDias()[0] + ".xls"); toast("Excel baixado."); });
  $("btnCsvSemana").addEventListener("click", function () { Att.baixarBlob(Att.gerarCsvBlob(buildSemanaRows()), "planilha-semanal-" + semanaDias()[0] + ".csv"); toast("CSV baixado."); });
  $("btnPdfSemana").addEventListener("click", function () { askPdfOrientation(function (o) { var r = buildSemanaRows(); Att.baixarBlob(Att.gerarPdfBlobA4(["Planilha Semanal (" + $("semanaTitulo").textContent + ")"].concat(r.map(function (x) { return x.join(" | "); })), o), "planilha-semanal-" + semanaDias()[0] + ".pdf"); toast("PDF baixado."); }); });

  $("btnExcelMensal").addEventListener("click", function () { var m = getMesSelecionado(); Att.baixarBlob(Att.gerarExcelBlob([{ nome: "Planilha Mensal", linhas: buildMensalRows(), totalUltima: true }]), "planilha-mensal-" + m.ym + ".xls"); toast("Excel baixado."); });
  $("btnCsvMensal").addEventListener("click", function () { var m = getMesSelecionado(); Att.baixarBlob(Att.gerarCsvBlob(buildMensalRows()), "planilha-mensal-" + m.ym + ".csv"); toast("CSV baixado."); });
  $("btnPdfMensal").addEventListener("click", function () { askPdfOrientation(function (o) { var m = getMesSelecionado(), r = buildMensalRows(); Att.baixarBlob(Att.gerarPdfBlobA4(["Planilha Mensal (" + $("mensalTitulo").textContent + ")"].concat(r.map(function (x) { return x.join(" | "); })), o), "planilha-mensal-" + m.ym + ".pdf"); toast("PDF baixado."); }); });

  $("btnExcelPres").addEventListener("click", function () { Att.baixarBlob(Att.gerarExcelBlob([{ nome: "Presencas", linhas: buildPresencasRows(), totalUltima: false }]), "presencas-" + Att.hojeStr() + ".xls"); toast("Excel baixado."); });
  $("btnCsvPres").addEventListener("click", function () { Att.baixarBlob(Att.gerarCsvBlob(buildPresencasRows()), "presencas-" + Att.hojeStr() + ".csv"); toast("CSV baixado."); });
  $("btnPdfPres").addEventListener("click", function () { askPdfOrientation(function (o) { var r = buildPresencasRows(); Att.baixarBlob(Att.gerarPdfBlobA4(["Dashboard de Presencas"].concat(r.map(function (x) { return x.join(" | "); })), o), "presencas-" + Att.hojeStr() + ".pdf"); toast("PDF baixado."); }); });

  function renderAll() {
    fillAllSelects();
    renderStats();
    renderParticipantes();
    renderPresencas();
    renderSemana();
    renderMensal();
  }

  /* INICIALIZAÇÃO */
  global.UiHelpers.initModalClosers();
  global.UiHelpers.initFotoControls();
  updateConnPill();
  global.AuthService.validateSession().then(function (ok) {
    logged = ok;
    if (ok) showApp();
    else showHome();
  });
})(window);
