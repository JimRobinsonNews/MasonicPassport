# Putting it under /passport on an existing site

The app listens on 127.0.0.1:8787 and already understands the `/passport` prefix
(`BASE_PATH=/passport`), so the proxy should pass the path through UNCHANGED.

## Caddy
```
gascottishrite.org {
    # ...existing site config...
    handle /passport* {
        reverse_proxy 127.0.0.1:8787
    }
}
```

## nginx (inside the existing `server { listen 443 ssl; ... }` block)
```
location /passport {
    proxy_pass http://127.0.0.1:8787;      # no trailing slash: path is passed through
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;   # per-client login throttling (replaces, not appends, so it can't be spoofed)
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 15m;               # photo uploads
}
```

## Apache
```
ProxyPreserveHost On
RequestHeader set X-Forwarded-Proto "https"
ProxyPass        /passport http://127.0.0.1:8787/passport
ProxyPassReverse /passport http://127.0.0.1:8787/passport
LimitRequestBody 15728640
```

## WordPress / shared hosting
A proxy to a local Node process is not possible on most shared hosting. You need a small VPS
or a machine you control (Raspberry Pi behind Tailscale/Cloudflare Tunnel also works), with the
site's DNS or web server forwarding `/passport` to it. If gascottishrite.org is on shared
hosting, run this on a separate host and point a subdomain (passport.gascottishrite.org) at it
instead; then leave BASE_PATH empty.
