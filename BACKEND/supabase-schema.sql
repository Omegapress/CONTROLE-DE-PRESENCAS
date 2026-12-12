-- ============================================================================
-- CAMADA BACKEND — Schema, Segurança (RLS + pgcrypto) e RPCs no Supabase
-- Execute este arquivo no SQL Editor do seu projeto Supabase.
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. USUÁRIOS ADMINISTRADORES (senhas sempre criptografadas com bcrypt)
create table if not exists public.usuarios_admin (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  password_hash text not null,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);

-- 2. SESSÕES DE ADMINISTRADOR
create table if not exists public.sessoes_admin (
  token text primary key,
  usuario_id uuid not null references public.usuarios_admin(id) on delete cascade,
  username text not null,
  expira_em timestamptz not null,
  criado_em timestamptz not null default now()
);

-- 3. ESTADO PRINCIPAL DO CONTROLE DE PRESENÇA (inicia vazio)
create table if not exists public.app_state (
  id text primary key,
  payload jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now()
);

-- 4. REGISTROS DE REDE, IP E LOCALIZAÇÃO (aba Registrar Presença)
create table if not exists public.registros_rede (
  id uuid primary key default gen_random_uuid(),
  data text not null,
  hora text not null,
  participante_id text,
  participante_nome text,
  participante_codigo text,
  responsavel text not null,
  tipo text not null,
  ip text,
  rede text,
  localizacao text,
  latitude double precision,
  longitude double precision,
  dispositivo text,
  criado_em timestamptz not null default now()
);

-- Habilita RLS em todas as tabelas (bloqueia acesso direto via anon key)
alter table public.usuarios_admin enable row level security;
alter table public.sessoes_admin enable row level security;
alter table public.app_state enable row level security;
alter table public.registros_rede enable row level security;

-- Seed inicial obrigatório: usuário ADMINISTRADOR / senha Default@2025
insert into public.usuarios_admin (username, password_hash, ativo)
values ('ADMINISTRADOR', crypt('Default@2025', gen_salt('bf')), true)
on conflict (username) do nothing;

-- Seed inicial do estado vazio (sem nenhum participante ou registro prévio)
insert into public.app_state (id, payload)
values (
  'main',
  '{
    "participantes": [],
    "presencas": [],
    "justificativas": [],
    "observacoesDia": [],
    "tribos": [],
    "nacoes": [],
    "preferencias": {
      "nomeReuniao": "Reunião Geral",
      "diaSemana": 0,
      "repetir": true,
      "inicioVigencia": "",
      "semanasExcecao": {},
      "datasExcecao": {},
      "historicoAjustes": []
    },
    "proximoNumero": 1
  }'::jsonb
)
on conflict (id) do nothing;

-- ============================================================================
-- FUNÇÕES DE AUTENTICAÇÃO E CRUD DE USUÁRIOS (SECURITY DEFINER)
-- ============================================================================

create or replace function public._require_admin_session(p_token text)
returns public.sessoes_admin
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_sess public.sessoes_admin;
begin
  if p_token is null or length(trim(p_token)) = 0 then
    raise exception 'Sessão não informada.';
  end if;

  select * into v_sess
  from public.sessoes_admin
  where token = p_token and expira_em > now();

  if not found then
    raise exception 'Sessão inválida ou expirada.';
  end if;

  return v_sess;
end;
$$;

