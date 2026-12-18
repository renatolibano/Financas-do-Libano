-- Libano — schema do Supabase
-- Cole este arquivo inteiro no SQL Editor do seu projeto Supabase e clique em "Run".
-- Cria uma tabela por seção do app, todas protegidas por Row Level Security (RLS)
-- para que cada pessoa só veja e edite os próprios dados.

create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  "desc" text not null,
  cat text,
  value numeric not null,
  type text not null check (type in ('in','out')),
  date text,
  created_at timestamptz not null default now()
);

create table if not exists fixed_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  value numeric not null,
  day int not null check (day between 1 and 31),
  created_at timestamptz not null default now()
);

create table if not exists debts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  total numeric not null,
  paid numeric not null default 0,
  next text,
  created_at timestamptz not null default now()
);

create table if not exists card_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  cat text not null,
  value numeric not null,
  created_at timestamptz not null default now()
);

create table if not exists reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  date text,
  kind text,
  created_at timestamptz not null default now()
);

create table if not exists todos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  text text not null,
  done boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists books (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  author text,
  status text not null check (status in ('lido','quero_ler')),
  created_at timestamptz not null default now()
);

-- Atualização: aba Notas (estilo Samsung Notes)
create table if not exists notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  content text,
  created_at timestamptz not null default now()
);

-- Ativa RLS em todas as tabelas
alter table transactions enable row level security;
alter table fixed_payments enable row level security;
alter table debts enable row level security;
alter table card_purchases enable row level security;
alter table reminders enable row level security;
alter table todos enable row level security;
alter table books enable row level security;
alter table notes enable row level security;

-- Atualização: status "lendo" (em andamento) na estante de livros — a
-- constraint original só aceitava 'lido'/'quero_ler'.
alter table books drop constraint if exists books_status_check;
alter table books add constraint books_status_check check (status in ('lido','quero_ler','lendo'));

-- Atualização: citações (trechos de texto selecionados e guardados) e
-- pastas/coleções na estante de livros — mesmo padrão já usado pra
-- organizar os PDFs de estudo.
alter table books add column if not exists favorite_excerpts jsonb not null default '[]';
-- Páginas já contadas como lidas no ciclo atual (null = livro antigo, sem registro)
alter table books add column if not exists read_pages jsonb;
create table if not exists book_groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  sort_order int,
  cover_image text,
  created_at timestamptz not null default now()
);
alter table book_groups enable row level security;
do $$ declare t text; begin foreach t in array array['book_groups'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;
alter table books add column if not exists group_id uuid references book_groups(id) on delete set null;

-- Atualização: resumo mensal de leitura (Dashboard da biblioteca) — só um
-- total por mês (não uma linha por página/sessão), pra o histórico nunca
-- crescer sem limite nem pesar a busca do Dashboard com o tempo.
create table if not exists reading_stats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  month text not null, -- formato "AAAA-MM"
  pages int not null default 0,
  seconds int not null default 0,
  books_completed int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, month)
);
alter table reading_stats enable row level security;
do $$
begin
  execute 'drop policy if exists "select_own_reading_stats" on reading_stats';
  execute 'drop policy if exists "insert_own_reading_stats" on reading_stats';
  execute 'drop policy if exists "update_own_reading_stats" on reading_stats';
  execute 'drop policy if exists "delete_own_reading_stats" on reading_stats';
  execute 'create policy "select_own_reading_stats" on reading_stats for select using (auth.uid() = user_id)';
  execute 'create policy "insert_own_reading_stats" on reading_stats for insert with check (auth.uid() = user_id)';
  execute 'create policy "update_own_reading_stats" on reading_stats for update using (auth.uid() = user_id)';
  execute 'create policy "delete_own_reading_stats" on reading_stats for delete using (auth.uid() = user_id)';
end $$;

-- Atualização: estante de PDFs
-- Adiciona as colunas usadas pelo leitor (arquivo, total de páginas, página atual)
-- e cria o bucket de armazenamento privado onde os PDFs ficam guardados.
alter table books add column if not exists file_path text;
alter table books add column if not exists total_pages int;
alter table books add column if not exists current_page int not null default 1;

-- Atualização: anotações por livro (aba Livros)
-- Cada livro passa a ter seu próprio campo de notas, editado ao lado do PDF no leitor.
alter table books add column if not exists notes text;

-- Atualização: ordem manual (arrastar e soltar) para livros e notas
alter table books add column if not exists sort_order int;
alter table notes add column if not exists sort_order int;
alter table notes add column if not exists updated_at timestamptz not null default now();
alter table notes add column if not exists deleted_at timestamptz;
alter table notes add column if not exists tags text[] not null default '{}';

-- Atualização: leitor de livros ganha zoom, busca, tela cheia, modo escuro e
-- páginas favoritas/importantes (mesmas ferramentas do Leitor de PDF de estudo)
alter table books add column if not exists favorite_pages int[] not null default '{}';
alter table books add column if not exists important_pages int[] not null default '{}';

-- Atualização: caneta de marca-texto no leitor de livros (aba Livros)
alter table books add column if not exists drawings jsonb not null default '{}'::jsonb;

-- Atualização: capa (miniatura da página 1) guardada como JPEG em base64.
-- Evita que a estante precise baixar o PDF inteiro do Storage só para mostrar
-- a capa — isso era o maior consumidor de egress do plano gratuito.
alter table books add column if not exists cover_thumb text;

insert into storage.buckets (id, name, public)
values ('books', 'books', false)
on conflict (id) do nothing;

drop policy if exists "select_own_book_files" on storage.objects;
drop policy if exists "insert_own_book_files" on storage.objects;
drop policy if exists "update_own_book_files" on storage.objects;
drop policy if exists "delete_own_book_files" on storage.objects;

create policy "select_own_book_files" on storage.objects for select
  using (bucket_id = 'books' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "insert_own_book_files" on storage.objects for insert
  with check (bucket_id = 'books' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_book_files" on storage.objects for update
  using (bucket_id = 'books' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_book_files" on storage.objects for delete
  using (bucket_id = 'books' and (storage.foldername(name))[1] = auth.uid()::text);
-- Uma política por tabela: cada usuário só acessa suas próprias linhas
-- (idempotente — pode rodar este script mais de uma vez sem erro)
do $$
declare
  t text;
begin
  foreach t in array array['transactions','fixed_payments','debts','card_purchases','reminders','todos','books','notes']
  loop
    execute format('drop policy if exists "select_own_%1$s" on %1$s', t);
    execute format('drop policy if exists "insert_own_%1$s" on %1$s', t);
    execute format('drop policy if exists "update_own_%1$s" on %1$s', t);
    execute format('drop policy if exists "delete_own_%1$s" on %1$s', t);
    execute format('create policy "select_own_%1$s" on %1$s for select using (auth.uid() = user_id)', t);
    execute format('create policy "insert_own_%1$s" on %1$s for insert with check (auth.uid() = user_id)', t);
    execute format('create policy "update_own_%1$s" on %1$s for update using (auth.uid() = user_id)', t);
    execute format('create policy "delete_own_%1$s" on %1$s for delete using (auth.uid() = user_id)', t);
  end loop;
end $$;

-- Novos recursos: orçamento, metas e pagamentos recorrentes
create table if not exists budgets (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  cat text not null, limit_value numeric not null default 0, created_at timestamptz not null default now()
);
alter table budgets add column if not exists limit_value numeric not null default 0;
create table if not exists goals (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  name text not null, target numeric not null, saved numeric not null default 0, created_at timestamptz not null default now()
);
create table if not exists recurring_payments (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  name text not null, value numeric not null, cat text, day int not null check(day between 1 and 31), type text not null default 'out' check(type in ('in','out')), active boolean not null default true, created_at timestamptz not null default now()
);
-- Área de Estudos: Metas
create table if not exists study_goals (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  description text,
  icon text not null default 'target',
  color text not null default 'red',
  mode text not null default 'percent' check (mode in ('percent','count','dias')),
  percent numeric not null default 0,
  current_value numeric not null default 0,
  target_value numeric not null default 0,
  unit text,
  due_date date,
  status text not null default 'andamento' check (status in ('andamento','concluida','pausada','falhou')),
  created_at timestamptz not null default now()
);
alter table study_goals enable row level security;

alter table budgets enable row level security;
alter table goals enable row level security;
alter table recurring_payments enable row level security;
do $$ declare t text; begin foreach t in array array['budgets','goals','recurring_payments','study_goals'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;

-- Área de Estudos: Leitor de PDF
-- Estante própria de PDFs de estudo (separada da estante de "Livros"), com
-- página atual (salva automaticamente), páginas favoritas e páginas marcadas como importantes.
create table if not exists study_pdfs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  file_path text,
  total_pages int,
  current_page int not null default 1,
  favorite_pages int[] not null default '{}',
  important_pages int[] not null default '{}',
  sort_order int,
  created_at timestamptz not null default now()
);
alter table study_pdfs enable row level security;

-- Atualização: Ferramentas de estudo (selecionar texto no PDF)
-- Trechos destacados e trechos favoritados, cada um com a página e o texto selecionado.
alter table study_pdfs add column if not exists highlights jsonb not null default '[]'::jsonb;
alter table study_pdfs add column if not exists favorite_excerpts jsonb not null default '[]'::jsonb;

-- Atualização: Anotações no Leitor de PDF da Área de Estudos (mesmo conceito já usado em "Livros")
alter table study_pdfs add column if not exists notes text;

-- Atualização: Modo Caneta — desenhos/marcações à mão livre por cima do PDF,
-- guardados como uma camada separada (o arquivo original nunca é alterado).
-- Formato: { "<numero_da_pagina>": [ {id, type, ...}, ... ] }
alter table study_pdfs add column if not exists drawings jsonb not null default '{}'::jsonb;

-- Atualização: Fundo usado nas páginas de PDFs criados pelo usuário.
-- PDFs enviados/importados usam branco por padrão no leitor.
alter table study_pdfs add column if not exists bg_color text not null default 'white' check (bg_color in ('white','black'));

-- Atualização: capa (miniatura da página 1) guardada como JPEG em base64,
-- mesmo motivo/economia de egress da coluna equivalente em "books".
alter table study_pdfs add column if not exists cover_thumb text;

-- Atualização: Metas vinculadas a um PDF (Área de Estudos ou Livros)
-- Quando vinculada, o progresso da meta é atualizado automaticamente conforme a leitura avança.
alter table study_goals add column if not exists link_source text not null default 'none' check (link_source in ('none','estudo','livro'));
alter table study_goals add column if not exists link_pdf_id uuid;
alter table study_goals add column if not exists link_page_start int;
alter table study_goals add column if not exists link_page_end int;

-- Atualização: Grupos (pastas) para organizar os PDFs de estudo, ex.: "Matemática", "Física"
create table if not exists study_pdf_groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  sort_order int,
  created_at timestamptz not null default now()
);
alter table study_pdf_groups enable row level security;
alter table study_pdfs add column if not exists group_id uuid references study_pdf_groups(id) on delete set null;

-- Atualização: foto de capa personalizada para cada pasta (salva como imagem em base64)
alter table study_pdf_groups add column if not exists cover_image text;

-- Flashcards criados a partir de um trecho selecionado no Leitor de PDF (ou manualmente, no futuro)
create table if not exists study_flashcards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  front text not null,
  back text,
  source_title text,
  source_page int,
  created_at timestamptz not null default now()
);
alter table study_flashcards enable row level security;

-- Atualização: Listas de flashcards criadas manualmente na aba Flashcards (estilo "Quizlet"),
-- organizadas em pastas, com cartões de termo/definição e modos de estudo (cartões, aprender, combinar)
create table if not exists study_flashcard_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  sort_order int,
  created_at timestamptz not null default now()
);
alter table study_flashcard_folders enable row level security;

