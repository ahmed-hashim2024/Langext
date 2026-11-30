# Security Policy

## Supported versions

Only the latest release of LangExt receives fixes. Please update before reporting.

| Version | Supported |
| --- | --- |
| Latest release | ✅ |
| Older releases | ❌ |

## Reporting a vulnerability

**Please don't open a public issue for security problems.**

Report it privately through GitHub instead:
go to the [Security tab](https://github.com/ahmed-hashim2024/Langext/security) → **Report a vulnerability**.

Include what you found, how to reproduce it, and what an attacker could do with it.
You should get a reply within 7 days. Once a fix is released you'll be credited
in the release notes, unless you'd rather stay anonymous.

## Scope

LangExt runs inside streaming sites' pages, so these are especially relevant:

- anything that lets a web page read or change data in `chrome.storage.local`,
- script injection through subtitle text or exported HTML files,
- data sent to any host other than the translation services listed in the README.
