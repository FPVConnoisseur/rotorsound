# RotorSound v0.4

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

## Prop wash feedback (v0.4)

- Set your camera offset and output length first. All feedback times refer to the **video/audio timeline**, not the raw log. Use comma-separated seconds or minutes:seconds (e.g. `30, 54.2, 1:12.5`).
- Enter visible prop wash in **Confirmed** and incorrect predictions in **Incorrect automatic predictions**. Open Automatic predictions to see unmodified prediction windows and peaks in video time; Reject adds a predicted peak to the incorrect list.
- Choose **Assist** to retain a nearby automatic event, align a new marker to a nearby recovery cue when one exists, or use the given time if there is no such cue. A throttle spike is not required. **Exact** places the flutter peak at the supplied time; **Annotations only** does not change audio. A rejected prediction is suppressed if assist is enabled. A marker must lie within armed logged footage at the selected offset. Re-generate audio after changing feedback.
- Check **Trainer review complete** only after inspecting the full exported video interval. This enables positive-only labeling: list the real wash you see in the video; unmatched predictions are exported as inferred negatives for training, while predictions close to a confirmed marker remain uncertain. Other unmarked reviewed periods are likely negative examples. These inferred negatives do not modify audio. Otherwise, only explicit positive and negative marks are used; unknown periods are not assumed wash-free.
- **Export training data** saves a local JSON containing normalized time-relative controls, profile, mapping, offset, reviewed interval, entered labels, unmodified detector events and applied timing. No raw calendar timestamps or unrelated telemetry are exported. Demo exports are marked synthetic and excluded by the research trainer. Feedback stays in the current session; export before changing flights or closing the tab. Nothing is sent to a server.
- The stable recovery detector is the default; select **Continuous · experimental (v0.4)** in Sound tuning to test the additional steady-descent cue. The selection is remembered locally.

### Offline research/training

The live app does **not** learn on-device yet. The research trainer `train_feedback.py` consumes the exported JSONs, derives causal 10 Hz stick-history features, converts approximate markers into weak labels, and holds out whole flights during cross-validation. It avoids treating unreviewed areas as negatives and de-duplicates repeated exports of the same log. Install NumPy and scikit-learn in an offline research environment only and run:

```sh
python train_feedback.py /path/to/private/exports/*.json --output /path/to/candidate.json
```

At least 5 distinct labeled flights and 10 confirmed annotations are required to fit a preliminary model; 10–20+ diverse flights are preferable. This produces an experimental candidate and grouped metrics, **not** an automatic live model update. Timestamp labels are subjective and approximate; candidate weights need independent event-level and audio evaluation before any new release. Keep flight exports and research candidates outside the public repository.
 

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
- The calibrated estimated RPM model is inspired by the original Python v0.1 flight test; the JavaScript port is not bit-identical. The calibrated 4S/4800KV reference remains 38,700 estimated loaded max RPM; the corrected Seeker trial preset is now 4000KV (32,250 estimated loaded max RPM). Custom profiles are preserved. Actual motor RPM is unknown.
- Prop wash is an optional stylized recovery effect, on at 65% for new profiles (set to 0 to disable; existing profile values are preserved). A full-flight analysis finds recurring steady-throttle segments, estimates a reference automatically and marks likely recovery events. Throttle below the inferred reference builds descent potential, including gradual descents. The effect triggers on a rising recovery command above 122% of that reference, rather than on the throttle drop or a return to cruise. When evidence is limited it uses a conservative fallback. The optional v0.4 continuous path also integrates a bounded relative thrust-deficit history, sustained powered throttle, and recent roll/pitch activity as a maneuver uncertainty cue; it can generate weak flutter without a throttle increase. It is a heuristic, not a trained probability or actual velocity estimate. No hover-throttle or battery-weight input is required; no real vertical velocity, PID corrections, battery sag, measured RPM or airflow is reconstructed. Amber marks show unmodified predictions; teal and red markers show confirmed/rejected feedback on the raw log time axis.
- The worker renders 48 kHz signed 16-bit PCM into chunks and prepares a WAV. Audio files are held in memory until downloaded/changed. Choose mono for older mobile devices and shorter durations if memory is limited. Maximum output 20 minutes; a 20-minute stereo WAV is ~230 MB.
- Disarmed data fades to silence; gaps over 1 second are held briefly then silenced.

## Files

- `index.html`, `style.css`, `app.js`: interface, client state, profiles, downloads and playback.
- `engine.js`: CSV parser, channel mapping, procedural synthesis, WAV encoding.
- `worker.js`: asynchronous rendering.
- `manifest.webmanifest`, `sw.js`, `icons/`: installation and offline shell.
- `tests/engine.test.cjs`: Node tests, including optional real-log integration test.
- `train_feedback.py`: offline candidate training and grouped validation, not needed by the web app.

Run `node tests/engine.test.cjs` from this folder. Optionally pass your own 781-sample original Seeker test file as the first argument and a path to write the test WAV as the second to run the exact integration test.

## Status

v0.4 feedback release. The stable detector retains v0.3 behavior. In the 18 publicly available TII Race Against the Machine v3 piloted flights, the stable and experimental paths generated 42 and 45 scored events respectively; both matched 24/154 descent-recovery kinematic proxies (3/25 more axial proxies). These are **not confirmed wash events**, so the experimental path is opt-in and neither model is validated as a true wash detector. The new path adds weak events in the supplied Seeker flight but preserves the two original automatic catches. The steady-throttle path is motivated by the constant-speed wind-tunnel experiments of Veismann, Dougherty & Gharib (2023), [Effects of rotor separation on the axial descent performance of dual-rotor configurations](https://www.cambridge.org/core/journals/flow/article/effects-of-rotor-separation-on-the-axial-descent-performance-of-dualrotor-configurations/BE7FE0D2E732E777CBD43F8E65CA0692); the specific thresholds are exploratory, not fitted from that study. User feedback exports and the offline trainer are intended to improve future versions. Device testing, precise sound and Safari installation/download remain to be verified. Do not rely on browser storage as the only copy of your profiles.
