# Drittanbieter, Abhängigkeiten und Lizenzen

Sonovavi steht unter der **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)**, siehe [`LICENSE`](./LICENSE). Diese Datei listet die direkten Abhängigkeiten, die Schriften, das Programm ffmpeg und die Metadatendienste mit ihren Quellenangaben. Die Lizenzen stammen aus den `package.json`-Dateien der installierten Pakete.

Sonovavi ist nicht mit Jellyfin verbunden. Die Anwendung bildet nur deren Schnittstelle nach, damit Jellyfin-Apps Sonovavi nutzen können. Jellyfin ist ein eigenes Projekt und wird hier weder mitgeliefert noch verwendet.

---

## 1. Laufzeit-Abhängigkeiten

Diese Pakete gehören zum Programm und werden im Docker-Image mitgeliefert.

| Paket                          | Version     | Lizenz       | Zweck in Sonovavi                                         |
| :----------------------------- | :---------- | :----------- | :-------------------------------------------------------- |
| `fastify`                      | `^5.12.7`   | `MIT`        | HTTP-Server                                               |
| `@fastify/cookie`              | `^11.1.5`   | `MIT`        | Sitzungs-Cookies                                          |
| `@fastify/static`              | `^11.0.0`   | `MIT`        | Auslieferung der Web-Oberfläche                           |
| `ws`                           | `^8.18.0`   | `MIT`        | WebSocket für Live-Aktualisierung und Gemeinsam schauen   |
| `better-sqlite3`               | `^13.0.3`   | `MIT`        | SQLite-Datenbank                                          |
| `sharp`                        | `^0.35.0`   | `Apache-2.0` | Bilder für Plakate, Szenenbilder und Vorschauen           |
| `blurhash`                     | `^2.0.5`    | `MIT`        | Platzhalter für Bilder, während sie laden                 |
| `fast-xml-parser`              | `^5.0.0`    | `MIT`        | Auswertung von XML-Antworten der Metadatendienste         |
| `zod`                          | `^4.6.7`    | `MIT`        | Prüfung von Eingaben und Verträgen                        |
| `react`                        | `^19.0.1`   | `MIT`        | Oberfläche                                                |
| `react-dom`                    | `^19.0.1`   | `MIT`        | Darstellung der Oberfläche im Browser                     |
| `@tanstack/react-query`        | `^5.105.0`  | `MIT`        | Zwischenspeicher und Abgleich der Daten in der Oberfläche |
| `motion`                       | `^12.23.24` | `MIT`        | Bewegungen in der Oberfläche                              |
| `hls.js`                       | `^1.6.0`    | `Apache-2.0` | Wiedergabe von HLS-Streams im Browser                     |
| `@fontsource-variable/archivo` | `^5.2.0`    | `OFL-1.1`    | Schrift der Oberfläche, siehe Abschnitt 3                 |

---

## 2. Entwicklungs- und Build-Abhängigkeiten

Diese Pakete werden nur zum Bauen, Prüfen und Testen gebraucht. Sie gehören nicht zum ausgelieferten Programm.

| Paket                          | Version    | Lizenz        | Zweck in Sonovavi                                                          |
| :----------------------------- | :--------- | :------------ | :------------------------------------------------------------------------- |
| `typescript`                   | `^5.9.3`   | `Apache-2.0`  | Übersetzung von TypeScript                                                 |
| `tsx`                          | `^4.23.16` | `MIT`         | Start von TypeScript-Programmen während der Entwicklung                    |
| `vite`                         | `^8.4.6`   | `MIT`         | Bauen der Web-Oberfläche                                                   |
| `@vitejs/plugin-react`         | `^6.4.0`   | `MIT`         | React-Unterstützung für Vite                                               |
| `vitest`                       | `^5.1.2`   | `MIT`         | Testprogramm                                                               |
| `eslint`                       | `^10.17.0` | `MIT`         | Prüfung des Quelltexts                                                     |
| `@eslint/js`                   | `^10.0.1`  | `MIT`         | Grundregeln für ESLint                                                     |
| `typescript-eslint`            | `^8.79.0`  | `MIT`         | TypeScript-Regeln für ESLint                                               |
| `prettier`                     | `^3.10.3`  | `MIT`         | Einheitliche Formatierung                                                  |
| `sharp`                        | `^0.35.6`  | `Apache-2.0`  | Bilder im Werkzeug-Teil (auch Laufzeit, siehe Abschnitt 1)                 |
| `@jellyfin/sdk`                | `^1.0.2`   | `MPL-2.0`     | Nur Typdefinitionen für die Jellyfin-Schnittstelle, wird nicht eingebunden |
| `@types/node`                  | `^22.20.8` | `MIT`         | Typdefinitionen für Node.js                                                |
| `@types/react`                 | `^19.3.4`  | `MIT`         | Typdefinitionen für React                                                  |
| `@types/react-dom`             | `^19.3.0`  | `MIT`         | Typdefinitionen für React DOM                                              |
| `@types/better-sqlite3`        | `^9.6.0`   | `MIT`         | Typdefinitionen für better-sqlite3                                         |
| `@types/ws`                    | `^8.18.2`  | `MIT`         | Typdefinitionen für ws                                                     |
| `@fontsource/bebas-neue`       | `^4.5.9`   | `MIT` (Paket) | Schrift für das Demo-Werkzeug, siehe Abschnitt 3                           |
| `@fontsource/caveat-brush`     | `^4.5.9`   | `MIT` (Paket) | Schrift für das Demo-Werkzeug, siehe Abschnitt 3                           |
| `@fontsource/limelight`        | `^4.5.11`  | `MIT` (Paket) | Schrift für das Demo-Werkzeug, siehe Abschnitt 3                           |
| `@fontsource/playfair-display` | `^4.5.13`  | `MIT` (Paket) | Schrift für das Demo-Werkzeug, siehe Abschnitt 3                           |