create or replace function public.autenticar_admin(p_username text, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user public.usuarios_admin;
  v_token text;
begin
  select * into v_user
  from public.usuarios_admin
  where upper(trim(username)) = upper(trim(coalesce(p_username, '')))
    and ativo = true;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Usuário ou senha incorretos.');
  end if;

  if v_user.password_hash <> crypt(coalesce(p_password, ''), v_user.password_hash) then
    return jsonb_build_object('ok', false, 'error', 'Usuário ou senha incorretos.');
  end if;

  delete from public.sessoes_admin where expira_em <= now();
  v_token := encode(gen_random_bytes(32), 'hex');

  insert into public.sessoes_admin (token, usuario_id, username, expira_em)
  values (v_token, v_user.id, v_user.username, now() + interval '12 hours');

  return jsonb_build_object('ok', true, 'token', v_token, 'username', v_user.username);
end;
$$;

create or replace function public.validar_sessao_admin(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_sess public.sessoes_admin;
begin
  v_sess := public._require_admin_session(p_token);
  return jsonb_build_object('ok', true, 'username', v_sess.username);
exception when others then
  return jsonb_build_object('ok', false);
end;
$$;

create or replace function public.encerrar_sessao_admin(p_token text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from public.sessoes_admin where token = p_token;
end;
$$;

create or replace function public.listar_usuarios_admin(p_token text)
returns table (id uuid, username text, ativo boolean, criado_em timestamptz)
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  perform public._require_admin_session(p_token);
  return query
  select u.id, u.username, u.ativo, u.criado_em
  from public.usuarios_admin u
  order by u.criado_em asc;
end;
$$;

create or replace function public.criar_usuario_admin(
  p_token text,
  p_username text,
  p_password text,
  p_ativo boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_name text := upper(trim(coalesce(p_username, '')));
  v_id uuid;
begin
  perform public._require_admin_session(p_token);
  if length(v_name) < 3 then
    return jsonb_build_object('ok', false, 'error', 'Usuário deve ter ao menos 3 caracteres.');
  end if;
  if length(coalesce(p_password, '')) < 6 then
    return jsonb_build_object('ok', false, 'error', 'Senha deve ter ao menos 6 caracteres.');
  end if;

  insert into public.usuarios_admin (username, password_hash, ativo)
  values (v_name, crypt(p_password, gen_salt('bf')), coalesce(p_ativo, true))
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'username', v_name);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'Já existe um usuário com este nome.');
end;
$$;

create or replace function public.atualizar_usuario_admin(
  p_token text,
  p_id uuid,
  p_username text,
  p_password text default null,
  p_ativo boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_name text := upper(trim(coalesce(p_username, '')));
  v_ativos int;
begin
  perform public._require_admin_session(p_token);
  if length(v_name) < 3 then
    return jsonb_build_object('ok', false, 'error', 'Usuário deve ter ao menos 3 caracteres.');
  end if;

  if coalesce(p_ativo, true) = false then
    select count(*) into v_ativos from public.usuarios_admin where ativo = true and id <> p_id;
    if v_ativos = 0 then
      return jsonb_build_object('ok', false, 'error', 'Mantenha pelo menos um administrador ativo.');
    end if;
  end if;

  if p_password is not null and length(trim(p_password)) > 0 then
    if length(p_password) < 6 then
      return jsonb_build_object('ok', false, 'error', 'A nova senha deve ter ao menos 6 caracteres.');
    end if;
    update public.usuarios_admin
    set username = v_name,
        password_hash = crypt(p_password, gen_salt('bf')),
        ativo = coalesce(p_ativo, true)
    where id = p_id;
  else
    update public.usuarios_admin
    set username = v_name,
        ativo = coalesce(p_ativo, true)
    where id = p_id;
  end if;

  return jsonb_build_object('ok', true);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'error', 'Já existe um usuário com este nome.');
end;
$$;

create or replace function public.excluir_usuario_admin(p_token text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_restantes int;
begin
  perform public._require_admin_session(p_token);
  select count(*) into v_restantes from public.usuarios_admin where ativo = true and id <> p_id;
  if v_restantes = 0 then
    return jsonb_build_object('ok', false, 'error', 'Não é possível excluir o único administrador ativo.');
  end if;

  delete from public.usuarios_admin where id = p_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- ============================================================================
-- FUNÇÕES DE DADOS DO SISTEMA E REGISTRO DE REDE/IP/LOCALIZAÇÃO
-- ============================================================================

create or replace function public.carregar_estado_app()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_payload jsonb;
begin
  select payload into v_payload from public.app_state where id = 'main';
  return coalesce(v_payload, '{}'::jsonb);
end;
$$;

create or replace function public.salvar_estado_app(p_token text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  perform public._require_admin_session(p_token);
  insert into public.app_state (id, payload, atualizado_em)
  values ('main', coalesce(p_payload, '{}'::jsonb), now())
  on conflict (id) do update
    set payload = excluded.payload,
        atualizado_em = now();
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.registrar_leitura_publica(
  p_tipo text,
  p_registro jsonb,
  p_rede jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_payload jsonb;
  v_arr jsonb;
  v_key text;
begin
  select payload into v_payload from public.app_state where id = 'main' for update;
  if v_payload is null then
    v_payload := '{}'::jsonb;
  end if;

  v_key := case when p_tipo = 'justificativa' then 'justificativas' else 'presencas' end;
  v_arr := coalesce(v_payload -> v_key, '[]'::jsonb) || jsonb_build_array(p_registro);
  v_payload := jsonb_set(v_payload, array[v_key], v_arr, true);

  update public.app_state set payload = v_payload, atualizado_em = now() where id = 'main';

  if p_rede is not null then
    insert into public.registros_rede (
      data, hora, participante_id, participante_nome, participante_codigo,
      responsavel, tipo, ip, rede, localizacao, latitude, longitude, dispositivo
    ) values (
      coalesce(p_rede ->> 'data', ''),
      coalesce(p_rede ->> 'hora', ''),
      p_rede ->> 'participanteId',
      p_rede ->> 'participanteNome',
      p_rede ->> 'participanteCodigo',
      coalesce(p_rede ->> 'responsavel', 'Não informado'),
      coalesce(p_rede ->> 'tipo', p_tipo),
      p_rede ->> 'ip',
      p_rede ->> 'rede',
      p_rede ->> 'localizacao',
      nullif(p_rede ->> 'latitude', '')::double precision,
      nullif(p_rede ->> 'longitude', '')::double precision,
      p_rede ->> 'dispositivo'
    );
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.listar_registros_rede(p_token text, p_limite int default 200)
returns setof public.registros_rede
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  perform public._require_admin_session(p_token);
  return query
  select *
  from public.registros_rede
  order by criado_em desc
  limit greatest(1, least(coalesce(p_limite, 200), 1000));
end;
$$;

-- Permissões de execução das RPCs para o papel anon (usado pelo GitHub Pages)
grant execute on function public.autenticar_admin(text, text) to anon, authenticated;
grant execute on function public.validar_sessao_admin(text) to anon, authenticated;
grant execute on function public.encerrar_sessao_admin(text) to anon, authenticated;
grant execute on function public.listar_usuarios_admin(text) to anon, authenticated;
grant execute on function public.criar_usuario_admin(text, text, text, boolean) to anon, authenticated;
grant execute on function public.atualizar_usuario_admin(text, uuid, text, text, boolean) to anon, authenticated;
grant execute on function public.excluir_usuario_admin(text, uuid) to anon, authenticated;
grant execute on function public.carregar_estado_app() to anon, authenticated;
grant execute on function public.salvar_estado_app(text, jsonb) to anon, authenticated;
grant execute on function public.registrar_leitura_publica(text, jsonb, jsonb) to anon, authenticated;
grant execute on function public.listar_registros_rede(text, int) to anon, authenticated;
