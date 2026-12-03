# Red de gustos

App para vos y tus amigos: cargás lo que te gusta (pelis, series, anime, música, libros) y te recomienda cosas cruzando formatos, explicando el camino.

- **Etapa 1:** login, carga de gustos con autocompletar, recomendaciones con IA, feedback y pendientes.
- **Etapa 2:** rasgos (tags) por obra, la vista **Mi red** e importar desde Letterboxd y Goodreads. Tests unitarios y funcionales.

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

> **¿Venís de la Etapa 1?** Corré `supabase/etapa2.sql` en el SQL Editor (permite guardar los rasgos de las obras) y `npm install`.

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

## Tests
```bash
npm test            # corre todo una vez
npm run test:watch  # se vuelve a correr cuando guardás
npm run typecheck   # chequeo de tipos
```
- `tests/unit/`: lógica pura (parseo de la respuesta del modelo, matching de títulos, CSV de Letterboxd/Goodreads, armado de la red, tags).
- `tests/functional/`: flujos completos con Supabase en memoria y LLM/APIs simuladas (pedir recomendaciones, tope diario, taggear, importar, búsqueda en cada API) y los componentes con Testing Library (buscador, tarjetas, importación).

Ningún test usa la red ni gasta tokens.

## Mi red
- La primera vez que entrás, las obras sin rasgos se analizan con el modelo chico (`ANTHROPIC_TAG_MODEL`), de a 40 por llamada. Cada obra se analiza **una sola vez** y queda para todos los usuarios.
- Las recomendaciones traen sus rasgos en la misma respuesta, así que no gastan una llamada extra.
- La red se ve como un disco que gira: afuera tus gustos (agrupados en sectores por rasgo), en el anillo del medio el nombre de cada rasgo y adentro las recomendaciones, ubicadas entre los gustos de donde salen.
- Gira sola despacio, frena cuando pasás el mouse, se arrastra o se gira con la rueda, y las flechas saltan de rasgo en rasgo.
- Tocá una recomendación (borde violeta) para ver su camino; tocá el nombre de un rasgo o el «+N» para ver todas sus obras.
- El tamaño del disco se adapta: con pocas obras se ve casi entero, con muchas crece y se ve un tramo del borde.

## Importar
En **Mis gustos → Importar desde Letterboxd o Goodreads**:
- Letterboxd: Settings → Data → Export. Subí `ratings.csv` (o `watched.csv`; `watchlist.csv` va a pendientes).
- Goodreads: My Books → Import and export → Export Library. Lo leído va a gustos y lo de "to-read" a pendientes.

El archivo se lee en tu navegador y se manda de a 20 filas. Cada obra se busca en TMDB / Open Library y lo que ya tenías cargado a mano no se pisa.

## Estructura
```
supabase/schema.sql        tablas + seguridad por fila
src/proxy.ts               sesión y redirección a /login
src/lib/search.ts          búsqueda en TMDB, AniList, Open Library, Deezer
src/lib/recommend.ts       perfil resumido + llamada a Claude + validación
src/lib/recs-parse.ts      lectura tolerante de la respuesta del modelo
src/lib/match.ts           elegir el resultado correcto de una búsqueda
src/lib/tags.ts            rasgos por obra con el modelo chico
src/lib/graph.ts           arma la red (nodos y aristas) a partir de gustos y recomendaciones
src/lib/wheel.ts           ubica la red sobre el disco (sectores, ángulos, separación)
src/lib/importers.ts       lectura de CSV de Letterboxd y Goodreads
src/lib/import-rows.ts     importación por lotes en el servidor
src/app/actions.ts         acciones (agregar, puntuar, feedback, pedir recomendaciones)
src/app/login/             login y registro
src/app/(app)/             inicio, mis gustos, pendientes, mi red
src/components/            buscador, estrellas, tarjetas, red en disco (SVG), importación
tests/                     unitarios y funcionales (Vitest)
```

## Lo que sigue
- **Etapa 3:** amigos, comparar redes y "¿qué vemos juntos?". Las tablas `links` y `friendships` ya están creadas.
