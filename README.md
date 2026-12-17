# Newspeak VJ

Oscilloscope visuals for the projector in Newspeak Hall. One static page: set up
the playlist, press **Play**, press **Esc** to come back.

Live at https://vj.newspeak.house

## Using it

- **Playlist:** add scenes, set how many seconds each one plays, reorder, duplicate.
  Click a scene to preview and edit it.
- **Play** goes fullscreen and cycles through the playlist, morphing between scenes.
  During playback: `Esc` back to the controls, `←` `→` skip, `Space` hold the current
  scene, `B` blackout.
- **Sound:** turn on "React to sound" and the scenes pulse with the music in the room
  (via the microphone of the machine running the projector). The "Audio scope" scene
  draws the sound itself.
- **Logos:** upload an SVG or a PNG of line art and it is traced into beam strokes.
- Settings live in the browser's local storage. Use Export/Import to move a setup
  between machines.
- `https://vj.newspeak.house/#play` starts playing on load, for a kiosk-mode browser.

## Files

- `index.html`, `style.css`: page and controls
- `vj.js`: renderer (WebGL2), scenes, microphone, tracing, controls
- `math.js`: the maths behind the Riemann ζ curve, three-body orbits, Julia contours and crystal trees (checkable in Node: `node -e "require('./math.js')"`)
- `logos.js`: built-in logos as stroke paths
- `tools/`: scripts that trace a PNG into `logos.js`
  (`python tools/build_logos.py path/to/newspeak-logo.png`, needs `opencv-python-headless`)

## Hosting

Static files on GitHub Pages: Settings → Pages → Deploy from branch → `main` / root.
The `CNAME` file holds `vj.newspeak.house`; the DNS needs a CNAME record
`vj` → `nwspk.github.io`.
