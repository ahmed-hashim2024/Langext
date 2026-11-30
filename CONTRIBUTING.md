# Contributing to LangExt

Thanks for taking the time to help! Bug reports, ideas and pull requests are all welcome.

## Reporting a bug

Streaming sites change their players often, so most bugs are "it stopped working on site X".
Please [open a bug report](https://github.com/ahmed-hashim2024/Langext/issues/new?template=bug_report.yml) and include:

- the site (Prime Video, Netflix or YouTube) and the page type (movie or episode),
- your browser and its version, and the LangExt version (`chrome://extensions` → Details),
- what you expected and what you see instead,
- a screenshot, and any errors from DevTools → Console that mention LangExt.

## Suggesting a feature

Use the [feature request form](https://github.com/ahmed-hashim2024/Langext/issues/new?template=feature_request.yml). Check the
[Roadmap](README.md#️-roadmap) and existing issues first, someone may have asked already.

## Development setup

LangExt has **no build step and no dependencies**: plain JavaScript, HTML and CSS.

1. Fork the repo and clone your fork.
2. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**,
   click **Load unpacked** and pick the project folder.
3. After changing code, click ↻ on the extension card and refresh the video tab.

Where things live:

| File | What it does |
| --- | --- |
| `content.js` | Subtitles overlay, word saving, sidebar, shortcuts. Site selectors are in the `ADAPTERS` list at the top. |
| `background.js` | Service worker: translation API and cache. |
| `prime-bridge.js` / `netflix-bridge.js` | Page-world helpers for each player. |
| `popup.*` | Toolbar popup: settings and saved-episode library. |
| `lib/exporter.js` | HTML and Anki CSV export. |

## Pull requests

1. Create a branch from `main` (`fix/netflix-seek`, `feat/youtube-official-subs`, …).
2. Keep each PR focused on one change, and match the existing code style.
3. Test on every site your change touches, in Chrome (and Edge if you can).
4. If the change is user-visible, add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md).
5. Open the PR and fill in the template.

Please don't bump the `version` in `manifest.json`; that happens at release time.

## Releases (maintainers)

1. Move the **Unreleased** notes in `CHANGELOG.md` under a new version heading.
2. Bump `version` in `manifest.json` and commit.
3. Publish a GitHub Release with the tag `vX.Y.Z` (matching the manifest).
   The **Release** workflow builds `LangExt-vX.Y.Z.zip` and attaches it automatically.

## Code of conduct

By taking part you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](LICENSE).
