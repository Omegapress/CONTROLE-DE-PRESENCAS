/**
 * CAMADA BACKEND — Serviço de Autenticação e CRUD de Usuários (via RPC Supabase)
 * Nenhuma senha ou hash é armazenado ou validado na camada Frontend.
 */
(function (global) {
  "use strict";

  function login(username, password) {
    var client = global.SupabaseService.getClient();
    if (!client) {
      return Promise.resolve({
        ok: false,
        error: "Conecte o Supabase em INFRAESTRUTURA/config.js (ou no botão Configurar Banco)."
      });
    }
    return client
      .rpc("autenticar_admin", {
        p_username: global.AppSecurity.cleanText(username, 80),
        p_password: String(password || "")
      })
      .then(function (res) {
        if (res.error) return { ok: false, error: res.error.message || "Erro ao autenticar." };
        var d = res.data || {};
        if (!d.ok || !d.token) return { ok: false, error: d.error || "Usuário ou senha incorretos." };
        global.AppSecurity.setSession(d.token, d.username);
        return { ok: true, username: d.username };
      })
      .catch(function (err) {
        return { ok: false, error: (err && err.message) || "Falha de comunicação com o banco." };
      });
  }

  function validateSession() {
    var sess = global.AppSecurity.getSession();
    var client = global.SupabaseService.getClient();
    if (!sess || !sess.token || !client) return Promise.resolve(false);
    return client
      .rpc("validar_sessao_admin", { p_token: sess.token })
      .then(function (res) {
        if (res.error || !res.data || !res.data.ok) {
          global.AppSecurity.clearSession();
          return false;
        }
        return true;
      })
      .catch(function () {
        return false;
      });
  }

  function logout() {
    var sess = global.AppSecurity.getSession();
    var client = global.SupabaseService.getClient();
    global.AppSecurity.clearSession();
    if (client && sess && sess.token) {
      return client.rpc("encerrar_sessao_admin", { p_token: sess.token }).catch(function () {});
    }
    return Promise.resolve();
  }

  function listUsers() {
    var sess = global.AppSecurity.getSession();
    var client = global.SupabaseService.getClient();
    if (!client || !sess || !sess.token) return Promise.resolve([]);
    return client
      .rpc("listar_usuarios_admin", { p_token: sess.token })
      .then(function (res) {
        if (res.error) throw res.error;
        return Array.isArray(res.data) ? res.data : [];
      });
  }

  function createUser(username, password, ativo) {
    var sess = global.AppSecurity.getSession();
    var client = global.SupabaseService.getClient();
    if (!client || !sess || !sess.token) return Promise.resolve({ ok: false, error: "Sessão expirada." });
    return client
      .rpc("criar_usuario_admin", {
        p_token: sess.token,
        p_username: global.AppSecurity.cleanText(username, 80),
        p_password: String(password || ""),
        p_ativo: ativo !== false
      })
      .then(function (res) {
        if (res.error) return { ok: false, error: res.error.message };
        return res.data || { ok: false, error: "Resposta inválida." };
      });
  }

  function updateUser(id, username, password, ativo) {
    var sess = global.AppSecurity.getSession();
    var client = global.SupabaseService.getClient();
    if (!client || !sess || !sess.token) return Promise.resolve({ ok: false, error: "Sessão expirada." });
    return client
      .rpc("atualizar_usuario_admin", {
        p_token: sess.token,
        p_id: id,
        p_username: global.AppSecurity.cleanText(username, 80),
        p_password: password ? String(password) : null,
        p_ativo: ativo !== false
      })
      .then(function (res) {
        if (res.error) return { ok: false, error: res.error.message };
        return res.data || { ok: false, error: "Resposta inválida." };
      });
  }

  function deleteUser(id) {
    var sess = global.AppSecurity.getSession();
    var client = global.SupabaseService.getClient();
    if (!client || !sess || !sess.token) return Promise.resolve({ ok: false, error: "Sessão expirada." });
    return client
      .rpc("excluir_usuario_admin", { p_token: sess.token, p_id: id })
      .then(function (res) {
        if (res.error) return { ok: false, error: res.error.message };
        return res.data || { ok: false, error: "Resposta inválida." };
      });
  }

  global.AuthService = {
    login: login,
    validateSession: validateSession,
    logout: logout,
    listUsers: listUsers,
    createUser: createUser,
    updateUser: updateUser,
    deleteUser: deleteUser
  };
})(window);
