# Red de gustos — spec del proyecto

Dec 2, 2026 · @Agustin

## La idea

Una app web para mí y un grupo de amigos donde cada uno carga lo que le gusta (música, pelis, series, anime, libros) y recibe recomendaciones cruzadas entre formatos, explicadas como un camino en una red de gustos.

Lo que la hace distinta no es recomendar, sino mostrar **por qué**: "Te gustó *Evangelion* → angustia existencial y robots → *Blade Runner 2049* → Vangelis → este disco". La red es la cara de la app.

- **Usuarios:** yo y amigos, del orden de 5 a 20 personas. No hace falta escalar.
- **Costo objetivo:** cero o casi cero (planes gratis de todo).
- **Fuera de alcance:** conectar cuentas de Netflix, HBO o similares. No tienen API pública.

## Funcionalidades

La primera versión (MVP) es cuenta, carga de gustos y recomendaciones. Lo social y la red completa vienen después.

| Funcionalidad | Qué hace | Prioridad |
| --- | --- | --- |
| Login | Usuario y contraseña, cada uno con su perfil | MVP |
| Carga manual con autocompletar | Buscás "Pers" y aparece *Persona* con póster, año y tipo | MVP |
| Puntaje | Del 1 al 5, incluyendo lo que no te gustó | MVP |
| Recomendaciones cruzadas | Te recomienda entre formatos y explica por qué | MVP |
| Feedback sobre recomendaciones | "Ya lo vi", "no me interesa", "me encantó" | MVP |
| Lista de pendientes | Guardás lo recomendado para después | MVP |
| Importar exports | CSV de Letterboxd y Goodreads, historial de Netflix y Spotify | Etapa 2 |
| Vista de red | Grafo de tus gustos y cómo llevan a las recomendaciones | Etapa 2 |
| Amigos | Agregar amigos y ver su perfil y su red | Etapa 3 |
| Comparar redes | Superponer tu red con la de un amigo: dónde se cruzan y dónde no | Etapa 3 |
| ¿Qué vemos juntos? | Elegís amigos y recomienda algo para todos | Etapa 3 |

**Queda afuera por ahora:** chat, comentarios, notificaciones y feed social. Para eso está el grupo de WhatsApp.

## Pantallas

Con seis pantallas alcanza. La de inicio y la de red son las que más se van a usar.

1. **Login / registro.** Usuario y contraseña.
2. **Inicio.** Recomendaciones del día (5 a 10), cada una con su póster, el porqué en una línea y botones de feedback y "a pendientes".
3. **Mis gustos.** Lista filtrable por tipo, un buscador con autocompletar para agregar y el puntaje de cada cosa.
4. **Mi red.** El grafo de gustos (ver sección siguiente). Hacés click en un nodo y ves de dónde sale.
5. **Pendientes.** Lo guardado, filtrable por tipo, con la opción de marcarlo como visto y puntuarlo.
6. **Amigos** (etapa 3). Lista de amigos, perfil de cada uno, comparar redes y "¿qué vemos juntos?".

La importación de exports va como una opción dentro de "Mis gustos", no como pantalla propia.

## La red

La red tiene tres tipos de nodo: tus gustos, los rasgos que comparten y las recomendaciones. Las aristas son los motivos que devuelve el LLM.

&#91;embedded content: ejemplo de red · 3 gustos, 2 rasgos, 2 recomendaciones\]

Una recomendación con dos caminos que llegan a ella (como *Blade Runner 2049* acá) es más confiable que una con uno solo.

Para que no se vuelva un plato de fideos con 300 gustos:

- **Vista inicial por clusters.** Se muestran solo los rasgos ("ciencia ficción melancólica") con su tamaño según cuántos gustos tienen.
- **Expandir por click.** Click en un rasgo muestra sus gustos y sus recomendaciones; click en una recomendación resalta su camino.
- **Filtros por tipo.** Ver solo libros, solo música, o todo.
- **Color por tipo de obra**, borde fuerte para las recomendaciones.

## Recomendaciones

El motor es un LLM que recibe tu perfil y devuelve recomendaciones con su camino. Para 20 personas no hace falta machine learning propio.

