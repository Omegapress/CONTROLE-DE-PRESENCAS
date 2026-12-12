/**
 * CAMADA DE INFRAESTRUTURA — Segurança, sanitização e sessão
 */
(function (global) {
  "use strict";

  var SESSION_KEY = "cp_admin_session_v1";
  var SUPABASE_OVERRIDE_KEY = "cp_supabase_cfg_v1";

  function escHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escXml(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function cleanText(val, maxLen) {
    var s = String(val == null ? "" : val).trim();
    if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
    return s;
  }

  function getSupabaseConfig() {
    var base = global.APP_INFRA_CONFIG || {};
    var url = cleanText(base.SUPABASE_URL, 300);
    var key = cleanText(base.SUPABASE_ANON_KEY, 500);
    try {
      var raw = localStorage.getItem(SUPABASE_OVERRIDE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (!url && parsed && parsed.url) url = cleanText(parsed.url, 300);
        if (!key && parsed && parsed.key) key = cleanText(parsed.key, 500);
      }
    } catch (e) {}
    return { url: url, key: key, configured: Boolean(url && key) };
  }

  function saveSupabaseOverride(url, key) {
    try {
      localStorage.setItem(
        SUPABASE_OVERRIDE_KEY,
        JSON.stringify({ url: cleanText(url, 300), key: cleanText(key, 500) })
      );
      return true;
    } catch (e) {
      return false;
    }
  }

  function getSession() {
    try {
      var raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || !s.token || !s.expiresAt) return null;
      if (Date.now() > s.expiresAt) {
        clearSession();
        return null;
      }
      return s;
    } catch (e) {
      return null;
    }
  }

  function setSession(token, username) {
    var ttlHours = (global.APP_INFRA_CONFIG && global.APP_INFRA_CONFIG.SESSION_TTL_HOURS) || 12;
    var data = {
      token: String(token || ""),
      username: cleanText(username, 80),
      expiresAt: Date.now() + ttlHours * 3600 * 1000
    };
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
    } catch (e) {}
    return data;
  }

  function clearSession() {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }

  global.AppSecurity = {
    escHtml: escHtml,
    escXml: escXml,
    cleanText: cleanText,
    getSupabaseConfig: getSupabaseConfig,
    saveSupabaseOverride: saveSupabaseOverride,
    getSession: getSession,
    setSession: setSession,
    clearSession: clearSession
  };
})(window);
