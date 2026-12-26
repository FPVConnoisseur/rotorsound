# RotorSound v0.3

A private-by-design static web app that turns **EdgeTX radio stick logs** into a synthesized FPV motor / propeller soundtrack. No server, account, analytics, audio samples, dependencies, or external requests are required. The public repository does not include anyone's actual flight data.

## Use it

1. On EdgeTX, set a model Special Function to **SD Logs** at 0.1 s, triggered by the same armed position as your arm switch.
2. After a flight, connect the radio using the data USB port, choose USB Storage (SD), and find the corresponding CSV in the radio's `LOGS` directory.
3. Open RotorSound in a recent browser, select a drone profile, and import your CSV. The default output mapping is AETR on CH1–CH4, arm on CH5 high, with 988/1500/2012 µs endpoints. Confirm against your own Betaflight receiver/channel order; use the mapping controls to override it. If logging is started only when armed and you have no arm column, select **Always armed**.
4. Tune motor KV, propeller dimensions/blade count, battery configuration, and sound. The built-in profiles are starting estimates, not manufacturer specs.
5. Set camera offset. A **positive** value removes that much time from the beginning of the log; a **negative** value adds silence. The initial Seeker test aligned at about +1040 ms, but check each camera/flight. Enter the target video duration in seconds if you need a precisely matching audio length (otherwise output is the remaining log).
6. **Generate audio**, listen to the result, then tap **Save WAV** or (where supported) Share to Files/editor. Add the WAV beginning at 0:00 in your edit.
7. Save custom profiles on the device; export/import a JSON backup to move them to another device. No flight logs or audio are placed in browser storage.

There is a made-up demo log for trying the workflow without a radio. 

## Deployment: GitHub Pages

This folder is the complete website. No build tools or npm install needed.

- Create a new public GitHub repository named `rotorsound` (if using GitHub Free).
- Extract the ZIP and upload the **contents** to the repository's root, including the `icons/` directory and `.nojekyll`. Do not upload the ZIP itself or put the contents inside an extra nesting folder.
- In repository Settings > Pages, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, then Save.
- Once GitHub reports the deployment as ready, open the Pages URL shown in Settings. It usually follows `https://<username>.github.io/rotorsound/`.
- On iPhone/iPad, open the app in Safari and use Share > Add to Home Screen. Load it once online before trying it offline. Profiles use localStorage; browser storage or home screen app data can be removed by the OS, so keep JSON backups.
- When changing the app, increment the `CACHE` name in `sw.js` and keep the version query strings for engine, app and worker scripts in sync across `index.html`, `app.js`, `worker.js`, and `sw.js` so clients update the offline asset cache.

For private/local testing run a local web server from this folder, e.g. `python3 -m http.server 8000`. Open `http://localhost:8000/`. Opening the multi-file index directly from Files/Finder will not reliably allow the background worker.

## Engine

- Real timestamps, linear interpolation, and adjustable exponential motor smoothing, including four independent simulated motor signals and a simplified quad mixer.
- Three-blade frequency family by default, motor harmonics, deterministic filtered aerodynamic noise, anti-alias taper, fades, and peak normalization.
- The calibrated estimated RPM model is inspired by the original Python v0.1 flight test; the JavaScript port is not bit-identical. The 4S 4800KV 3x3 three-blade preset yields 38,700 estimated loaded max RPM; actual motor RPM is unknown.
- Prop wash is an optional stylized recovery effect, on at 65% for new profiles (set to 0 to disable; existing profile values are preserved). A full-flight analysis finds recurring steady-throttle segments, estimates a reference automatically and marks likely recovery events. Throttle below the inferred reference builds descent potential, including gradual descents. The effect triggers on a rising recovery command above 122% of that reference, rather than on the throttle drop or a return to cruise. When evidence is limited it uses a conservative fallback. No hover-throttle or battery-weight input is required; no real vertical velocity, PID corrections, battery sag, measured RPM or airflow is reconstructed. The amber markers in the throttle graph are predictions, not measured events.
- The worker renders 48 kHz signed 16-bit PCM into chunks and prepares a WAV. Audio files are held in memory until downloaded/changed. Choose mono for older mobile devices and shorter durations if memory is limited. Maximum output 20 minutes; a 20-minute stereo WAV is ~230 MB.
- Disarmed data fades to silence; gaps over 1 second are held briefly then silenced.

## Files

- `index.html`, `style.css`, `app.js`: interface, client state, profiles, downloads and playback.
- `engine.js`: CSV parser, channel mapping, procedural synthesis, WAV encoding.
- `worker.js`: asynchronous rendering.
- `manifest.webmanifest`, `sw.js`, `icons/`: installation and offline shell.
- `tests/engine.test.cjs`: Node tests, including optional real-log integration test.

Run `node tests/engine.test.cjs` from this folder. Optionally pass your own 781-sample original Seeker test file as the first argument and a path to write the test WAV as the second to run the exact integration test.

## Status

v0.3 prototype. The automatic reference and recovery detector have been tested against synthetic patterns and the supplied Seeker data; the v0.3 recovery gate incorporates pilot feedback from the same supplied flight. It has not yet been validated on an independent real flight. The JavaScript engine renders the actual supplied flight; the precise sound, mobile memory use, Safari installation/download and PWA behavior still need device testing after deployment. Do not rely on browser storage as the only copy of your profiles.
