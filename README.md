<p align="center">
  <img src="docs/icon.png" width="128" alt="Fumi icon">
</p>

<h1 align="center">Fumi</h1>

<p align="center">
  A personal chat assistant for Word, Excel and PDF files, built on the Claude API.<br>
  Send a file from your phone, say what you want in plain words, download the result.
</p>

<p align="center">
  <img alt="Node.js 22.13+" src="https://img.shields.io/badge/Node.js-22.13%2B-339933?logo=nodedotjs&logoColor=white">
  <img alt="Claude API" src="https://img.shields.io/badge/built%20on-Claude%20API-d97757?logo=anthropic&logoColor=white">
  <img alt="Mobile friendly" src="https://img.shields.io/badge/made%20for-iPhone%20home%20screen-black?logo=apple">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-blue">
</p>

<p align="center">
  English · <a href="README.id.md">Bahasa Indonesia</a>
</p>

<p align="center">
  <img src="docs/screenshots/pin.png" width="24%" alt="PIN screen">
  <img src="docs/screenshots/chat.png" width="24%" alt="Chat with an Excel file and its result">
  <img src="docs/screenshots/preview.png" width="24%" alt="Spreadsheet preview">
  <img src="docs/screenshots/chat-dark.png" width="24%" alt="Chat in dark mode">
</p>
<p align="center">
  <img src="docs/screenshots/desktop.png" width="98%" alt="Desktop view with the chat list">
</p>
<p align="center"><sub>Screenshots use made-up data and a scripted reply. The interface language is Indonesian (see <a href="#localizing">Localizing</a>).</sub></p>

## Why

I wanted a document assistant that someone who never touches a terminal could use from a phone: send a spreadsheet, describe the problem, get a fixed file back. Fumi runs on its own API key, so there is no shared account and no extra subscription, and it has a monthly spending cap.

It is a small self-hosted web app: one Node.js server, plain HTML/CSS/JavaScript in the browser, JSON files for storage. No database, no framework, no build step.

## Features

**Chat with your files**

- Attach Excel, Word, PDF, CSV, text files or photos of tables (up to 5 per message, 20 MB each by default).
- Claude works on them with [Agent Skills](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview) in a code execution sandbox. Finished files appear as download buttons.
- Replies stream in and can be stopped. They keep being processed if you switch apps or lock your phone.

**Find and reuse files**

- Preview images, PDF, Excel, Word, CSV and text without leaving the app.
- One list of every file, for this chat or all chats.
- Mention an earlier file with `@` to use it again, even from another chat.

**Made for a phone**

- iPhone-style PIN screen, 4 or 6 digits.
- Light, dark and automatic themes.
- Add to Home Screen for a full-screen app. Swipe right for the chat list, tap a preview to zoom.
- Works on desktop too: `Enter` sends, `Shift` + `Enter` adds a line.

**Keeps the bill in check**

- A monthly budget (US$5 by default) that blocks new messages once the estimate reaches it.
- This month's usage is shown in Settings.

## Install

