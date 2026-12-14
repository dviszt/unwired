# Security

UnWired runs entirely in the browser. There is no server, no account and no analytics.

- **Data stays on the device.** Projects live in the browser's private storage (OPFS) of each visitor. Nothing is uploaded.
- **No shared secrets.** The repository and the published site contain no API keys. Optional cloud AI uses the visitor's own key, entered on their own device and stored only there.
- **Content Security Policy.** Scripts, workers and fonts load only from the app's own origin; plugins and framing of other sites are blocked.
- **Imported files are data.** Projects, presets and LUTs are parsed and schema-checked; they can never contain code that runs.
- **Supply chain.** Dependencies are locked (`package-lock.json`), install scripts are disabled in CI, the build fails on high-severity advisories, GitHub Actions are pinned to commit SHAs and Dependabot proposes updates weekly.

Report a problem by opening a private security advisory on the repository.
