# Encuadra

Aplicación web móvil (PWA) que analiza la imagen de cámara en directo y guía al fotógrafo hasta lograr un encuadre **10/10**, sin cuentas, sin servidor y 100 % en el navegador.

## Modos de uso

- **Modo móvil**: cámara trasera o frontal a pantalla completa, guía visual en tiempo real, disparo manual o automático al mantener `10/10` durante 1 segundo y descarga de la foto en JPEG.
- **Modo profesional (zapata)**: pensado para colocar el móvil sobre la cámara. Analiza la escena sin disparar desde la app, simula focales equivalentes (`24`, `35`, `50`, `85`, `135 mm`), permite calibrar el desplazamiento horizontal y vertical de la zapata y emite aviso sonoro (y vibración en Android) al alcanzar `9,5` o más.
- **Modo prueba**: evalúa fotos de ejemplo o una imagen propia para comprobar el desglose real de puntuación sin necesitar cámara.

## Qué analiza en directo

Sobre un canvas oculto reducido a `160 px` de ancho (~7,7 veces/s):

1. **Posición (3,0 pts)**: distancia del centro de la cara (detectada con MediaPipe Tasks Vision `FaceDetector`) al punto fuerte de tercios más cercano.
2. **Aire (1,5 pts)**: espacio estimado sobre la cabeza (ideal entre `5%` y `15%`).
3. **Tamaño (1,5 pts)**: ancho de la cara respecto al encuadre (ideal entre `15%` y `35%`).
4. **Luz (2,0 pts)**: histograma de luminancia (`> 245` píxeles quemados y `< 15` sombras cerradas).
5. **Horizonte (1,0 pt)**: inclinación medida con `DeviceOrientationEvent` (ideal `< 2°`; incluye botón **Activar nivel** para permiso en iOS).
6. **Nitidez (1,0 pt)**: varianza del Laplaciano para detectar desenfoque o movimiento.

> Todas las puntuaciones salen de cálculos reales sobre la imagen y los sensores. Cuando un dato no puede medirse (sin sujeto o sin sensor de orientación), la app lo indica en pantalla en lugar de inventarlo.

## Instalación como PWA

Al abrir la app desde una URL **HTTPS** (por ejemplo, GitHub Pages):

- **iPhone (Safari)**: botón **Compartir** → **Añadir a pantalla de inicio**.
- **Android (Chrome)**: botón **Instalar Encuadra** en la pantalla de inicio o menú `⋮` → **Instalar aplicación**.

## Publicación en GitHub Pages

1. Sube los archivos del proyecto a un repositorio **público** en GitHub.
2. Ve a **Settings → Pages**.
3. En **Build and deployment**, elige **Deploy from a branch**, selecciona `main` y carpeta `/ (root)` y pulsa **Save**.
4. Abre la URL `https://<tu-usuario>.github.io/encuadra/` en tu móvil.