You need [Node.js](https://nodejs.org) 22.13 or newer and an API key from the [Claude Console](https://platform.claude.com) with some credit. It runs on macOS and Linux; Windows is untested.

```bash
git clone https://github.com/<your-username>/fumi.git
cd fumi
npm install
cp -n .env.example .env
```

Open `.env`, fill in `ANTHROPIC_API_KEY` and `APP_PIN`, then:

```bash
npm start
```

Go to http://127.0.0.1:3000 and enter your PIN.

> Tip: create a separate **workspace** in the Claude Console for Fumi, set a spend limit on it, and make the key there. The budget inside the app is only an estimate from token counts; the Console limit is the real safeguard.

## Use it on your phone

### On the same Wi-Fi

1. In `.env`, set `HOST=0.0.0.0` and restart.
2. Find your computer's IP address (on a Mac: `ipconfig getifaddr en0`).
3. Open `http://<that-ip>:3000` on the phone.

The computer has to stay awake. This connection is not HTTPS, so the PIN travels unencrypted: use it on a network you trust.

### From anywhere (VPS)

Copy the project to a server (without `node_modules` and `data`), run `npm install`, fill in `.env` (keep `HOST=127.0.0.1`), keep it running with `pm2` or systemd, and put Nginx in front:

```nginx
server {
    server_name docs.example.com;
    client_max_body_size 110m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;          # so replies stream
        proxy_read_timeout 900s;      # file work can take a while
    }
}
```

Then run `sudo certbot --nginx -d docs.example.com`. On a public address, use a 6-digit PIN.

### Add to Home Screen

In Safari, tap **Share** → **Add to Home Screen**.

## Configuration

Everything lives in `.env`. Restart after changing it.

| Name | Default | What it does |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | required | API key from the Claude Console |
| `APP_PIN` | required | 4 or 6 digits |
| `CLOSE` | `false` | `true` closes the app: it only shows "!" and "tutup", and the API is refused |
| `MODEL` | `claude-sonnet-5-6` | `claude-haiku-5-5` is much cheaper, `claude-opus-5-6` more thorough and more expensive |
| `EFFORT` | empty | `low`, `medium` or `high` |
| `MONTHLY_BUDGET_USD` | `5` | Monthly cap on estimated spending, `0` for none |
| `MAX_UPLOAD_MB` | `20` | Size limit per file |
| `HOST` / `PORT` | `127.0.0.1` / `3000` | Where the server listens |
| `TIMEZONE` | `Asia/Jakarta` | Used for today's date and the monthly reset |

Prices used for the estimate are in [`server/pricing.js`](server/pricing.js), recorded on 22 December 2026. Update them if they change.

To change how Fumi answers (tone, letter formats, spreadsheet habits), edit [`instructions.md`](instructions.md). It applies from the next message.

## Privacy and security

- **Your server, your data.** Chats, files and spending records are stored in `data/`. Back up that folder to keep them.
- **Files go to Anthropic** through the Files API so Claude can work on them. Deleting a chat also deletes its files there.
- **Whoever runs the server can read everything** in `data/`. Tell the people using it.
- **The API key stays on the server.** The browser never receives it.
- **PIN lockout.** After 5 wrong tries the screen locks for 1 minute, then 5, 15, 15, and 60 minutes from then on. Sessions last 30 days, and changing the PIN signs everyone out.
- The session cookie is signed and `HttpOnly`, requests that change data need a custom header, a Content-Security-Policy limits the page to its own files, and replies are sanitized before they are shown.

Fumi is designed for **one user**. Everyone who knows the PIN shares the same chats. The lockout is also shared, so someone guessing from the internet can lock you out too.

## Troubleshooting

<details>
<summary><b>The server stops right away</b></summary>

It prints what is missing. Usually `.env` doesn't exist yet, or `ANTHROPIC_API_KEY` / `APP_PIN` is empty.
</details>

<details>
<summary><b>The port is already in use</b></summary>

Set another `PORT` in `.env`.
</details>

<details>
<summary><b>Locked out after wrong PINs</b></summary>

Delete `data/lock.json` on the server.
</details>

<details>
<summary><b>The phone can't open the page</b></summary>

Check that `HOST=0.0.0.0`, both devices are on the same Wi-Fi, the computer is awake, and its firewall allows Node.js.
</details>

<details>
<summary><b>"Kredit API habis" or "Batas pemakaian bulan ini sudah habis"</b></summary>

The first means your API credit ran out: add more in the Claude Console. The second is the app's own cap: raise `MONTHLY_BUDGET_USD`.
</details>

<details>
<summary><b>Behind Nginx, replies arrive all at once or uploads fail</b></summary>

Keep `proxy_buffering off` and a large enough `client_max_body_size`, as in the example above.
</details>

<details>
<summary><b>The home screen icon or status bar looks outdated</b></summary>

Remove the icon and add it again. You'll be asked for the PIN and need to pick your theme again.
</details>

## Development

```bash
npm run dev        # restarts the server when its files change
```

```
fumi/
├── server/
│   ├── index.js      # routes: chats, uploads, downloads
│   ├── claude.js     # every Claude API call
│   ├── auth.js       # PIN, lockout, session cookie
│   ├── jobs.js       # keeps a reply running while the browser is away
│   ├── preview.js    # previews for Excel, Word, CSV and text
│   ├── store.js      # JSON storage in data/
│   ├── pricing.js    # price table for the estimate
│   └── config.js     # environment settings
├── public/           # the whole UI: HTML, CSS, JavaScript, icons
├── docs/             # images for this README
└── instructions.md   # how the assistant should behave
```

## Localizing

The interface and the default instructions are in Indonesian. The strings are in `public/index.html`, `public/app.js` and the files in `server/`; the assistant's instructions are in `instructions.md` and `server/claude.js`.

## Limitations

- One user, one shared history.
- Previews are simplified. Excel colours, merged cells and charts are not shown, Excel is cut at 200 rows and 30 columns per sheet, PDF at 15 pages, and old `.xls` files can't be previewed. Download the file to see it exactly.
- A formula that has never been calculated shows as the formula, not its result.

Issues and pull requests are welcome.

## Disclaimer

Fumi is an independent project. It isn't affiliated with or endorsed by Anthropic or Apple. Claude is a trademark of Anthropic.

## License

[MIT](LICENSE)
