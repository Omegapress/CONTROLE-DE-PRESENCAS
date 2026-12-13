/**
 * CAMADA BACKEND — Repositório de Dados (Supabase)
 * O sistema inicia vazio e persiste tudo no banco Supabase.
 */
(function (global) {
  "use strict";

  var pendingPublicEntries = {};

  function baseVazia() {
    return {
      participantes: [],
      presencas: [],
      justificativas: [],
      observacoesDia: [],
      tribos: [],
      nacoes: [],
      preferencias: {
        nomeReuniao: "Reunião Geral",
        diaSemana: 0,
        repetir: true,
        inicioVigencia: "",
        semanasExcecao: {},
        datasExcecao: {},
        historicoAjustes: []
      },
      proximoNumero: 1
    };
  }

  function normalizeState(raw) {
    var data = raw && typeof raw === "object" ? raw : baseVazia();
    if (!Array.isArray(data.participantes)) data.participantes = [];
    if (!Array.isArray(data.presencas)) data.presencas = [];
    if (!Array.isArray(data.justificativas)) data.justificativas = [];
    if (!Array.isArray(data.observacoesDia)) data.observacoesDia = [];
    if (!Array.isArray(data.tribos)) data.tribos = [];
    if (!Array.isArray(data.nacoes)) data.nacoes = [];

    data.participantes.forEach(function (p) {
      if (p.tribo && data.tribos.indexOf(p.tribo) === -1) data.tribos.push(p.tribo);
      if (p.nacao && data.nacoes.indexOf(p.nacao) === -1) data.nacoes.push(p.nacao);
    });

    if (!data.preferencias || typeof data.preferencias !== "object") {
      data.preferencias = baseVazia().preferencias;
    }
    if (typeof data.preferencias.nomeReuniao !== "string" || !data.preferencias.nomeReuniao.trim()) {
      data.preferencias.nomeReuniao = "Reunião Geral";
    }
    if (typeof data.preferencias.diaSemana !== "number") data.preferencias.diaSemana = 0;
    if (typeof data.preferencias.repetir !== "boolean") data.preferencias.repetir = true;
    if (typeof data.preferencias.inicioVigencia !== "string" || data.preferencias.repetir) {
      data.preferencias.inicioVigencia = "";
    }
    if (!data.preferencias.semanasExcecao || typeof data.preferencias.semanasExcecao !== "object") {
      data.preferencias.semanasExcecao = {};
    }
    if (!data.preferencias.datasExcecao || typeof data.preferencias.datasExcecao !== "object") {
      data.preferencias.datasExcecao = {};
    }
    if (!Array.isArray(data.preferencias.historicoAjustes)) {
      data.preferencias.historicoAjustes = [];
    }
    if (
      data.preferencias.repetir &&
      data.preferencias.historicoAjustes.some(function (h) {
        return h.tipo === "configuracao";
      })
    ) {
      data.preferencias.semanasExcecao = {};
    }

    data.preferencias.historicoAjustes.forEach(function (h) {
      if (h.tipo === "data" && h.acao === "reuniao" && h.data && !data.preferencias.datasExcecao[h.data]) {
        data.preferencias.datasExcecao[h.data] = { tipo: "reuniao", ajusteId: h.id, origem: "ajuste" };
      }
    });

    var max = 0;
    data.participantes.forEach(function (p) {
      var n = parseInt(String(p.codigo || "").replace(/\D/g, ""), 10);
      if (n > max) max = n;
    });
    data.presencas.forEach(function (pr) {
      var n = parseInt(String(pr.codigo || "").replace(/\D/g, ""), 10);
      if (n > max) max = n;
    });
    if (!data.proximoNumero || data.proximoNumero <= max) data.proximoNumero = max + 1;
    return data;
  }

  function loadAll() {
    var client = global.SupabaseService.getClient();
    if (!client) return Promise.resolve(baseVazia());
    return client.rpc("carregar_estado_app").then(function (res) {
      if (res.error) throw res.error;
      return normalizeState(res.data);
    });
  }

  function saveAll(data) {
    var client = global.SupabaseService.getClient();
    var sess = global.AppSecurity.getSession();
    if (!client || !sess || !sess.token) {
      return Promise.reject(new Error("Sessão administrativa necessária para salvar."));
    }
    return client
      .rpc("salvar_estado_app", { p_token: sess.token, p_payload: data })
      .then(function (res) {
        if (res.error) throw res.error;
        return true;
      });
  }

  function registerPublicEntry(tipo, registro, redeInfo) {
    var client = global.SupabaseService.getClient();
    if (!client) {
      return Promise.reject(new Error("Conexão com Supabase não configurada."));
    }
    var iso = String(registro && registro.data || "").slice(0, 10);
    var partId = registro && registro.participanteId;
    var lockKey = tipo + "|" + partId + "|" + iso;
    if (pendingPublicEntries[lockKey]) {
      return Promise.reject(new Error(tipo === "presenca"
        ? "A presença desta pessoa já está sendo registrada."
        : "A justificativa desta pessoa já está sendo enviada."));
    }
    pendingPublicEntries[lockKey] = true;

    return loadAll().then(function (latest) {
      var jaExiste = tipo === "presenca"
        ? latest.presencas.some(function (pr) { return pr.participanteId === partId && String(pr.data || "").slice(0, 10) === iso; })
        : tipo === "justificativa"
          ? latest.justificativas.some(function (j) { return j.participanteId === partId && String(j.data || "").slice(0, 10) === iso; })
          : false;
      if (jaExiste) {
        delete pendingPublicEntries[lockKey];
        throw new Error(tipo === "presenca"
          ? "A presença desta pessoa já foi registrada hoje."
          : "A justificativa desta pessoa já foi registrada hoje.");
      }
      return client
        .rpc("registrar_leitura_publica", {
          p_tipo: tipo,
          p_registro: registro,
          p_rede: redeInfo || null
        })
        .then(function (res) {
          delete pendingPublicEntries[lockKey];
          if (res.error) throw res.error;
          return true;
        })
        .catch(function (err) {
          delete pendingPublicEntries[lockKey];
          throw err;
        });
    }).catch(function (err) {
      delete pendingPublicEntries[lockKey];
      throw err;
    });
  }

  function listNetworkLogs(limit) {
    var client = global.SupabaseService.getClient();
    var sess = global.AppSecurity.getSession();
    if (!client || !sess || !sess.token) return Promise.resolve([]);
    return client
      .rpc("listar_registros_rede", { p_token: sess.token, p_limite: limit || 200 })
      .then(function (res) {
        if (res.error) throw res.error;
        return Array.isArray(res.data) ? res.data : [];
      });
  }

  global.DbRepository = {
    baseVazia: baseVazia,
    normalizeState: normalizeState,
    loadAll: loadAll,
    saveAll: saveAll,
    registerPublicEntry: registerPublicEntry,
    listNetworkLogs: listNetworkLogs
  };
})(window);
