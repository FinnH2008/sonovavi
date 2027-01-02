# Changelog

Alle wichtigen Änderungen an **Sonovavi** stehen in dieser Datei.

Das Format richtet sich nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), die Versionsnummern folgen [Semantic Versioning](https://semver.org/lang/de/).

---

## [0.20.0] - 2027-01-01

### Hinzugefügt

- **Zwei-Faktor-Anmeldung** (freiwillig, je Konto). Jellyfin-Apps melden sich dann per Quick Connect an. Bestehende API-Schlüssel brauchen keinen zweiten Faktor.
- **Einladungen**: einmal gültiger Link mit Ablauf und voreingestellten Rechten.

## [0.19.0] - 2027-01-01

### Hinzugefügt

- **Fotobibliotheken**: Alben nach Ordnern, Zeitleiste, Vollbild und Diaschau. GPS-Daten und Originale sehen nur Konten der Verwaltung; HEIC wird noch übersprungen.

## [0.18.0] - 2027-01-01

### Hinzugefügt

- **Live-TV und Aufnahmen**: M3U/IPTV und HDHomeRun, Programm aus XMLTV, Einzel- und Serienaufnahmen. Aufnahmen erscheinen in der Bibliothek „Aufnahmen“; wer sie sieht, regeln die Bibliotheksrechte, nicht das Live-TV-Recht. Noch nicht mit echtem Tuner getestet.

## [0.17.0] - 2027-01-01

### Hinzugefügt

- **Vorab umgewandelte Fassungen** (720p, 1080p) unter Verwaltung → Vorab und im Titelmenü, im Datenordner.
- **Offline schauen** in der Web-App (nur über https).

## [0.16.0] - 2027-01-01

### Hinzugefügt

- **Zugriff von außen**: Anleitung für https (`docs/zugriff-von-aussen.md`) und optional Caddy in der Compose-Datei.
- Unterscheidung **Heimnetz und unterwegs**, je Konto Recht und Bitratengrenze für unterwegs, Seite „Zugriff“.

### Geändert

- `TRUST_PROXY=true` vertraut nur noch einem Proxy mit Adresse im Heimnetz.

## [0.15.0] - 2027-01-01

### Hinzugefügt

- **Chromecast** aus dem Web-Player. Braucht https mit vertrauenswürdigem Zertifikat; noch nicht mit einem echten Gerät getestet.

## [0.14.0] - 2027-01-01

### Hinzugefügt

- Filme in **mehreren Teilen** (cd1, cd2) laufen in der Web-App als ein Film.
- **Dialoge anheben** und **Lautstärke angleichen** (Web-App).
- **Bitratengrenze** je Konto und Wahl der Qualität.
- **HEVC** als Ausgabe, einschaltbar mit `TRANSCODE_HEVC=true`.

## [0.13.0] - 2027-01-01

### Hinzugefügt

- **Kinderschutz** je Konto: Sperren nach Schlagwort oder Genre, Titel ohne Altersangabe ausblenden, tägliche Zeit und Uhrzeitfenster, Rechte für gemeinsames Schauen und Wiedergabelisten.

### Bekannte Grenzen

- Jellyfin-Apps laden Bilder ohne Anmeldung, und nach einer Anmeldung sind Datenströme dieser IP 12 Stunden ohne Anmeldung abrufbar. Wer im selben Netz eine Kennung kennt, umgeht darüber die Sperre.
- Damit die Sperre greift, braucht jedes Konto ohne Einschränkungen ein eigenes Passwort oder eine PIN.

## [0.12.0] - 2027-01-01

### Hinzugefügt

- **Übernahme** aus Jellyfin oder Plex (Verwaltung → Übernahme): Gesehen, Stand, Bewertungen, Merkliste und Wiedergabelisten, mit Vorschau. Die Zugangsschlüssel werden nicht gespeichert.

## [0.11.0] - 2027-01-01

### Hinzugefügt

- **API-Schlüssel** (nur lesen oder voll) und **Webhooks** unter Verwaltung → Schnittstellen. Eine zurückgespielte alte Sicherung bringt seither widerrufene Schlüssel zurück.
- **Hinweise auf neue Folgen** von Serien, die du schaust oder gemerkt hast.

## [0.10.0] - 2027-01-01

### Hinzugefügt

- **Sicherung** der Datenbank: täglich automatisch oder von Hand, herunterladen, hochladen und wiederherstellen (wirkt beim nächsten Neustart).
- Seite **„Aufgaben“**: Zeitplan, letzter Lauf und „Jetzt ausführen“.
- `TZ` in der Compose-Datei, Vorgabe `Europe/Berlin`.

## [0.9.0] - 2027-01-01

### Hinzugefügt

- **Filter** nach Gesehen, Genre, Jahrzehnt, Studio, Person, Auflösung, HDR und Tonsprache; Filter lassen sich speichern.
- **Schlaue Sammlungen** aus Filterregeln, auch in Jellyfin-Apps.
- **Metadatensprache je Bibliothek.**

## [0.8.0] - 2027-01-01

### Hinzugefügt

- **Startseite anpassen**: Reihen je Konto ordnen und ausblenden.
- Titel aus **„Weiterschauen“ entfernen**, ohne den Stand zu verlieren.

### Behoben

- Karten unter „Weiterschauen“ starten die Wiedergabe direkt.

## [0.7.0] - 2027-01-01

### Hinzugefügt

- **Verlauf und Statistik** aller Konten für die Verwaltung. Notizen aus dem Filmtagebuch bleiben privat; auf der Profilseite steht, dass die Verwaltung den Verlauf sieht.
- **Wiedergabe beenden**, mit einer Nachricht an den Zuschauer.
- **Serverprotokoll** in der Verwaltung, Passwörter und Schlüssel geschwärzt.

## [0.6.0] - 2027-01-01

### Hinzugefügt

- **Herunterladen** von Filmen, Folgen, ganzen Staffeln und Untertiteln in der Web-App, mit einem Recht je Konto. Das Recht gilt auch für die Download-Wege der Jellyfin-Schnittstelle. Es ist kein Kopierschutz: Wer abspielen darf, kann den Datenstrom abrufen.

## [0.5.0] - 2027-01-01

### Hinzugefügt

- **Medienverwaltung** (Verwaltung → Medien): alle Dateien, Doppelte, Fehlende und Unerkannte, Massenbearbeitung, Fassungen zusammenlegen und trennen, Umbenennen mit Vorschau, Papierkorb und Hochladen. Für Dateiänderungen muss der Ordner beschreibbar eingehängt sein (`:ro` entfernen, Schreibrechte für Kennung 1000).

## [0.4.0] - 2027-01-01

### Hinzugefügt

- **Untertitel**: Größe, Farbe, Hintergrund und Lage einstellen, Zeitversatz korrigieren, für die Verwaltung Suche direkt im Player.
- **Bild-in-Bild** und **AirPlay**, wo der Browser es anbietet. Safari mit AirPlay spielt HLS jetzt mit seinem eigenen Player ab.
- **„Schaust du noch?“** nach drei automatisch gestarteten Titeln.

## [0.3.0] - 2027-01-01

### Hinzugefügt

- **Wiedergabelisten** je Konto, auch für Jellyfin-Apps.
- **Warteschlange**: „Alle abspielen“ und „Zufällig“ bei Listen, Serien, Staffeln und Sammlungen.

## [0.2.0] - 2026-12-29

### Hinzugefügt

- **MDBList** (freiwillig, `MDBLIST_API_KEY`): Rotten Tomatoes für Kritik und Publikum, Metacritic, Letterboxd, Trakt, RogerEbert und MyAnimeList.
- **IMDb-Wertungen ohne Schlüssel** aus dem offiziellen Datensatz, täglich aktualisiert, abschaltbar mit `IMDB_DATASET_ENABLED="false"`.
- **Entstehung**: Drehorte, Vorlage, Budget, Einspielergebnis und die einzelnen Auszeichnungen aus Wikidata.
- **Titelseite**: Wertungen getrennt nach Kritik und Publikum, in der Schreibweise der Quelle.
- **Alle Angaben neu holen** in der Verwaltung. Nach dem Update einmal ausführen, damit vorhandene Titel die neuen Angaben bekommen.

### Behoben

- Bei einer Neuzuordnung verschwinden die Wertungen des falschen Titels.
- Wertungen aus OMDb gehen jetzt denen aus Wikidata vor.

## [0.1.2] - 2026-12-29

### Behoben

- **Web-App über HTTP**: Wer den Server ohne HTTPS aufrief, konnte nicht zwischen den Seiten wechseln (`crypto.randomUUID is not a function`).

## [0.1.1] - 2026-12-29

### Behoben

- **Docker-Image**: Der Bau brach ab, weil `better-sqlite3` neu kompiliert wurde und dem schlanken Basis-Image Python fehlt. Jetzt werden die mitgelieferten Binärdateien genutzt.
- **Analyse mit ffmpeg 8**: Videos mit nur einem Schlüsselbild ließen die Analyse abbrechen.

## [0.1.0] - 2026-12-29

### Hinzugefügt

- **Einrichtung**: Beim ersten Start wählst du den Ordner mit deinen Filmen und Serien und legst das erste Konto an (`/api/setup`).
- **Konten und Anmeldung**: Profile mit Farbe, Anmeldung mit Passwort oder PIN, Wechsel zwischen Profilen (`/api/auth/*`). Die Verwaltung legt Konten an und ändert sie, mit Altersgrenze und Zugriff auf einzelne Bibliotheken.
- **Mediathek**: Bibliotheken für Filme, Serien und Videos, Einlesen der Ordner, Erkennung von Titeln und Folgen aus den Dateinamen (`/api/admin/libraries`, `/api/admin/scan`).
- **Metadaten**: Titel, Beschreibungen, Bilder und Bewertungen kommen von TMDB, OMDb, TVmaze, AniList, fanart.tv, Wikidata und OpenSubtitles. Fehlende Angaben lassen sich je Titel zuordnen oder aktualisieren. Die Quellen stehen in der Datei `THIRD-PARTY.md`.
- **Startseite und Listen**: Startseite mit Reihen, eigene Seiten für Filme, Serien und Videos, Suche und Filter (`/api/home`, `/api/items`, `/api/search`).
- **Titel und Personen**: Detailseite mit Handlung, Besetzung, Folgen und Bewertung. Personenseiten mit ihren Titeln (`/api/items/:id`, `/api/people/:id`).
- **Sammlungen**: Filmreihen aus den Metadaten und eigene Sammlungen (`/api/collections`).
- **Wiedergabe**: Streaming mit HLS, Auswahl von Tonspuren und Untertiteln, Vorschaubilder beim Spulen, Lesezeichen für den Stand je Konto (`/api/play`, `/api/hls`, `/api/subtitles`, `/api/trickplay`).
- **Gemeinsam schauen**: Räume mit einem Code aus vier Buchstaben, in denen mehrere Geräte gleichzeitig starten und das Abspielen abstimmen (`/api/rooms`, `/saal`).
- **Abend**: Vorschläge für einen Abend, die in die verfügbare Zeit passen. Die Auswahl richtet sich nach Helligkeit und Tempo (`/api/evening`).
- **Archiv**: Filme nach Farbe, Helligkeit, Tempo und Jahr einordnen (`/archiv`).
- **Tagebuch und Karten**: Filmtagebuch mit Auswertung, Export als CSV und eine Karte für jeden zu Ende gesehenen Film (`/api/diary`).
- **Favoriten, Gesehen und Bewertung**: Filme als Favorit markieren, als gesehen kennzeichnen und mit halben Sternen bewerten (`/api/items/:id/favorite`, `/played`, `/stars`).
- **Geräte verbinden**: Ein Gerät meldet sich mit einem sechsstelligen Code an (`/verbinden`, `/api/quickconnect`).
- **Einstellungen**: Profil, Wiedergabe, Vorspann, Geräte und Ordnerwahl (`/einstellungen/*`).
- **Verwaltung**: Mediathek, Dienste mit Schlüsseln und Test, Konten, Betrieb mit Zustand des Servers (`/verwaltung/*`).
- **Jellyfin-Schnittstelle**: Der Server antwortet auf die Schnittstelle von Jellyfin, damit Apps wie Jellyfin-Clients darauf zugreifen können. Sonovavi ist nicht mit Jellyfin verbunden.
- **Docker-Image**: Ein Image mit ffmpeg und der Web-Oberfläche, Datenordner unter `/data`, Medienordner unter `/filme`, `/serien`, `/videos`, `/media` und `/mnt`.