create table if not exists study_flashcard_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  description text,
  folder_id uuid references study_flashcard_folders(id) on delete set null,
  cards jsonb not null default '[]'::jsonb,
  sort_order int,
  created_at timestamptz not null default now()
);
alter table study_flashcard_lists enable row level security;

insert into storage.buckets (id, name, public)
values ('study_pdfs', 'study_pdfs', false)
on conflict (id) do nothing;

drop policy if exists "select_own_study_pdf_files" on storage.objects;
drop policy if exists "insert_own_study_pdf_files" on storage.objects;
drop policy if exists "update_own_study_pdf_files" on storage.objects;
drop policy if exists "delete_own_study_pdf_files" on storage.objects;

create policy "select_own_study_pdf_files" on storage.objects for select
  using (bucket_id = 'study_pdfs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "insert_own_study_pdf_files" on storage.objects for insert
  with check (bucket_id = 'study_pdfs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_study_pdf_files" on storage.objects for update
  using (bucket_id = 'study_pdfs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_study_pdf_files" on storage.objects for delete
  using (bucket_id = 'study_pdfs' and (storage.foldername(name))[1] = auth.uid()::text);

do $$ declare t text; begin foreach t in array array['study_pdfs','study_flashcards','study_pdf_groups','study_flashcard_folders','study_flashcard_lists'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;

-- Atualização: Metas vinculadas a Flashcards ("Fazer os flashcards 'Lista 1' 'Lista 2'").
-- Cada lista marca sozinha "completed=true" assim que é estudada até o fim (em qualquer modo),
-- e a meta soma quantas das listas vinculadas (link_list_ids) já estão concluídas.
alter table study_flashcard_lists add column if not exists completed boolean not null default false;

-- Atualização: par de idiomas (termo/definição) de uma lista, usado só para
-- sugerir traduções ao criar/editar os cartões (opcional, pode ficar nulo).
alter table study_flashcard_lists add column if not exists term_lang text;
alter table study_flashcard_lists add column if not exists definition_lang text;
alter table study_goals add column if not exists link_list_ids uuid[];
alter table study_goals drop constraint if exists study_goals_link_source_check;
alter table study_goals add constraint study_goals_link_source_check check (link_source in ('none','estudo','livro','flashcards','audiolivro'));

-- Área de Lazer: Treino — plano semanal (workout_plan_items: cada linha é
-- uma atividade num dia da semana, ex.: "Corrida" na Segunda, com metas em
-- texto livre) + dias marcados como concluídos (workout_completions, uma
-- linha por data, usada pro foguinho). Substitui o modelo antigo de pastas/
-- exercícios com GIF e player de séries.
drop table if exists workout_exercises cascade;
drop table if exists workout_folders cascade;

create table if not exists workout_plan_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_of_week int not null check (day_of_week between 0 and 6), -- 0=domingo..6=sábado, igual Date.getDay()
  name text not null,
  goals text[] not null default '{}',
  sort_order int,
  created_at timestamptz not null default now()
);
alter table workout_plan_items enable row level security;

create table if not exists workout_completions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  created_at timestamptz not null default now(),
  unique(user_id, date)
);
alter table workout_completions enable row level security;

do $$ declare t text; begin foreach t in array array['workout_plan_items','workout_completions'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;

-- Finanças: Lista de compras (itens com foto, preço e link para a loja)
create table if not exists shopping_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  price numeric,
  link text,
  photo text,
  sort_order int,
  created_at timestamptz not null default now()
);
alter table shopping_items enable row level security;

do $$ declare t text; begin foreach t in array array['shopping_items'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;

-- Integração bancária via Pluggy (Open Finance)
-- Guarda a conexão (item) de cada banco ligado pelo usuário.
create table if not exists bank_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null unique,
  institution_name text,
  status text,
  last_synced_at timestamptz,
  created_at timestamptz not null default now()
);
alter table bank_connections enable row level security;

do $$ declare t text; begin foreach t in array array['bank_connections'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;

-- Marca de onde veio cada movimentação, e o id da transação na Pluggy
-- (evita duplicar a mesma movimentação importada em mais de uma sincronização).
alter table transactions add column if not exists source text not null default 'manual' check (source in ('manual','pluggy'));
alter table transactions add column if not exists pluggy_transaction_id text;
alter table transactions add column if not exists bank_connection_id uuid references bank_connections(id) on delete set null;
-- unique (não parcial): no Postgres, colunas NULL nunca conflitam entre si numa
-- constraint unique, então as movimentações manuais (sem pluggy_transaction_id)
-- continuam livres — só transações importadas duplicadas são bloqueadas.
alter table transactions drop constraint if exists transactions_pluggy_transaction_id_key;
alter table transactions add constraint transactions_pluggy_transaction_id_key unique (pluggy_transaction_id);

-- Área de Lazer: Filmes e Séries (o que a pessoa quer ver, está vendo ou já viu,
-- com progresso de episódios/temporadas e franquias/universos agrupados em pastas)
create table if not exists media_groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('filme','serie')),
  cover_image text,
  sort_order int,
  created_at timestamptz not null default now()
);
alter table media_groups enable row level security;

create table if not exists media_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  group_id uuid references media_groups(id) on delete cascade,
  kind text not null check (kind in ('filme','serie')),
  title text not null,
  link text,
  status text not null default 'quero_ver' check (status in ('quero_ver','assistindo','concluido')),
  has_seasons boolean not null default false,
  total_episodes int not null default 0,
  current_episode int not null default 0,
  current_season int not null default 1,
  seasons jsonb not null default '[]'::jsonb,
  photo text,
  sort_order int,
  created_at timestamptz not null default now()
);
alter table media_items enable row level security;

-- Atualização: foto de capa para cada filme/série (avulso ou dentro de um universo)
alter table media_items add column if not exists photo text;

create table if not exists game_groups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  cover_image text,
  sort_order int,
  created_at timestamptz not null default now()
);
alter table game_groups enable row level security;

create table if not exists game_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  group_id uuid references game_groups(id) on delete cascade,
  title text not null,
  link text,
  status text not null default 'quero_jogar' check (status in ('quero_jogar','jogando','zerado')),
  photo text,
  sort_order int,
  created_at timestamptz not null default now()
);
alter table game_items enable row level security;

do $$ declare t text; begin foreach t in array array['media_groups','media_items','game_groups','game_items'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;

-- Atualização: hora opcional para Lembretes Comuns (notificação com horário marcado)
alter table reminders add column if not exists time text;

-- Atualização: aba Calendário — eventos recorrentes em dias da semana (ex.: treino, aulas).
-- Feriados nacionais, datas comemorativas, lembretes, aniversários e metas de estudo já
-- existem em outras tabelas e são apenas *lidos* pela aba Calendário; só os eventos
-- recorrentes por dia da semana são exclusivos dela.
-- weekdays guarda os dias da semana em que o evento se repete, como texto separado por
-- vírgula (0=domingo ... 6=sábado), ex.: "1,3,5" para segunda/quarta/sexta.
create table if not exists calendar_recurring_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  weekdays text not null,
  time text,
  created_at timestamptz not null default now()
);
alter table calendar_recurring_events enable row level security;

