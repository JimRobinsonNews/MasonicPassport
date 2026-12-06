# Deploy checklist (Linux server with Node 20+)

1. Build the package on your Mac: `./package.sh` -> `dist/masonic-passport-YYYYMMDD.tar.gz`
2. Copy it up and unpack:
   ```
   scp dist/masonic-passport-*.tar.gz you@server:/tmp/
   sudo useradd --system --home /var/lib/masonic-passport --shell /usr/sbin/nologin passport
   sudo mkdir -p /opt/masonic-passport /var/lib/masonic-passport
   sudo tar -xzf /tmp/masonic-passport-*.tar.gz -C /opt/masonic-passport
   sudo chown -R passport:passport /var/lib/masonic-passport
   ```
3. Config: `sudo install -m 600 deploy/passport.env.example /etc/masonic-passport.env`, then edit it and set a long random `ADMIN_PIN` (`openssl rand -base64 24`).
4. Service: `sudo cp deploy/masonic-passport.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now masonic-passport`
5. Proxy `/passport` to 127.0.0.1:8787 (see `proxy-snippets.md`), HTTPS only.
6. Verify: `python3 tools/smoke_test.py https://gascottishrite.org/passport "$ADMIN_PIN"`. It creates and deletes one throwaway member.
7. Backups: nightly copy of `/var/lib/masonic-passport` (includes `.secret`, `users.json`, every member's data and photos).
8. Updating later: repeat steps 1-2 (unpack over `/opt`, never touch `/var/lib`), then `sudo systemctl restart masonic-passport`.

Before telling members about it: add a short privacy note for them (what you can and cannot see) and decide who else has server access.
