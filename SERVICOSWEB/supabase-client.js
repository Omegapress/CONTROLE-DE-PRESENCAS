/**
 * CAMADA SERVICOSWEB — Cliente Supabase via CDN (@supabase/supabase-js)
 */
(function (global) {
  "use strict";

  var cachedClient = null;
  var cachedSig = "";

  function getClient() {
    var cfg = global.AppSecurity.getSupabaseConfig();
    if (!cfg.configured) return null;
    if (!global.supabase || typeof global.supabase.createClient !== "function") {
      return null;
    }
    var sig = cfg.url + "|" + cfg.key;
    if (!cachedClient || cachedSig !== sig) {
      cachedClient = global.supabase.createClient(cfg.url, cfg.key, {
        auth: { persistSession: false, autoRefreshToken: false }
      });
      cachedSig = sig;
    }
    return cachedClient;
  }

  function isReady() {
    return Boolean(getClient());
  }

  function resetClient() {
    cachedClient = null;
    cachedSig = "";
  }

  global.SupabaseService = {
    getClient: getClient,
    isReady: isReady,
    resetClient: resetClient
  };
})(window);
