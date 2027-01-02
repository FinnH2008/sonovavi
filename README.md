<div align="center">

<img src="./packages/web/public/icon.svg" alt="Zeichen von Sonovavi" width="108" height="108" />

# Sonovavi

**Selbst gehosteter Server für Filme, Serien und Videos, mit eigener Web-App und Jellyfin-kompatibler Schnittstelle**

<p>
  <a href="https://github.com/FinnH2008/sonovavi/actions/workflows/ci.yml">
    <img src="https://github.com/FinnH2008/sonovavi/actions/workflows/ci.yml/badge.svg" alt="CI-Status" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/Lizenz-AGPL--3.0--only-555555?style=flat" alt="Lizenz AGPL-3.0-only" />
  </a>
  <img src="https://img.shields.io/badge/Node.js-22%2B-339933?style=flat&logo=node.js&logoColor=white" alt="Node.js ab Version 22" />
</p>

<p>
  <a href="#screenshots">Bildschirmfotos</a> ·
  <a href="#funktionen">Funktionen</a> ·
  <a href="#schnellstart">Schnellstart</a> ·
  <a href="#dateien">Deine Dateien</a> ·
  <a href="#apps">Apps</a> ·
  <a href="#metadaten">Metadaten</a> ·
  <a href="#konfiguration">Konfiguration</a> ·
  <a href="#sicherung">Sicherung</a> ·
  <a href="#entwicklung">Entwicklung</a>
</p>

<img src="./docs/screenshots/start.jpg" alt="Startseite von Sonovavi" width="100%" />

</div>

---