Die `@fontsource/*`-Pakete stehen in `package.json` nur für das Demo-Werkzeug (`tools/demo/fonts.ts`). Sie werden nicht ausgeliefert.

---

## 3. Schriften

| Schrift                                               | Version            | Lizenz                      | Verwendung                                                                                                      |
| :---------------------------------------------------- | :----------------- | :-------------------------- | :-------------------------------------------------------------------------------------------------------------- |
| Archivo (`@fontsource-variable/archivo`)              | `5.2.x` (variabel) | `OFL-1.1`                   | Schrift der Oberfläche. Die Lizenzdatei `LICENSE` liegt im Paket. Sie wird mit der Web-Oberfläche ausgeliefert. |
| Bebas Neue, Caveat Brush, Limelight, Playfair Display | Fontsource 4.5.x   | `OFL-1.1` laut Google Fonts | Nur im Demo-Werkzeug. Die Pakete führen keine Lizenzdatei mit; die Angabe stammt aus der README des Pakets.     |

---

## 4. Externe Programme

| Programm             | Aufruf                                                              | Lizenz                                                     | Hinweis                                                                                                                                                 |
| :------------------- | :------------------------------------------------------------------ | :--------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ffmpeg` / `ffprobe` | Eigener Prozess, gestartet ohne Shell (`run` aus `@sonovavi/media`) | `LGPL-2.1-or-later` bzw. `GPL-2.0-or-later`, je nach Build | Im Docker-Image aus dem Debian-Paket `ffmpeg` installiert (siehe `Dockerfile`). Sonovavi liefert ffmpeg nicht im Quelltext mit und bindet es nicht ein. |

---

## 5. Metadatendienste

Sonovavi fragt diese Dienste ab, um Titel, Beschreibungen, Bilder und Bewertungen zu ergänzen. Die Quellenangaben stehen in den Anbietern unter `packages/metadata/src/providers` und werden mit den Ergebnissen mitgegeben.

| Dienst                 | Quellenangabe im Code            | Lizenz der Daten                                                |
| :--------------------- | :------------------------------- | :-------------------------------------------------------------- |
| TMDB                   | Siehe Absatz unter der Tabelle   | Nutzung nach den Bedingungen von TMDB                           |
| OMDb                   | Daten von OMDb (CC BY-NC)        | CC BY-NC                                                        |
| MDBList                | Wertungen über MDBList           | Nutzung nach den Bedingungen von MDBList und der Wertungsseiten |
| IMDb-Datensatz         | Siehe Absatz unter der Tabelle   | Nur private, nicht kommerzielle Nutzung                         |
| TVmaze                 | Daten von TVmaze (CC BY-SA)      | CC BY-SA                                                        |
| AniList                | Daten von AniList                | Nutzung nach den Bedingungen von AniList                        |
| fanart.tv              | Bilder von fanart.tv             | Nutzung nach den Bedingungen von fanart.tv                      |
| Wikidata und Wikipedia | Wikipedia (CC BY-SA)             | CC BY-SA                                                        |
| OpenSubtitles          | Untertitel von OpenSubtitles.com | Nutzung nach den Bedingungen von OpenSubtitles                  |

Die Pflichtangabe für TMDB lautet:

> This product uses the TMDB API but is not endorsed or certified by TMDB.

Diese Fassung zeigt Sonovavi in der Verwaltung und unter den Angaben zur App.

Die Pflichtangabe für den [IMDb-Datensatz](https://developer.imdb.com/non-commercial-datasets/) lautet:

> Information courtesy of IMDb (https://www.imdb.com). Used with permission.

Sie erscheint auf der Titelseite bei Wertungen aus dem Datensatz und unter den Angaben zur App. Die Daten dürfen nur privat und nicht kommerziell genutzt und nicht weitergegeben werden, siehe [Can I use IMDb data in my software?](https://help.imdb.com/article/imdb/general-information/can-i-use-imdb-data-in-my-software/G5JTRESSHJBBHTGX). Die Daten werden erst auf deinem Server geladen und nicht mit Sonovavi ausgeliefert.

Die lokalen Dateien (`local.ts`) fragen keinen fremden Dienst ab und brauchen keinen Hinweis.
