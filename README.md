# Red de gustos

App para vos y tus amigos: cargás lo que te gusta (pelis, series, anime, música, libros) y te recomienda cosas cruzando formatos, explicando el camino.

Esta es la **Etapa 1**: login, carga de gustos con autocompletar, recomendaciones con IA, feedback y pendientes.

## Puesta en marcha (unos 15 minutos)

### 1. Supabase (login + base de datos, gratis)
1. Creá un proyecto en https://supabase.com.
2. Andá a **SQL Editor**, pegá todo `supabase/schema.sql` y dale **Run**.
3. Andá a **Authentication > Sign In / Providers > Email** y **desactivá "Confirm email"**. El login es con usuario y contraseña, así que no hay mails reales para confirmar.
4. En **Project Settings > API** copiá la URL y la `anon` key.

### 2. TMDB (pelis y series, gratis)
Creá una cuenta en https://www.themoviedb.org, andá a Settings > API, pedí una key de uso personal y copiá la **API Key**.

Anime (AniList), libros (Open Library) y música (Deezer) no necesitan key.

### 3. Claude API
En https://console.anthropic.com creá una API key. **Poné un límite de gasto mensual** en Settings > Limits (por ejemplo, 5 USD), así si algo se rompe no te enterás por la factura.

### 4. Correrlo
```bash
cp .env.example .env.local   # y completá los valores
npm install
npm run dev
```
Abrí http://localhost:3000, creá tu cuenta y cargá al menos 5 gustos.

### 5. Subirlo para tus amigos (Vercel, gratis)
1. Subí el proyecto a un repo de GitHub (el `.env.local` no se sube, ya está en `.gitignore`).
2. En https://vercel.com importá el repo y cargá las mismas variables de `.env.local` en **Environment Variables**.
3. Poné un `INVITE_CODE` y pasáselo a tus amigos para que solo ellos puedan crear cuenta.

## Cómo cuida los tokens
- El LLM solo se llama cuando tocás "Recomendame algo" / "Dame más", con un tope de `DAILY_REC_LIMIT` pedidos por persona por día (3 por defecto).
- Cada pedido trae unas 12 recomendaciones que quedan guardadas en la base. Abrir la app no gasta nada.
- Al modelo le llega un resumen: tus 30 mejor puntuados, hasta 10 que no te gustaron y una lista corta de exclusiones. No toda tu lista.
- Las recomendaciones se validan contra TMDB, AniList, Open Library y Deezer (gratis). Lo que no existe se descarta.
- Las instrucciones fijas van con `cache_control` para aprovechar el prompt caching.

## Estructura
```
supabase/schema.sql        tablas + seguridad por fila
src/proxy.ts               sesión y redirección a /login
src/lib/search.ts          búsqueda en TMDB, AniList, Open Library, Deezer
src/lib/recommend.ts       perfil resumido + llamada a Claude + validación
src/app/actions.ts         acciones (agregar, puntuar, feedback, pedir recomendaciones)
src/app/login/             login y registro
src/app/(app)/             inicio, mis gustos, pendientes
src/components/            buscador, estrellas, tarjetas
```

## Lo que sigue
- **Etapa 2:** tags por obra, la vista de red (grafo) e importar exports de Letterboxd / Goodreads.
- **Etapa 3:** amigos, comparar redes y "¿qué vemos juntos?". Las tablas `links` y `friendships` ya están creadas.
