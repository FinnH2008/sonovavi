# Architektur

Sonovavi ist das Gegenstück zu [Sonora](https://github.com/FinnH2008/Sonora): Sonora
spielt die eigene Musik, Sonovavi die eigenen Filme und Serien. Aufbau und
Werkzeuge sind bewusst dieselben (pnpm-Workspaces, Fastify, SQLite, React).

## Pakete

| Paket                | Aufgabe                                                                                       |
| :------------------- | :-------------------------------------------------------------------------------------------- |
| `@sonovavi/core`     | Konstanten, Umgebungsvariablen, Fehlerklassen, Namens-Parser, Lichtspur-Mathematik, API-Typen |
| `@sonovavi/db`       | SQLite (WAL), Migrationen, Repositories. Kein anderes Paket schreibt SQL                      |
| `@sonovavi/media`    | ffprobe, ffmpeg-Analyse, Fingerabdrücke, Untertitel, Aufrufe für die Umwandlung               |
| `@sonovavi/metadata` | Metadatendienste und das Zusammenführen ihrer Antworten                                       |
| `@sonovavi/jellyfin` | Reine Übersetzung: eigene Daten ↔ Jellyfin-Datentypen, Geräteprofile                          |
| `@sonovavi/server`   | HTTP, Anmeldung, Einlesen, Wiedergabe, Jellyfin-Routen, Hintergrundarbeit                     |
| `@sonovavi/web`      | Oberfläche (React 19, Vite)                                                                   |

`packages/server/src/context.ts` beschreibt alle Dienste als Schnittstellen.
Routen sprechen nur mit diesen Schnittstellen. `packages/core/src/api.ts` ist der
Vertrag zwischen Server und Web-App.

## Arbeitsregeln

- TypeScript streng: kein `any`, kein `!`, keine ungenutzten Namen. Fehler, mit
  denen man rechnet, sind Unterklassen von `AppError` mit deutscher Meldung.
- Oberflächentexte und Kommentare auf Deutsch, Bezeichner auf Englisch.
  Kommentare erklären das Warum, nie das Was.
- Kennungen sind immer 32 Hexziffern ohne Bindestriche (`newId`, `normalizeId`).
- Zeiten sind Millisekunden. Nur `@sonovavi/jellyfin` rechnet in Ticks.
- Programme werden ohne Shell gestartet (`run` aus `@sonovavi/media`).
- Der Medienordner ist schreibgeschützt gedacht: Nichts wird dort abgelegt.
- Nichts blockiert die Ereignisschleife; lange Arbeit läuft in Häppchen, mit
  `AbortSignal`, und hält beim Beenden sauber an.
- Tests mit Vitest neben dem Code in `src/__tests__`. Videos für Tests erzeugt
  ffmpeg (`lavfi`), nie liegt fremdes Material im Repository.
