# Running Daymo on a server

This guide leads from an empty Linux server to a running Daymo that only your own devices reach. You need to be able to use a terminal, not to be an administrator.

[What you need](#what-you-need) · [Server](#1-the-server) · [Docker](#2-docker) · [Tailscale](#3-tailscale) · [Daymo](#4-daymo) · [Published images](#published-images) · [HTTPS](#5-https-and-the-first-login) · [Check](#6-check-that-nothing-is-open) · [Moving](#moving-from-another-machine) · [Backups](#backups) · [Restoring](#restoring) · [Updating](#updating) · [Agents](#connecting-an-agent) · [Problems](#problems)

## What you need

- A private virtual server with Ubuntu or Debian, root access and its provider's web console (your way back in if SSH fails).
- On it, 4 GB of memory, or 2 GB with [swap](#memory-and-disk), and 10 GB of free disk: building Daymo is the hungry part, which [published images](#published-images) spare you.
- A [Tailscale](https://tailscale.com/) account. Tailscale is a private network between your devices, your *tailnet*.
- Your own computer with SSH.

The parts: Docker runs a database (`db`), a one-time setup step (`migrate`), the web app (`app`) and a daily backup (`backup`), see [architecture.md](architecture.md). The app listens on the server itself only (`127.0.0.1`, "loopback"). `tailscale serve` passes HTTPS requests from your tailnet on to it.

In the commands, replace `<server>` with the server's public address, `you` with your user name on it, and `daymo.example.ts.net` with the server's name in your tailnet.

## 1. The server

### A user for daily work

If your server comes with a user that may use `sudo`, such as `ubuntu`, it is your `you`: give it a password with `sudo passwd you`, as the web console may ask for one, and skip to the next heading. Else sign in as root (`ssh root@<server>`). On Debian, first run `apt update && apt install sudo`. Then:

```bash
adduser you              # asks for a password; keep it, sudo and the web console need it
usermod -aG sudo you
```

### SSH with a key

**Keep this first session open until the last step of this section has worked.** If a new login fails, repair it from the open session.

On your own computer, create a key if you have none, and copy it to the server ([OpenSSH on Ubuntu](https://ubuntu.com/server/docs/how-to/security/openssh-server/)):

```bash
ssh-keygen -t ed25519
ssh-copy-id you@<server>
```

If the server already accepts keys only, `ssh-copy-id` fails. Then copy root's key to the new user, in the root session:

```bash
install -d -m 700 -o you -g you /home/you/.ssh
install -m 600 -o you -g you /root/.ssh/authorized_keys /home/you/.ssh/authorized_keys
```

In a **second terminal**, check that `ssh you@<server>` logs in without the server's password, and that `sudo whoami` prints `root`. Only then turn off passwords and root logins:

```bash
sudo tee /etc/ssh/sshd_config.d/00-daymo.conf <<'END'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
END
sudo sshd -t                  # prints nothing if the file is right
sudo systemctl reload ssh     # "not active" is fine: it reads the file when it starts
sudo sshd -T | grep -Ei '^(passwordauthentication|kbdinteractiveauthentication|permitrootlogin) '
```

The last command shows `no` three times. If not, keep the session open and look for the line that says otherwise with `sudo grep -riE 'passwordauth|permitroot|kbdinter' /etc/ssh/`. The file name starts with `00` because the [first value found wins](https://manpages.debian.org/trixie/openssh-server/sshd_config.5.en.html). Open a third terminal and log in as `you` once more before you close anything.

### Memory and disk

A production build of Daymo took about 2 GB of memory in a measurement on a developer's machine, and the services need some besides. Disk goes to Docker's images (about 1.2 GB), the build cache and your backups. On a server with 2 GB, add swap (`free -h` shows what there is):

```bash
sudo dd if=/dev/zero of=/swapfile bs=1M count=2048
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### Updates and firewall

```bash
sudo apt update && sudo apt upgrade
sudo apt install ufw unattended-upgrades git curl openssl nano rsync python3
sudo dpkg-reconfigure unattended-upgrades      # answer Yes
```

[unattended-upgrades](https://wiki.debian.org/UnattendedUpgrades) installs security updates by itself. Run the first line from time to time all the same, which also updates Docker and Tailscale, and restart the server after a new kernel.

Then close everything but SSH. **Allow SSH before you turn the firewall on** ([ufw](https://manpages.debian.org/trixie/ufw/ufw.8.en.html)). If your SSH uses another port than 22, allow that one instead.

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow ssh
sudo ufw enable
sudo ufw status verbose       # active, deny (incoming), and SSH allowed
```

Check with a new login that SSH still works.

Ports that Docker publishes [bypass ufw](https://docs.docker.com/engine/network/packet-filtering-firewalls/). That is why Daymo publishes its port on `127.0.0.1` only. Do not change that, and mind it if you run other containers.

## 2. Docker

Daymo needs Docker Engine **28.0 or later** and the Compose plugin **2.24 or later**. Engine 28 keeps the database closed to the host and loopback ports [closed to the local network](https://docs.docker.com/engine/network/port-publishing/). Engines before 27 ignore the database isolation without any message.

Install them from Docker's own repository ([Ubuntu](https://docs.docker.com/engine/install/ubuntu/), [Debian](https://docs.docker.com/engine/install/debian/); these pages also say which older packages to remove first):

```bash
distribution=ubuntu    # or: debian
sudo apt update
sudo apt install ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/$distribution/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources <<END
Types: deb
URIs: https://download.docker.com/linux/$distribution
Suites: $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
END
sudo apt update
sudo apt install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

By default, container logs grow without limit. On a new installation, without an `/etc/docker/daemon.json`, switch to the [`local` log driver](https://docs.docker.com/engine/logging/drivers/local/), which rotates them:

```bash
echo '{ "log-driver": "local" }' | sudo tee /etc/docker/daemon.json
sudo systemctl restart docker
```

Let your user run Docker without `sudo`, then log out and in again:

```bash
sudo usermod -aG docker you
```

Know what this means: the `docker` group [grants root rights](https://docs.docker.com/engine/install/linux-postinstall/). Whoever can act as this user controls the whole server, and needs no password for it. Add no other user or program to it.

Check the versions:

```bash
docker version --format '{{.Server.Version}}'    # 28 or higher
docker compose version                           # v2.24 or higher
```

## 3. Tailscale

Certificates put the machine's name into [public logs](https://tailscale.com/kb/1153/enabling-https), so choose a neutral one, such as `daymo`, without your name or anything private. [Install Tailscale](https://tailscale.com/kb/1031/install-linux) and log in:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up --hostname=daymo     # open the printed address in your browser
tailscale status                       # lists this server
```

Then, in the Tailscale admin console:

1. **Machines**: in the menu of the server choose **Disable Key Expiry**. Otherwise the server drops out of the tailnet when its [key expires](https://tailscale.com/kb/1028/key-expiry), after 180 days by default.
2. **DNS**: turn on [MagicDNS](https://tailscale.com/docs/features/magicdns) if it is off, then **Enable HTTPS** under HTTPS Certificates.

The server's full name is its machine name plus your tailnet's name, such as `daymo.example.ts.net`. Install Tailscale on your computer and phone too, with the same account.

### SSH through the tailnet only (recommended)

Now SSH need not be open to the internet either. **Keep your session open**, and first log in once through the provider's web console with your user and its password: it is your only way back in if Tailscale fails.

```bash
sudo ufw allow in on tailscale0
```

From your computer, check in a new terminal that `ssh you@daymo.example.ts.net` works. Only then:

```bash
sudo ufw delete allow ssh       # or your other port, as you allowed it
```

Check once more with a new login; if it fails, `sudo ufw allow ssh` in the open session undoes this. From now on, SSH needs Tailscale on your computer; if Tailscale fails on the server, use the provider's web console ([Tailscale's guide](https://tailscale.com/kb/1077/secure-server-ubuntu)).

## 4. Daymo

As `you`, on the server. `main` holds the accepted versions.

```bash
cd ~
git clone --branch main https://github.com/PhilipWie/Daymo.git Daymo
cd Daymo
cp .env.example .env
chmod 600 .env
openssl rand -hex 32     # copy the output
nano .env
```

In `.env`, set:

- `POSTGRES_PASSWORD` to the output of `openssl`. It takes effect when the database is first created; changing it later breaks the start.
- `DAYMO_INITIAL_PASSWORD` to the password for your login, 12 to 128 characters. Put it in `'…'` if it contains `$` or `#`, and use no `'` in it. `DAYMO_USERNAME` is the login name, `daymo` by default.

If you bring data from another machine, set no `DAYMO_INITIAL_PASSWORD` and continue with [Moving from another machine](#moving-from-another-machine). Otherwise:

```bash
mkdir -m 700 backups
docker compose up -d
docker compose ps
curl http://127.0.0.1:3000/api/health
```

Create `backups` yourself before the first start: if Docker creates it, it and the backups belong to root. The first start builds the images (unless you use [published images](#published-images)), which downloads packages and two fonts and takes a while. After a minute or so, `ps` shows `db`, `app` and `backup` as `healthy`, and `curl` prints `{"status":"ok"}`. The `migrate` service has done its work and exited.

`DAYMO_PORT` in `.env` chooses another port than 3000. The data lives in the Docker volume `daymo_db-data`: `docker compose down` keeps it, **`docker compose down -v` deletes it**. All containers but `migrate` start again by themselves after a restart of the server.

### Published images

Instead of building, Daymo can run the images that GitHub builds after all checks have passed, for x86 and ARM servers. They are public and contain only the code of the public repository and what it depends on, no settings, secrets or data. The server then needs no memory for a build (about 2 GB, see [Memory and disk](#memory-and-disk)), only what the running services need: together about 100 MB right after the start in a measurement on a developer's machine, and more in use.

To choose them, set in `.env`:

```bash
COMPOSE_FILE=compose.yaml:compose.images.yaml
```

`DAYMO_VERSION` says which images: `main` (the default, the accepted versions), `develop`, or the full SHA of a commit, which `git rev-parse HEAD` prints. There are images for commits of these two branches since publishing began. Choose none that is older than the version that runs now, see [Going back](#going-back).

To build again later, remove `COMPOSE_FILE` and run `docker compose build --pull` **before** `docker compose up -d`: otherwise an old image that you once built starts, on newer data.

You still need the clone: Compose reads its files, and the backup and restore scripts come from it. The commands of this guide change as follows:

- To start for the first time: as above, `docker compose up -d` fetches the images.
- To update: `scripts/update.sh`, see [Updating](#updating). The images of a commit appear only some minutes after it reached the branch.
- New patches of PostgreSQL, from time to time: `docker compose pull db`, then `docker compose up -d`. Those of Node.js and Alpine come with the next published version.
- To go back: see [Going back](#going-back), which also names what is different with published images. A version from before publishing began has no images: remove `COMPOSE_FILE` and build it.

**An installation that was built on the server** changes over once by hand. It keeps its data, its volume and its backups. Stay on the branch that it is on, `main` or `develop`:

```bash
cd ~/Daymo
git rev-parse HEAD      # note the version, in case you go back
git pull
git rev-parse HEAD      # the version to change to
nano .env               # add COMPOSE_FILE=compose.yaml:compose.images.yaml
                        # and DAYMO_VERSION=<the version to change to>
docker compose exec backup sh /scripts/backup.sh now    # must print a file name
docker compose pull app migrate
docker compose up -d
docker compose ps       # healthy again
```

If `pull` does not find the images, they are not there yet: repeat it some minutes later, and do not go on before it works. From then on, `scripts/update.sh` updates. It cannot do this first change itself, as it does not know which version a build on the server is from.

## 5. HTTPS and the first login

```bash
sudo tailscale serve --bg 3000     # your DAYMO_PORT, if you changed it
tailscale serve status
```

The status shows `https://daymo.example.ts.net (tailnet only)`, pointing to `http://127.0.0.1:3000`. With `--bg`, [Serve](https://tailscale.com/kb/1242/tailscale-serve) keeps running and comes back after a restart. `sudo tailscale serve reset` removes its whole configuration.

Open `https://daymo.example.ts.net` on a device in your tailnet and log in. The very first visit can take a moment while the certificate is made. Everybody in your tailnet can reach this login page, unless your Tailscale access rules say otherwise.

Once you are logged in, remove the first password: in `.env`, leave `DAYMO_INITIAL_PASSWORD=` empty, then run `docker compose up -d`. Until then, the stopped `migrate` container still holds the value, visible with `docker inspect`.

To install it as an app, choose **Install** in Chrome on a computer or Android, or **Add to Home Screen** in the share menu of Safari on iOS. The phone needs Tailscale connected. Without a connection, Daymo only shows a page that says so: nothing about your data is stored on the device.

About the login:

- `DAYMO_USERNAME` and `DAYMO_INITIAL_PASSWORD` only create the user on the first start. Without them that start fails, and they are ignored once the user exists. Change the password in the settings. There is no way to reset a forgotten password yet.
- The session cookie is `Secure`: use Daymo over HTTPS. On `http://127.0.0.1`, Safari may not accept it, so the login seems to do nothing.
- After 5 failed attempts within 15 minutes, further ones are rejected until the time shown. The limit counts for everybody who can reach the app.
- Rejected logins, password changes and token creations (which ask for the password) show up in `docker compose logs app`, with the time and `invalid` or `limited`, and nothing about who tried. Blocked attempts and unusable input, such as a missing field, add at most one line each in 15 minutes.
- The app sends its own security headers, including a content security policy, so a proxy in front of it need not add any.

## 6. Check that nothing is open

On the server:

```bash
sudo ss -tlnp
docker ps --format 'table {{.Names}}\t{{.Ports}}'
tailscale serve status
tailscale funnel status
```

- `ss` lists what listens. Addresses starting with `127.` are the server itself; those starting with `100.` or `[fd7a:` are Tailscale. On `0.0.0.0`, `*`, `[::]` or the public address there should be SSH only (port 22, shown as `sshd` or `systemd`), which the firewall covers. Port 3000 must appear on `127.0.0.1` only.
- In `docker ps`, only the app has an arrow, `127.0.0.1:3000->3000/tcp`. The database's `5432/tcp` without an arrow is not published.
- Both status commands say `tailnet only`, never `Funnel on`. [Funnel](https://tailscale.com/kb/1223/funnel) would open Daymo to the whole internet. Never use it for Daymo; `sudo tailscale funnel reset` turns it off; it also removes the Serve settings, so run `sudo tailscale serve --bg 3000` again.

Then try from outside: on a computer with Tailscale **disconnected**.

```bash
curl -i -m 10 http://<server>:3000/api/health
curl -i -m 10 -k https://<server>/api/health
curl -i -m 10 -k https://daymo.example.ts.net/api/health
ssh -o ConnectTimeout=10 you@<server>          # if you closed public SSH
```

Good is only a timeout, a refused connection or a name that is not found. An answer such as `HTTP/1.1 200 OK`, a certificate error or `Permission denied` means that something answered. If the server has a public IPv6 address (`ip -6 addr show scope global`, not one starting with `fd`), also try `curl -m 10 'http://[<ipv6-address>]:3000/api/health'` from a network with IPv6; "Network is unreachable" proves nothing.

## The built-in chat

The chat on Today is off until you enter an [OpenRouter](https://openrouter.ai/) API key in the settings. Nothing has to be opened or configured on the server: the `app` container only needs outgoing HTTPS to `openrouter.ai`, and needs it for nothing else. OpenRouter bills each request to your account there, so set a limit for what the key may spend. One message sends at most 600,000 characters, about 200,000 tokens, and gets at most some 100,000 tokens back. With a model at 3 and 15 US dollars per million tokens that is about 2 dollars at worst; a usual question costs a few cents.

With a key, this is sent to OpenRouter and the provider of the model you chose: what you write in the chat, the entries that the assistant reads to answer (titles, notes, dates, projects and tags), today's date, your time zone and your language. Only providers that do not collect the data are asked for. Saving a key and opening the choice of models make a request too. Nothing that names you or your tailnet is sent, such as your user name or the address of your server; the instructions for the model name the app. Remove the key to stop all of it.

The key is stored encrypted, with a key that follows from `POSTGRES_PASSWORD`. With a weak database password, somebody who has a dump of the database can guess it and decrypt the key, so use a long random one. After a change of that password, also by restoring a backup on a server with another one, enter the OpenRouter key again; Daymo asks for it. A backup together with your `.env` can be used to decrypt it, so keep both private, and revoke the key at OpenRouter if either got into other hands.

## Moving from another machine

This brings the data of, say, a trial on a laptop to the server, instead of creating a first user. Both need Tailscale, and the server the steps above up to `.env`, with a version of Daymo at least as new as the old machine's.

1. On the old machine, in its Daymo directory, stop the app, so that nothing changes any more, and make a backup:

   ```bash
   docker compose stop app
   docker compose exec backup sh /scripts/backup.sh now     # prints the file's name
   ```

   An older version has no `backup` service. Then write the file yourself. `scripts/restore.sh` only accepts the name `daymo-YYYYMMDDTHHMMSSZ.dump`, and `umask 077` keeps the file private:

   ```bash
   docker compose stop app
   (umask 077; mkdir -p backups; docker compose exec -T db pg_dump -U daymo -Fc daymo > "backups/daymo-$(date -u +%Y%m%dT%H%M%SZ).dump") && ls -l backups
   ```

   It must list the new file, not empty, after no error.

2. On the server, in `~/Daymo`: `mkdir -m 700 backups`.
3. On the old machine, copy the file over the tailnet. Use its name from step 1, and `DAYMO_BACKUP_DIR` instead of `backups` if you set it. The server accepts keys only: if this machine's key is not on it, first add the line of its `~/.ssh/id_ed25519.pub` (create one with `ssh-keygen -t ed25519`) to `~/.ssh/authorized_keys` on the server, from a computer that can log in. **Remove that line again after the copy**, unless you also log in from this machine: it gives full control of the server.

   ```bash
   scp backups/daymo-20270101T030000Z.dump you@daymo.example.ts.net:Daymo/backups/
   ```

4. On the server, in `~/Daymo`:

   ```bash
   scripts/restore.sh daymo-20270101T030000Z.dump
   ```

   It builds or fetches the images, restores and starts Daymo, see [Restoring](#restoring).
5. Continue with [HTTPS](#5-https-and-the-first-login) and the [check](#6-check-that-nothing-is-open). Log in with the old password, create new [tokens](mcp.md) for your agents, and install the app on your phone from the new address.
6. When all is there, shut the old one down, so that there are not two: `docker compose down` on the old machine. Its data stays in its volume, and the dump in its backup directory: delete it or keep it as private as other copies. If it used `tailscale serve`, also run `sudo tailscale serve reset` there.

## Backups

### On the server

The `backup` service writes a copy of the database to `~/Daymo/backups` when it starts, unless the last one is less than a day old, and then every day. The files are called `daymo-YYYYMMDDTHHMMSSZ.dump`, with the time in UTC. They are removed after 14 days, but the newest three always stay. In `.env`, `DAYMO_BACKUP_DIR` names another directory and `DAYMO_BACKUP_DAYS` another number of days. For a backup at once:

```bash
docker compose exec backup sh /scripts/backup.sh now
```

Only the directory's owner can read the files. `docker compose ps` shows the service as `unhealthy` when the last backup is older than 26 hours, and `docker compose logs backup` says why. Nothing else reports it.

**A copy on the same server is not enough**: if the server is lost, deleted or broken into, the backups go with it. The files hold everything, including the hashes of your password and tokens, so keep every copy private and on an encrypted disk (FileVault on macOS, LUKS on Linux).

### Copying backups to another machine

Let the other machine, at home for example, *fetch* them over the tailnet. The server then has no access to the copies. It needs Tailscale, SSH and `rsync`.

**1. A key that can only read the backups.** On the other machine:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/daymo_backup -N ""
cat ~/.ssh/daymo_backup.pub
```

The key has no passphrase, so that it works unattended. On the server, add one line to `~/.ssh/authorized_keys`: the text below (with your `DAYMO_BACKUP_DIR`, if you set one), then a space and the whole output of `cat`.

```text
restrict,command="rrsync -ro /home/you/Daymo/backups"
```

`restrict` [turns off forwarding and terminals](https://manpages.debian.org/trixie/openssh-server/authorized_keys.5.en.html), and [`rrsync -ro`](https://manpages.debian.org/trixie/rsync/rrsync.1.en.html) allows nothing but reading that directory. `command -v rrsync` on the server shows that it is there; it needs `python3`.

**2. The script.** On the other machine, create the directory with `mkdir -m 700 ~/daymo-backups` and save this as `~/daymo-fetch.sh`:

```sh
#!/bin/sh
dir="$HOME/daymo-backups"
# Several tries: right after the start, the tailnet may not be up yet.
for try in 1 2 3 4 5; do
  rsync -rt --ignore-existing --include='daymo-*.dump' --exclude='*' \
    -e "ssh -i $HOME/.ssh/daymo_backup -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 -o StrictHostKeyChecking=accept-new" \
    you@daymo.example.ts.net:./ "$dir/" && break
  sleep 60
done

# Alarm if the newest copy is several days old, whatever the reason.
if [ -z "$(find "$dir" -name 'daymo-*.dump' -mtime -3)" ]; then
  echo "No recent Daymo backup in $dir" >&2
  command -v osascript >/dev/null && osascript -e 'display notification "No recent backup" with title "Daymo"'
  exit 1
fi
```

It only adds files: what the server removes stays here, so delete very old copies by hand now and then. Run `sh ~/daymo-fetch.sh`; then `ls ~/daymo-backups` shows the files.

**3a. Schedule on Linux** with a systemd timer, which [catches up](https://manpages.debian.org/trixie/systemd/systemd.timer.5.en.html) after the machine was off. Replace `you` with your user on *this* machine:

```bash
sudo tee /etc/systemd/system/daymo-fetch.service <<'END'
[Unit]
Description=Fetch Daymo backups
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
User=you
ExecStart=/bin/sh /home/you/daymo-fetch.sh
END
sudo tee /etc/systemd/system/daymo-fetch.timer <<'END'
[Unit]
Description=Fetch Daymo backups daily

[Timer]
OnCalendar=daily
Persistent=true

[Install]
WantedBy=timers.target
END
sudo systemctl daemon-reload
sudo systemctl enable --now daymo-fetch.timer
sudo systemctl start daymo-fetch.service      # one run now
systemctl list-timers daymo-fetch.timer       # shows the next run
```

**3b. Schedule on macOS** with launchd, which [runs a missed job after sleep](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/ScheduledJobs.html), but not one missed while the Mac was off. Save this as `~/Library/LaunchAgents/local.daymo-fetch.plist`, with your user name on the Mac:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.daymo-fetch</string>
  <key>ProgramArguments</key>
  <array><string>/bin/sh</string><string>/Users/you/daymo-fetch.sh</string></array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>12</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardErrorPath</key><string>/Users/you/daymo-fetch.log</string>
</dict>
</plist>
```

If `~/Library/LaunchAgents` is missing, create it first with `mkdir -p`. After changing a loaded file, run `launchctl bootout gui/$(id -u)/local.daymo-fetch` before loading it again.

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.daymo-fetch.plist
launchctl kickstart gui/$(id -u)/local.daymo-fetch      # one run now
```

**Notice when it stops.** On a Mac, the script shows a notification. Test once that notifications appear, with `osascript -e 'display notification "test"'`; if nothing shows, allow notifications for Script Editor in the System Settings. On Linux, look now and then at `systemctl --failed` and `journalctl -u daymo-fetch`. Neither helps if the machine itself stays off, so look at the newest file in `~/daymo-backups` once a month.

## Restoring

**Restore only files that you trust**: a crafted file can run commands in the database container.

On the server, in `~/Daymo`:

```bash
scripts/restore.sh                                      # list the backups
scripts/restore.sh daymo-20270101T030000Z.dump          # restore one of them
```

It only takes files in the backup directory named `daymo-YYYYMMDDTHHMMSSZ.dump`, given without a path. It needs free disk space for a second copy of the database and one more backup. It checks the file, says what will happen and waits for `yes`; `--yes` skips the question. It restores into a new database while Daymo keeps running, then stops Daymo, saves the present state as a backup and puts the new database in its place. If a step before that fails, your data stays as it was. A backup of an older version is migrated. For one of a newer version, update Daymo first.

**Do not start Daymo by hand while a restore runs.** If a restore is cut off hard, by a restart of the server or `kill -9`, Daymo can stay stopped. Then run `docker compose up -d`, look at your data, and run the restore again if it was not done. Only if you were [going back](#going-back) to an older version, follow what it says there instead.

Afterwards:

- Everything is as it was at the time of the backup. A focus session that was running then is running again.
- All devices are signed out, and all tokens of agents are revoked, so that no access returns that you had taken away. Create new [tokens](mcp.md) for your agents.
- The password is the one of that time. If you changed it since because somebody knew it, change it again at once.
- The script names the backup of the state from before. Restoring that one takes you back.

If the present database is too broken to be saved, the script stops and names `--without-backup`. The old database is then kept as `daymo_replaced`, and the script tells you how to save and remove it. A later restore does not start while such a database may hold the only copy of its data.

### On a new server

1. If the new server is to have the old name, first remove the old machine under **Machines** in the Tailscale admin console.
2. Follow this guide up to `.env`, with a new `POSTGRES_PASSWORD` and no `DAYMO_INITIAL_PASSWORD`.
3. Run `mkdir -m 700 backups`. Copy the file from the machine with the copies; its backup key can only read, so add its own key to the new server first and remove it after the copy, as in [step 3 of Moving](#moving-from-another-machine). It also still knows the old server's host key: `ssh-keygen -R daymo.example.ts.net` forgets that.

   ```bash
   scp ~/daymo-backups/daymo-20270101T030000Z.dump you@daymo.example.ts.net:Daymo/backups/
   ```

4. Run `scripts/restore.sh` with that name. It builds or fetches the images and starts Daymo. Then set up [HTTPS](#5-https-and-the-first-login), new tokens and the fetching key again.

**Try it once** while nothing is wrong: restore your newest backup on the server (the state from before is saved), or better, on a spare machine from a fetched copy. A backup that was never restored is only a hope.

## Updating

### With published images

```bash
cd ~/Daymo
scripts/update.sh
```

Run it as `you`, or with `sudo`. On the branch `main` or `develop`, it gets the newest commit and the [published images](#published-images) of exactly that commit while Daymo keeps running, makes a backup, and starts the new version. It sets `DAYMO_VERSION` in `.env` to that commit, so that `docker compose up -d` by hand runs the same. Then it says from which to which commit it went and names the backup. It keeps the images of the version from before and removes older ones.

It changes nothing if there is nothing new, if the images are not there yet (they never appear for a commit whose checks failed), if the network or the backup fails, if files of the clone were changed by hand, if the Compose files of the new version do not work with your `.env`, or while a restore runs. It also refuses if the branch does not contain the version that runs, as an older version must not work on newer data: for example on `main` while a newer one of `develop` runs. To change branches, check out the other one and run the script: it goes ahead if that branch holds the version that runs, for `main` once a release holds it. It does not know the version of an app that was built on the server, or that has no container: then start Daymo first.

If the new version does not start, Daymo can stay down: the script then says how to look, and names the commit and the backup to [go back](#going-back) to. A run by hand tries again.

### Updating by itself

A systemd timer can run the script every 5 minutes. It is off until you turn it on.

**Know what you trust then**: whatever is merged into the branch runs on your server without another look, in effect as root. Protect the GitHub account that can merge there with two-factor authentication. Whoever can act as `you` on the server can also change the script that the timer runs as root.

Turn it on once, in the directory of Daymo, after `scripts/update.sh` has run through by hand:

```bash
cd ~/Daymo
for unit in daymo-update.service daymo-update.timer; do
  sed "s|@DAYMO_DIR@|$PWD|g" "docker/systemd/$unit" | sudo tee "/etc/systemd/system/$unit" >/dev/null
done
sudo systemctl daemon-reload
sudo systemctl enable --now daymo-update.timer
```

The two files are copies: repeat this if they change, or if you move the directory. To look:

```bash
systemctl list-timers daymo-update.timer        # the next run
systemctl status daymo-update.service           # the last run
journalctl -u daymo-update.service --since today
```

To turn it off, and to wait for a run that is going:

```bash
sudo systemctl disable --now daymo-update.timer
sudo systemctl stop daymo-update.service        # returns once no run is left
```

The service runs as root and runs `git` as the owner of the directory. Nobody needs to reach the server from outside for it.

After an update that failed, it does not try that commit again, as that would stop Daymo every time. The service stays failed (`systemctl --failed`) until a newer commit or a run of `scripts/update.sh` by hand works. **Nothing else tells you**, so Daymo may stay down until you look.

Turn the timer off before you want Daymo to stay stopped or on an older version: before [going back](#going-back), and before [moving](#moving-from-another-machine) away.

### Building on the server

First make a backup:

```bash
cd ~/Daymo
docker compose exec backup sh /scripts/backup.sh now
```

**Go on only if it printed a file name.** Note that name. Like every backup, the file is removed after 14 days once there are three newer ones, so copy it elsewhere if you may need it later. If the running version has no `backup` service yet, run this instead, which also creates the directory as yours, and go on only if it lists the new file, not empty:

```bash
mkdir -p -m 700 backups
(umask 077; docker compose exec -T db pg_dump -U daymo -Fc daymo > "backups/daymo-$(date -u +%Y%m%dT%H%M%SZ).dump") && ls -l backups
```

Then note the present version, get the new one and build it:

```bash
git rev-parse --short HEAD                               # note the version
git checkout main
git pull
docker compose pull db
docker compose build --pull
docker compose up -d
docker compose ps                                        # healthy again
```

The image tags only name the major versions of PostgreSQL and Node.js, so without `pull` and `--pull` Docker keeps its local copies, with old patches. Run the three `docker compose` commands from time to time, even if the code has not changed. PostgreSQL restarts when its image changed; its major version never changes this way.

Do not combine them into `up -d --build`: Compose 2.37.1 to 2.38.2 then keep the old version running without any message. The running app is removed before the migrations run, so if one fails, Daymo stays down, with its data unchanged, until you fix the cause or go back.

### Going back

**Turn the timer off first**, if it is on, else it updates again: `sudo systemctl disable --now daymo-update.timer`, then `sudo systemctl stop daymo-update.service`, which waits for a run that is going. With [published images](#published-images), `scripts/update.sh` names the version and the backup from before. Set `DAYMO_VERSION` in `.env` to that full SHA, and use `docker compose pull app migrate` wherever the steps below say `docker compose build`. Once a fixed version is there: `git checkout` of the branch that you use, `scripts/update.sh`, and turn the timer on again.

If the version from before was built on this server, as you have only just changed over: remove `COMPOSE_FILE` and `DAYMO_VERSION` from `.env` **before** the checkout, and build as below. To go forward again, repeat the [change by hand](#published-images).

If the migration failed, the data is unchanged:

```bash
git checkout <version-from-before>
docker compose build
docker compose up -d
```

Once the new version has run, its data may not fit the old one: migrations are not reversed, and an older version cannot read everything that a newer one has written, such as the history of focus sessions. So go back only together with the backup from before the update, and save the present state first: what you entered since the update is gone afterwards.

**The update that made events and time blocks into tasks** changes the data once, on the first start. A version from before it needs the backup made before this update: on the new data it would not show the converted entries as they were, and the database refuses what it would write to events and time blocks.

**If the version from before has `scripts/restore.sh`**, do not run `up -d` in between:

```bash
git checkout <version-from-before>
docker compose build
scripts/restore.sh <backup-from-before>
```

The script saves the present state, and all that [Restoring](#restoring) says applies.

**If it has not**, do it by hand. Have these lines open elsewhere, as the checkout removes this file too. Go on only after each command succeeded:

```bash
docker compose stop app
docker compose exec backup sh /scripts/backup.sh now --keep-all     # the present state; must print a file name
docker compose rm --stop --force backup                  # before the checkout; the backups stay
git checkout <version-from-before>
docker compose build
docker compose up -d --wait db
docker compose exec -T db pg_restore --file=/dev/null < backups/<backup-from-before>     # reads it all
docker compose exec -T db createdb -U daymo -T template0 daymo_old
docker compose exec -T db pg_restore -U daymo -d daymo_old --single-transaction --exit-on-error < backups/<backup-from-before>
docker compose exec -T db psql -U daymo -d postgres -1 -c 'alter database daymo rename to daymo_newer' -c 'alter database daymo_old rename to daymo'
docker compose up -d
```

Nothing is deleted: the newer data stays in the database `daymo_newer` until you remove it with `docker compose exec db dropdb -U daymo daymo_newer`. Logins and tokens are as at the time of the backup, so revoke in the settings what you had taken away since. The same goes for the password. Remove `daymo_newer` before you go back by hand another time, as its name must be free.

**If a step fails or you change your mind** before the databases are exchanged, in either way, your newer data is unchanged. Do not run `up -d` with the old version then: it would work on the newer data. Return to the new version instead (before another try by hand, remove a left-over `daymo_old` with `dropdb` as above):

```bash
git checkout main
docker compose build
docker compose up -d
```

With published images, set `DAYMO_VERSION` in `.env` back to the full SHA of the new version **before** any `up -d`, else the old one starts: after `git checkout` of your branch, `git rev-parse HEAD` prints it. Use `docker compose pull app migrate` instead of `build`.

### Freeing disk space

Once the new version works:

```bash
docker image prune --force --filter label=org.opencontainers.image.title=daymo
```

With published images, `scripts/update.sh` removes the old ones itself. This removes the untagged images of Daymo that no container uses, the previous version among them, so going back then needs a new build or fetch. Other projects are left alone. Replaced PostgreSQL and Node.js images stay, as do images built before Daymo labelled them; `docker image prune` without the filter removes these, together with the untagged images of all other projects. With BuildKit, the normal case here, the build stages are not images but build cache: `docker buildx du` shows it, and `docker builder prune` clears it, for every project on the machine. With the classic builder, used without the Buildx plugin, the first command also removes the build stages, so the next build starts from the base image again. With Docker in Colima on a Mac, `colima ssh -- sudo fstrim -v /var/lib/docker` gives freed space back to macOS.

## Connecting an agent

[mcp.md](mcp.md) explains the token and the settings of [Hermes Agent](https://github.com/NousResearch/hermes-agent). Which address to put there:

| Where Hermes runs | Address |
|---|---|
| Another machine in the tailnet | `https://daymo.example.ts.net/mcp` |
| The same server, without a container | the same, or `http://127.0.0.1:3000/mcp`, which stays on the server |
| The same server, in a container | `http://daymo-app-1:3000/mcp`, over a shared Docker network, see below |

**On the same server, give Hermes its own user, without `sudo` and outside the `docker` group**, or run it in a container. An agent that can run commands as `you` controls Daymo, including the database and the backups, whatever the rights of its token. The same goes for a container with the Docker socket, or one that mounts your home directory or that of Daymo.

### Hermes in a container

Inside a container, `127.0.0.1` is the container itself, and the address in the tailnet may not be reachable, as the server's firewall drops what comes from containers. So let Hermes join the network of Daymo's app. This assumes that Hermes runs with Compose, that its service is called `hermes`, and that its container is `hermes-hermes-1` (`docker ps` shows the name). Run all commands here in the directory of Hermes.

1. Create `compose.override.yaml`, which Compose reads in addition to `compose.yaml`. If the service already names networks there, add those to the list too. If it has `network_mode: host`, remove that line first, and publish ports that you need on `127.0.0.1` only.

   ```yaml
   services:
     hermes:
       networks: [default, daymo_frontend]
   networks:
     daymo_frontend:
       external: true
   ```

2. Start it and check the way to Daymo. Without a token, `401` is the right answer:

   ```bash
   docker compose up -d
   docker exec hermes-hermes-1 curl -sS -m 10 -o /dev/null -w '%{http_code}\n' http://daymo-app-1:3000/mcp
   ```

3. Follow [mcp.md](mcp.md) with the address `http://daymo-app-1:3000/mcp`. The files `.env` and `config.yaml` that it names are in the data directory that you mount into the container; this shows which one that is:

   ```bash
   docker inspect hermes-hermes-1 --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{println}}{{end}}'
   ```

   They usually belong to the user of the container, so edit them with `sudo nano <directory>/.env` and `sudo nano <directory>/config.yaml`, and use `sudo chmod 600 <directory>/.env`. That keeps the owner of an existing file. Do not create a missing one this way: it would belong to root, and Hermes might not be able to read it.

4. Restart Hermes and test. `hermes` commands run through `docker exec`:

   ```bash
   docker compose restart
   docker exec hermes-hermes-1 hermes mcp test daymo
   ```

Hermes then reaches the web app, including its login page, and at `/mcp` it has the rights of its token. It does not reach the database or the backups. The app also reaches Hermes, so let no other container join this network. The connection is not encrypted, but it does not leave the server. If Hermes publishes ports, repeat the [check](#6-check-that-nothing-is-open).

Updating Daymo needs no step here. After a `docker compose down` in the directory of Daymo, start Daymo first, then run `docker compose up -d --force-recreate` in that of Hermes.

## Problems

Run these in `~/Daymo`. `docker compose ps -a` shows all services.

| What you see | Cause and remedy |
|---|---|
| The app does not start | `docker compose logs migrate app db`. A missing `POSTGRES_PASSWORD` is named at once; a changed one gives `password authentication failed`, so put the first one back. |
| Daymo stays stopped after a restore was cut off | `docker compose up -d`, look at the data, and run the restore again if it was not done. While going back to an older version, see [there](#going-back) instead. |
| The build is killed (`Killed`, exit code 137) | Not enough memory: [add swap](#memory-and-disk), then repeat the command that failed. |
| New installation, the password does not work | Only while there is **no data to keep**: `docker compose down -v` **deletes all data of Daymo**; then set `DAYMO_INITIAL_PASSWORD` in `.env` and run `docker compose up -d`. |
| `migrate` exited with 1 | `docker compose logs migrate`. `DAYMO_INITIAL_PASSWORD is not set`: the first start needs it. After an update: [go back](#going-back). |
| Login seems to do nothing | Use the `https://` address, not `http://` or `127.0.0.1`. |
| Login refused after 5 failed attempts | Wait until the time shown. |
| `backup` is `unhealthy` | `docker compose logs backup`. For example a full disk, or the database is down. After the repair, `docker compose exec backup sh /scripts/backup.sh now`. |
| Disk full | `df -h` and `docker system df` show what takes the space. See [Freeing disk space](#freeing-disk-space). |
| Name not found, or a certificate warning | Is Tailscale connected on this device? Are MagicDNS and HTTPS enabled? Is the name the one in `tailscale serve status`? |
| `port is already allocated` or `address already in use` | `sudo ss -tlnp` shows who has it. Set `DAYMO_PORT` in `.env`, run `docker compose up -d`, then `sudo tailscale serve --bg <that port>`. |
