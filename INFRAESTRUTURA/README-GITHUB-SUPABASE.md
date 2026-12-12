# Guia de Publicação — GitHub Pages + Supabase

## 1. Estrutura em Camadas (`GITHUB/`)
- `index.html` — Ponto de entrada para o GitHub Pages.
- `FRONTEND/` — Interface HTML/CSS/JS mobile-first (sem senhas nem regras de banco).
- `BACKEND/` — Schema SQL (`supabase-schema.sql`), repositórios e serviços de negócio/autenticação.
- `SERVICOSWEB/` — Cliente Supabase, leitura/geração de QR Code e captura de IP/Rede/GPS.
- `INFRAESTRUTURA/` — Conexão (`config.js`) e utilitários de segurança (`security.js`).

## 2. Configurar o Banco de Dados (Supabase)
1. Crie um projeto gratuito em **supabase.com**.
2. Acesse **SQL Editor → New Query**, cole o conteúdo completo de `BACKEND/supabase-schema.sql` e clique em **Run**.
   - Isso cria as tabelas com **RLS ativado**, funções `SECURITY DEFINER`, banco inicialmente vazio e o usuário inicial **`ADMINISTRADOR`** com senha **`Default@2025`** (armazenada com hash `bcrypt`).
3. Vá em **Project Settings → API** e copie:
   - **Project URL** (`SUPABASE_URL`)
   - **anon / public key** (`SUPABASE_ANON_KEY`)
4. Cole esses dois valores em `INFRAESTRUTURA/config.js` (ou use o botão **Configurar Banco (Supabase)** na tela inicial para testar).

## 3. Publicar no GitHub Pages
1. Suba o conteúdo da pasta `GITHUB/` para um repositório no GitHub.
2. No repositório, acesse **Settings → Pages → Build and deployment**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` (pasta `/ (root)` se subiu o conteúdo de `GITHUB/`, ou `/GITHUB` se subiu a pasta inteira).
3. Acesse a URL HTTPS gerada pelo GitHub Pages (o HTTPS é necessário no celular para liberar câmera e GPS).
