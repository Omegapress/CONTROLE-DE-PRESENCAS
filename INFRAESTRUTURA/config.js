/**
 * CAMADA DE INFRAESTRUTURA — Conexão simples com Supabase
 *
 * Preencha SUPABASE_URL e SUPABASE_ANON_KEY com os dados do seu projeto
 * (Settings -> API no painel do Supabase).
 * Nunca coloque a chave service_role aqui.
 */
window.APP_INFRA_CONFIG = {
  SUPABASE_URL: "https://asganmuegdkfmniphslc.supabase.co/rest/v1/",
  SUPABASE_ANON_KEY: "sb_publishable_8kVZebRTLkD5EVJifFlMvg_9MA-5GTW",
  // Tempo de expiração da sessão no navegador (em horas)
  SESSION_TTL_HOURS: 12,
  // Bloqueio entre leituras do mesmo QR Code (ms)
  QR_COOLDOWN_MS: 6000
};