1. **Armar el perfil.** De tus gustos se saca un resumen: lo mejor puntuado, lo peor puntuado, géneros, directores, artistas y autores que se repiten.
2. **Pedir recomendaciones.** Se le pasa el perfil al LLM con instrucciones fijas: recomendar entre formatos, no repetir nada que ya tengas o hayas descartado y devolver para cada recomendación el camino ("de X, por este rasgo, a Y") en JSON.
3. **Validar.** Cada recomendación se busca en la API de metadata correspondiente. Si no existe (el LLM a veces inventa), se descarta. Así también se consiguen póster y año.
4. **Guardar.** Recomendaciones y caminos se guardan en la base. Esos caminos alimentan la red.
5. **Aprender del feedback.** "No me interesa" y "ya lo vi" entran al próximo pedido como exclusiones; "me encantó" pasa a ser un gusto más.

Las recomendaciones se generan una vez por día o cuando tocás "dame más", no en cada visita. Eso mantiene el costo del LLM en centavos por mes.

## Modelo de datos

Seis tablas. La clave es separar la obra ("*Persona*, 1966") de tu relación con ella ("le puse 5").

| Tabla | Campos principales | Para qué |
| --- | --- | --- |
| `users` | id, username, avatar | Lo maneja el sistema de login |
| `items` | id, tipo (música / peli / serie / anime / libro), título, año, póster, fuente + id externo, tags | Cada obra una sola vez, compartida entre todos |
| `user_items` | user\_id, item\_id, puntaje, estado (gusta / pendiente / descartado), fecha | Tu relación con cada obra |
| `links` | item\_origen, item\_destino, motivo ("mismo director", "misma vibra…"), user\_id | Las aristas de la red |
| `recommendations` | user\_id, item\_id, explicación, camino, feedback, fecha | Historial de lo recomendado y la respuesta |
| `friendships` | user\_a, user\_b, estado (pendiente / aceptada) | Amigos (etapa 3) |

`tags` en `items` guarda rasgos como "melancólico" o "ciencia ficción dura". Los genera el LLM al cargar la obra y sirven para agrupar la red por vibra.

## Stack técnico

Next.js + Supabase + Vercel cubre todo gratis para este tamaño. Lo único pago es el LLM, y son centavos.

| Pieza | Elección | Por qué |
| --- | --- | --- |
| Frontend | Next.js (React) + Tailwind | Lo más documentado; frontend y endpoints en un solo proyecto |
| Login y base de datos | Supabase (Postgres + Auth) | Login, base y permisos por fila ya hechos; plan gratis sobra |
| Hosting | Vercel | Deploy con un push, gratis |
| Pelis y series | TMDB | Gratis con API key, buenos pósters |
| Anime | AniList (GraphQL) | Gratis, sin key para búsquedas |
| Libros | Open Library | Gratis, sin key |
| Música | MusicBrainz + Cover Art Archive | Gratis; si molesta, la búsqueda pública de Deezer es más simple |
| Recomendaciones | Claude API (modelo chico para tags, uno más grande para recomendar) | Salida en JSON confiable y buenas explicaciones |
| Grafo | Cytoscape.js | Agrupa nodos, expande al hacer click y maneja cientos de nodos |

Las API keys (TMDB, Claude) van solo en el servidor, nunca en el frontend.

## Plan por etapas

Tres etapas, cada una usable por sí sola. La etapa 1 ya te sirve a vos aunque nadie más entre.

**Etapa 1: que funcione para mí**

- [ ] Proyecto Next.js + Supabase con login
- [ ] Tablas `items` y `user_items`
- [ ] Buscador con autocompletar (TMDB, AniList, Open Library, MusicBrainz)
- [ ] Pantalla "Mis gustos" con puntaje
- [ ] Recomendaciones con LLM + validación + feedback
- [ ] Lista de pendientes

**Etapa 2: la red**

- [ ] Tags por obra generados al cargar
- [ ] Tabla `links` alimentada por los caminos de las recomendaciones
- [ ] Pantalla "Mi red" con clusters por vibra y expansión por click
- [ ] Importar CSV de Letterboxd y Goodreads (después Netflix y Spotify)

**Etapa 3: amigos**

- [ ] Solicitudes de amistad
- [ ] Ver perfil y red de un amigo
- [ ] Comparar redes
- [ ] "¿Qué vemos juntos?"

Pregunta abierta: ¿el registro es libre o por invitación? Para un grupo de amigos, un código de invitación evita que entre cualquiera.
