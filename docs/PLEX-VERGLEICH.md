# Plex und Sonovavi im Vergleich

Stand: 1. Januar 2027, Sonovavi 0.3.0.

Die Spalte Plex beruht auf Suchergebnissen; die Plex-Seiten selbst ließen sich nicht öffnen. „Pass“ heißt: bei Plex nur mit Plex Pass.
Die Spalte Sonovavi wurde am Quelltext geprüft.

## So geht es weiter

Den ersten Schritt in [Reihenfolge](#reihenfolge) nehmen, der nicht abgehakt ist. Nach jedem Schritt in derselben Änderung: Haken setzen,
Tabelle und [Protokoll](#protokoll) ergänzen. Jeder Schritt gilt erst als fertig, wenn Format, Lint, Typprüfung, Tests und Build grün sind.

## Reihenfolge

- [x] **1. Wiedergabelisten und Warteschlange**: eigene Listen je Konto, „Alle abspielen“, Zufallswiedergabe, auch für Jellyfin-Apps.
- [ ] **2. Player**: Untertitel in Größe, Farbe und Lage einstellen, Versatz korrigieren, Untertitel aus dem Player suchen, Bild-in-Bild, AirPlay, „Schaust du noch?“.
- [ ] **3. Herunterladen**: Knopf in der Web-App, Recht je Konto.
- [ ] **4. Verwaltung**: Wiedergabeverlauf und Statistik aller Konten, laufende Wiedergabe beenden, Protokoll ansehen.
- [ ] **5. Startseite**: Reihen ordnen und ausblenden, Titel aus „Weiterschauen“ entfernen.
- [ ] **6. Filter und schlaue Sammlungen**: nach Gesehen, Studio, Person, Auflösung filtern, Filter speichern, Sammlungen aus Regeln.
- [ ] **7. Sicherung und Aufgaben**: Datenbank automatisch sichern und wiederherstellen, Aufgabenseite mit Zeitfenster.
- [ ] **8. Webhooks und API-Schlüssel**, dazu Hinweise bei neuen Folgen.
- [ ] **9. Stand übernehmen**: „Gesehen“ und Fortschritt aus Plex oder Jellyfin importieren.
- [ ] **10. Kinderschutz**: Sperren nach Schlagwort, Zeitgrenzen, Rechte je Konto.
- [ ] **11. Umwandlung**: Filme in mehreren Teilen in der Web-App, HEVC als Ausgabe, Dialoge anheben und Lautstärke angleichen, Bandbreitengrenzen.
- [ ] **12. Chromecast** (braucht HTTPS und Googles Baustein).
- [ ] **13. Zugriff von außen**: Hilfe für HTTPS, Unterscheidung Heimnetz und unterwegs.
- [ ] **14. Offline** in der Web-App und vorab umgewandelte Fassungen.
- [ ] **15. Live-TV und Aufnahmen** (braucht Tuner-Hardware zum Testen).
- [ ] **16. Fotos**.

## Nicht geplant

- **Musik**: dafür gibt es Sonora.
- **Dienste aus der Plex-Cloud** (Gratis-Sender, „Wo streamen“, Aktivität von Freunden, Relay): brauchen einen zentralen Server.
- **Eigene Apps für Fernseher und Handy**: Dafür ist die Jellyfin-Schnittstelle da.

## Vergleich

✅ vorhanden · 🟡 teilweise · ⬜ fehlt

### Mediathek und Metadaten

| Funktion                                                              | Plex                 | Sonovavi                           | Schritt |
| --------------------------------------------------------------------- | -------------------- | ---------------------------------- | ------- |
| Bibliotheken, mehrere Ordner, Ordnerüberwachung, Fassungen, Editionen | ja (Editionen: Pass) | ✅                                 |         |
| Filme in mehreren Teilen (cd1, cd2)                                   | ja                   | 🟡 nur in Jellyfin-Apps            | 11      |
| Metadaten, Zuordnen, Bearbeiten, Feldsperren, Bildauswahl, NFO        | ja                   | ✅                                 |         |
| Wertungen aus Kritik und Publikum                                     | ja                   | ✅ mehr Quellen als Plex           |         |
| Sprache der Metadaten je Bibliothek                                   | ja                   | 🟡 eine für den Server             | 6       |
| Nutzerrezensionen auf der Titelseite                                  | ja                   | ⬜                                 | offen   |
| Trailer aus dem Netz, Serienmelodien                                  | ja (Trailer: Pass)   | 🟡 Trailer-Link und lokale Trailer | offen   |

### Wiedergabe, Ton und Untertitel

| Funktion                                                           | Plex           | Sonovavi                        | Schritt |
| ------------------------------------------------------------------ | -------------- | ------------------------------- | ------- |
| Direkt abspielen, umpacken, umwandeln, HDR nach SDR                | ja (HDR: Pass) | ✅                              |         |
| Hardware-Umwandlung                                                | Pass           | 🟡 nur H.264, ungetestet        | 11      |
| Fortsetzen, Gesehen, nächste Folge, Kapitel, Vorschaubilder, Tempo | ja             | ✅                              |         |
| Vorfilme und eigener Vorspann                                      | ja             | ✅                              |         |
| Gemeinsam schauen                                                  | ja             | ✅ (nicht in Jellyfin-Apps)     |         |
| Warteschlange, Zufallswiedergabe                                   | ja             | ✅                              | 1       |
| Bild-in-Bild, AirPlay, Chromecast                                  | ja             | ⬜                              | 2, 12   |
| Abbruch, wenn niemand mehr schaut                                  | ja             | ⬜                              | 2       |
| Automatische Anpassung an die Bandbreite, Grenzen je Konto         | ja             | ⬜                              | 11      |
| Sprache je Konto, externe und Bild-Untertitel                      | ja             | ✅                              |         |
| Untertitel gestalten und versetzen                                 | ja             | ⬜                              | 2       |
| Untertitel aus dem Player suchen                                   | ja             | 🟡 nur auf der Bearbeiten-Seite | 2       |
| Dialoge anheben, Lautstärke angleichen                             | Pass           | ⬜                              | 11      |
| Intro und Abspann überspringen                                     | Pass           | ✅                              |         |
| Werbung in Aufnahmen erkennen                                      | ja             | ⬜                              | 15      |

### Konten, Zugriff und Freigabe

| Funktion                                                                         | Plex       | Sonovavi                      | Schritt |
| -------------------------------------------------------------------------------- | ---------- | ----------------------------- | ------- |
| Profile, PIN, Altersgrenze, Rechte je Bibliothek, Geräteliste, Anmelden per Code | ja         | ✅                            |         |
| Sperren nach Schlagwort, Zeitgrenzen, Rechte je Konto                            | teils Pass | ⬜                            | 10      |
| Zwei-Faktor-Anmeldung, Einladungen                                               | ja         | ⬜                            | offen   |
| Zugriff von außen ohne eigene Einrichtung                                        | Pass       | ⬜ nur VPN oder Reverse Proxy | 13      |

### Entdecken, Startseite und Sammlungen

| Funktion                                                  | Plex | Sonovavi                   | Schritt |
| --------------------------------------------------------- | ---- | -------------------------- | ------- |
| Suche, Merkliste, Empfehlungen                            | ja   | ✅ (Merkliste = Favoriten) |         |
| Suche nach Filmzitaten, Archiv nach Farben, Abendprogramm | nein | ✅                         |         |
| Filter                                                    | ja   | 🟡 Genre und Jahrzehnt     | 6       |
| Startseite anpassen                                       | ja   | ⬜                         | 5       |
| Filmreihen und eigene Sammlungen                          | ja   | ✅                         |         |
| Schlaue Sammlungen                                        | ja   | ⬜                         | 6       |
| Wiedergabelisten                                          | ja   | ✅                         | 1       |

### Betrieb und Extras

| Funktion                                | Plex                | Sonovavi                     | Schritt |
| --------------------------------------- | ------------------- | ---------------------------- | ------- |
| Aktive Wiedergaben sehen                | ja                  | ✅                           |         |
| Verlauf, Statistik, Wiedergabe beenden  | Pass                | 🟡 nur persönliches Tagebuch | 4       |
| Automatische Sicherung, Aufgabenplanung | ja                  | ⬜                           | 7       |
| Webhooks, API-Zugriff für Werkzeuge     | ja (Webhooks: Pass) | ⬜                           | 8       |
| Downloads                               | Pass                | 🟡 nur über Jellyfin-Apps    | 3, 14   |
| Live-TV und Aufnahmen                   | Pass                | ⬜                           | 15      |
| Fotos                                   | ja                  | ⬜                           | 16      |

## Protokoll

- 2027-01-01: Vergleich angelegt.
- 2027-01-01, 0.3.0: Schritt 1 fertig (Listen je Konto, „Alle abspielen“, Zufall, Warteschlange, Jellyfin-Schnittstelle). Mit echten Jellyfin-Apps noch nicht getestet.
