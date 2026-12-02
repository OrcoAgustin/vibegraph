-- Etapa 2: correr una vez en Supabase > SQL Editor (si ya tenías la Etapa 1 andando).

-- Permite que los usuarios logueados completen los rasgos (tags) de las obras.
-- Las obras son compartidas entre todos: el primero que la carga hace que se taggee para todos.
drop policy if exists "completar obras" on public.items;
create policy "completar obras" on public.items for update to authenticated using (true) with check (true);

-- Por si el proyecto se creó sin los permisos de tabla (ver schema.sql).
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Búsquedas por rasgo.
create index if not exists items_tags_idx on public.items using gin (tags);
