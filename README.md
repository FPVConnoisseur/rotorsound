# RotorSound

**Bring FPV flight footage to life with synthesized motor and propeller sound.**

## [Launch RotorSound](https://fpvconnoisseur.github.io/rotorsound/)

RotorSound is a free-to-access, mobile-friendly web app that converts EdgeTX radio stick logs into a synchronized audio track for your flight videos. It is designed for pilots whose onboard camera does not record usable audio, or who want a clean motor soundtrack to mix beneath music.

**Current version: v0.6.1 (experimental).** No account, Blackbox recording or audio samples required. Flight logs are processed on your device, not uploaded to a server.

### Features

- Four simulated motor signals that respond to throttle, roll, pitch and yaw, with interpolated controls and adjustable motor response.
- Configurable motor KV, battery cell count and chemistry, propeller diameter, pitch and blade count.
- Motor harmonics, aerodynamic noise and optional prop wash flutter.
- Custom drone profiles, stored locally with JSON backup and restore.
- Adjustable camera synchronization and output duration; experimental automatic synchronization and motion-assisted prop wash with original DJI O4/O4 Pro camera files, plus optional optical flow analysis of video pixels.
- 48 kHz, 16-bit mono or stereo WAV export for video editors.
- Optional manual prop wash correction and training-data export.
- Installable web app that can work offline after the initial load.

## Getting started

### 1. Record radio inputs

Use an EdgeTX-compatible transmitter with SD logging enabled. In your model's Special Functions menu, configure **SD Logs** at a **0.1 s** interval (10 Hz), triggered by the same switch position that arms your drone. Logging only while armed makes it easier to match recordings to flights.

After flying, connect your radio using its data-capable USB port and select USB Storage (SD), or remove the SD card and use a reader. Find the corresponding CSV file in the radio's LOGS directory. If the radio clock is incorrect, use file order and flight duration to identify the correct log.

### 2. Generate your soundtrack

