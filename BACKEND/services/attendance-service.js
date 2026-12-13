/**
 * CAMADA BACKEND — Regras de Negócio de Presença, Cores, Datas e Exportações
 */
(function (global) {
  "use strict";

  var DIAS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
  var MESES = [
    "janeiro", "fevereiro", "março", "abril", "maio", "junho",
    "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"
  ];

  function hojeStr(d) {
    d = d || new Date();
    var m = ("0" + (d.getMonth() + 1)).slice(-2);
    var dd = ("0" + d.getDate()).slice(-2);
    return d.getFullYear() + "-" + m + "-" + dd;
  }

  function horaStr(d) {
    d = d || new Date();
    return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }

  function mesAtualStr(d) {
    d = d || new Date();
    return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2);
  }

  function uid() {
    return "id-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }

  function fmtData(iso) {
    var p = String(iso || "").split("-");
    return p.length === 3 ? p[2] + "/" + p[1] + "/" + p[0] : iso;
  }

  function parseDataLocal(iso) {
    var p = String(iso || "").split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }

  function mondayOf(d) {
    var x = new Date(d.getTime());
    x.setHours(0, 0, 0, 0);
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
    return x;
  }

  function mondayIsoOf(iso) {
    return hojeStr(mondayOf(parseDataLocal(iso)));
  }

  function normalizeCode(raw) {
    var s = String(raw || "").trim().toUpperCase();
    var m = s.match(/PRES[-\s_]*0*(\d+)/i);
    if (m) return "PRES-" + ("000" + parseInt(m[1], 10)).slice(-4);
    if (/^\d+$/.test(s)) return "PRES-" + ("000" + parseInt(s, 10)).slice(-4);
    return s;
  }

  function initials(n) {
    var parts = String(n || "")
      .replace(/[()]/g, " ")
      .trim()
      .split(/\s+/)
      .filter(function (w) {
        return /[A-Za-zÀ-ÖØ-öø-ÿ0-9]/.test(w.charAt(0));
      });
    if (!parts[0]) return "?";
    return (parts[0].charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : "")).toUpperCase();
  }

  function idadeDe(p) {
    if (p && p.dataNascimento) {
      var nasc = new Date(p.dataNascimento + "T00:00:00");
      if (!isNaN(nasc.getTime())) {
        var h = new Date();
        var id = h.getFullYear() - nasc.getFullYear();
        var m = h.getMonth() - nasc.getMonth();
        if (m < 0 || (m === 0 && h.getDate() < nasc.getDate())) id--;
        if (id >= 0 && id <= 120) return id;
      }
    }
    return null;
  }

  function respNome(pr) {
    return pr && pr.responsavel && String(pr.responsavel).trim()
      ? String(pr.responsavel).trim()
      : "Não informado";
  }

  function respCurto(pr) {
    var f = respNome(pr);
    if (f === "Não informado") return "?";
    var first = f.replace(/[()]/g, " ").trim().split(/\s+/)[0] || f;
    return first.length > 9 ? first.slice(0, 9) : first;
  }

  function isScheduledMeetingDay(db, iso) {
    var pref = (db && db.preferencias) || {};
    var dateExc = pref.datasExcecao && pref.datasExcecao[iso];
    if (dateExc && dateExc.tipo === "sem_reuniao") return false;
    if (dateExc && dateExc.tipo === "reuniao") return true;
    var histData = (pref.historicoAjustes || []).some(function (h) {
      return h.tipo === "data" && h.data === iso && h.acao === "reuniao";
    });
    if (histData) return true;
    var wkKey = mondayIsoOf(iso);
    var exc = pref.semanasExcecao && pref.semanasExcecao[wkKey];
    if (exc) {
      if (exc.tipo === "sem_reuniao") return false;
      if (exc.tipo === "dia_custom") return exc.data === iso;
    }
    if (pref.inicioVigencia && iso < pref.inicioVigencia) return false;
    if (!pref.repetir) return false;
    var d = parseDataLocal(iso);
    return d.getDay() === Number(pref.diaSemana);
  }

  function isExtraMeetingDay(db, iso) {
    if (isScheduledMeetingDay(db, iso)) return false;
    return (
      db.presencas.some(function (pr) { return pr.data === iso; }) ||
      db.justificativas.some(function (j) { return j.data === iso; })
    );
  }

  function isRetroactiveRuleActive(db, iso) {
    var pref = (db && db.preferencias) || {};
    if (pref.datasExcecao && pref.datasExcecao[iso] && pref.datasExcecao[iso].tipo === "reuniao") return true;
    if (
      Array.isArray(pref.historicoAjustes) &&
      pref.historicoAjustes.some(function (h) {
        return h.tipo === "data" && h.data === iso && h.acao === "reuniao";
      })
    ) {
      return true;
    }
    return (
      Array.isArray(pref.historicoAjustes) &&
      pref.historicoAjustes.some(function (h) {
        return h.tipo === "configuracao";
      }) &&
      isScheduledMeetingDay(db, iso)
    );
  }

  function meetingNameForDay(db, iso) {
    if (isScheduledMeetingDay(db, iso) || isExtraMeetingDay(db, iso)) {
      return (db.preferencias && db.preferencias.nomeReuniao) || "Reunião Geral";
    }
    return "Sem reunião agendada";
  }

  function dataIsoSimples(raw) {
    var m = String(raw || "").match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : "";
  }

  function cadastroEfetivo(db, p) {
    if (!p) return "";
    var criado = dataIsoSimples(p.criadoEm);
    if (criado) return criado;
    var ds = [];
    db.presencas.forEach(function (pr) { if (pr.participanteId === p.id && pr.data) ds.push(dataIsoSimples(pr.data)); });
    db.justificativas.forEach(function (j) { if (j.participanteId === p.id && j.data) ds.push(dataIsoSimples(j.data)); });
    if (ds.length) {
      ds = ds.filter(Boolean).sort();
      if (!ds.length) return hojeStr();
      return ds[0];
    }
    return hojeStr();
  }

  function getJustificativa(db, partId, iso) {
    for (var i = 0; i < db.justificativas.length; i++) {
      if (db.justificativas[i].participanteId === partId && dataIsoSimples(db.justificativas[i].data) === iso) {
        return db.justificativas[i];
      }
    }
    return null;
  }

  function temPresencaNoDia(db, partId, iso) {
    return db.presencas.some(function (pr) {
      return pr.participanteId === partId && dataIsoSimples(pr.data) === dataIsoSimples(iso);
    });
  }

  function temJustificativaNoDia(db, partId, iso) {
    return db.justificativas.some(function (j) {
      return j.participanteId === partId && dataIsoSimples(j.data) === dataIsoSimples(iso);
    });
  }

  function getObsDia(db, partId, iso) {
    for (var i = 0; i < db.observacoesDia.length; i++) {
      if (db.observacoesDia[i].participanteId === partId && dataIsoSimples(db.observacoesDia[i].data) === iso) {
        return db.observacoesDia[i].texto || "";
      }
    }
    return "";
  }

  function setObsDia(db, partId, iso, texto) {
    var t = String(texto || "").trim();
    db.observacoesDia = db.observacoesDia.filter(function (x) {
      return !(x.participanteId === partId && x.data === iso);
    });
    if (t) db.observacoesDia.push({ participanteId: partId, data: iso, texto: t });
  }

  function getCellInfo(db, p, iso, presArr) {
    var hoje = hojeStr();
    var cad = cadastroEfetivo(db, p);
    var pres = presArr || db.presencas.filter(function (pr) { return pr.participanteId === p.id && pr.data === iso; });
    var just = getJustificativa(db, p.id, iso);
    var obsDia = getObsDia(db, p.id, iso);
    var scheduled = isScheduledMeetingDay(db, iso);
    var extra = isExtraMeetingDay(db, iso);
    var reuniao = meetingNameForDay(db, iso);

    if (cad && iso < cad) {
      return { cor: "cinza", label: "Sem cadastro", short: "n/c", pres: [], just: null, obsDia: "", reuniao: reuniao };
    }

    if (!scheduled && !extra) {
      if (just) {
        return { cor: "laranja", label: "Justificativa (dia fora da reunião)", short: "JUST", pres: pres, just: just, obsDia: obsDia, reuniao: reuniao };
      }
      if (iso > hoje) {
        return { cor: "cinza", label: "Futuro", short: "–", pres: pres, just: just, obsDia: obsDia, reuniao: reuniao };
      }
      return { cor: "branco", label: "Não é dia de reunião", short: "", pres: pres, just: just, obsDia: obsDia, reuniao: reuniao };
    }

    if (extra) {
      if (pres.length) {
        return { cor: "azul", label: "Presença (dia fora da reunião)", short: pres.length + "×", pres: pres, just: just, obsDia: obsDia, reuniao: reuniao };
      }
      if (just) {
        return { cor: "laranja", label: "Justificativa (dia fora da reunião)", short: "JUST", pres: pres, just: just, obsDia: obsDia, reuniao: reuniao };
      }
      return { cor: "vinho", label: "Falta (dia fora da reunião)", short: "✗", pres: pres, just: just, obsDia: obsDia, reuniao: reuniao };
    }

    if (pres.length) {
      return { cor: "verde", label: "Presença confirmada", short: pres.length + "×", pres: pres, just: just, obsDia: obsDia, reuniao: reuniao };
    }
    if (just) {
      return { cor: "amarelo", label: "Justificativa", short: "JUST", pres: pres, just: just, obsDia: obsDia, reuniao: reuniao };
    }
    if (iso > hoje) {
      return { cor: "cinza", label: "Futuro", short: "–", pres: pres, just: just, obsDia: obsDia, reuniao: reuniao };
    }
    return { cor: "vermelho", label: "Não deu presença", short: "✗", pres: pres, just: just, obsDia: obsDia, reuniao: reuniao };
  }

  function registrosUnificados(db) {
    var out = [], validos = {}, hoje = hojeStr();

    db.participantes.forEach(function (p) { validos[p.id] = cadastroEfetivo(db, p) || "0000-00-00"; });
    db.presencas.forEach(function (pr) {
      var dataRegistro = dataIsoSimples(pr.data);
      if (validos[pr.participanteId] && dataRegistro && dataRegistro < validos[pr.participanteId]) return;
      out.push({
        kind: "presenca", id: pr.id, data: dataRegistro || pr.data, hora: pr.hora || "", participanteId: pr.participanteId,
        codigo: pr.codigo || "", responsavel: respNome(pr),
        reuniao: pr.reuniao || db.preferencias.nomeReuniao || "",
        status: isScheduledMeetingDay(db, dataRegistro || pr.data) ? "Presença confirmada" : "Presença em dia extra",
        just: null, obs: getObsDia(db, pr.participanteId, pr.data)
      });
    });
    db.justificativas.forEach(function (j) {
      var dataRegistro = dataIsoSimples(j.data);
      if (validos[j.participanteId] && dataRegistro && dataRegistro < validos[j.participanteId]) return;
      out.push({
        kind: "justificativa", id: j.id, data: dataRegistro || j.data, hora: j.hora || "", participanteId: j.participanteId,
        codigo: j.codigo || "", responsavel: respNome(j),
        reuniao: j.reuniao || db.preferencias.nomeReuniao || "",
        status: "Justificativa", just: j.texto || "", obs: getObsDia(db, j.participanteId, j.data)
      });
    });

    var seen = {};
    out.forEach(function (r) { if (r.kind !== "falta") seen[r.participanteId + "|" + r.data] = 1; });
    db.participantes.forEach(function (p) {
      var start = validos[p.id] || cadastroEfetivo(db, p) || hoje;
      var d = parseDataLocal(start), fim = parseDataLocal(hoje);
      for (; d <= fim; d.setDate(d.getDate() + 1)) {
        var iso = hojeStr(d);
        if (!isScheduledMeetingDay(db, iso) || seen[p.id + "|" + iso]) continue;
        if (iso < validos[p.id]) continue;
        out.push({
          kind: "falta", id: "falta|" + p.id + "|" + iso, data: iso, hora: "", participanteId: p.id,
          codigo: p.codigo || "", responsavel: "—", reuniao: db.preferencias.nomeReuniao || "",
          status: "Falta", just: "", obs: ""
        });
      }
    });
    return out;
  }

  /* EXPORTAÇÕES: EXCEL, CSV E PDF A4 */
  function gerarExcelBlob(abas) {
    var escXml = global.AppSecurity.escXml;
    var xml = '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
      '<Styles><Style ss:ID="hdr"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#1D4ED8" ss:Pattern="Solid"/></Style>' +
      '<Style ss:ID="tot"><Font ss:Bold="1"/><Interior ss:Color="#EEF2FF" ss:Pattern="Solid"/></Style></Styles>';
    abas.forEach(function (aba) {
      xml += '<Worksheet ss:Name="' + escXml(String(aba.nome || "Dados").slice(0, 31)) + '"><Table>';
      (aba.linhas || []).forEach(function (row, idx) {
        xml += "<Row>";
        row.forEach(function (val) {
          var isNum = typeof val === "number" && isFinite(val);
          var st = idx === 0 ? ' ss:StyleID="hdr"' : (aba.totalUltima && idx === aba.linhas.length - 1 ? ' ss:StyleID="tot"' : "");
          xml += "<Cell" + st + '><Data ss:Type="' + (isNum ? "Number" : "String") + '">' + escXml(val) + "</Data></Cell>";
        });
        xml += "</Row>";
      });
      xml += "</Table></Worksheet>";
    });
    xml += "</Workbook>";
    return new Blob(["\ufeff", xml], { type: "application/vnd.ms-excel;charset=utf-8;" });
  }

  function gerarCsvBlob(linhas) {
    var csv = linhas.map(function (r) {
      return r.map(function (v) { return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"'; }).join(";");
    }).join("\r\n");
    return new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8;" });
  }

  function baixarBlob(blob, nome) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = nome;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
  }

  function pdfSanitizar(t) {
    return String(t || "").replace(/[–—]/g, "-").replace(/[✗]/g, "X").replace(/×/g, "x")
      .replace(/[ÀÁÂÃÄ]/g, "A").replace(/[àáâãä]/g, "a").replace(/[ÈÉÊË]/g, "E").replace(/[èéêë]/g, "e")
      .replace(/[ÌÍÎÏ]/g, "I").replace(/[ìíîï]/g, "i").replace(/[ÒÓÔÕÖ]/g, "O").replace(/[òóôõö]/g, "o")
      .replace(/[ÙÚÛÜ]/g, "U").replace(/[ùúûü]/g, "u").replace(/Ç/g, "C").replace(/ç/g, "c")
      .replace(/[^\x20-\x7E]/g, " ");
  }

  function pdfQuebrar(texto, max) {
    var words = pdfSanitizar(texto).split(/\s+/).filter(Boolean), out = [], cur = "";
    words.forEach(function (w) {
      if ((cur + " " + w).trim().length <= max) cur = (cur + " " + w).trim();
      else { if (cur) out.push(cur); cur = w; }
    });
    if (cur) out.push(cur);
    return out.length ? out : [""];
  }

  function gerarPdfBlobA4(itens, orientation) {
    var land = orientation === "paisagem";
    var W = land ? 842 : 595, H = land ? 595 : 842;
    var left = 34, top = H - 40, bottom = 36, lh = 13, maxChars = land ? 122 : 84;
    var lines = [];
    itens.forEach(function (it, idx) {
      var br = pdfQuebrar(it, maxChars);
      br.forEach(function (l, j) { lines.push({ text: l, bold: idx === 0 && j === 0 }); });
    });
    var perPage = Math.floor((top - bottom) / lh);
    var pages = [];
    for (var i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
    if (!pages.length) pages.push([{ text: "Relatorio vazio", bold: true }]);

    var objs = [], pageIds = [];
    function addObj(body) { objs.push(body); return objs.length; }
    var fontReg = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    var fontBold = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
    var pagesId = addObj("");
    pages.forEach(function (pg) {
      var y = top, stream = "BT\n";
      pg.forEach(function (ln) {
        var esc = ln.text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
        stream += (ln.bold ? "/F2 11 Tf\n" : "/F1 9 Tf\n") + "1 0 0 1 " + left + " " + y + " Tm (" + esc + ") Tj\n";
        y -= lh;
      });
      stream += "ET";
      var contId = addObj("<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream");
      var pgId = addObj("<< /Type /Page /Parent " + pagesId + " 0 R /MediaBox [0 0 " + W + " " + H + "] /Resources << /Font << /F1 " + fontReg + " 0 R /F2 " + fontBold + " 0 R >> >> /Contents " + contId + " 0 R >>");
      pageIds.push(pgId);
    });
    objs[pagesId - 1] = "<< /Type /Pages /Kids [" + pageIds.map(function (id) { return id + " 0 R"; }).join(" ") + "] /Count " + pageIds.length + " >>";
    var catalogId = addObj("<< /Type /Catalog /Pages " + pagesId + " 0 R >>");
    var pdf = "%PDF-1.4\n", offsets = [0];
    objs.forEach(function (body, idx) { offsets.push(pdf.length); pdf += (idx + 1) + " 0 obj\n" + body + "\nendobj\n"; });
    var xrefPos = pdf.length;
    pdf += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n";
    for (var k = 1; k < offsets.length; k++) pdf += ("0000000000" + offsets[k]).slice(-10) + " 00000 n \n";
    pdf += "trailer\n<< /Size " + (objs.length + 1) + " /Root " + catalogId + " 0 R >>\nstartxref\n" + xrefPos + "\n%%EOF";
    return new Blob([pdf], { type: "application/pdf" });
  }

  global.AttendanceService = {
    DIAS: DIAS,
    MESES: MESES,
    hojeStr: hojeStr,
    horaStr: horaStr,
    mesAtualStr: mesAtualStr,
    uid: uid,
    fmtData: fmtData,
    parseDataLocal: parseDataLocal,
    mondayOf: mondayOf,
    mondayIsoOf: mondayIsoOf,
    normalizeCode: normalizeCode,
    initials: initials,
    idadeDe: idadeDe,
    respNome: respNome,
    respCurto: respCurto,
    isScheduledMeetingDay: isScheduledMeetingDay,
    isExtraMeetingDay: isExtraMeetingDay,
    isRetroactiveRuleActive: isRetroactiveRuleActive,
    meetingNameForDay: meetingNameForDay,
    cadastroEfetivo: cadastroEfetivo,
    getJustificativa: getJustificativa,
    temPresencaNoDia: temPresencaNoDia,
    temJustificativaNoDia: temJustificativaNoDia,
    getObsDia: getObsDia,
    setObsDia: setObsDia,
    getCellInfo: getCellInfo,
    registrosUnificados: registrosUnificados,
    gerarExcelBlob: gerarExcelBlob,
    gerarCsvBlob: gerarCsvBlob,
    baixarBlob: baixarBlob,
    gerarPdfBlobA4: gerarPdfBlobA4
  };
})(window);
