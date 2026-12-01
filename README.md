# Mandelbrot Explorer

A browser tool for exploring the boundary of the Mandelbrot set. The explorer draws with WebGL and has a worker-based CPU renderer for browsers where WebGL is unavailable. The interface lets you pan, zoom, switch palettes and save a PNG.

## Run locally

The explorer is a static page. From the repository root, start a local server so the browser can load the worker script.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [localhost:8000](http://localhost:8000). Drag to pan, scroll to zoom, and press **R** to reset. Press **1–6** to change the palette or **D** to download the current view.

## How the rendering works

For each pixel, the renderer maps the screen position to a complex number and iterates `z = z² + c`. Coloring reflects how quickly the sequence escapes. The WebGL path computes pixels in a fragment shader. The CPU path sends image regions to workers and assembles the results on the canvas.

- [Viewer and shader](mandelbrot-explorer.js)
- [CPU worker](mandelbrot-worker.js)
- [Page controls](index.html)

Very deep zooms are limited by floating-point precision. A useful follow-up is a repeatable comparison of both renderers at the same coordinates and iteration limit.

See [License](LICENSE) for the MIT terms and [my portfolio archive](https://rabee.me/archive/) for the project context.