1. Open [RotorSound](https://fpvconnoisseur.github.io/rotorsound/) in a recent browser. To explore without a flight log, try the built-in synthetic demo.
2. Select one flight’s CSV, optionally together with its original DJI O4/O4 Pro MP4 or LRF. Multiple files can be selected or dropped at once; no ZIP is needed. Verify channel mapping. The starting mapping is AETR (CH1 roll, CH2 pitch, CH3 throttle, CH4 yaw), CH5 high = armed, with 988/1500/2012 microsecond endpoints. Adjust the mapping and endpoints to match your radio. For an armed-only log without an arm channel, select **Always armed**.
3. Select a starting drone profile or set the motor, propeller and battery specifications yourself. Built-in profiles are adjustable examples, not authoritative manufacturer specifications.
4. If compatible camera motion uniquely matches the radio flight, sync and output length are set automatically. To experiment with optical flow, select **Analyze video motion (experimental)**, then generate audio. Otherwise adjust the camera offset and, optionally, the target video duration manually.
5. Select **Generate audio**, preview the result, and use **Save WAV** or Share (where supported) to export it to Files or your video editor.
6. Place the WAV at the beginning of the matching video clip. Adjust its mix level to taste. Save a custom profile if you want to reuse your configuration.

### 3. Synchronize with video

Camera recording and radio logging may start at different times, even when both are triggered by arming. Start with a zero offset and compare an obvious throttle change, such as a punch-out, against the picture.

- **Positive offset:** trims time from the beginning of the synthesized audio; use when the audio response occurs too late in the video.
- **Negative offset:** adds silence before the audio; use when the audio response occurs too early.

For example, +500 ms trims half a second from the beginning of the audio. Camera delays vary; measure the offset for your own equipment rather than assuming one universal value. Set the target video duration in seconds to generate a matching length. A new flight clears that duration. Camera offset is remembered on this device independently of drone profiles; existing installations keep their last-used offset. New installations start at zero. An offset from an older imported aircraft profile is not automatically applied.

### Optional camera-assisted processing (experimental)

Select one EdgeTX CSV and the original untrimmed, unstabilized DJI O4/O4 Pro `.MP4` or `.LRF` from the same flight. Either camera file works; if both independently match, the denser metadata track is preferred. Select the log and camera together, or add camera files after loading a log. Select one flight per render. Multiple separate recordings are not concatenated. Camera-only generation and Blackbox import are not currently supported. Other MP4/MOV recordings can be tried with optional optical flow, but matching may fail.

By default RotorSound reads only embedded DJI motion metadata via bounded file slices, without decoding or uploading the video. It looks for an unambiguous match between camera rotation and signed radio commands over multiple held-out intervals, checks recording length and continuous armed coverage, and rejects uncertain or mismatched files. The automatic offset is per-flight, does not overwrite the saved manual preference, and can be overridden. Auto output length follows the matched video; use a numeric duration to override it. **Use radio only** removes camera assistance. If a flight lacks enough distinctive rotation to validate the match, continue in radio-only mode.

The O4 stores processed orientation rather than raw gyro or motor RPM. Camera telemetry may contain artifacts; mount vibration and commanded maneuvers can look like wash. Automatic detection uses conservative recovery candidates when only sticks are available. With independently matched motion data it also considers powered descent before a throttle increase. Motion evidence can shape the timing and strength of those candidates and reduce unsupported candidates; it cannot create prop wash outside stick-supported windows. Weak or unavailable motion is not proof that an event did not occur. These are engineering heuristics, not calibrated measurements.

**Optional optical flow:** after importing the matching CSV and original, unstabilized video, tap **Analyze video motion (experimental)**. It tracks motion between reduced-resolution frames and measures rapid global image oscillation, with checks for low texture, poor tracking and rapid deliberate turns. This is an additional signal, not a trained AI or a direct measure of turbulence. If DJI metadata already matches, the selected recording's pixels use that alignment. Otherwise the visual maneuvers must independently match the radio log; uncertain/mismatched clips are rejected. Keep the app open; fast decoding is codec/browser dependent, and playback-based fallback can take the duration of the recording. Supports clips between 6 seconds and 20 minutes (independent matching requires at least 12 seconds and enough distinctive maneuvers). Stabilization, low frame rate, blur, geometric distortion and camera vibration can hide or imitate wash. Cancel or select **Use radio only** to continue without visual evidence. No raw frames or video are uploaded.

### Mobile and offline use

RotorSound is designed for recent mobile and desktop browsers. On iPhone or iPad, open the app in Safari and use Share > Add to Home Screen. Load the hosted app once online before relying on offline access. No native app installation is required. Device-specific Safari installation and download behavior still needs wider testing.

If rendering is slow or memory is limited, choose mono and shorter clips. Current output is limited to 20 minutes; a full-length stereo WAV can occupy about 230 MB before browser overhead.

## Prop wash and feedback

The automatic prop wash effect adds flutter to likely turbulent airflow events. It is optional and can be reduced or disabled in Sound tuning. Automatic mode combines conservative stick-only detection with experimental motion-assisted powered descent when reliable camera/video evidence is available. Recovery and Continuous modes remain available under Advanced settings.

The default **Motor corrections (v0.6)** sound simulates independent, rapid motor-speed adjustments during predicted turbulence, without changing the underlying RPM model outside the wash effect. Classic and Irregular bursts remain available for comparison. The new texture is perceptually tuned from limited flight testing, not calibrated against recorded motor RPM. The detector cannot directly observe airflow or true vertical velocity; ordinary maneuvers may still be misidentified.

### Correcting a soundtrack

1. Set the camera offset and output length first. Feedback times are relative to the matching video/audio timeline, not the raw CSV.
2. Enter approximate times of visible prop wash in **Confirmed prop wash**, separated by commas. Seconds or minutes:seconds are accepted (for example, 12.5, 28, 1:03.2).
3. Optionally open **Automatic predictions** to see predicted event windows and peaks, and reject an incorrect prediction. You can also type times directly in the incorrect-predictions field.
4. Choose **Assist** to snap a marker toward a nearby predicted event or recovery cue when available; **Exact** to place the flutter peak at the specified time; or **Annotations only** to leave the audio unchanged. Assist and Exact can suppress explicitly rejected predictions. Regenerate audio after editing markers.

### Help improve future versions

You do not have to hear every false prediction to contribute useful training data. Watch the video and mark the visible events you are confident about. When you have reviewed the entire exported interval, check **Trainer review complete**. Unlisted automatic predictions then become inferred negative examples, except predictions close to confirmed markers, which remain uncertain. These inferred negatives are training labels only and do not automatically suppress sound. Leave the checkbox off for partially reviewed flights.

Select **Export training data** before closing the tab or changing flights. This saves a local JSON of normalized, time-relative stick controls, profile and mapping, alignment, review status, annotations, predictions and applied timing. A matched camera recording adds relative-time downsampled oscillation/rotation features and both stick-only and assisted predictions. Successful optical flow adds compact relative-time motion scores and validity flags. It excludes original video, camera serial numbers, raw calendar timestamps and unrelated telemetry. The app does not upload the export or learn automatically on-device; future models can be trained and evaluated offline from contributed data.

Report bugs, compatibility issues, or suggestions through [GitHub Issues](https://github.com/FPVConnoisseur/rotorsound/issues). Include your device/browser, app version and relevant reproduction steps. Share training exports only if you are comfortable doing so; do not post sensitive flight data publicly.

## Privacy and limitations

- Logs, optional camera metadata, video motion and rendered audio are processed locally in the browser. The normal workflow requires no account, analytics or backend processing.
- Drone profiles and preferences are stored in browser storage. Export a backup to move between devices or protect against browser storage clearing. Imported log data and audio are not persisted by the app, and feedback is session-only.
- The output is **synthesized**, not recovered original audio. Stick logs are commands rather than actual motor RPM, ESC telemetry, attitude or measured airflow. Battery sag, flight-controller corrections and camera vibration are estimates, not measured or reconstructed.
- Interpolation and smoothing bridge the intervals between radio samples; they do not recover missing high-frequency measurements. Results depend on the quality of the log, configuration and synchronization.
- The app currently targets EdgeTX-style CSV logs. Radio firmware, logging fields and channel order can vary. Check compatibility before relying on it for a project.

## Developer notes

The website uses plain HTML, CSS and JavaScript. No build step or runtime dependencies are required. Serve the repository root with a local web server for development:

```sh
python3 -m http.server 8000
```

Open http://localhost:8000/ and run engine regression tests with:

```sh
node tests/engine.test.cjs
node tests/app.test.cjs
node tests/camera.test.cjs
node tests/flow.test.cjs
```

- index.html, style.css, app.js — interface, profiles, playback and export.
- engine.js — log parsing, channel mapping, procedural synthesis, wash heuristics and WAV encoding.
- worker.js — background audio rendering.
- camera.js, camera-worker.js — optional DJI metadata extraction and flight matching in a separate worker.
- flow.js, flow-worker.js — experimental local frame tracking, MP4 decoding and visual motion features.
- manifest.webmanifest, sw.js, icons/ — installation and offline caching.
- tests/engine.test.cjs, tests/app.test.cjs, tests/camera.test.cjs — regression tests, app state and synthetic camera parser/matching fixtures.
- train_feedback.py — optional offline research trainer.

The engine uses real sample timestamps, linear interpolation, exponential motor smoothing, a simplified quad mixer, estimated loaded RPM, blade-pass harmonics, filtered aerodynamic noise, fades and peak normalization. Disarmed data fades to silence; prolonged log gaps are held briefly and then silenced.

### Research and model training

The experimental Python trainer requires NumPy and scikit-learn; neither is needed by the web app. It derives causal stick-history features, uses approximate annotations as weak labels, de-duplicates repeated exports, excludes synthetic demos and holds out entire flights for validation.

```sh
python train_feedback.py /path/to/private/exports/*.json --output /path/to/candidate.json
```

A preliminary fit requires at least five distinct labeled flights and ten confirmed annotations; 10–20 or more diverse flights are preferable. Candidate weights require independent event-level and audio evaluation before release. Keep private exports outside this repository.

The continuous detector is exploratory. In a test against public racing-flight kinematic proxies, it did not improve recovery matches relative to the stable detector. Those proxies are not confirmed wash labels. For aerodynamic context, see Veismann, Dougherty & Gharib (2023), [Effects of rotor separation on the axial descent performance of dual-rotor configurations](https://www.cambridge.org/core/journals/flow/article/effects-of-rotor-separation-on-the-axial-descent-performance-of-dualrotor-configurations/BE7FE0D2E732E777CBD43F8E65CA0692). The thresholds are not fitted from that study.

### Deployment

The public app is hosted on GitHub Pages. A self-hosted deployment can serve the repository root as static files over HTTPS. When updating application assets, increment the service worker cache version and synchronize script-version query strings across index.html, app.js, worker.js and sw.js.

## v0.4.1 maintenance release

- Corrected signed raw EdgeTX switch mapping for SF, SH and other S-letter switch columns. Choose the appropriate arm channel and polarity in Channel mapping.
- New users start at zero camera offset; synchronization is independent of aircraft profiles.
- Importing a flight resets the output length to Auto.
- Added an opt-in irregular-burst flutter texture for A/B listening. Detection, flight mixer and response model are unchanged.
- Added regression coverage and lightweight DSP optimizations.

## v0.5.0 experimental camera-assisted release

- Multi-select flight inputs: one radio CSV plus optional original DJI O4/O4 Pro MP4 or LRF (no ZIP required).
- Automatic offset and length only after duration/rotation match checks; mismatches fall back to radio-only analysis.
- Bounded camera corroboration of existing stick-based prop wash candidates; no camera-only triggers. No detector or mixer change when no validated camera file is supplied.
- Original file contents remain local. Training exports include optional time-relative derived motion features, never the original footage.
- Synthetic regression coverage for metadata parsing, mismatches, sync and camera-only false triggers. Real-world validation across different cameras and flights is still needed.

## v0.5.1 maintenance release

- Keep manual camera offset overrides for the current flight, including after channel mapping changes or replacement camera files. Select **Use auto sync** to return to the matched offset; a new flight can auto-sync normally.
- Reuse the existing camera match when switching aircraft profiles with identical channel mappings. If the mapping changes, revalidate the match without overwriting a manual offset.
- Regression tests cover profile changes, rematching, manual edits during camera analysis and automatic sync on a new flight. The v0.5.0 audio engine and its training-record version are unchanged.

## Project status

RotorSound is an early-stage project. Feedback from pilots flying different aircraft, batteries and maneuver styles is particularly valuable. The aim is convincing sound for video editing, not an exact acoustic or flight-dynamics reconstruction.


## v0.6.0

- Revised automatic detector uses validated motion to refine powered descent and recovery timing; the stick-only default remains conservative.
- Default independent motor corrections give severe prop wash a more pronounced texture; comparison styles remain in Advanced settings.
- Optional pixel-based optical flow runs locally with a single button. It requires matched flight data and does not independently trigger wash.
- Training exports include visual-motion features when available; no raw frames.
- Adjusted mobile header for safe-area insets. Existing saved aircraft profiles and manual alignment remain intact.
- Tested against synthetic regression cases and a limited number of real flights. Mobile video-decoder compatibility and generalization need further field testing.

## v0.6.1 maintenance release

- Camera and optical-flow evidence require at least 30 eligible quiet samples at the 50 Hz analysis rate (0.6 seconds total) before changing a prop wash prediction. Sources without a baseline are ignored; automatic mode uses recovery detection if neither source qualifies. Video matching and automatic synchronization remain independent.
- Existing audio texture, noise thresholds and suppression factors for qualified sources are unchanged. The quiet baseline is still a heuristic, not a calibrated measure of turbulence.
- Expanded regression coverage for insufficient baselines, mixed evidence, pixel tracking and real synthetic H.264 MP4 sample indexing.
- CI runs on pull requests, pushes to main and manual dispatches; intermediate commits on release branches no longer generate transient failure notifications.
