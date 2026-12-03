# VoleyStats

Aplicación Android (tablet) para tomar estadísticas de voleibol en directo, en partido y en entreno. Funciona sin internet.

## Instalar en iPad (app web)
1. Abre en **Safari** la dirección de GitHub Pages del proyecto (`https://<usuario>.github.io/voleystats/`).
2. Pulsa **Compartir** (□↑) → **Añadir a pantalla de inicio**.
3. Ábrela desde el icono: pantalla completa y funciona sin internet tras la primera carga.

- Los datos se guardan en el iPad, no en internet. Haz copias de seguridad (botón en Inicio).
- CSV y copias se exportan con el menú Compartir: «Guardar en Archivos», Mail, WhatsApp…
- Cada `git push` a `main` publica la nueva versión automáticamente (`.github/workflows/pages.yml`).
  Sube `VERSION` en `app/src/main/assets/sw.js` en cada cambio para que el iPad la descargue.

## Instalar en tablet Android
1. Copia `VoleyStats.apk` a la tablet (USB, Drive, correo…).
2. Ábrelo y permite «Instalar apps de origen desconocido» cuando lo pida.

O, con la tablet conectada por USB y la depuración USB activada:
```
adb install -r VoleyStats.apk
```

## Uso rápido
- **Equipos**: botón 👥 arriba a la derecha → crear, renombrar o borrar equipos. Con 2 o más, aparecen pestañas en Inicio para cambiar de un toque. Cada equipo tiene su plantilla, sesiones y estadísticas.
- **Plantilla**: dorsal, nombre y posición.
- **Partido**: alineación (P1–P6 + líbero) → toca **jugador** y luego **valoración** (2 toques).
  - El marcador se lleva solo: Ace / Ataque punto / Bloqueo punto = punto nuestro; cualquier «Error» = punto rival.
  - «+1 equipo» (error rival) y «+1 rival» para puntos sin jugador propio.
  - Rotación automática al ganar un punto en recepción; el sacador queda preseleccionado.
  - ↶ Deshacer siempre exacto, ⇄ Cambio, 📌 Fijar jugador.
- **Entreno**: «Campo completo» (igual que partido, sin marcador) o «Foco» en 1–3 jugadores (**1 toque** por acción). Se puede etiquetar por ejercicio.
- **Estadísticas**: elige una o varias sesiones, filtra por set o ejercicio, toca un jugador para ver detalle y evolución. Exporta a CSV (se abre en Excel) en `Descargas/VoleyStats`.
- **Por jugador**: marca uno o varios jugadores y elige sesiones (Todo / Partidos / Entrenos / Últimas 5): comparativa en tabla y una ficha por jugador con asistencia, puntos, errores, reparto de valoraciones por fundamento y evolución.
- **Copia de seguridad**: exporta/importa un `.json` con todos los equipos (los de igual nombre se juntan; también sirve para juntar datos de dos tablets).

Valoraciones: `#` perfecto/punto · `+` bueno · `-` malo · `=` error.
Pos = (#+ +)/total · Efic = (# − =)/total.

## Desarrollo
- Interfaz: `app/src/main/assets/` (HTML/CSS/JS, sin dependencias).
- Contenedor Android: `app/src/main/java/com/voleystats/app/MainActivity.java`.
- Compilar: `gradlew.bat assembleDebug` (JDK de Android Studio) → `app/build/outputs/apk/debug/app-debug.apk`.
