# Local Notes — widget de notas para Windows

Ventana pequeña de notas de texto: grupos, colores, fecha opcional, fijar arriba, ordenar arrastrando, búsqueda y papelera.
Se muestra u oculta desde el icono de la bandeja.
Hecha con **Tauri 2** + TypeScript (sin framework).

## Datos

Todo se guarda en un solo archivo, `%APPDATA%\local-notes\notes.md`. Es Markdown legible, pero **no está pensado para editarse a mano**: su primera línea es un aviso que lo dice (`<!-- ⚠ AVISO: … -->`), y la app la vuelve a escribir en cada guardado. Las preferencias (tema, inicio con Windows, tamaño de la ventana) no van ahí: las guarda la app aparte.
### Cómo está organizado

El archivo es **una lista plana de bloques**, separados por una línea con `---`. No hay carpetas ni sangría: notas y grupos están todos al mismo nivel, y cada bloque dice en qué grupo está.

Cada bloque tiene dos partes:

1. **Una línea de datos** entre `<!--` y `-->`. Es un comentario, así que un visor de Markdown no la muestra.
2. **El texto**, en las líneas siguientes. Puede ocupar varias líneas.

```
<!-- id:a1 color:yellow created:2026-10-20T10:00:00.000Z -->
Comprar pan
---
```

El archivo empieza con la línea del aviso y, opcionalmente, el nombre del widget: `<!-- title: Notas de KNonCto -->`. Si el nombre es el de siempre ("Local Notes"), esta línea no aparece.

### Ejemplo completo

```
<!-- ⚠ AVISO: este archivo lo gestiona Local Notes. No lo edites a mano: … -->
<!-- title: Notas de KNonCto -->

<!-- id:a1 color:yellow pinned:true created:… -->
Comprar pan
---
<!-- id:g1 kind:group color:green created:… -->
Trabajo
---
<!-- id:n1 group:g1 color:none date:2026-11-05 created:… -->
Enviar informe
---
<!-- id:n2 group:g1 color:blue created:… -->
Llamar a Ana
con el número nuevo
---
<!-- id:a2 color:none created:… -->
Idea suelta
---
<!-- id:x9 color:none created:… deleted:2026-10-30T18:00:00.000Z -->
Nota borrada
```

En la ventana se ve así (la nota borrada solo aparece en la papelera):

```
Notas de KNonCto
Comprar pan            (fijada)
┌ Trabajo ─────────────────────┐
│  Enviar informe     5 nov    │
│  Llamar a Ana                │
│  con el número nuevo         │
└──────────────────────────────┘
Idea suelta
```

### Grupos

- **Un grupo es un bloque más**, marcado con `kind:group`. Su texto es el título del grupo.
- **Una nota entra en un grupo con `group:<id del grupo>`.** En el ejemplo, `n1` y `n2` están en "Trabajo" porque tienen `group:g1`. Sin `group`, la nota está suelta en la lista.
- **Un grupo también puede ir dentro de otro grupo**, del mismo modo (`group:<id>`), con la profundidad que se quiera.
- **Lo que manda es ese campo, no la posición.** Normalmente lo de un grupo queda escrito justo debajo de él. Pero si mueves "Llamar a Ana" al final del archivo, sigue dentro de "Trabajo".
- **Dentro de un grupo**, las notas y grupos se muestran en el orden en que aparecen en el archivo.
- **Si algo apunta a un grupo que no existe** (por ejemplo, tras editar a mano), aparece suelto y se le quita el `group`. Si dos grupos quedan uno dentro del otro en bucle, uno de ellos sale suelto.
- **Plegado**, un grupo muestra debajo de su título un cuadradito por cada nota o grupo que tiene dentro, con su color; los de grupos llevan una pestaña de carpeta. Un clic en ellos lo despliega.

### Orden

- El orden del archivo es el orden en pantalla.
- **Lo fijado va primero.** La app guarda los bloques con `pinned:true` al principio del archivo. Esto vale tanto para notas sueltas como para grupos y para notas dentro de un grupo. Por eso una nota fijada de un grupo puede quedar escrita arriba de todo, lejos de su grupo: igual se ve dentro de él, y primera.
- Al arrastrar notas o grupos en la ventana, el archivo se reescribe en el nuevo orden.

### Campos

