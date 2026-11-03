# SPHEREx Sky Atlas

A responsive frontend prototype with a light editorial design and an empty infrared-image placeholder. No backend or dependency installation required.

## Local preview

Run `node server.mjs` from `D:\SphereX\frontend`, then open http://127.0.0.1:5173. Run `node --test coordinates.test.js` for coordinate conversion and boundary checks. If npm is installed, `npm run dev` and `npm test` are also available. Root `vercel.json` serves the frontend as a static site.

Includes five target cards, decimal and sexagesimal coordinate validation, detector-band selection and fullscreen. Observation settings are selectable now; playback remains disabled until images are connected. The layout adapts to phones and desktop screens.

## Vercel Node.js version

The repository root and frontend package manifests pin Node.js to `24.x`; GitHub Actions uses Node.js 24 as well. Keep the Vercel project Root Directory at the repository root and select Node.js `24.x` under Project Settings → Build and Deployment. Commit and push these manifests with the workflow before retrying a failed deployment. The root package engine overrides Vercel's project Node.js version during builds. No build command is needed for this static frontend.

## Image pipeline integration

Listen for `sky:target-selected` on `window`. Both presets and manual submissions dispatch `{ raDeg, decDeg, frame: "icrs", targetId? }` as the event detail. Full precision is preserved; the summary rounds for display. Populate the blank viewer, apply the selected observation settings, and enable the timeline when real image results and observation dates are available. Show a clear empty state when the backend returns no observations.

`frontend/presets.js` contains UI fixture positions, not a verified scientific catalogue. Verify all preset coordinates and add source URLs and coordinate epochs before live integration. WISE 0855 uses the conversion example from the supplied brief. Coordinate epochs, observation dates and position propagation belong to the future backend contract.

The viewer is intentionally blank; no generated imagery or simulated observations are shown. Google Fonts have local sans-serif fallbacks.

Viewer controls expose `sky:viewer-settings-changed` on `window`. Event detail contains detector band, view mode, field of view in arcminutes, exposure combination, bad-pixel filtering, stretch, colour map, contrast, inversion, target marker, asteroid labels and visual-magnitude threshold. Controls update frontend state only; image processing and catalogue overlays require the future backend. Playback remains disabled until observations are available. Detector wavelengths follow the supplied interface reference; no observation counts are fabricated.
