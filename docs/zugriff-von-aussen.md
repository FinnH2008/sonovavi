# Zugriff von außen

Sonovavi selbst spricht HTTP. Für unterwegs gehört HTTPS davor, sonst gehen Passwörter im Klartext durchs Netz. Zwei Wege:

| Weg                     | Du brauchst                           | Von wo erreichbar            |
| :---------------------- | :------------------------------------ | :--------------------------- |
| Tailscale               | ein Tailscale-Konto, keine offene Tür | nur deine Geräte im Tailnet  |
| Eigene Domain mit Caddy | Domain, Ports 80 und 443 am Router    | jeder, der die Adresse kennt |

Vorher: Vergib jedem Konto ein Passwort.

## Tailscale

Keine Portfreigabe, keine Domain, ein vertrauenswürdiges Zertifikat.

1. Tailscale auf dem Server und auf deinen Geräten installieren und anmelden.
2. In der Tailscale-Verwaltung unter „DNS“ MagicDNS und „HTTPS Certificates“ einschalten.
3. In der `.env` (oder den Variablen deines Stacks) `TRUST_PROXY="true"` setzen und Sonovavi neu starten.
4. Auf dem Server ausführen (bei abweichendem `PORT` den anderen Port nehmen):

   ```bash
   sudo tailscale serve --bg 8096
   ```

Der Befehl nennt die Adresse, etwa `https://server.dein-tailnet.ts.net`. Beenden: `sudo tailscale serve reset`.

Geräte im Tailnet haben Adressen aus `100.64.0.0/10` und gelten für Sonovavi als **Heimnetz**.

## Eigene Domain mit Caddy

Caddy holt und erneuert das Zertifikat selbst.

1. Die Domain (oder eine Subdomain, etwa `filme.beispiel.de`) auf die öffentliche IP deines Anschlusses zeigen lassen. Ändert sich die IP, brauchst du DynDNS.
2. Im Router die Ports **80** und **443** auf den Server weiterleiten. Port 8096 **nicht** freigeben.
3. In der `.env` oder den Variablen deines Stacks:

   ```bash
   COMPOSE_PROFILES="https"
   SONOVAVI_DOMAIN="filme.beispiel.de"
   TRUST_PROXY="true"
   ```

4. `docker compose up -d`

Danach ist Sonovavi unter `https://filme.beispiel.de` erreichbar, im Heimnetz weiterhin unter `http://<IP-des-Servers>:8096`. Fehler beim Zertifikat stehen in `docker compose logs caddy`.

**Stack-Oberflächen (Portainer, Dockge und andere):** Alles steckt in der einen `docker-compose.yml`. Setze die drei Variablen beim Stack. Beachtet deine Oberfläche `COMPOSE_PROFILES` nicht, lösche in der eingefügten Datei die Zeile `profiles: [https]` beim Dienst `caddy`.

**Grenzen:**

- Die Ports 80 und 443 müssen auf dem Server frei sein. Auf manchen NAS belegt sie die eigene Oberfläche; dann nutze den Reverse Proxy des NAS und setze `TRUST_PROXY="true"`.
- Der Dienst nutzt das Host-Netz. Unter Docker Desktop (Windows, macOS) ist dieser Weg nicht vorgesehen. Wer dort Sonovavi über `ports:` betreibt, sieht außerdem womöglich alle Geräte mit einer Adresse des Docker-Netzes, also als Heimnetz.
- Ohne `SONOVAVI_DOMAIN` bedient Caddy nur `localhost`.
- Hinter einem Anschluss ohne eigene öffentliche IPv4 (DS-Lite, CGNAT) klappt die Portfreigabe nicht; nimm Tailscale.

## Heimnetz oder unterwegs

Als Heimnetz gelten private Adressen (`10.x`, `172.16–31.x`, `192.168.x`, `fc00::/7`), der Rechner selbst, Link-local und `100.64.0.0/10` (CGNAT, Tailscale). Alles andere ist unterwegs. Auch Geräte zu Hause mit öffentlicher IPv6-Adresse zählen dazu, ebenso Aufrufe über die eigene Domain, wenn der Router dabei die öffentliche Adresse durchreicht.

Je Konto lässt sich unter „Verwaltung“ → „Konten“ der Zugriff von unterwegs abschalten oder eine eigene Übertragungsrate dafür setzen. Das gilt für die Web-App und die Jellyfin-Apps. Verwalterkonten sind ausgenommen, damit du dich nicht aussperrst. Herunterladen fällt, wie bisher, nicht unter die Übertragungsrate.

Unter „Verwaltung“ → „Zugriff“ siehst du, wie der Server deine Anfrage einordnet.

## `TRUST_PROXY`

Mit `TRUST_PROXY="true"` glaubt Sonovavi den `X-Forwarded-*`-Angaben eines Proxys, der selbst aus dem Heimnetz verbindet, und nimmt daraus nur den letzten Eintrag. Daran hängen die Sperre nach falschen Passwörtern und die Einordnung.

- Nur **ein** Proxy davor: Bei mehreren hintereinander erscheint als Adresse die des vorletzten.
- Der Proxy muss `X-Forwarded-For` setzen (Caddy und Tailscale tun das) und WebSocket durchlassen.
- Solange Port 8096 im Heimnetz offen ist, kann ein Gerät dort eine beliebige Adresse angeben und so die Sperre umgehen.

## Was ohne Anmeldung erreichbar bleibt

Damit Jellyfin-Apps funktionieren, gilt auch unterwegs:

- **Bilder** (Plakate, Hintergründe, Gesichter) lädt jeder, der die Kennung des Titels kennt.
- **Videodateien** über `/Videos/…/stream` bekommt ohne Anmeldung nur, wer von derselben Adresse aus diesen Titel in den letzten 12 Stunden angemeldet angefragt hat. Manche Player brauchen das. Teilen sich mehrere eine öffentliche Adresse (Mobilfunk, öffentliches WLAN), gilt das für alle dort, die die Kennung kennen.

## Nicht geprüft

Die Anleitung ist nicht an einer echten Domain oder in einem Tailnet ausprobiert. Die Befehle `caddy reverse-proxy` und `tailscale serve --bg` und ihre Proxy-Angaben sind mit dem Quelltext von Caddy 2.11 und Tailscale 1.106 abgeglichen. Die Schritte in der Tailscale-Verwaltung, `tailscale serve reset` und der Umgang der Stack-Oberflächen mit `COMPOSE_PROFILES` sind ungeprüft.