| Campo | En | Significado |
|---|---|---|
| `id:<texto>` | todos | Identificador único. Si falta o se repite, la app pone uno nuevo. |
| `kind:group` | grupos | El bloque es un grupo. |
| `group:<id>` | todos | Está dentro de ese grupo. |
| `color:<nombre>` | todos | `none`, `yellow`, `orange`, `coral`, `red`, `pink`, `purple`, `indigo`, `blue`, `cyan`, `teal`, `mint`, `green`, `lime`, `brown` o `gray`. Un color desconocido cuenta como `none`. |
| `pinned:true` | todos | Fijado arriba. |
| `date:AAAA-MM-DD` | todos | Fecha opcional, mostrada a la derecha. |
| `collapsed:true` | todos | Plegado: una nota muestra solo su primera línea y un grupo oculta lo que tiene dentro. |
| `created:<fecha ISO>` | todos | Cuándo se creó. |
| `deleted:<fecha ISO>` | todos | Está en la papelera desde esa fecha. |
| `withgroup:true` | todos | Se fue a la papelera junto con su grupo. |

Los campos que no valen `true` simplemente no se escriben. Por ejemplo, una nota sin fijar no lleva `pinned`.

### Papelera

Lo borrado sigue en el mismo archivo, al final, con `deleted:<fecha>`. A los 30 días se elimina del todo.

- **Borrar un grupo** manda a la papelera el grupo y todo lo que tiene dentro, a cualquier profundidad. Cada cosa conserva su `group:<id>` y además recibe `withgroup:true`. En la papelera aparecen dentro del grupo, vuelven con él al restaurarlo y se eliminan con él.
- **Si restauras una nota o grupo cuyo grupo ya no existe**, vuelve suelto a la lista.

### Si se edita a mano

No debería hacerse (lo dice el aviso del archivo), pero la app lo tolera:

- Puedes escribir notas sin la línea `<!-- -->`, solo el texto entre `---`. Al abrir, la app les pone `id`, color y fecha de creación.
- Una línea de texto que sea exactamente `---` se guarda como `\---`, para no confundirla con un separador.
- Si editas el archivo con el widget abierto, se recarga al volver a la ventana.
- Antes de cada guardado se guarda una copia de la versión anterior en `notes.md.bak`.

## Uso

| Acción | Cómo |
|---|---|
| Nueva nota | `＋` → *Nota*, o `Ctrl+N` |
| Nuevo grupo | `＋` → *Grupo*, o `Ctrl+G` |
| Nota o grupo dentro de un grupo | `＋` del grupo → *Nota* o *Grupo*, o arrástralo dentro |
| Terminar de editar (guarda y deselecciona) | `Enter` o `Esc` |
| Salto de línea | `Shift+Enter` |
| Sangría | `Tab` / `Shift+Tab` |
| Color, fijar arriba, fecha | botones a la derecha de la nota o grupo (al pasar el ratón) |
| Plegar / desplegar | flecha a la izquierda (notas de varias líneas y grupos); un grupo plegado también se despliega con un clic en sus cuadraditos |
| Ordenar | arrastra desde la franja de color de la izquierda; notas y grupos entran y salen de los grupos |
| Buscar | menú `⋯` → *Buscar*, o `Ctrl+F`; mientras buscas todo se ve desplegado, lo encontrado se resalta y lo vacío no aparece; se cierra con su `×` o al crear una nota o grupo |
| Borrar | icono papelera de la nota o grupo; va a la papelera y se puede deshacer. Un grupo se va con todo lo que tiene dentro |
| Papelera | menú `⋯` → *Papelera*: restaurar o eliminar para siempre; se vacía sola a los 30 días |
| Renombrar el widget | clic en el título de la barra |
| Siempre encima | icono chincheta de la barra |
| Posición y tamaño | icono de ventana de la barra: tamaños *Pequeño*, *Mediano*, *Alto* y 9 posiciones en pantalla |
| Ocupar todo el alto | suelta la ventana contra un borde de la pantalla |
| Ocultar | `✕` (`Esc` no oculta la ventana); vuelve con clic en el icono de la bandeja |
| Modo oscuro, iniciar con Windows | menú `⋯` |
| Salir | menú del icono de la bandeja → *Salir* |

## Desarrollo

```sh
npm install
npm run tauri dev     # app en modo desarrollo
npx vitest run        # tests del formato notes.md, la papelera y los grupos
npm run tauri build   # instaladores en src-tauri/target/release/bundle/
```

Requiere Node 20+, Rust (rustup) y Visual Studio C++ Build Tools.
Para cambiar el icono: `npm run tauri icon ruta/a/imagen.png`.

## Estructura

- `src/storage.ts` — formato del archivo (leer/escribir) y llamadas al backend
- `src/notes.ts` — estado de notas, grupos y papelera, y sus operaciones
- `src/ui.ts` — tarjetas de notas y grupos, paleta de colores, arrastrar y soltar
- `src/trash.ts` — vista de la papelera
- `src/confirm.ts` — ventana de confirmación (borrar para siempre, vaciar la papelera)
- `src/layout.ts` — tamaños, posiciones y pegar la ventana a un borde
- `src/main.ts` — arranque, guardado automático, atajos, barra superior y menús
- `src-tauri/src/lib.rs` — guardado del archivo, icono de bandeja, ventana
