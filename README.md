# Notas — widget de escritorio para Windows

Ventana pequeña de notas de texto: colores, fecha opcional, fijar arriba, ordenar arrastrando y búsqueda.
Hecha con **Tauri 2** + TypeScript (sin framework).

## Datos

Todo se guarda en `%APPDATA%\desktop-notes\notes.md`, un Markdown legible y editable a mano:

```
<!-- id:3f2a color:yellow pinned:true date:2026-10-25 created:2026-10-20T10:00:00.000Z -->
Texto de la nota
---
<!-- id:9b1c color:blue created:... -->
Otra nota
```

- El orden del archivo es el orden en pantalla.
- Puedes escribir notas a mano sin la línea `<!-- -->`; se completan solas.
- Si editas el archivo con el widget abierto, se recarga al volver a la ventana.
- Se guarda una copia de la versión anterior en `notes.md.bak`.

## Uso

| Acción | Cómo |
|---|---|
| Nueva nota | `＋` o `Ctrl+N` |
| Terminar de editar (guarda y deselecciona) | `Enter`, el botón ✓ o `Esc` |
| Salto de línea | `Shift+Enter` |
| Sangría | `Tab` / `Shift+Tab` |
| Buscar | `⌕` o `Ctrl+F` |
| Borrar nota | icono papelera, `Supr` (nota seleccionada) o `Ctrl+Supr` (escribiendo); se puede deshacer |
| Ordenar | arrastra desde el asa `⠿` |
| Siempre encima | icono chincheta de la barra |
| Ocultar | `✕` o `Esc`; vuelve con clic en el icono de la bandeja |
| Salir | menú del icono de la bandeja → *Salir* |
| Iniciar con Windows | menú `⋯` |

## Desarrollo

```sh
npm install
npm run tauri dev     # app en modo desarrollo
npx vitest run        # tests del formato notes.md
npm run tauri build   # instaladores en src-tauri/target/release/bundle/
```

Requiere Node 20+, Rust (rustup) y Visual Studio C++ Build Tools.
Para cambiar el icono: `npm run tauri icon ruta/a/imagen.png`.

## Estructura

- `src/storage.ts` — formato del archivo (leer/escribir) y llamadas al backend
- `src/notes.ts` — estado de las notas y operaciones
- `src/ui.ts` — tarjetas, paleta de colores, arrastrar y soltar
- `src/main.ts` — arranque, guardado automático, atajos, barra superior
- `src-tauri/src/lib.rs` — guardado del archivo, icono de bandeja, ventana