Sonovavi ist das Gegenstück zu [Sonora](https://github.com/FinnH2008/Sonora): Sonora spielt deine Musik, Sonovavi deine Filme, Serien und Videos. Die Dateien bleiben auf deinem Server. Im Browser nutzt du die eigene Web-App, auf Fernseher und Handy kannst du Apps für Jellyfin verwenden.

## Stand

Sonovavi ist in Version 0.20.0. Bevor du es einrichtest, solltest du wissen:

- **Es gibt noch kein fertiges Image.** `ghcr.io/finnh2008/sonovavi` entsteht erst durch die CI. Bis dahin baust du selbst, siehe [Schnellstart](#schnellstart).
- **Die Jellyfin-Schnittstelle** wurde mit der offiziellen Jellyfin-Weboberfläche 12.4 geprüft und gegen den Quelltext von Swiftfin abgeglichen. Auf einem echten Apple TV oder mit anderen Apps wurde sie nicht geprüft. Den Vorspann zeigt Swiftfin nicht, weil es nicht nach Vorfilmen fragt.
- **Metadatendienste und Untertitelsuche** konnten nicht gegen die echten Dienste geprüft werden.
- **Hardware-Encoder** (VAAPI, Quick Sync, NVENC) sind ungeprüft.

<a id="screenshots"></a>

## Bildschirmfotos

|                              Titel                               |                         Player                          |
| :--------------------------------------------------------------: | :-----------------------------------------------------: |
| ![Seite eines Films mit Lichtspur](./docs/screenshots/titel.jpg) | ![Player mit Zeitleiste](./docs/screenshots/player.jpg) |

|                                Archiv                                 |                                 Abend                                 |                        Vorspann                         |
| :-------------------------------------------------------------------: | :-------------------------------------------------------------------: | :-----------------------------------------------------: |
| ![Archiv: alle Filme nach ihrem Licht](./docs/screenshots/archiv.jpg) | ![Abendprogramm nach Zeit und Stimmung](./docs/screenshots/abend.jpg) | ![Animierter Vorspann](./docs/screenshots/vorspann.jpg) |

Die Filme der Demo sind erfunden und werden von `pnpm demo` erzeugt. Der Film im Player ist „Sintel“ (© Blender Foundation, CC BY 3.0).

<a id="funktionen"></a>

## Funktionen

### Die Web-App

- **Lichtspielhaus:** Die Oberfläche bekommt ihre Farbe nur aus dem Film, den du gerade ansiehst.
- **Lichtspur:** Sonovavi misst die Farbe eines Films über seine ganze Länge. Du siehst den Verlauf auf der Titelseite und an der Zeitleiste.
- **Archiv:** Alle Filme stehen nebeneinander und lassen sich nach Farbe, Helligkeit, Tempo, Jahr, Länge oder Titel ordnen.
- **Abendprogramm:** Du sagst, wann Schluss sein soll und ob es eher ruhig oder rasant, dunkel oder hell sein darf. Sonovavi schlägt etwas vor, das passt.
- **Gemeinsamer Saal:** Ein Raum mit einem Code aus vier Buchstaben. Der Film läuft bei allen zur selben Sekunde.
- **Vorspann:** Ein animierter Vorspann beim Öffnen der App und vor dem Film. Du kannst ihn abschalten und davor bis zu drei Trailer aus deiner eigenen Mediathek zeigen.
- **Suche:** Findet Titel, Menschen und Sätze aus den Untertiteln.
- **Verbindung:** Zeigt, über welche Mitwirkenden zwei Filme zusammenhängen.
- **Karten:** Jeder gesehene Film wird zur Kinokarte, mit deiner Wertung, einer Notiz und einer Jahresübersicht.
- **Sammlungen:** Filmreihen aus den Metadaten und eigene Sammlungen.

### Wiedergabe

- Direkt, wenn das Gerät die Datei abspielen kann. Sonst verpackt Sonovavi sie neu oder wandelt sie mit ffmpeg um (HLS) und nennt den Grund.
- Auswahl von Tonspur und Untertiteln, Kapitel, Vorschaubilder beim Spulen, Weiterschauen an der letzten Stelle.
- Mehrere Fassungen eines Films, zum Beispiel Director's Cut und 2160p.
- Serienvorspann und Abspann werden aus Kapiteln und aus dem Ton erkannt und lassen sich überspringen.

### Konten

- Profile mit eigener Farbe, Passwort oder PIN.
- Altersgrenze und Zugriff auf einzelne Bibliotheken je Konto.
- Geräte mit einem sechsstelligen Code anmelden (Quick Connect).
- Zwei-Faktor-Anmeldung mit Authenticator-App (TOTP) und Wiederherstellungscodes, je Konto freiwillig. Jellyfin-Apps melden solche Konten nur über Quick Connect an.
- Einladungen: ein Link, der einmal und befristet gilt, mit vorgegebenen Rechten.

<a id="schnellstart"></a>

## Schnellstart

### Mit Docker

Du brauchst Git und Docker mit Docker Compose.

```bash
git clone https://github.com/FinnH2008/sonovavi.git
cd sonovavi
cp .env.example .env
```

Trage in der `.env` die vollständigen Pfade zu deinen Ordnern ein:

```bash
FILME_HOST_PATH="/mnt/media/Filme"
SERIEN_HOST_PATH="/mnt/media/Serien"
VIDEOS_HOST_PATH="/mnt/media/Videos"
```

Dann baust und startest du:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

Öffne danach `http://localhost:8096` oder im Heimnetz `http://<IP-des-Servers>:8096`.

Die Ordner werden nur lesend eingehängt. Sonovavi ändert deine Dateien nicht.

Der Container nutzt das Netzwerk des Hosts, damit Apps den Server von selbst finden. Mit Docker Desktop unter Windows oder macOS kannst du `network_mode: host` in der [docker-compose.yml](./docker-compose.yml) auskommentieren und den Block `ports:` darunter aktivieren. Die Suche im Netz funktioniert dann nicht zuverlässig, du tippst die Adresse in der App selbst ein.

Aktualisieren:

```bash
git pull
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

### Ohne Docker

Du brauchst Node.js ab Version 22, pnpm und `ffmpeg` samt `ffprobe`. Für die Erkennung des Serienvorspanns muss ffmpeg mit Chromaprint gebaut sein.

```bash
git clone https://github.com/FinnH2008/sonovavi.git
cd sonovavi
corepack enable
pnpm install
pnpm build
cp .env.example .env
node --env-file=.env packages/server/dist/bin.js
```

Passe vor dem Start in der `.env` die Zeile `MEDIA_ROOTS` an, zum Beispiel `MEDIA_ROOTS="/mnt/media/Filme,/mnt/media/Serien"`. Ordner in deinem eigenen Benutzerverzeichnis darfst du auch so wählen. Die Daten liegen dann in `./data`. `pnpm start` startet den Server ebenfalls, liest die `.env` aber nicht.

### Erste Einrichtung

Beim ersten Öffnen führt dich die App in drei Schritten durch:

1. Ein Konto anlegen. Es verwaltet den Server.
2. Die Ordner für Filme, Serien und Videos wählen.
3. Auf Wunsch Schlüssel für [Metadatendienste](#metadaten) eintragen.

Danach liest Sonovavi die Ordner ein. Die Analyse für Lichtspur, Vorschaubilder und Serienvorspann läuft anschließend im Hintergrund.

<a id="dateien"></a>

## Deine Dateien

Sonovavi liest Titel, Jahr, Staffel und Folge aus Datei- und Ordnernamen. Die üblichen Schreibweisen von Plex, Jellyfin und Kodi funktionieren.

```text
Filme/
  Titel (2021)/
    Titel (2021) - 1080p.mkv
    Titel (2021) - 2160p.mkv
    Titel (2021).de.srt
    Titel (2021).de.forced.srt
    trailers/
      Trailer.mp4
  Anderer Titel (1999) {tmdb-603}.mkv

Serien/
  Name der Serie (2018)/
    Staffel 01/
      Name der Serie S01E01 Titel der Folge.mkv
      Name der Serie S01E02-E03.mkv
    Specials/
      Name der Serie S00E01.mkv
```

- **Filme:** am besten ein Ordner `Titel (Jahr)` je Film. Fassungen wie `Director's Cut`, `Extended` oder `{edition-Name}` werden erkannt.
- **Serien:** ein Ordner je Serie, darin `Staffel 01` oder `Season 01`. `1x02` und Daten wie `2024-03-01` funktionieren auch.
- **Kennungen:** `{tmdb-603}` oder `[imdbid=tt0133093]` im Namen ordnen den Titel eindeutig zu.
- **Extras:** Unterordner wie `trailers`, `extras`, `behind the scenes`, `deleted scenes`, `interviews` oder `featurettes`, oder die Endung `-trailer` am Dateinamen.
- **Untertitel:** `.srt`, `.vtt`, `.ass` und `.ssa` neben dem Video, mit Sprache im Namen.
- **Lokale Angaben:** NFO-Dateien und Bilder wie `poster.jpg`, `folder.jpg` oder `fanart.jpg` werden gelesen.

Ist ein Ordner gerade nicht erreichbar, etwa weil ein NAS aus ist, behält Sonovavi die Einträge.

<a id="apps"></a>

## Apps verbinden

Sonovavi meldet sich gegenüber Apps wie ein Jellyfin-Server. In der App gibst du `http://<IP-des-Servers>:8096` ein und meldest dich mit Name und Passwort oder per Quick Connect an. Die Schritte mit Swiftfin auf dem Apple TV und die Grenzen stehen in [docs/apps.md](./docs/apps.md).

Sonovavi ist ein eigenes Projekt und steht in keiner Verbindung zu Jellyfin.

<a id="metadaten"></a>

## Metadaten und Schlüssel

Sonovavi führt Angaben aus mehreren Quellen zusammen. Auf der Titelseite zeigt der Abschnitt „Woher?“, welcher Dienst welche Angabe geliefert hat. In der Verwaltung kannst du Titel neu zuordnen und bearbeiten.

| Quelle                 | Wofür                                                                                         | Schlüssel                                                    |
| :--------------------- | :-------------------------------------------------------------------------------------------- | :----------------------------------------------------------- |
| Lokale Dateien         | NFO-Dateien und Bilder neben den Videos                                                       | keiner                                                       |
| TMDB                   | Deutsche Texte, Besetzung, Bilder, Trailer, Filmreihen                                        | [themoviedb.org](https://www.themoviedb.org/settings/api)    |
| OMDb                   | Wertungen von IMDb und anderen, Auszeichnungen                                                | [omdbapi.com](https://www.omdbapi.com/apikey.aspx)           |
| fanart.tv              | Logos, Hintergründe, Plakate, Banner                                                          | [fanart.tv](https://fanart.tv/get-an-api-key/)               |
| MDBList                | Rotten Tomatoes (Kritik und Publikum), Metacritic, Letterboxd, Trakt, RogerEbert, MyAnimeList | [mdblist.com](https://mdblist.com/preferences/)              |
| IMDb-Datensatz         | IMDb-Wertungen und Stimmenzahl                                                                | keiner                                                       |
| TVmaze                 | Serien und Folgen, Texte auf Englisch                                                         | keiner                                                       |
| AniList                | Anime                                                                                         | keiner                                                       |
| Wikidata und Wikipedia | Stab, Besetzung, Handlung, Auszeichnungen, Drehorte, Vorlage, Budget, Einspielergebnis        | keiner                                                       |
| OpenSubtitles          | Untertitel suchen und laden                                                                   | [opensubtitles.com](https://www.opensubtitles.com/consumers) |

Schlüssel trägst du bei der Einrichtung, unter „Verwaltung“ → „Dienste“ oder in der `.env` ein. Ein Schlüssel aus der `.env` lässt sich in der App nicht ändern. Zugangsdaten für dein OpenSubtitles-Konto stehen in `OPENSUBTITLES_USERNAME` und `OPENSUBTITLES_PASSWORD`. Mit `METADATA_ONLINE="false"` fragt Sonovavi keine Dienste ab.

**IMDb-Datensatz:** Sonovavi lädt `title.ratings.tsv.gz` von [datasets.imdbws.com](https://datasets.imdbws.com/) höchstens einmal am Tag nach `DATA_DIR/imdb`, sobald ein Titel mit IMDb-Kennung abgefragt wird. IMDb erlaubt die Nutzung nur privat und nicht kommerziell. Abschalten lässt er sich unter „Verwaltung“ → „Dienste“ oder mit `IMDB_DATASET_ENABLED="false"`. Information courtesy of IMDb (https://www.imdb.com). Used with permission.

**Neue Angaben in einer bestehenden Installation:** Ein Einlesen holt nur Neues und zuvor Gescheitertes. Nach einem Update holst du alles mit „Verwaltung“ → „Bibliotheken“ → „Alle Angaben neu holen“ nach, oder je Titel mit „Angaben neu holen“. Gesperrte Felder und von Hand getroffene Zuordnungen bleiben. MDBList erlaubt kostenlos 1000 Abfragen am Tag.

This product uses the TMDB API but is not endorsed or certified by TMDB. Die Quellenangaben aller Dienste stehen in [THIRD-PARTY.md](./THIRD-PARTY.md).

<a id="konfiguration"></a>

## Konfiguration

Alle Einstellungen sind Umgebungsvariablen. Die Vorlage mit Erklärungen ist [.env.example](./.env.example).

| Variable                                            | Standard                             | Bedeutung                                                        |
| :-------------------------------------------------- | :----------------------------------- | :--------------------------------------------------------------- |
| `APP_NAME`                                          | `Sonovavi`                           | Name in Web-App und Jellyfin-Apps                                |
| `HOST`                                              | `0.0.0.0`                            | Adresse, auf der der Server lauscht                              |
| `PORT`                                              | `8096`                               | Port. Läuft Jellyfin schon auf dem Rechner, wähle einen anderen. |
| `DATA_DIR`                                          | `./data` (Docker: `/data`)           | Datenbank, Bilder, Zwischenspeicher                              |
| `MEDIA_ROOTS`                                       | `/filme,/serien,/videos,/media,/mnt` | Ordner, die die App zur Auswahl anbietet                         |
| `LOG_LEVEL`                                         | `info`                               | Ausführlichkeit des Protokolls                                   |
| `TRUST_PROXY`                                       | `false`                              | Auf `true` setzen hinter einem Reverse Proxy                     |
| `SESSION_TTL_DAYS`                                  | `180`                                | Wie lange eine ungenutzte Anmeldung gültig bleibt                |
| `FFMPEG_PATH`, `FFPROBE_PATH`                       | `ffmpeg`, `ffprobe`                  | Pfade zu den Programmen                                          |
| `HWACCEL`                                           | `auto`                               | `auto`, `off`, `vaapi`, `qsv` oder `nvenc`                       |
| `VAAPI_DEVICE`                                      | `/dev/dri/renderD128`                | Render-Gerät für VAAPI                                           |
| `MAX_TRANSCODES`                                    | `3`                                  | Gleichzeitige Umwandlungen                                       |
| `TRANSCODE_HEVC`                                    | `false`                              | HEVC ausgeben, wenn Client und Encoder es können                 |
| `ANALYSIS_ENABLED`                                  | `true`                               | Analyse für Lichtspur, Vorschaubilder und Serienvorspann         |
| `SCAN_INTERVAL_MINUTES`                             | `60`                                 | Vorgabe für den Abstand beim Einlesen, `0` heißt nur von Hand    |
| `DISCOVERY_ENABLED`                                 | `true`                               | Suche im Heimnetz über UDP 7359                                  |
| `METADATA_LANGUAGE`, `METADATA_COUNTRY`             | `de`, `DE`                           | Sprache und Land der Angaben                                     |
| `METADATA_ONLINE`                                   | `true`                               | Angaben aus dem Internet abrufen                                 |
| `IMDB_DATASET_ENABLED`                              | `true`                               | IMDb-Wertungen aus dem offiziellen Datensatz laden               |
| `MDBLIST_API_KEY`                                   | leer                                 | Schlüssel für MDBList                                            |
| `TMDB_API_KEY`, `OMDB_API_KEY`, `FANART_API_KEY`    | leer                                 | Schlüssel der Dienste                                            |
| `OPENSUBTITLES_API_KEY`, `…_USERNAME`, `…_PASSWORD` | leer                                 | Schlüssel und Konto für Untertitel                               |

Nur für Docker Compose: `FILME_HOST_PATH`, `SERIEN_HOST_PATH`, `VIDEOS_HOST_PATH`, `SONOVAVI_VERSION`, `COMPOSE_PROFILES` und `SONOVAVI_DOMAIN`.

**Hardware-Umwandlung in Docker:** In der `docker-compose.yml` die Zeilen `devices` und `group_add` aktivieren. Diese Wege sind noch ungeprüft.

**Zugriff von außen:** Sonovavi selbst spricht HTTP. Außerhalb des Heimnetzes gehört ein VPN oder ein Reverse Proxy mit HTTPS davor. Der Proxy muss WebSocket durchlassen, und du setzt `TRUST_PROXY="true"`. Wie das mit Caddy oder Tailscale geht, steht in [docs/zugriff-von-aussen.md](./docs/zugriff-von-aussen.md).

### Chromecast

Aus dem Player der Web-App lässt sich auf einen Chromecast übertragen (Standard-Empfänger von Google). Dafür gilt:

- **HTTPS ist Pflicht.** Chrome gibt das Übertragen nur auf sicheren Seiten frei. Über `http://server:8096` erscheint kein Cast-Zeichen; die Einstellungen unter „Wiedergabe“ weisen darauf hin.
- Der Chromecast holt die Videos selbst. Er braucht ein Zertifikat, dem er vertraut (selbst signierte lehnt er ab), und muss den Namen in der Adresse auflösen und erreichen können.
- Der Reverse Proxy darf `/api/cast/` nicht zusätzlich mit einer Anmeldung schützen. Die Adressen darunter sind signiert, gelten nur für eine Vorstellung und enden mit ihr.
- Der Player lädt Googles Baustein von `www.gstatic.com`, nur über HTTPS und in Chrome oder Edge.
- Wer den Player verlässt, beendet die Wiedergabe auf dem Fernseher.

<a id="sicherung"></a>

## Datensicherung

Sonovavi sichert seine Datenbank `sonovavi.db` (Konten, Sehstände, Einstellungen, in der App eingetragene Schlüssel) jede Nacht um 3 Uhr selbst nach `DATA_DIR/backups` und behält die letzten 7. Uhrzeit, Abstand und Anzahl stehen unter „Verwaltung“ → „Aufgaben“, dort auch die übrigen wiederkehrenden Aufgaben. Die Uhrzeiten gelten in der Zeitzone des Servers; im Container ist das UTC, solange die Variable `TZ` (etwa `Europe/Berlin`) nicht gesetzt ist.

Unter „Verwaltung“ → „Sicherung“ lassen sich Sicherungen von Hand anlegen, herunterladen, hochladen (bis 2 GB) und zurückspielen.

**Zurückspielen:** Die Datei wird geprüft und nur vorgemerkt. Erst beim nächsten Start ersetzt sie die Datenbank, also danach den Server neu starten (`docker compose restart`). Den Stand davor legt der Server als `sonovavi-vor-restore-….db` in denselben Ordner. Bis zum Neustart lässt sich die Vormerkung zurücknehmen. Lässt sich die Datei beim Start nicht einspielen, bleibt der bisherige Stand und das Protokoll nennt den Grund.

Nicht in diesen Sicherungen: Bilder und Vorschaubilder in `DATA_DIR` und deine Videodateien. `cache`, `transcodes` und `imdb` sind Zwischenspeicher und müssen nie mit. Für eine Kopie des ganzen Datenordners:

Ohne Docker: Server beenden und den Ordner `data` kopieren.

Mit Docker (Befehle für bash, im Ordner des Repositorys):

```bash
# Sichern
docker compose stop
docker compose -f docker-compose.yml -f docker-compose.build.yml run --rm --no-deps -T sonovavi \
  tar -C /data --exclude=./cache --exclude=./transcodes -czf - . > sonovavi-sicherung.tar.gz
docker compose start

# Zurückspielen: ersetzt den aktuellen Stand.
# Die erste Zeile bricht ab, falls die Sicherung beschädigt ist.
tar -tzf sonovavi-sicherung.tar.gz > /dev/null &&
docker compose stop &&
docker compose -f docker-compose.yml -f docker-compose.build.yml run --rm --no-deps -T sonovavi \
  sh -c 'rm -rf /data/* && tar -C /data -xzf -' < sonovavi-sicherung.tar.gz
docker compose start
```

Die Sicherung enthält Passwort-Hashes und deine Schlüssel. Bewahre sie entsprechend auf.

<a id="entwicklung"></a>

## Entwicklung

```bash
pnpm dev           # Web-App bauen und Server aus dem Quelltext starten
pnpm dev:web       # Vite-Entwicklungsserver auf Port 5173, braucht einen laufenden Server
pnpm build         # Alles bauen
pnpm start         # Gebauten Server starten
pnpm test          # Tests (Vitest, braucht ffmpeg)
pnpm typecheck     # Typen prüfen
pnpm lint          # ESLint
pnpm format:check  # Formatierung prüfen
pnpm demo          # Demo-Mediathek mit erfundenen Filmen und Serien in ./demo erzeugen
```

Sonovavi ist ein pnpm-Workspace in TypeScript mit Fastify, SQLite und React:

| Paket                | Aufgabe                                                    |
| :------------------- | :--------------------------------------------------------- |
| `@sonovavi/core`     | Konstanten, Konfiguration, Namens-Parser, API-Typen        |
| `@sonovavi/db`       | SQLite, Migrationen, Repositories                          |
| `@sonovavi/media`    | ffprobe, ffmpeg, Analyse, Untertitel                       |
| `@sonovavi/metadata` | Metadatendienste und das Zusammenführen ihrer Antworten    |
| `@sonovavi/jellyfin` | Übersetzung zwischen eigenen Daten und Jellyfin-Datentypen |
| `@sonovavi/server`   | HTTP, Anmeldung, Einlesen, Wiedergabe, Hintergrundarbeit   |
| `@sonovavi/web`      | Web-App                                                    |

Mehr dazu in [docs/architektur.md](./docs/architektur.md).

## Lizenz

Sonovavi steht unter der [GNU Affero General Public License v3.0 (`AGPL-3.0-only`)](./LICENSE). Abhängigkeiten, Schriften und Dienste nennt [THIRD-PARTY.md](./THIRD-PARTY.md), Änderungen stehen im [CHANGELOG.md](./CHANGELOG.md).