do $$ declare t text; begin foreach t in array array['calendar_recurring_events'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;

-- Atualização: Metas "por dias" (conta automaticamente 1 dia por dia corrido a partir
-- da data de início, até bater a meta), data de início opcional (pra programar metas
-- futuras, em qualquer tipo de meta) e status "falhou" (disponível em todas as metas).
alter table study_goals add column if not exists start_date date;
alter table study_goals add column if not exists failed_at date;
alter table study_goals drop constraint if exists study_goals_mode_check;
alter table study_goals add constraint study_goals_mode_check check (mode in ('percent','count','dias','diaria','progressao'));
alter table study_goals drop constraint if exists study_goals_status_check;
alter table study_goals add constraint study_goals_status_check check (status in ('andamento','concluida','pausada','falhou'));

-- Atualização: Metas em conjunto — duas contas vinculadas por um código de convite
-- passam a ver e contribuir na mesma meta financeira (tabela "goals").

-- Vínculo entre duas contas (sem direção — user_a/user_b é só a ordem de criação).
create table if not exists partner_links (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references auth.users(id) on delete cascade,
  user_b uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint partner_links_no_self check (user_a <> user_b)
);
-- Evita vincular o mesmo par de contas duas vezes, independente da ordem.
create unique index if not exists partner_links_unique_pair
  on partner_links (least(user_a,user_b), greatest(user_a,user_b));
alter table partner_links enable row level security;
drop policy if exists "select_own_partner_links" on partner_links;
create policy "select_own_partner_links" on partner_links for select
  using (auth.uid() = user_a or auth.uid() = user_b);

-- Código de convite temporário (7 dias) gerado por quem quer convidar um parceiro.
create table if not exists invite_codes (
  code text primary key,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  consumed_by uuid references auth.users(id),
  consumed_at timestamptz
);
alter table invite_codes enable row level security;
drop policy if exists "select_own_invite_codes" on invite_codes;
drop policy if exists "insert_own_invite_codes" on invite_codes;
create policy "select_own_invite_codes" on invite_codes for select
  using (auth.uid() = created_by);
create policy "insert_own_invite_codes" on invite_codes for insert
  with check (auth.uid() = created_by);

-- Aceita um código de convite: valida, marca como usado e cria o vínculo entre as contas.
-- security definer porque quem aceita não tem (e não deve ter) permissão de leitura
-- sobre o código de outra pessoa antes de ele ser validado.
create or replace function accept_invite_code(p_code text)
returns table(partner_id uuid) as $$
declare
  v_row invite_codes%rowtype;
begin
  select * into v_row from invite_codes where code = p_code for update;
  if not found then
    raise exception 'Código inválido.';
  end if;
  if v_row.consumed_by is not null then
    raise exception 'Este código já foi usado.';
  end if;
  if v_row.expires_at < now() then
    raise exception 'Este código expirou.';
  end if;
  if v_row.created_by = auth.uid() then
    raise exception 'Você não pode aceitar seu próprio código.';
  end if;
  update invite_codes set consumed_by = auth.uid(), consumed_at = now() where code = p_code;
  insert into partner_links (user_a, user_b) values (v_row.created_by, auth.uid())
    on conflict (least(user_a,user_b), greatest(user_a,user_b)) do nothing;
  return query select v_row.created_by;
end;
$$ language plpgsql security definer set search_path = public;

-- Lista as contas já vinculadas à conta atual, com o e-mail de cada uma (pra exibir no app).
create or replace function get_my_partners()
returns table(partner_user_id uuid, partner_email text) as $$
begin
  return query
    select u.id, u.email::text from auth.users u
    join partner_links pl
      on (pl.user_a = auth.uid() and pl.user_b = u.id)
      or (pl.user_b = auth.uid() and pl.user_a = u.id);
end;
$$ language plpgsql security definer set search_path = public;

-- Marca se uma meta é "em conjunto" (visível/editável por quem está vinculado ao dono).
alter table goals add column if not exists shared boolean not null default false;

-- Substitui a política genérica de select/update de "goals" (criada no bloco de
-- budgets/goals/recurring_payments/study_goals) por versões que também liberam
-- acesso ao parceiro vinculado, quando a meta está marcada como "shared".
drop policy if exists "select_own_goals" on goals;
drop policy if exists "select_shared_goals" on goals;
create policy "select_own_goals" on goals for select using (auth.uid() = user_id);
create policy "select_shared_goals" on goals for select using (
  shared = true and exists (
    select 1 from partner_links pl
    where (pl.user_a = goals.user_id and pl.user_b = auth.uid())
       or (pl.user_b = goals.user_id and pl.user_a = auth.uid())
  )
);
drop policy if exists "update_own_goals" on goals;
drop policy if exists "update_shared_goals" on goals;
create policy "update_own_goals" on goals for update using (auth.uid() = user_id);
create policy "update_shared_goals" on goals for update using (
  shared = true and exists (
    select 1 from partner_links pl
    where (pl.user_a = goals.user_id and pl.user_b = auth.uid())
       or (pl.user_b = goals.user_id and pl.user_a = auth.uid())
  )
);

-- Atualização: Metas de estudo em conjunto — mesmo mecanismo já usado nas metas
-- financeiras (tabela "goals"), reaproveitando os mesmos partner_links/invite_codes.
alter table study_goals add column if not exists shared boolean not null default false;

drop policy if exists "select_own_study_goals" on study_goals;
drop policy if exists "select_shared_study_goals" on study_goals;
create policy "select_own_study_goals" on study_goals for select using (auth.uid() = user_id);
create policy "select_shared_study_goals" on study_goals for select using (
  shared = true and exists (
    select 1 from partner_links pl
    where (pl.user_a = study_goals.user_id and pl.user_b = auth.uid())
       or (pl.user_b = study_goals.user_id and pl.user_a = auth.uid())
  )
);
drop policy if exists "update_own_study_goals" on study_goals;
drop policy if exists "update_shared_study_goals" on study_goals;
create policy "update_own_study_goals" on study_goals for update using (auth.uid() = user_id);
create policy "update_shared_study_goals" on study_goals for update using (
  shared = true and exists (
    select 1 from partner_links pl
    where (pl.user_a = study_goals.user_id and pl.user_b = auth.uid())
       or (pl.user_b = study_goals.user_id and pl.user_a = auth.uid())
  )
);

-- Atualização: Storage para imagens de flashcards (listas estilo Quizlet).
-- Antes, cada imagem ficava embutida como base64 direto no jsonb `cards` de
-- study_flashcard_lists — isso fazia a página Flashcards baixar tudo de novo
-- (imagens incluídas) toda vez que era aberta, mesmo sem editar nada. Com o
-- Storage, o campo `image` de cada cartão passa a guardar só a URL pública,
-- e o navegador cacheia a imagem normalmente em vez de rebaixá-la à toa.
-- Bucket PÚBLICO (diferente de books/study_pdfs): a foto de um flashcard não
-- é dado sensível, e URLs públicas permitem cache HTTP comum em <img>.
-- Upload/edição/exclusão continuam restritos à própria pasta do usuário.
insert into storage.buckets (id, name, public)
values ('flashcard_images', 'flashcard_images', true)
on conflict (id) do nothing;

drop policy if exists "select_public_flashcard_images" on storage.objects;
drop policy if exists "insert_own_flashcard_images" on storage.objects;
drop policy if exists "update_own_flashcard_images" on storage.objects;
drop policy if exists "delete_own_flashcard_images" on storage.objects;

create policy "select_public_flashcard_images" on storage.objects for select
  using (bucket_id = 'flashcard_images');
create policy "insert_own_flashcard_images" on storage.objects for insert
  with check (bucket_id = 'flashcard_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_flashcard_images" on storage.objects for update
  using (bucket_id = 'flashcard_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_flashcard_images" on storage.objects for delete
  using (bucket_id = 'flashcard_images' and (storage.foldername(name))[1] = auth.uid()::text);

-- Atualização: card_count denormalizado em study_flashcard_lists.
-- A grade de listas (aba Flashcards) só mostrava "N termos" e por isso
-- precisava buscar o jsonb `cards` inteiro (que pode ter fotos/HTML pesado)
-- de TODAS as listas só pra contar os itens de cada uma. Com essa coluna, a
-- listagem passa a pedir só os campos leves (ver listSelect no app) e o
-- `cards` completo só é buscado quando uma lista específica é aberta (pra
-- estudar ou editar).
alter table study_flashcard_lists add column if not exists card_count int not null default 0;
update study_flashcard_lists set card_count = jsonb_array_length(cards)
  where card_count = 0 and jsonb_array_length(cards) <> 0;

-- Atualização: Storage para fotos da Lista de Compras (shopping_items.photo).
-- Mesmo padrão do flashcard_images: antes a foto ficava em base64 direto no
-- jsonb/coluna, baixada por completo (todos os itens, todas as fotos) toda
-- vez que a Lista de Compras abria. Agora o campo `photo` guarda só a URL
-- pública, e o navegador cacheia a imagem normalmente entre uma abertura e
-- outra da página.
insert into storage.buckets (id, name, public)
values ('shopping_images', 'shopping_images', true)
on conflict (id) do nothing;

drop policy if exists "select_public_shopping_images" on storage.objects;
drop policy if exists "insert_own_shopping_images" on storage.objects;
drop policy if exists "update_own_shopping_images" on storage.objects;
drop policy if exists "delete_own_shopping_images" on storage.objects;

create policy "select_public_shopping_images" on storage.objects for select
  using (bucket_id = 'shopping_images');
create policy "insert_own_shopping_images" on storage.objects for insert
  with check (bucket_id = 'shopping_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_shopping_images" on storage.objects for update
  using (bucket_id = 'shopping_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_shopping_images" on storage.objects for delete
  using (bucket_id = 'shopping_images' and (storage.foldername(name))[1] = auth.uid()::text);

-- Atualização: Storage para fotos de Filmes e Séries (media_items.photo e
-- media_groups.cover_image). Mesmo padrão de flashcard_images/shopping_images
-- — um bucket só, com prefixo "item-"/"group-" dentro da pasta do usuário,
-- pra não precisar de um bucket separado pra cada tipo de imagem.
insert into storage.buckets (id, name, public)
values ('media_images', 'media_images', true)
on conflict (id) do nothing;

drop policy if exists "select_public_media_images" on storage.objects;
drop policy if exists "insert_own_media_images" on storage.objects;
drop policy if exists "update_own_media_images" on storage.objects;
drop policy if exists "delete_own_media_images" on storage.objects;

create policy "select_public_media_images" on storage.objects for select
  using (bucket_id = 'media_images');
create policy "insert_own_media_images" on storage.objects for insert
  with check (bucket_id = 'media_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_media_images" on storage.objects for update
  using (bucket_id = 'media_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_media_images" on storage.objects for delete
  using (bucket_id = 'media_images' and (storage.foldername(name))[1] = auth.uid()::text);

-- Atualização: Storage para fotos de Jogos (game_items.photo e
-- game_groups.cover_image). Mesmo padrão de media_images: um bucket só, com
-- prefixo "item-"/"group-" dentro da pasta do usuário.
insert into storage.buckets (id, name, public)
values ('game_images', 'game_images', true)
on conflict (id) do nothing;

drop policy if exists "select_public_game_images" on storage.objects;
drop policy if exists "insert_own_game_images" on storage.objects;
drop policy if exists "update_own_game_images" on storage.objects;
drop policy if exists "delete_own_game_images" on storage.objects;

create policy "select_public_game_images" on storage.objects for select
  using (bucket_id = 'game_images');
create policy "insert_own_game_images" on storage.objects for insert
  with check (bucket_id = 'game_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_game_images" on storage.objects for update
  using (bucket_id = 'game_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_game_images" on storage.objects for delete
  using (bucket_id = 'game_images' and (storage.foldername(name))[1] = auth.uid()::text);

-- Atualização: Storage para capas de pasta de Treino (workout_folders.cover_image).
-- Mesmo padrão dos outros buckets de imagem do app.
insert into storage.buckets (id, name, public)
values ('workout_images', 'workout_images', true)
on conflict (id) do nothing;

drop policy if exists "select_public_workout_images" on storage.objects;
drop policy if exists "insert_own_workout_images" on storage.objects;
drop policy if exists "update_own_workout_images" on storage.objects;
drop policy if exists "delete_own_workout_images" on storage.objects;

create policy "select_public_workout_images" on storage.objects for select
  using (bucket_id = 'workout_images');
create policy "insert_own_workout_images" on storage.objects for insert
  with check (bucket_id = 'workout_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_workout_images" on storage.objects for update
  using (bucket_id = 'workout_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_workout_images" on storage.objects for delete
  using (bucket_id = 'workout_images' and (storage.foldername(name))[1] = auth.uid()::text);

-- Atualização: Storage para capas de pasta de Livros (book_groups.cover_image).
-- Os livros individuais já eram otimizados (listSelect + cover_thumb pequeno);
-- só as pastas ficavam de fora. Mesmo padrão dos outros buckets de imagem.
insert into storage.buckets (id, name, public)
values ('book_group_images', 'book_group_images', true)
on conflict (id) do nothing;

drop policy if exists "select_public_book_group_images" on storage.objects;
drop policy if exists "insert_own_book_group_images" on storage.objects;
drop policy if exists "update_own_book_group_images" on storage.objects;
drop policy if exists "delete_own_book_group_images" on storage.objects;

create policy "select_public_book_group_images" on storage.objects for select
  using (bucket_id = 'book_group_images');
create policy "insert_own_book_group_images" on storage.objects for insert
  with check (bucket_id = 'book_group_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_book_group_images" on storage.objects for update
  using (bucket_id = 'book_group_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_book_group_images" on storage.objects for delete
  using (bucket_id = 'book_group_images' and (storage.foldername(name))[1] = auth.uid()::text);

-- Atualização: Storage para capas de pasta de PDFs de Estudo
-- (study_pdf_groups.cover_image). Mesmo padrão de book_group_images: os
-- PDFs individuais já eram otimizados, só as pastas ficavam de fora.
insert into storage.buckets (id, name, public)
values ('study_pdf_group_images', 'study_pdf_group_images', true)
on conflict (id) do nothing;

drop policy if exists "select_public_study_pdf_group_images" on storage.objects;
drop policy if exists "insert_own_study_pdf_group_images" on storage.objects;
drop policy if exists "update_own_study_pdf_group_images" on storage.objects;
drop policy if exists "delete_own_study_pdf_group_images" on storage.objects;

create policy "select_public_study_pdf_group_images" on storage.objects for select
  using (bucket_id = 'study_pdf_group_images');
create policy "insert_own_study_pdf_group_images" on storage.objects for insert
  with check (bucket_id = 'study_pdf_group_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_study_pdf_group_images" on storage.objects for update
  using (bucket_id = 'study_pdf_group_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_study_pdf_group_images" on storage.objects for delete
  using (bucket_id = 'study_pdf_group_images' and (storage.foldername(name))[1] = auth.uid()::text);

-- Atualização: economia de egress na biblioteca de Notas — antes, abrir a
-- lista de notas baixava o "content" (HTML) inteiro de cada nota só pra
-- mostrar um resuminho de ~90 caracteres. Agora a listagem busca só um
-- resumo em texto puro (coluna "preview", mantida pelo próprio app a cada
-- salvamento) e o "content" completo só é buscado quando a nota é aberta.
alter table notes add column if not exists preview text not null default '';

-- Backfill único: gera o preview das notas que já existiam antes dessa coluna
-- (baseado no content puro, sem HTML — aproximação simples só pra não deixar
-- o preview vazio nas notas antigas; a partir de agora o app mantém isso).
update notes set preview = left(regexp_replace(coalesce(content, ''), '<[^>]*>', ' ', 'g'), 200)
  where preview = '' and content is not null and content <> '';

-- Busca em texto completo no servidor (título, conteúdo e tags) — a busca no
-- app não tem mais o "content" inteiro de todas as notas em memória (só o
-- preview), então uma busca por um trecho que não esteja nos primeiros ~200
-- caracteres precisa ser resolvida aqui, no banco. security invoker (padrão):
-- roda com o RLS de quem chama, então só enxerga as próprias notas.
create or replace function search_notes(p_query text)
returns setof notes
language sql
stable
as $$
  select *
  from notes
  where deleted_at is null
    and (
      title ilike '%' || p_query || '%'
      or content ilike '%' || p_query || '%'
      or exists (select 1 from unnest(tags) tg where tg ilike '%' || p_query || '%')
    )
  order by coalesce(sort_order, 2147483647), created_at asc;
$$;

-- Área de Estudos: "Word" — editor de texto completo (estilo Microsoft Word)
-- dentro do app. Segue o mesmo padrão de economia de egress já usado em
-- "notes": a listagem só busca um resumo em texto puro ("preview"), e o
-- "content" (HTML inteiro do documento) só é buscado quando o documento é
-- aberto (ver useEntity/fetchFull).
create table if not exists word_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Documento sem título',
  content text not null default '',
  preview text not null default '',
  page_size text not null default 'a4' check (page_size in ('a4','carta','oficio','tabloide','executivo','a3','a5','b5','livro11x18','livro12x18','livro14x21','livro16x23','livro17x24','livro6x9','livro55x85')),
  orientation text not null default 'retrato' check (orientation in ('retrato','paisagem')),
  margins text not null default 'normal' check (margins in ('estreita','moderada','normal','larga')),
  sort_order int,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
-- Bancos já criados: amplia os valores aceitos (novos tamanhos de papel e margem Moderada).
alter table word_documents drop constraint if exists word_documents_page_size_check;
alter table word_documents add constraint word_documents_page_size_check check (page_size in ('a4','carta','oficio','tabloide','executivo','a3','a5','b5','livro11x18','livro12x18','livro14x21','livro16x23','livro17x24','livro6x9','livro55x85'));
alter table word_documents drop constraint if exists word_documents_margins_check;
alter table word_documents add constraint word_documents_margins_check check (margins in ('estreita','moderada','normal','larga'));
alter table word_documents enable row level security;
-- Margem esquerda/direita personalizadas (em cm), definidas arrastando a
-- régua do editor. Nulo = segue o valor do preset em `margins` acima.
alter table word_documents add column if not exists margin_left numeric;
alter table word_documents add column if not exists margin_right numeric;
do $$ declare t text; begin foreach t in array array['word_documents'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;

-- Atualização: histórico de novidades do app. Cada linha publicada aqui vira
-- a notificação "Novas atualizações!" pra todo mundo que usa o app (não é
-- por usuário como as outras tabelas — select libera pra qualquer conta
-- autenticada, só insert/delete ficam restritos a quem publicou).
create table if not exists app_updates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  version text,
  items text[] not null default '{}',
  created_at timestamptz not null default now()
);
alter table app_updates enable row level security;
drop policy if exists "select_all_app_updates" on app_updates;
drop policy if exists "insert_own_app_updates" on app_updates;
drop policy if exists "delete_own_app_updates" on app_updates;
create policy "select_all_app_updates" on app_updates for select
  using (auth.uid() is not null);
create policy "insert_own_app_updates" on app_updates for insert
  with check (auth.uid() = user_id);
create policy "delete_own_app_updates" on app_updates for delete
  using (auth.uid() = user_id);

-- Atualização: saldo calculado no banco (em vez de baixar TODAS as
-- movimentações pro navegador só pra somar entradas − saídas). O app já
-- filtra por mês no cliente pro extrato/gráfico (isso continua precisando
-- da lista), mas o número do "Saldo" na Visão Geral passa a vir daqui —
-- é o primeiro passo pra, depois, também poder paginar/filtrar por período
-- a listagem de "Movimentações" sem perder o saldo total correto.
-- security invoker (padrão): roda com o RLS de quem chama; o filtro por
-- user_id abaixo é redundante de propósito, como reforço.
create or replace function get_transactions_balance()
returns numeric
language sql
stable
as $$
  select coalesce(sum(case when type = 'in' then value else -value end), 0)
  from transactions
  where user_id = auth.uid();
$$;

-- Aba "Gráfico": afazeres cadastrados pela pessoa (ex.: Livros, Inglês,
-- Matemática) e os registros de quais deles foram feitos em cada dia. O
-- gráfico (barras/pizza/rosca) e a dica de equilíbrio são calculados no
-- cliente a partir dessas duas tabelas.
create table if not exists activity_tracker_items (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  color text not null default 'red',
  sort_order int,
  created_at timestamptz not null default now()
);
-- "kind" classifica a categoria como desenvolvimento pessoal ou lazer, usado
-- pela dica de equilíbrio da aba Gráfico (nula = sem classificação).
alter table activity_tracker_items add column if not exists kind text check (kind is null or kind in ('desenvolvimento','lazer'));
create table if not exists activity_tracker_logs (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid not null references activity_tracker_items(id) on delete cascade,
  date date not null,
  created_at timestamptz not null default now(),
  unique(user_id, item_id, date)
);
-- Afazeres de verdade (texto + categoria), com status feito/pendente. É a
-- base da lista "Meus afazeres", do painel "Concluídos hoje" e dos gráficos
-- por categoria na aba Gráfico.
create table if not exists activity_tracker_todos (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid references activity_tracker_items(id) on delete set null,
  text text not null,
  done boolean not null default false,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table activity_tracker_items enable row level security;
alter table activity_tracker_logs enable row level security;
alter table activity_tracker_todos enable row level security;
do $$ declare t text; begin foreach t in array array['activity_tracker_items','activity_tracker_logs','activity_tracker_todos'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;


-- Cozinha: receitas (link, ingredientes, modo de preparo)
create table if not exists recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  link text,
  ingredients jsonb not null default '[]'::jsonb,
  steps text,
  notes text,
  created_at timestamptz not null default now()
);
alter table recipes enable row level security;

do $$ declare t text; begin foreach t in array array['recipes'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;


-- Cozinha: pastas e favoritos (rode este bloco no SQL Editor se a tabela recipes já existia)
create table if not exists recipe_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  sort_order int,
  created_at timestamptz not null default now()
);
alter table recipe_folders enable row level security;

alter table recipes add column if not exists folder_id uuid references recipe_folders(id) on delete set null;
alter table recipes add column if not exists favorite boolean not null default false;

do $$ declare t text; begin foreach t in array array['recipe_folders'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;


-- Treino: séries, tipo de esforço (carga/quantidade/tempo), repetições, intervalo e link de GIF.
-- (o GIF escolhido do aparelho fica só no IndexedDB do aparelho — não vai pro banco)
alter table workout_plan_items add column if not exists sets int;
alter table workout_plan_items add column if not exists metric text;
alter table workout_plan_items add column if not exists reps int;
alter table workout_plan_items add column if not exists amount numeric;
alter table workout_plan_items add column if not exists rest_seconds int;
alter table workout_plan_items add column if not exists gif_url text;


-- Treino: faixas de repetição/descanso (ex.: 10-12 reps, 90-120 s) e observações por dia (Colar treino).
alter table workout_plan_items add column if not exists reps_max int;
alter table workout_plan_items add column if not exists rest_max int;

create table if not exists workout_day_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day_of_week int not null check (day_of_week between 0 and 6),
  text text not null default '',
  created_at timestamptz not null default now(),
  unique(user_id, day_of_week)
);
alter table workout_day_notes enable row level security;

do $$ declare t text; begin foreach t in array array['workout_day_notes'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;


-- Treino › Biblioteca: pastas com capa e treinos específicos dentro delas.
-- Os treinos da pasta usam a mesma tabela workout_plan_items (com folder_id e sem dia da semana),
-- e as observações da pasta usam workout_day_notes (com folder_id).
create table if not exists workout_library_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  cover_image text,
  sort_order int,
  created_at timestamptz not null default now()
);
alter table workout_library_folders enable row level security;

alter table workout_plan_items alter column day_of_week drop not null;
alter table workout_plan_items add column if not exists folder_id uuid references workout_library_folders(id) on delete cascade;
alter table workout_plan_items add column if not exists video_url text;

alter table workout_day_notes alter column day_of_week drop not null;
alter table workout_day_notes add column if not exists folder_id uuid references workout_library_folders(id) on delete cascade;
create unique index if not exists workout_day_notes_user_folder on workout_day_notes(user_id, folder_id);

do $$ declare t text; begin foreach t in array array['workout_library_folders'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;

-- Treino: treinos conjugados + histórico de carga por exercício. Pode rodar mais de uma vez sem problema.

-- 1) Treino conjugado (ex.: Leg press + Afundo): lista de exercícios guardada junto do item.
alter table workout_plan_items add column if not exists combo jsonb;

-- 2) Histórico de carga/repetições/tempo (uma linha por exercício por dia; "part" = posição dentro do conjugado).
create table if not exists workout_load_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid not null references workout_plan_items(id) on delete cascade,
  part int not null default 0,
  date date not null,
  metric text not null,
  amount numeric,
  reps numeric,
  reps_max numeric,
  from_amount numeric,
  from_reps numeric,
  from_reps_max numeric,
  created_at timestamptz not null default now()
);
alter table workout_load_history add column if not exists part int not null default 0;
alter table workout_load_history drop constraint if exists workout_load_history_user_id_item_id_date_key;
create unique index if not exists workout_load_history_uniq on workout_load_history(user_id, item_id, part, date);
create index if not exists workout_load_history_user_date on workout_load_history(user_id, date);
alter table workout_load_history enable row level security;

do $$ declare t text; begin foreach t in array array['workout_load_history'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;

-- Cozinha: foto da receita (escolhida do computador/celular ou link de imagem).
-- Pode rodar mais de uma vez sem problema.
alter table recipes add column if not exists image text;

insert into storage.buckets (id, name, public)
values ('recipe_images', 'recipe_images', true)
on conflict (id) do nothing;

drop policy if exists "select_public_recipe_images" on storage.objects;
drop policy if exists "insert_own_recipe_images" on storage.objects;
drop policy if exists "update_own_recipe_images" on storage.objects;
drop policy if exists "delete_own_recipe_images" on storage.objects;

create policy "select_public_recipe_images" on storage.objects for select
  using (bucket_id = 'recipe_images');
create policy "insert_own_recipe_images" on storage.objects for insert
  with check (bucket_id = 'recipe_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_recipe_images" on storage.objects for update
  using (bucket_id = 'recipe_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_recipe_images" on storage.objects for delete
  using (bucket_id = 'recipe_images' and (storage.foldername(name))[1] = auth.uid()::text);

-- Atualização: aba Audiolivros (estante, player e dashboard)
-- Os arquivos de áudio ficam só no aparelho (IndexedDB); aqui vai apenas o
-- cadastro, a posição de onde parou e os marcadores, pra sincronizar.
create table if not exists audiobooks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  author text,
  status text not null default 'quero_ouvir' check (status in ('ouvindo','ouvido','quero_ouvir')),
  tracks jsonb not null default '[]',
  total_seconds int not null default 0,
  current_track int not null default 0,
  current_pos int not null default 0,
  last_played_at timestamptz,
  bookmarks jsonb not null default '[]',
  cover_thumb text,
  sort_order int,
  created_at timestamptz not null default now()
);
create table if not exists audio_stats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  month text not null, -- formato "AAAA-MM"
  seconds int not null default 0,
  completed int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, month)
);
alter table audiobooks enable row level security;
alter table audio_stats enable row level security;
do $$
declare
  t text;
begin
  foreach t in array array['audiobooks','audio_stats']
  loop
    execute format('drop policy if exists "select_own_%1$s" on %1$s', t);
    execute format('drop policy if exists "insert_own_%1$s" on %1$s', t);
    execute format('drop policy if exists "update_own_%1$s" on %1$s', t);
    execute format('drop policy if exists "delete_own_%1$s" on %1$s', t);
    execute format('create policy "select_own_%1$s" on %1$s for select using (auth.uid() = user_id)', t);
    execute format('create policy "insert_own_%1$s" on %1$s for insert with check (auth.uid() = user_id)', t);
    execute format('create policy "update_own_%1$s" on %1$s for update using (auth.uid() = user_id)', t);
    execute format('create policy "delete_own_%1$s" on %1$s for delete using (auth.uid() = user_id)', t);
  end loop;
end $$;

-- Atualização: arquivos de audiolivros na nuvem (para ouvir em outros aparelhos)
-- Bucket privado; cada aparelho baixa um capítulo só quando for tocá-lo e guarda
-- uma cópia local (IndexedDB), então o egress é feito uma única vez por capítulo.
insert into storage.buckets (id, name, public)
values ('audiobooks', 'audiobooks', false)
on conflict (id) do nothing;

drop policy if exists "select_own_audiobook_files" on storage.objects;
drop policy if exists "insert_own_audiobook_files" on storage.objects;
drop policy if exists "update_own_audiobook_files" on storage.objects;
drop policy if exists "delete_own_audiobook_files" on storage.objects;

create policy "select_own_audiobook_files" on storage.objects for select
  using (bucket_id = 'audiobooks' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "insert_own_audiobook_files" on storage.objects for insert
  with check (bucket_id = 'audiobooks' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_audiobook_files" on storage.objects for update
  using (bucket_id = 'audiobooks' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_audiobook_files" on storage.objects for delete
  using (bucket_id = 'audiobooks' and (storage.foldername(name))[1] = auth.uid()::text);

-- Atualização: integração com o Strava (aba Treino › Corridas)
-- strava_connections guarda os tokens OAuth e fica SEM policies de propósito: só a
-- Edge Function "strava" (service role) lê/escreve; o navegador nunca vê os tokens.
create table if not exists strava_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  athlete_id bigint,
  athlete_name text,
  access_token text not null,
  refresh_token text not null,
  expires_at bigint not null,
  scope text,
  last_synced_at timestamptz,
  created_at timestamptz not null default now()
);
alter table strava_connections enable row level security;

-- strava_runs: corridas importadas. O navegador só lê; a Edge Function grava.
create table if not exists strava_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  strava_id bigint not null,
  name text,
  sport_type text,
  start_date timestamptz,
  start_date_local timestamptz,
  distance double precision not null default 0,
  moving_time integer not null default 0,
  elapsed_time integer not null default 0,
  elevation double precision not null default 0,
  avg_speed double precision,
  max_speed double precision,
  avg_hr double precision,
  max_hr double precision,
  avg_cadence double precision,
  polyline text,
  created_at timestamptz not null default now(),
  unique (user_id, strava_id)
);
create index if not exists strava_runs_user_date_idx on strava_runs (user_id, start_date_local desc);
alter table strava_runs enable row level security;
drop policy if exists "select_own_strava_runs" on strava_runs;
create policy "select_own_strava_runs" on strava_runs for select using (auth.uid() = user_id);

-- Atualização: senha por nota. O conteúdo de uma nota protegida é guardado
-- criptografado no próprio app (AES-GCM, ver src/lib/noteCrypto.js) e o
-- "preview" fica vazio — "locked" só diz se a nota precisa de senha pra abrir.
alter table notes add column if not exists locked boolean not null default false;

-- Atualização: Metas diárias (ex.: "ler 10 páginas por dia" de um livro ou
-- "ouvir 30 minutos por dia" de um audiolivro). link_pdf_id guarda o id do
-- livro/audiolivro; daily_done/daily_date guardam o progresso do dia (zera
-- quando a data muda); daily_notify_time é o horário (HH:MM) em que o app
-- começa a avisar que a meta do dia ainda não foi cumprida.
alter table study_goals drop constraint if exists study_goals_mode_check;
alter table study_goals add constraint study_goals_mode_check check (mode in ('percent','count','dias','diaria','progressao'));
alter table study_goals drop constraint if exists study_goals_link_source_check;
alter table study_goals add constraint study_goals_link_source_check check (link_source in ('none','estudo','livro','flashcards','audiolivro'));
alter table study_goals add column if not exists daily_unit text check (daily_unit in ('paginas','minutos'));
alter table study_goals add column if not exists daily_target numeric not null default 0;
alter table study_goals add column if not exists daily_done numeric not null default 0;
alter table study_goals add column if not exists daily_date date;
alter table study_goals add column if not exists daily_notify_time text;

-- Atualização: notas dentro do player de audiolivros (mesmo editor das anotações dos livros).
alter table audiobooks add column if not exists notes text;

-- Atualização: citações escritas à mão nos audiolivros (aparecem no Dashboard dos Audiolivros).
alter table audiobooks add column if not exists quotes jsonb not null default '[]';

-- Atualização: Lembretes Comuns recorrentes (todo dia / toda semana em dias escolhidos / todo mês).
-- recurrence: 'daily' | 'weekly' | 'monthly' (nulo = não repete). weekdays: 0=domingo ... 6=sábado,
-- separados por vírgula (ex.: '3' para quarta, '1,3,5' para seg/qua/sex). No mensal, o dia vem de `date` (dd/mm).
alter table reminders add column if not exists recurrence text;
alter table reminders add column if not exists weekdays text;

-- Atualização: descrição nos Lembretes Comuns (texto livre com o que precisa ser lembrado).
alter table reminders add column if not exists description text;

-- Atualização: aba Músicas (Área de Lazer)
-- Playlists e músicas vêm de links do YouTube / YouTube Music. Nada de áudio é guardado:
-- só o cadastro (video_id, título, artista) e a letra, pra sincronizar entre aparelhos.
create table if not exists music_playlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  source_list_id text,
  sort_order int,
  created_at timestamptz not null default now()
);
create table if not exists music_tracks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  playlist_id uuid references music_playlists(id) on delete cascade,
  video_id text not null,
  title text not null,
  artist text,
  duration int not null default 0,
  lyrics text,
  lyrics_synced text,           -- letra com tempos (formato LRC), quando existir
  lyrics_source text,           -- 'lrclib' | 'youtube' | 'manual' | 'none'
  sort_order int,
  created_at timestamptz not null default now()
);
create index if not exists music_tracks_playlist_idx on music_tracks (playlist_id);
alter table music_playlists enable row level security;
alter table music_tracks enable row level security;
do $$
declare
  t text;
begin
  foreach t in array array['music_playlists','music_tracks']
  loop
    execute format('drop policy if exists "select_own_%1$s" on %1$s', t);
    execute format('drop policy if exists "insert_own_%1$s" on %1$s', t);
    execute format('drop policy if exists "update_own_%1$s" on %1$s', t);
    execute format('drop policy if exists "delete_own_%1$s" on %1$s', t);
    execute format('create policy "select_own_%1$s" on %1$s for select using (auth.uid() = user_id)', t);
    execute format('create policy "insert_own_%1$s" on %1$s for insert with check (auth.uid() = user_id)', t);
    execute format('create policy "update_own_%1$s" on %1$s for update using (auth.uid() = user_id)', t);
    execute format('create policy "delete_own_%1$s" on %1$s for delete using (auth.uid() = user_id)', t);
  end loop;
end $$;


-- Atualização: Metas de evolução (ex.: flexões 40 -> 60, subindo +1 por dia).
-- current_value/target_value/unit já existem; prog_step = quanto precisa subir por dia;
-- prog_date = último dia registrado; prog_hold = falhou no mínimo e precisa manter o novo atual no dia seguinte.
alter table study_goals drop constraint if exists study_goals_mode_check;
alter table study_goals add constraint study_goals_mode_check check (mode in ('percent','count','dias','diaria','progressao'));
alter table study_goals add column if not exists prog_step numeric not null default 1;
alter table study_goals add column if not exists prog_date date;
alter table study_goals add column if not exists prog_hold boolean not null default false;

-- Atualização: valor inicial da meta de evolução (a barra de progresso começa daqui).
alter table study_goals add column if not exists prog_start numeric;

-- Atualização: meta de evolução só em dias úteis (sábado e domingo = descanso, sem lembrete).
alter table study_goals add column if not exists prog_weekdays_only boolean not null default false;


-- Atualização: saldos, cartões e investimentos vindos do banco (Pluggy).
-- Preenchida pela função pluggy-sync; type = BANK (conta), CREDIT (cartão) ou INVESTMENT.
create table if not exists bank_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bank_connection_id uuid references bank_connections(id) on delete cascade,
  pluggy_account_id text not null unique,
  institution_name text,
  name text,
  type text,
  subtype text,
  balance numeric,
  credit_limit numeric,
  available_credit numeric,
  bill_due_date date,
  minimum_payment numeric,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table bank_accounts enable row level security;
do $$ declare t text; begin foreach t in array array['bank_accounts'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;


-- Atualização: Pluggy passa a puxar também cartões (compras da fatura por categoria), dívidas (empréstimos) e histórico de 12 meses.
alter table bank_connections add column if not exists history_synced boolean not null default false;
alter table card_purchases add column if not exists source text not null default 'manual';
alter table card_purchases add column if not exists bank_connection_id uuid references bank_connections(id) on delete cascade;
alter table debts add column if not exists source text not null default 'manual';
alter table debts add column if not exists pluggy_id text;
alter table debts add column if not exists bank_connection_id uuid references bank_connections(id) on delete cascade;
alter table debts drop constraint if exists debts_pluggy_id_key;
alter table debts add constraint debts_pluggy_id_key unique (pluggy_id);


-- Atualização: faturas do cartão de crédito (valor total, vencimento, mínimo) trazidas da Pluggy pela função pluggy-sync.
-- Rode só este bloco no SQL Editor do Supabase.
create table if not exists card_bills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bank_connection_id uuid references bank_connections(id) on delete cascade,
  pluggy_bill_id text not null unique,
  pluggy_account_id text not null,
  due_date date,
  total_amount numeric,
  minimum_payment numeric,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists card_bills_account_idx on card_bills(pluggy_account_id, due_date desc);
alter table card_bills enable row level security;
do $$ declare t text; begin foreach t in array array['card_bills'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;


-- Atualização: compras parceladas no cartão (parcela X de Y) trazidas da Pluggy pela função pluggy-sync.
-- Rode só este bloco no SQL Editor do Supabase.
create table if not exists card_installments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bank_connection_id uuid references bank_connections(id) on delete cascade,
  pluggy_account_id text not null,
  description text,
  category text,
  installment_number int not null,
  total_installments int not null,
  installment_amount numeric not null,
  total_amount numeric,
  purchase_date date,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists card_installments_conn_idx on card_installments(bank_connection_id);
alter table card_installments enable row level security;
do $$ declare t text; begin foreach t in array array['card_installments'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;


-- Atualização: detalhes dos investimentos (valor aplicado, rendimento, taxa, vencimento) trazidos da Pluggy pela função pluggy-sync.
-- Rode só este bloco no SQL Editor do Supabase.
create table if not exists investment_details (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bank_connection_id uuid references bank_connections(id) on delete cascade,
  pluggy_account_id text not null unique,
  kind text,
  issuer text,
  invested_amount numeric,
  profit numeric,
  annual_rate numeric,
  last_month_rate numeric,
  last_12m_rate numeric,
  rate_label text,
  issue_date date,
  due_date date,
  status text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table investment_details enable row level security;
do $$ declare t text; begin foreach t in array array['investment_details'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;


-- Atualização: cheque especial (limite/uso) e data de fechamento da fatura, trazidos da Pluggy pela função pluggy-sync.
-- Rode só este bloco no SQL Editor do Supabase.
create table if not exists account_details (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bank_connection_id uuid references bank_connections(id) on delete cascade,
  pluggy_account_id text not null unique,
  overdraft_limit numeric,
  overdraft_used numeric,
  overdraft_unarranged numeric,
  bill_close_date date,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table account_details enable row level security;
do $$ declare t text; begin foreach t in array array['account_details'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;


-- Atualização: detalhes das movimentações do banco (pendente, estabelecimento, forma de pagamento, quem pagou/recebeu)
-- trazidos da Pluggy pela função pluggy-sync. Rode só este bloco no SQL Editor do Supabase.
create table if not exists transaction_details (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bank_connection_id uuid references bank_connections(id) on delete cascade,
  pluggy_transaction_id text not null unique,
  tx_date date,
  status text,
  merchant_name text,
  payment_method text,
  counterparty_name text,
  reason text,
  balance_after numeric,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists transaction_details_date_idx on transaction_details(user_id, tx_date desc);
alter table transaction_details enable row level security;
do $$ declare t text; begin foreach t in array array['transaction_details'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;


-- Atualização: detalhes dos empréstimos/financiamentos (parcelas, juros, CET, saldo devedor) trazidos da Pluggy pela
-- função pluggy-sync. Rode só este bloco no SQL Editor do Supabase.
create table if not exists loan_details (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bank_connection_id uuid references bank_connections(id) on delete cascade,
  pluggy_id text not null unique,
  contract_number text,
  contract_date date,
  first_due_date date,
  next_due_date date,
  end_date date,
  installments_total int,
  installments_paid int,
  installments_remaining int,
  installments_overdue int,
  outstanding_balance numeric,
  contract_amount numeric,
  interest_rate numeric,
  rate_periodicity text,
  rate_kind text,
  cet numeric,
  periodicity text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table loan_details enable row level security;
do $$ declare t text; begin foreach t in array array['loan_details'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;


-- Atualização: avisos de movimentações novas do banco (entrou/saiu dinheiro) e estado da última leitura do banco.
-- Rode só este bloco no SQL Editor do Supabase.
create table if not exists bank_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bank_connection_id uuid references bank_connections(id) on delete cascade,
  transaction_id uuid,
  description text,
  value numeric not null,
  type text not null,
  tx_date date,
  seen boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists bank_events_user_idx on bank_events(user_id, seen, created_at desc);

create table if not exists bank_sync_status (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bank_connection_id uuid not null unique references bank_connections(id) on delete cascade,
  institution_name text,
  item_status text,
  item_updated_at timestamptz,   -- quando a Pluggy leu o BANCO pela última vez
  synced_at timestamptz not null default now(),   -- quando o servidor leu a Pluggy
  created_at timestamptz not null default now()
);

alter table bank_events enable row level security;
alter table bank_sync_status enable row level security;
do $$ declare t text; begin foreach t in array array['bank_events','bank_sync_status'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;


-- Atualização: aba Conquistas (medalhas bronze/prata/ouro, com história e fotos).
-- "photos" guarda uma lista [{id, url, caption}]; as imagens ficam no bucket público
-- "achievement_images" (mesmo padrão dos outros buckets de imagem do app).
create table if not exists achievements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  description text,
  tier text not null default 'bronze' check (tier in ('bronze','prata','ouro')),
  achieved_on date,
  mood text,
  photos jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
alter table achievements enable row level security;

do $$ declare t text; begin foreach t in array array['achievements'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;

insert into storage.buckets (id, name, public)
values ('achievement_images', 'achievement_images', true)
on conflict (id) do nothing;

drop policy if exists "select_public_achievement_images" on storage.objects;
drop policy if exists "insert_own_achievement_images" on storage.objects;
drop policy if exists "update_own_achievement_images" on storage.objects;
drop policy if exists "delete_own_achievement_images" on storage.objects;

create policy "select_public_achievement_images" on storage.objects for select
  using (bucket_id = 'achievement_images');
create policy "insert_own_achievement_images" on storage.objects for insert
  with check (bucket_id = 'achievement_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_achievement_images" on storage.objects for update
  using (bucket_id = 'achievement_images' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_achievement_images" on storage.objects for delete
  using (bucket_id = 'achievement_images' and (storage.foldername(name))[1] = auth.uid()::text);

-- Atualização: Treino com dois planos (academia / casa). Linhas antigas ficam em "academia".
alter table workout_plan_items add column if not exists plan text not null default 'academia' check (plan in ('academia','casa'));
alter table workout_day_notes add column if not exists plan text not null default 'academia' check (plan in ('academia','casa'));
-- a observação por dia era única por (usuário, dia); agora é única por (usuário, plano, dia)
alter table workout_day_notes drop constraint if exists workout_day_notes_user_id_day_of_week_key;
create unique index if not exists workout_day_notes_user_plan_day on workout_day_notes(user_id, plan, day_of_week);

-- Atualização: Conquistas favoritas.
alter table achievements add column if not exists favorite boolean not null default false;

-- =====================================================================
-- Atualização: CENTRAL FINANCEIRA (aba Finanças)
-- Totalmente aditiva e idempotente: não apaga nem altera nenhum dado existente.
-- Pode rodar este bloco (ou o schema.sql inteiro) mais de uma vez sem erro.
-- =====================================================================

-- 1) Contas e cartões cadastrados à mão (os saldos vindos do banco continuam em bank_accounts).
create table if not exists fin_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  kind text not null default 'bank' check (kind in ('bank','cash','wallet','investment','reserve','credit_card','other')),
  institution text,
  initial_balance numeric not null default 0,
  credit_limit numeric,                -- só cartão de crédito
  closing_day int check (closing_day between 1 and 31),   -- só cartão: dia de fechamento da fatura
  due_day int check (due_day between 1 and 31),           -- só cartão: dia de vencimento da fatura
  pay_account_id uuid references fin_accounts(id) on delete set null, -- conta que costuma pagar a fatura
  color text,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

-- 2) Investimentos cadastrados à mão + histórico de aportes/retiradas/rendimentos/taxas/valores.
create table if not exists investments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  institution text,
  asset_class text not null default 'outro' check (asset_class in ('tesouro','cdb','lci_lca','acoes','fii','etf','fundos','previdencia','cripto','outro')),
  quantity numeric,
  avg_price numeric,
  invested numeric not null default 0,       -- total aportado (soma dos aportes)
  current_value numeric not null default 0,  -- valor atual informado
  applied_on date,
  due_date date,
  rate_label text,                            -- ex.: "110% do CDI", "IPCA + 6%"
  data_source text not null default 'manual' check (data_source in ('manual','estimated')),
  value_updated_on date,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists investment_moves (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  investment_id uuid not null references investments(id) on delete cascade,
  date date not null default current_date,
  kind text not null check (kind in ('aporte','retirada','rendimento','taxa','valor')),
  amount numeric not null default 0,
  quantity numeric,
  price numeric,
  value_after numeric,                        -- valor atual do ativo logo depois deste registro
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists investment_moves_inv_idx on investment_moves(user_id, investment_id, date);

-- 3) Patrimônio: bens, obrigações e fotografias mensais.
create table if not exists fin_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  kind text not null default 'outro' check (kind in ('imovel','veiculo','reserva','investimento','outro')),
  value numeric not null default 0,
  acquired_on date,
  notes text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create table if not exists fin_liabilities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  kind text not null default 'outro' check (kind in ('financiamento','emprestimo','outro')),
  value numeric not null default 0,
  notes text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create table if not exists net_worth_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  month text not null,                        -- AAAA-MM
  assets numeric not null default 0,
  liabilities numeric not null default 0,
  net numeric not null default 0,
  breakdown jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, month)
);

-- 4) Cenários de planejamento de longo prazo (projeções, não garantias).
create table if not exists fin_scenarios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  initial_wealth numeric not null default 0,
  monthly_income numeric not null default 0,
  monthly_expense numeric not null default 0,
  monthly_contribution numeric not null default 0,
  annual_return numeric not null default 0,   -- % ao ano (hipótese)
  inflation numeric not null default 0,       -- % ao ano (estimada)
  goal_amount numeric,
  goal_years numeric,
  index_contribution boolean not null default false, -- aporte corrigido pela inflação a cada ano
  notes text,
  created_at timestamptz not null default now()
);
alter table fin_scenarios add column if not exists index_contribution boolean not null default false;

-- 5) Dívidas: campos extras (tudo opcional) + histórico de pagamentos.
alter table debts add column if not exists institution text;
alter table debts add column if not exists initial_amount numeric;       -- valor inicial contratado
alter table debts add column if not exists current_balance numeric;      -- saldo devedor informado (vazio = total - pago)
alter table debts add column if not exists interest_rate numeric;        -- taxa de juros (%)
alter table debts add column if not exists rate_period text check (rate_period in ('month','year'));
alter table debts add column if not exists cet numeric;                  -- custo efetivo total (% a.a.)
alter table debts add column if not exists installments_total int;
alter table debts add column if not exists installment_value numeric;
alter table debts add column if not exists due_day int check (due_day between 1 and 31);
alter table debts add column if not exists start_date date;
alter table debts add column if not exists end_date date;
alter table debts add column if not exists amortization text check (amortization in ('price','sac','outro'));
alter table debts add column if not exists account_id uuid references fin_accounts(id) on delete set null;
alter table debts add column if not exists notes text;

create table if not exists debt_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  debt_id uuid not null references debts(id) on delete cascade,
  date date not null default current_date,
  amount numeric not null,
  balance_after numeric,
  transaction_id uuid,                        -- movimentação (saída) gerada por este pagamento
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists debt_payments_debt_idx on debt_payments(user_id, debt_id, date);

-- 6) Movimentações: campos novos (linhas antigas continuam valendo: tipo "normal", status "pago").
alter table transactions add column if not exists kind text not null default 'normal' check (kind in ('normal','transfer','card_payment'));
alter table transactions add column if not exists status text not null default 'paid' check (status in ('paid','pending','scheduled'));
alter table transactions add column if not exists account_id uuid references fin_accounts(id) on delete set null;     -- conta usada (origem, nas transferências)
alter table transactions add column if not exists account_to_id uuid references fin_accounts(id) on delete set null;  -- destino da transferência (vazio = ativo fora das contas, ex.: investimento)
alter table transactions add column if not exists card_id uuid references fin_accounts(id) on delete set null;        -- compra no cartão / pagamento de fatura
alter table transactions add column if not exists invoice_ref text;                                                  -- fatura (AAAA-MM do vencimento) paga por um pagamento de fatura
alter table transactions add column if not exists subcat text;
alter table transactions add column if not exists payment_method text;
alter table transactions add column if not exists tags jsonb not null default '[]'::jsonb;
alter table transactions add column if not exists notes text;
alter table transactions add column if not exists splits jsonb;                                                      -- [{cat, subcat, value}] quando dividida em categorias
alter table transactions add column if not exists installment_group uuid;
alter table transactions add column if not exists installment_no int;
alter table transactions add column if not exists installment_total int;
alter table transactions add column if not exists recurrence_key text;                                               -- "fixed:<id>:AAAA-MM-DD" — impede gerar a mesma ocorrência duas vezes
alter table transactions add column if not exists debt_id uuid references debts(id) on delete set null;
alter table transactions add column if not exists invest_id uuid references investments(id) on delete set null;
alter table transactions add column if not exists attachment_path text;                                              -- comprovante (bucket fin_attachments)
alter table transactions drop constraint if exists transactions_recurrence_key_unique;
alter table transactions add constraint transactions_recurrence_key_unique unique (user_id, recurrence_key);
create index if not exists transactions_user_date_idx on transactions(user_id, date);
create index if not exists transactions_user_account_idx on transactions(user_id, account_id);
create index if not exists transactions_user_card_idx on transactions(user_id, card_id) where card_id is not null;

-- 7) Pagamentos fixos e recorrentes: frequência, vigência, conta e geração sem duplicar.
alter table recurring_payments add column if not exists frequency text not null default 'monthly' check (frequency in ('weekly','biweekly','monthly','bimonthly','quarterly','semiannual','yearly'));
alter table recurring_payments add column if not exists start_date date;
alter table recurring_payments add column if not exists end_date date;
alter table recurring_payments add column if not exists account_id uuid references fin_accounts(id) on delete set null;
alter table recurring_payments add column if not exists card_id uuid references fin_accounts(id) on delete set null;
alter table recurring_payments add column if not exists subcat text;
alter table recurring_payments add column if not exists payment_method text;
alter table recurring_payments add column if not exists skipped_keys jsonb not null default '[]'::jsonb;
alter table fixed_payments add column if not exists cat text;
alter table fixed_payments add column if not exists account_id uuid references fin_accounts(id) on delete set null;
alter table fixed_payments add column if not exists card_id uuid references fin_accounts(id) on delete set null;
alter table fixed_payments add column if not exists start_date date;
alter table fixed_payments add column if not exists end_date date;
alter table fixed_payments add column if not exists active boolean not null default true;
alter table fixed_payments add column if not exists skipped_keys jsonb not null default '[]'::jsonb;

-- 8) Segurança: cada pessoa só enxerga e altera as próprias linhas (RLS), igual às demais tabelas.
alter table fin_accounts enable row level security;
alter table investments enable row level security;
alter table investment_moves enable row level security;
alter table fin_assets enable row level security;
alter table fin_liabilities enable row level security;
alter table net_worth_snapshots enable row level security;
alter table fin_scenarios enable row level security;
alter table debt_payments enable row level security;
do $$ declare t text; begin foreach t in array array['fin_accounts','investments','investment_moves','fin_assets','fin_liabilities','net_worth_snapshots','fin_scenarios','debt_payments'] loop
 execute format('drop policy if exists "select_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "insert_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "update_own_%1$s" on %1$s',t);
 execute format('drop policy if exists "delete_own_%1$s" on %1$s',t);
 execute format('create policy "select_own_%1$s" on %1$s for select using(auth.uid()=user_id)',t);
 execute format('create policy "insert_own_%1$s" on %1$s for insert with check(auth.uid()=user_id)',t);
 execute format('create policy "update_own_%1$s" on %1$s for update using(auth.uid()=user_id)',t);
 execute format('create policy "delete_own_%1$s" on %1$s for delete using(auth.uid()=user_id)',t);
end loop; end $$;

-- 9) Comprovantes das movimentações (bucket privado; cada pessoa só acessa a própria pasta).
insert into storage.buckets (id, name, public)
values ('fin_attachments', 'fin_attachments', false)
on conflict (id) do nothing;

drop policy if exists "select_own_fin_attachments" on storage.objects;
drop policy if exists "insert_own_fin_attachments" on storage.objects;
drop policy if exists "update_own_fin_attachments" on storage.objects;
drop policy if exists "delete_own_fin_attachments" on storage.objects;
create policy "select_own_fin_attachments" on storage.objects for select
  using (bucket_id = 'fin_attachments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "insert_own_fin_attachments" on storage.objects for insert
  with check (bucket_id = 'fin_attachments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "update_own_fin_attachments" on storage.objects for update
  using (bucket_id = 'fin_attachments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "delete_own_fin_attachments" on storage.objects for delete
  using (bucket_id = 'fin_attachments' and (storage.foldername(name))[1] = auth.uid()::text);

-- 10) Saldos calculados no banco (sem baixar todo o histórico).
--   • Só entra no saldo o que está PAGO e que movimentou dinheiro de verdade:
--       - compra no cartão (kind normal + card_id) NÃO mexe no saldo — só o pagamento da fatura mexe (evita contar 2x);
--       - transferência entre contas próprias soma 0 no total (sai de uma, entra na outra);
--       - transferência para fora das contas (ex.: aporte em investimento) tira dinheiro das contas.
--   • get_transactions_balance(): efeito total das movimentações no dinheiro (mesma função que o app já usava).
create or replace function get_transactions_balance()
returns numeric
language sql
stable
as $$
  select coalesce(sum(case when type = 'in' then value else -value end), 0)
  from transactions
  where user_id = auth.uid()
    and status = 'paid'
    and not (kind = 'normal' and card_id is not null)
    and not (kind = 'transfer' and account_to_id is not null);
$$;

--   • get_account_balances(): saldo de cada conta cadastrada (saldo inicial + movimentações) e,
--     na linha com account_id vazio, o efeito das movimentações sem conta (as antigas e as do banco).
create or replace function get_account_balances()
returns table(account_id uuid, balance numeric)
language sql
stable
as $$
  with t as (
    select * from transactions
    where user_id = auth.uid()
      and status = 'paid'
      and not (kind = 'normal' and card_id is not null)
  ),
  moves as (
    select t.account_id as acc, (case when t.type = 'in' then t.value else -t.value end) as delta from t
    union all
    select t.account_to_id as acc, t.value as delta from t where t.kind = 'transfer' and t.account_to_id is not null
  ),
  sums as (select acc, sum(delta) as s from moves group by acc)
  select a.id as account_id, a.initial_balance + coalesce(s.s, 0) as balance
  from fin_accounts a
  left join sums s on s.acc = a.id
  where a.user_id = auth.uid() and a.kind <> 'credit_card'
  union all
  select null::uuid as account_id, coalesce((select sm.s from sums sm where sm.acc is null), 0) as balance;
$$;

--   • get_card_balances(): por cartão, total de compras (parcelas futuras incluídas, pois ocupam o limite) e de faturas pagas.
create or replace function get_card_balances()
returns table(card_id uuid, purchases numeric, payments numeric)
language sql
stable
as $$
  select t.card_id,
         coalesce(sum(case when t.kind = 'normal' then (case when t.type = 'out' then t.value else -t.value end) end), 0) as purchases,
         coalesce(sum(case when t.kind = 'card_payment' and t.status = 'paid' then t.value end), 0) as payments
  from transactions t
  where t.user_id = auth.uid() and t.card_id is not null
  group by t.card_id;
$$;
