-- Red de gustos: esquema de base de datos.
-- Pegalo entero en Supabase > SQL Editor y dale Run.

-- Perfiles (uno por usuario de auth) ------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text unique not null,
  created_at timestamptz not null default now()
);

-- Crea el perfil automáticamente cuando alguien se registra.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, username)
  values (new.id, new.raw_user_meta_data ->> 'username');
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Obras (cada peli/disco/libro existe una sola vez, compartida) ---------
create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('musica', 'pelicula', 'serie', 'anime', 'libro')),
  title text not null,
  subtitle text,            -- artista, autor, "Álbum", etc.
  year int,
  image_url text,
  source text not null,     -- tmdb, anilist, openlibrary, deezer
  external_id text not null,
  tags text[],              -- etapa 2: rasgos para la red
  created_at timestamptz not null default now(),
  unique (source, external_id)
);

-- Tu relación con cada obra ----------------------------------------------
create table if not exists public.user_items (
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id uuid not null references public.items (id) on delete cascade,
  rating smallint check (rating between 1 and 5),
  status text not null default 'gusta' check (status in ('gusta', 'pendiente', 'descartado')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, item_id)
);

-- Recomendaciones generadas ---------------------------------------------
create table if not exists public.recommendations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  item_id uuid not null references public.items (id) on delete cascade,
  reason text not null,
  path jsonb,               -- [{ "desde": "Evangelion", "rasgo": "..." }]
  feedback text check (feedback in ('visto', 'pendiente', 'no_interesa')),
  created_at timestamptz not null default now()
);
create index if not exists recommendations_user_idx on public.recommendations (user_id, created_at desc);

-- Registro de pedidos al LLM (para el tope diario) ----------------------
create table if not exists public.rec_requests (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists rec_requests_user_idx on public.rec_requests (user_id, created_at desc);

-- Etapa 2 y 3 (ya creadas para no migrar después) ----------------------
create table if not exists public.links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  from_item uuid not null references public.items (id) on delete cascade,
  to_item uuid not null references public.items (id) on delete cascade,
  reason text,
  created_at timestamptz not null default now()
);

create table if not exists public.friendships (
  user_a uuid not null references auth.users (id) on delete cascade,
  user_b uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pendiente' check (status in ('pendiente', 'aceptada')),
  created_at timestamptz not null default now(),
  primary key (user_a, user_b)
);

-- Permisos a nivel tabla para usuarios logueados ------------------------
-- (los proyectos nuevos de Supabase no los dan solos; sin esto: "permission denied for table")
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Seguridad por fila (RLS) ----------------------------------------------
alter table public.profiles enable row level security;
alter table public.items enable row level security;
alter table public.user_items enable row level security;
alter table public.recommendations enable row level security;
alter table public.rec_requests enable row level security;
alter table public.links enable row level security;
alter table public.friendships enable row level security;

drop policy if exists "perfiles visibles" on public.profiles;
create policy "perfiles visibles" on public.profiles for select to authenticated using (true);
drop policy if exists "perfil propio" on public.profiles;
create policy "perfil propio" on public.profiles for update to authenticated using (id = auth.uid());

drop policy if exists "obras visibles" on public.items;
create policy "obras visibles" on public.items for select to authenticated using (true);
drop policy if exists "cargar obras" on public.items;
create policy "cargar obras" on public.items for insert to authenticated with check (true);
drop policy if exists "completar obras" on public.items;
create policy "completar obras" on public.items for update to authenticated using (true) with check (true);
create index if not exists items_tags_idx on public.items using gin (tags);

drop policy if exists "mis gustos" on public.user_items;
create policy "mis gustos" on public.user_items for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "mis recomendaciones" on public.recommendations;
create policy "mis recomendaciones" on public.recommendations for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "mis pedidos" on public.rec_requests;
create policy "mis pedidos" on public.rec_requests for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "mis links" on public.links;
create policy "mis links" on public.links for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "mis amistades" on public.friendships;
create policy "mis amistades" on public.friendships for all to authenticated
  using (auth.uid() in (user_a, user_b)) with check (auth.uid() in (user_a, user_b));
