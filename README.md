# Klartext · Alemán con tutor IA

App web instalable (PWA) para aprender alemán hablando con un tutor IA. Pensada para usarla en el teléfono (Chrome en Android).

## Qué hace

- **Tres niveles: B1, B2 y C1**, cada uno con una ruta de 8 semanas (vocabulario, conversación, role-play y gramática), con cuatro tutores (Lena, Jonas, Frau Albers, Mehmet).
- **Botón «Instalar en Android»** en Perfil para tener la app con icono propio y a pantalla completa.
- **Respuestas en streaming**: el texto del tutor aparece palabra a palabra y la voz empieza con la primera frase.
- **Corrección en paralelo**: la revisión de tu frase llega aparte y no frena la conversación.
- **Modo llamada manos libres**: el tutor habla, se abre el micrófono, detecta el silencio y envía. Con volumen propio (hasta 150 %), repetir, más despacio, pausa y botón Deshacer.
- **Varios proveedores de texto con rotación**: Google AI Studio (Gemini), Claude, NVIDIA, Z.AI y Cloudflare Workers AI. Si uno falla o se queda sin cupo, pasa al siguiente.
- **Voces naturales con rotación automática** entre Gemini TTS, ElevenLabs, OpenAI, Google Cloud TTS y Azure. Si una cuenta se queda sin cuota, pasa sola a la siguiente; si fallan todas, usa la voz del teléfono.
- **Detección automática de claves**: pegas cualquier clave y la app reconoce de qué servicio es y la prueba.

## App Android

En `android/` está la app instalable. Usa la misma interfaz que la web y añade lo que un navegador no permite:

- **La llamada sigue con la pantalla bloqueada**: la app graba el micrófono desde un servicio en primer plano, detecta cuándo terminas de hablar y pasa el audio al reconocimiento de Android (o a Gemini, si este no responde).
- **Pausa y Colgar desde la notificación**, también en la pantalla de bloqueo.
- **NVIDIA, Z.AI y Cloudflare funcionan**, porque la app no tiene las restricciones del navegador.
- **Traer el progreso de la web**: en la app, Perfil › Traer mi progreso de la web.

Se compila en GitHub Actions (`.github/workflows/android.yml`), que además prueba la llamada con la pantalla bloqueada en un Android virtual. La versión final sale sin firmar: la clave de firma no está en este repositorio.

## Privacidad

Las claves se guardan **solo en el teléfono** (almacenamiento local del navegador). Este repositorio no contiene ninguna clave. La app llama directamente a cada servicio desde el teléfono.

## Cómo se usa

1. Abre la app en Chrome en el teléfono y pulsa **Instalar** (o menú ⋮ › Añadir a pantalla de inicio).
2. Ve a **Perfil › Voces y APIs** y pega tus claves (puedes pegar varias a la vez, una por línea). También se pueden instalar con un enlace privado `…/klartext/#setup=…`: lo que va después de `#` nunca llega al servidor y la app lo borra de la barra al leerlo.
3. Empieza una lección. Para hablar sin manos, pulsa **Modo llamada**.

## Estructura

| Archivo | Qué contiene |
| --- | --- |
| `index.html`, `css/styles.css` | Página y estilos |
| `js/app.js` | Pantallas, lecciones, chat, modo llamada y ajustes |
| `js/llm.js` | Texto por API (Gemini, Claude, NVIDIA, Z.AI, Cloudflare): streaming, tiempo límite, reintento y rotación |
| `js/tts.js` | Voces naturales: proveedores, rotación, caché de audio, detección de claves |
| `js/audio.js` | Reproducción como multimedia (altavoz y botones de volumen) con amplificación |
| `js/stt.js` | Reconocimiento de voz con filtros contra frases inventadas |
| `js/native.js`, `js/transfer.js` | Puente con la app Android y traspaso del progreso |
| `js/store.js`, `js/data.js`, `js/ui.js` | Estado, contenido y utilidades |
| `js/vendor/` | SDK oficial de Anthropic (v1.17.0) empaquetado |
| `sw.js`, `manifest.webmanifest` | App instalable y carga instantánea |

No necesita compilación: son archivos estáticos. Para probar en local: `python3 -m http.server` y abrir `http://localhost:8000`.
