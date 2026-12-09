# Project Rules & Architecture (`GEMINI.md`)

These rules are binding for all milestones of the **ASCII Eyes** application.

## Architecture
- **Vanilla ES Modules** in `src/` (no framework runtime overhead):
  - `src/main.js` — App bootstrap, `requestAnimationFrame` loop, state coordination
  - `src/asciiEngine.js` — Full-screen HiDPI ASCII renderer + glyph sprite atlas
  - Future modules:
    - `src/eyeRig.js`
    - `src/faceTracker.js`
    - `src/audioReactive.js`
    - `src/ui.js`

## Performance Rules
- Target a locked **60 FPS**.
- **NEVER** call `ctx.fillText()` inside the animation loop; **ALWAYS** blit pre-rendered glyphs from an off-screen sprite atlas via `ctx.drawImage()`.
- **NEVER** allocate arrays or objects per frame inside `render()`; reuse pre-allocated `Uint8Array`, `Uint32Array`, and `Float32Array` buffers.
- Always initialize pixel readback canvases with `{ willReadFrequently: true }`.

## Visual Identity
- **Background:** deep navy `#050514` (`rgb(5, 5, 20)`).
- **Default Ink:** warm off-white `#F0DCCD` (`rgb(240, 220, 205)`).
- **ASCII Ramp (darkest to brightest):** `" .:-=+*#%@"`.
- **Display:** true full-viewport (`100vw` x `100vh`), zero scrollbars, crisp HiDPI rendering.
