# Self-hosting the sync server

Studyless works fully offline on one device. You only need a server to sync several devices
(desktop, laptop, phone through the web app) and to connect Apple iCloud calendars.
There is no central Studyless service: every person runs their own server, and your data
never leaves machines you control.

## What you need

| Piece | Why | Notes |
| --- | --- | --- |
| A small Linux server with systemd | Runs the sync service | Any VPS or home server works; 1 vCPU and 1 GB RAM are plenty. |
| Node.js 24 or newer on the server | The service uses the built-in `node:sqlite` | No npm packages are needed on the server. |
| [Tailscale](https://tailscale.com) on the server and on every device | Private HTTPS network between your devices | The free personal plan is enough. The desktop app only accepts sync addresses ending in `.ts.net`. |
| One device token per device | Authentication | Created on the server with `cli.js provision`; shown once. |

> **Never expose the service to the public internet** (no port forwarding, no Tailscale Funnel).
> It listens on `127.0.0.1` only and is meant to be reached through your tailnet. The exam
> overview under `/dashboard/exams` is readable by anyone who can reach the server.

## 1. Tailscale

1. Create a tailnet at <https://login.tailscale.com> and install Tailscale on the server
   (`curl -fsSL https://tailscale.com/install.sh | sh`, then `sudo tailscale up`).
2. In the admin console under **DNS**, enable **MagicDNS** and **HTTPS Certificates**.
3. Install Tailscale on every computer and phone that should sync, and sign in to the same tailnet.

Your server's address is `https://<machine-name>.<tailnet-name>.ts.net`. The Tailscale admin
console shows it under **Machines**.

## 2. Install the service

On your computer, in this repository:

```sh
npm ci
npm run build:web          # writes the server bundle to dist-web/
scp -r dist-web/ root@<server>:/opt/studyless-sync
scp server/deploy/* server/.env.example root@<server>:/tmp/
```

On the server, as root:

```sh
useradd --system --home /var/lib/studyless-sync --shell /usr/sbin/nologin studyless-sync
install -d -m 700 -o studyless-sync -g studyless-sync /var/lib/studyless-sync /var/backups/studyless-sync
install -m 600 /tmp/.env.example /etc/studyless-sync.env      # HOST, PORT, SYNC_DB_PATH; defaults are fine
cp /tmp/studyless-sync*.service /tmp/studyless-sync*.timer /etc/systemd/system/
chown -R root:root /opt/studyless-sync && chmod -R a+rX /opt/studyless-sync
```

## 3. Create a device token

Open Studyless on your computer. In the first-start setup, choose **Eigener Sync-Server**
(or open **Einstellungen → Synchronisation** later) and copy the **Geräte-ID** shown there.
Then, on the server:

```sh
cd /opt/studyless-sync
sudo -u studyless-sync env SYNC_DB_PATH=/var/lib/studyless-sync/sync.db \
  node cli.js provision <device-id> "MacBook"
```

The token is printed once. Only its hash is stored. Repeat this for every device, each
with its own ID. Other commands: `rotate <device-id> <name>`, `revoke <device-id>` and `list`.
The service refuses to start until at least one device exists.

## 4. Start it and publish it in the tailnet

```sh
systemctl daemon-reload
systemctl enable --now studyless-sync studyless-sync-backup.timer
tailscale serve --bg --https=8443 http://127.0.0.1:8787
```

Check it: `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/v1/health` prints `401`
(a token is required, so this is expected). A backup of the database is written every night to
`/var/backups/studyless-sync`, and the newest 14 are kept.

## 5. Connect your devices

- **Desktop app:** with `SYNC_URL` set, `cli.js provision` also prints a `studyless://pair?...` link.
  Paste it (or the whole output) under **Einstellungen → Synchronisation → Mit Sync-Server verbinden**.
  This sets address and token in one step. If the app has never synced, it also takes over the device ID the
  token was made for, after a backup, so you can provision any name without copying the Geräte-ID first.
  Without the link, enter `https://<machine-name>.<tailnet-name>.ts.net:8443` and the token in the
  first-start setup or in the same settings section. The token is encrypted with the operating
  system's keychain and stored only on this device.
- **iPhone / iPad app:** set `SYNC_URL=https://<machine-name>.<tailnet-name>.ts.net:8443` when
  running `cli.js provision` (or `rotate`) to print an `iOS: studyless://pair?...` link (and a
  terminal QR code if `qrencode` is installed), then open the link on your phone or paste the
  address and token in the app.
- **Phone / browser:** with Tailscale running, open
  `https://<machine-name>.<tailnet-name>.ts.net:8443/dashboard/` and paste a token you
  provisioned for it, for example `provision web-phone "Phone"`. You can add it to the home screen.

All devices on the same server share the same data.

## 6. Optional: Apple iCloud calendars

After a device is connected, open **Einstellungen → Kalender** and sign in with your Apple ID
and an **app-specific password** (create one at <https://account.apple.com> under
*Sign-In and Security*). Never use your normal Apple ID password. The server keeps the login
encrypted (AES-256-GCM). The key is created on first use in `icloud.key` next to the database,
or you can supply your own as `STUDYLESS_SECRET_KEY` (64 hex characters) in `/etc/studyless-sync.env`.

## 7. Optional: AI assistant

The assistant works with any OpenAI-compatible Chat Completions API (OpenAI, a router such
as OpenRouter, or a local model server). In **Einstellungen → Assistent**, enter the base URL,
the model name and your API key.

- **Desktop:** the key is encrypted with the operating system's keychain and stored only on
  this device. Requests go directly from your computer to the provider.
- **Web app:** only OpenAI is supported. The key lives in the browser tab until it is closed and
  is passed through your own sync server to OpenAI; the server does not store it.

The provider bills you for usage. Studyless never sends your API key anywhere else.

## Updating

From your computer: `STUDYLESS_VPS=root@<server> ./scripts/deploy-vps.sh`. The script builds the
bundle, backs up the database, copies the files and restarts the service.
