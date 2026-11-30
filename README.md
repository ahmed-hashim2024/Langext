<div align="center">

<img src="icons/icon128.png" alt="LangExt logo" width="96" height="96">

# LangExt — Dual Subtitles & Vocabulary

**Learn a language while you watch Prime Video, Netflix and YouTube.**

Dual subtitles · one-click word saving with full context · in-player vocabulary sidebar · smart resume · deep-linked exports

![Manifest V3](https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white)
![Chrome 111+](https://img.shields.io/badge/Chrome-111%2B-brightgreen)
[![Latest release](https://img.shields.io/github/v/release/ahmed-hashim2024/Langext)](https://github.com/ahmed-hashim2024/Langext/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)
![No build step](https://img.shields.io/badge/build-none-lightgrey)

[English](#-features) · [العربية](#-بالعربي)

</div>

---

## ✨ Features

### 🎬 Dual subtitles
- Reads the subtitles the player is showing and renders them again as an interactive overlay, with a second language underneath.
- **On Prime Video, both lines are Amazon's official subtitles.** The extension captures the official subtitle files the player loads and lines them up with what's on screen, so you get the real Arabic and English (or any other pair) instead of machine translation.
- Whichever language Prime shows on line 1, the other one appears on line 2.
- Falls back to machine translation when no official track exists (and on Netflix and YouTube). The translation cache means rewinding never makes the same API call twice.
- Subtitles flow on one wide line, with an adjustable font size.

### 🖱️ One-click word saving
Click any word in the subtitles and LangExt:
1. Pauses the video.
2. Shows a tooltip with the translation and alternative meanings.
3. Saves the word with its translation, the full sentence, the sentence's official translation, its exact start and end times, and the episode URL.

### 🔊 Hear the word in the original audio
- The 🔊 button rewinds a moment before the word (1.5 s by default, adjustable from 0.5 to 3 s) and keeps playing, so you hear it in the actor's own voice.
- 🗣 plays text-to-speech pronunciation instead.

### 📖 In-player sidebar (works in fullscreen)
- Built with **Shadow DOM** inside the player itself, so it stays visible in fullscreen and the site's CSS can't break it.
- **Smart resume bar:** tracks your real watch progress. When you jump back to review a word, it pins **"Last watched: 32:14 [Return ↩]"** so you can go back with one click.
- **Saved words list:** cards with word, translation, sentence and timestamp. Click a card to replay its sentence from 0.5 s before, with an optional auto-pause at the end.
- Search box, delete with **Undo**, and quick toggles.

### 📤 Export with deep links
- **HTML:** a clean, searchable vocabulary table. Every word and timestamp is a link like `…#langext_time=125` that reopens the episode at that moment.
- **CSV:** ready to import into **Anki** (header lines included).

### 🧠 Learning helpers
- **Active recall (blur mode):** the translation stays blurred until you hover over it.
- **Pause on hover:** the video pauses while your mouse is over the subtitles.
- **Keyboard shortcuts:**

| Shortcut | Action |
|---|---|
| `Alt + S` (`Option + S` on Mac) | Toggle the sidebar |
| `R` | Replay the current sentence |
| `A` / `D` (and `←` / `→`) | Rewind / forward by your own step (2, 3, 5 or 10 s, default 5) instead of the player's 10 s |
| `Esc` | Close the word tooltip |

---

## 🚀 Installation

LangExt isn't on the Chrome Web Store yet, so you load it unpacked (works in Chrome and Microsoft Edge):

1. Download `LangExt-vX.Y.Z.zip` from the [latest release](https://github.com/ahmed-hashim2024/Langext/releases/latest) and unzip it.
   (Or grab the source with `Code → Download ZIP` / `git clone`.)
2. Open `chrome://extensions` (or `edge://extensions` in Edge).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the project folder (the one that contains `manifest.json`).
5. Open **Details → Site access** and make sure Prime Video, Netflix and YouTube are allowed.
   This is the most common reason it "doesn't work": with every site switched off, nothing runs.
6. **Refresh** any video tab that was already open.

> **Updating:** download the new zip from [Releases](https://github.com/ahmed-hashim2024/Langext/releases/latest), replace the files in the same folder, click ↻ on the extension card, then refresh the video tab.

---

## 🎯 Usage

1. Open an episode or video and **turn on subtitles in the player**: in Prime's or Netflix's audio & subtitles menu, or with `C` on YouTube.
2. LangExt hides the player's own subtitles and shows its interactive version.
3. Click a word to save it. Open your words with the **📖 Words** tab on the right edge of the player, or `Alt/Option + S`.
4. Open the toolbar popup to change:
   - the original and translation languages,
   - official subtitles on/off, blur mode, pause on hover and auto-stop,
   - the subtitle size and how far 🔊 rewinds,
   - your **library** of saved episodes (resume, export, delete).

---

## 🗂️ Project structure

```
langext/
├── manifest.json        Manifest V3 config
├── background.js        Service worker: translation API + persistent LRU cache
├── content.js           Subtitles, word saving, sidebar, resume, deep links, shortcuts
├── prime-bridge.js      Page-world helper: captures Prime Video's official subtitle tracks
├── netflix-bridge.js    Page-world helper: seeks through Netflix's player API
├── styles.css           Overlay & sidebar styles (Shadow DOM)
├── page.css             Hides native captions once text subtitles are detected
├── popup.html/css/js    Settings, languages, saved-episode library
├── lib/exporter.js      HTML + Anki CSV export
└── icons/               Extension icons
```

There's no build step and there are no dependencies: plain JavaScript, HTML and CSS.

---

## ⚙️ How it works

| Area | Approach |
|---|---|
| **Subtitle detection** | A platform adapter per site, using a MutationObserver plus a light polling fallback |
| **Official tracks (Prime)** | `prime-bridge.js` hooks `fetch`/XHR to read the track list from `GetVodPlaybackResources` and the `.ttml2` files. On-screen text is matched against the tracks to get exact cue times and the language on screen |
| **Translation** | Runs in the background service worker (avoids page CORS/CSP). Results go into a persistent LRU cache (4,000 entries) plus an in-page cache |
| **Playback control** | Prime ignores outside `play()` calls, so playback resumes through its own Space shortcut. Netflix seeks go through its internal player API, because setting `currentTime` directly crashes it (error M7375) |
| **Fullscreen** | The Shadow DOM host moves into `document.fullscreenElement` when the player goes fullscreen |
| **Deep links** | The `#langext_time=` hash is read at `document_start` and kept in storage, so SPA hash-stripping or redirects can't lose it. The seek happens once the `<video>` is ready, and is checked and retried |
| **Storage** | Everything lives in `chrome.storage.local`: `vocab:<episode>`, `progress:<episode>` and `settings` |

---

## 🔒 Privacy

- All saved words, progress and settings stay **on your device** (`chrome.storage.local`).
- The only data sent out is subtitle text: to the translation service, when official subtitles aren't available, and for single-word lookups.
- No accounts, analytics or tracking.

---

## ⚠️ Known limitations

- **Translation API:** uses Google's free `translate_a/single` endpoint (with MyMemory as a fallback), which is unofficial and rate-limited. For heavy use, replace `translateGoogle()` in `background.js` with an official API such as DeepL, Google Cloud Translation or Azure.
- **Official dual subtitles are Prime Video only for now.** Netflix and YouTube use machine translation for line 2.
- **Image-based subtitles** on some Netflix titles have no text to read. LangExt leaves the native subtitles visible in that case.
- **Word timing for 🔊** is estimated from the word's position in the sentence, so it can be slightly early or late. Adjust the rewind setting if needed.
- **Prime deep links** open the title page. Press play on the episode and it jumps to the right time, and only in the matching episode.
- Streaming sites change their markup now and then. If something stops working, the CSS selectors are in the `ADAPTERS` list at the top of `content.js`.

---

## 🛣️ Roadmap

- [ ] Official dual subtitles for Netflix and YouTube
- [ ] Word-level timing for more precise 🔊 clips
- [ ] Spaced-repetition review mode inside the extension
- [ ] Sync across devices
- [ ] Chrome Web Store release

---

## 🤝 Contributing

Issues and pull requests are welcome! If a platform changes its player and something breaks, please [open a bug report](https://github.com/ahmed-hashim2024/Langext/issues/new/choose) with the site, the page type (movie or episode) and what you see. A screenshot helps.

- How to set up the project and send a PR: [CONTRIBUTING.md](CONTRIBUTING.md)
- What changed in each version: [CHANGELOG.md](CHANGELOG.md)
- Found a security issue? Please report it privately: [SECURITY.md](SECURITY.md)
- Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

---

## 📄 License

LangExt is released under the [MIT License](LICENSE).

---

## 🇪🇬 بالعربي

**LangExt** إضافة لكروم بتساعدك تتعلم لغة وانت بتتفرج على Prime Video و Netflix و YouTube.

**أهم المميزات:**
- **ترجمة مزدوجة:** سطرين ترجمة. على Prime Video الاتنين **ترجمة أمازون الرسمية**، مش ترجمة آلية.
- **احفظ أي كلمة بضغطة:** الفيديو بيقف، وتظهر لك ترجمة الكلمة، وتتحفظ مع الجملة كاملة وتوقيتها ورابط الحلقة.
- **🔊 اسمع الكلمة بصوت الممثل:** الفيديو بيرجع ثانية ونص قبل الكلمة ويكمّل تشغيل.
- **قايمة جانبية جوه المشغّل** (شغالة في الـ Fullscreen) فيها كل كلماتك. لو دوست على كلمة بترجع للمشهد بتاعها، وزرار **Return ↩** بيرجّعك لآخر مكان كنت واقف فيه.
- **تصدير** لملف HTML فيه لينكات بتفتح الحلقة على نفس الثانية، أو CSV جاهز لـ Anki.
- وضع **Blur** للتذكّر النشط، وإيقاف الفيديو لما الماوس يقف على الترجمة، واختصارات `Alt/Option + S` و `R`، و `A`/`D` أو الأسهم للرجوع والتقديم ٣ أو ٥ ثواني.

**التثبيت:**
1. نزّل ملف `LangExt-vX.Y.Z.zip` من [آخر إصدار](https://github.com/ahmed-hashim2024/Langext/releases/latest) وفكّه.
2. افتح `chrome://extensions` (أو `edge://extensions` في Edge) وشغّل **Developer mode**.
3. دوس **Load unpacked** واختار الفولدر.
4. من **Details ← Site access** اسمح للمواقع (Prime و Netflix و YouTube).
5. اعمل Refresh لتاب الفيديو، وشغّل الترجمة من المشغّل.
