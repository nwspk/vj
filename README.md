# Newspeak VJ

Oscilloscope visuals for the projector in Newspeak Hall. One static page: set up
the playlist, press **Play**, press **Esc** to come back.

Live at https://vj.newspeak.house

## Using it

- **Playlist:** add scenes, drag them into order (by the grip on a touch screen, or Alt+↑/↓ from the
  keyboard), duplicate. Click a scene to preview and edit it. *Seconds per scene* (Playback) sets how long
  each one plays; a scene can set its own time under *Tune this scene*.
- **Play** goes fullscreen and cycles through the playlist, morphing between scenes.
  During playback: `Esc` back to the controls, `←` `→` skip, `Space` hold the current
  scene, `B` blackout.
- **Sound:** turn on "React to sound" and the scenes pulse with the music in the room
  (via the microphone of the machine running the projector). The "Audio scope" scene
  draws the sound itself.
- **Phosphor & beam:** besides colour, width, glow and persistence, the beam has a *speed* (points a
  second, like an audio signal driving a real scope). Below *instant*, the beam visibly sweeps through busy
  drawings like the roundel. *Amplifier bandwidth* and *ringing* round corners, overshoot and streak jumps
  like real hardware; *corner dwell* makes bright vertices.
- **Tune this scene:** each scene can set any phosphor or beam setting (and its sound sensitivity) for
  itself; the rest follow the defaults. Settings blend while one scene morphs into the next.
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
`vj` → `nwspk.github.io` (the repo lives at github.com/nwspk/vj).
