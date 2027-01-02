# Plex und Sonovavi im Vergleich

Stand: 1. Januar 2027, Sonovavi 0.20.0.

Die Spalte Plex beruht auf Suchergebnissen; die Plex-Seiten selbst ließen sich nicht öffnen. „Pass“ heißt: bei Plex nur mit Plex Pass.
Die Spalte Sonovavi wurde am Quelltext geprüft.

## So geht es weiter

Den ersten Schritt in [Reihenfolge](#reihenfolge) nehmen, der nicht abgehakt ist. Nach jedem Schritt in derselben Änderung: Haken setzen,
Tabelle und [Protokoll](#protokoll) ergänzen. Jeder Schritt gilt erst als fertig, wenn Format, Lint, Typprüfung, Tests und Build grün sind.

## Reihenfolge

- [x] **1. Wiedergabelisten und Warteschlange**: eigene Listen je Konto, „Alle abspielen“, Zufallswiedergabe, auch für Jellyfin-Apps.
- [x] **2. Player**: Untertitel in Größe, Farbe und Lage einstellen, Versatz korrigieren, Untertitel aus dem Player suchen, Bild-in-Bild, AirPlay, „Schaust du noch?“.
- [x] **3. Medienverwaltung**: alle Dateien mit Größe, Auflösung und Codec auf einer Seite, mehrere Titel auf einmal bearbeiten, Doppelte, fehlende
      und nicht zugeordnete Dateien finden, Fassungen zusammenlegen und trennen, Dateien hochladen, umbenennen, einsortieren und löschen (nur, wenn
      die Ordner dafür beschreibbar eingehängt sind; mit Vorschau und Papierkorb).
- [x] **4. Herunterladen**: Knopf in der Web-App, Recht je Konto.
- [x] **5. Verwaltung**: Wiedergabeverlauf und Statistik aller Konten, laufende Wiedergabe beenden, Protokoll ansehen.
- [x] **6. Startseite**: Reihen ordnen und ausblenden, Titel aus „Weiterschauen“ entfernen.
- [x] **7. Filter und schlaue Sammlungen**: nach Gesehen, Studio, Person, Auflösung filtern, Filter speichern, Sammlungen aus Regeln.
- [x] **8. Sicherung und Aufgaben**: Datenbank automatisch sichern und wiederherstellen, Aufgabenseite mit Zeitfenster.
- [x] **9. Webhooks und API-Schlüssel**, dazu Hinweise bei neuen Folgen.
- [x] **10. Stand übernehmen**: „Gesehen“ und Fortschritt aus Plex oder Jellyfin importieren.
- [x] **11. Kinderschutz**: Sperren nach Schlagwort, Zeitgrenzen, Rechte je Konto.
- [x] **12. Umwandlung**: Filme in mehreren Teilen in der Web-App, HEVC als Ausgabe, Dialoge anheben und Lautstärke angleichen, Bandbreitengrenzen.
- [x] **13. Chromecast** (braucht HTTPS und Googles Baustein).
- [x] **14. Zugriff von außen**: Hilfe für HTTPS, Unterscheidung Heimnetz und unterwegs.
- [x] **15. Offline** in der Web-App und vorab umgewandelte Fassungen.
- [x] **16. Live-TV und Aufnahmen** (braucht Tuner-Hardware zum Testen).
- [x] **17. Fotos**.
- [ ] **18. Rest**: Nutzerrezensionen, Trailer aus dem Netz und Serienmelodien, Zwei-Faktor-Anmeldung, Einladungen.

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
| Filme in mehreren Teilen (cd1, cd2)                                   | ja                   | ✅                                 | 12      |
| Metadaten, Zuordnen, Bearbeiten, Feldsperren, Bildauswahl, NFO        | ja                   | ✅                                 |         |
| Wertungen aus Kritik und Publikum                                     | ja                   | ✅ mehr Quellen als Plex           |         |
| Sprache der Metadaten je Bibliothek                                   | ja                   | ✅                                 | 7       |
| Nutzerrezensionen auf der Titelseite                                  | ja                   | ⬜                                 | 18      |
| Trailer aus dem Netz, Serienmelodien                                  | ja (Trailer: Pass)   | 🟡 Trailer-Link und lokale Trailer | 18      |

### Wiedergabe, Ton und Untertitel

| Funktion                                                           | Plex           | Sonovavi                              | Schritt |
| ------------------------------------------------------------------ | -------------- | ------------------------------------- | ------- |
| Direkt abspielen, umpacken, umwandeln, HDR nach SDR                | ja (HDR: Pass) | ✅                                    |         |
| Hardware-Umwandlung                                                | Pass           | 🟡 ungetestet                         | 12      |
| Fortsetzen, Gesehen, nächste Folge, Kapitel, Vorschaubilder, Tempo | ja             | ✅                                    |         |
| Vorfilme und eigener Vorspann                                      | ja             | ✅                                    |         |
| Gemeinsam schauen                                                  | ja             | ✅ (nicht in Jellyfin-Apps)           |         |
| Warteschlange, Zufallswiedergabe                                   | ja             | ✅                                    | 1       |
| Bild-in-Bild, AirPlay, Chromecast                                  | ja             | ✅ Chromecast nur über https          | 2, 13   |
| Abbruch, wenn niemand mehr schaut                                  | ja             | ✅                                    | 2       |
| Automatische Anpassung an die Bandbreite, Grenzen je Konto         | ja             | 🟡 Grenze je Konto, nicht automatisch | 12      |
| Sprache je Konto, externe und Bild-Untertitel                      | ja             | ✅                                    |         |
| Untertitel gestalten und versetzen                                 | ja             | ✅                                    | 2       |
| Untertitel aus dem Player suchen                                   | ja             | ✅ für die Verwaltung                 | 2       |
| Dialoge anheben, Lautstärke angleichen                             | Pass           | ✅ nur Web-App                        | 12      |
| Intro und Abspann überspringen                                     | Pass           | ✅                                    |         |
| Werbung in Aufnahmen erkennen                                      | ja             | ✅ ohne echten Tuner getestet         | 16      |

### Konten, Zugriff und Freigabe

| Funktion                                                                         | Plex       | Sonovavi               | Schritt |
| -------------------------------------------------------------------------------- | ---------- | ---------------------- | ------- |
| Profile, PIN, Altersgrenze, Rechte je Bibliothek, Geräteliste, Anmelden per Code | ja         | ✅                     |         |
| Sperren nach Schlagwort, Zeitgrenzen, Rechte je Konto                            | teils Pass | ✅                     | 11      |
| Zwei-Faktor-Anmeldung, Einladungen                                               | ja         | ✅                     | 18      |
| Zugriff von außen ohne eigene Einrichtung                                        | Pass       | ✅ Anleitung und Caddy | 14      |

### Entdecken, Startseite und Sammlungen

| Funktion                                                  | Plex | Sonovavi                   | Schritt |
| --------------------------------------------------------- | ---- | -------------------------- | ------- |
| Suche, Merkliste, Empfehlungen                            | ja   | ✅ (Merkliste = Favoriten) |         |
| Suche nach Filmzitaten, Archiv nach Farben, Abendprogramm | nein | ✅                         |         |
| Filter                                                    | ja   | ✅                         | 7       |
| Startseite anpassen                                       | ja   | ✅                         | 6       |
| Filmreihen und eigene Sammlungen                          | ja   | ✅                         |         |
| Schlaue Sammlungen                                        | ja   | ✅                         | 7       |
| Wiedergabelisten                                          | ja   | ✅                         | 1       |

### Betrieb und Extras

| Funktion                                               | Plex                | Sonovavi                      | Schritt |
| ------------------------------------------------------ | ------------------- | ----------------------------- | ------- |
| Aktive Wiedergaben sehen                               | ja                  | ✅                            |         |
| Medien verwalten: Doppelte, Massenbearbeitung, Löschen | ja                  | ✅                            | 3       |
| Verlauf, Statistik, Wiedergabe beenden                 | Pass                | ✅                            | 5       |
| Automatische Sicherung, Aufgabenplanung                | ja                  | ✅                            | 8       |
| Webhooks, API-Zugriff für Werkzeuge                    | ja (Webhooks: Pass) | ✅                            | 9       |
| Downloads                                              | Pass                | ✅ offline nur über https     | 4, 15   |
| Live-TV und Aufnahmen                                  | Pass                | ✅ ohne echten Tuner getestet | 16      |
| Fotos                                                  | ja                  | ✅                            | 17      |

## Protokoll

- 2027-01-01: Vergleich angelegt.
- 2027-01-01, 0.3.0: Schritt 1 fertig (Listen je Konto, „Alle abspielen“, Zufall, Warteschlange, Jellyfin-Schnittstelle). Mit echten Jellyfin-Apps noch nicht getestet.
- 2027-01-01: Auf Wunsch Medienverwaltung als Schritt 3 ergänzt und die bisher offenen Punkte als Schritt 18.
- 2027-01-01, 0.4.0: Schritt 2 fertig. Safari und iPhone samt AirPlay sowie eine echte Untertitelsuche sind noch ungetestet.
- 2027-01-01, 0.5.0: Schritt 3 fertig (Seite „Medien“ in der Verwaltung). Nur lesend eingehängte Ordner sind bisher nur nachgestellt getestet.
- 2027-01-01, 0.6.0: Schritt 4 fertig (Knopf in der Web-App, Recht je Konto). Mit echten Jellyfin-Apps nicht getestet.
- 2027-01-01: Schritt 5 fertig (Seiten „Verlauf“ und „Protokoll“, „Beenden“ unter Betrieb). Mit echten Jellyfin-Apps nicht getestet.
- 2027-01-01, 0.7.0: Schritt 5 fertig (Verlauf und Statistik, Wiedergabe beenden, Serverprotokoll). Mit echten Jellyfin-Apps nicht getestet.
- 2027-01-01, 0.8.0: Schritt 6 fertig (Reihen ordnen und ausblenden, aus „Weiterschauen“ entfernen).
- 2027-01-01, 0.9.0: Schritt 7 fertig (Filter, gespeicherte Filter, schlaue Sammlungen, Metadatensprache je Bibliothek). Tempo bei großen Mediatheken und echte Jellyfin-Apps nicht geprüft; eine Sammlungsseite zeigt höchstens 500 Titel.
- 2027-01-01, 0.10.0: Schritt 8 fertig (Sicherung mit Wiederherstellen, Seite „Aufgaben“). Wiederherstellen mit echtem Neustart geprüft.
- 2027-01-01, 0.11.0: Schritt 9 fertig (API-Schlüssel, Webhooks, Hinweise auf neue Folgen). Wartende Webhooks gehen bei einem Neustart verloren; eine alte Sicherung bringt widerrufene Schlüssel zurück.
- 2027-01-01, 0.12.0: Schritt 10 fertig (Stand aus Jellyfin oder Plex übernehmen). Nur gegen Sonovavi selbst und nachgestellte Antworten geprüft, nicht gegen einen echten Plex- oder Jellyfin-Server.
- 2027-01-01, 0.13.0: Schritt 11 fertig (Sperren nach Schlagwort, Zeitgrenzen, Rechte je Konto). Offene Lücken: Jellyfin-Bilder und, für 12 Stunden je IP, Jellyfin-Datenströme ohne Anmeldung; laufende Dateiübertragungen werden nicht abgebrochen.
- 2027-01-01, 0.14.0: Schritt 12 fertig (mehrteilige Filme, HEVC auf Wunsch, Dialoge anheben, Lautstärke angleichen, Bitratengrenze je Konto). Keine automatische Anpassung an die Bandbreite; Hardware-HEVC ungetestet.
- 2027-01-01, 0.15.0: Schritt 13 gebaut (Chromecast). Braucht https; ohne echtes Gerät ungetestet.
- 2027-01-01, 0.16.0: Schritt 14 fertig (https-Anleitung, Heimnetz und unterwegs, Rechte je Konto). Mit echter Domain oder Tailscale nicht erprobt.
- 2027-01-01, 0.17.0: Schritt 15 fertig (vorab umgewandelte Fassungen, Offline-Schauen). Offline nur über https und nur in Chrome ohne Bildschirm geprüft.
- 2027-01-01, 0.18.0: Schritt 16 fertig (Live-TV und Aufnahmen über M3U und HDHomeRun, Programm aus XMLTV). Nur mit nachgestelltem Sender geprüft; keine Jellyfin-Live-TV-Schnittstelle.
- 2027-01-01, 0.19.0: Schritt 17 fertig (Fotobibliotheken mit Alben, Zeitleiste und Diaschau). HEIC wird übersprungen.
- 2027-01-01, 0.20.0: aus Schritt 18 fertig: Zwei-Faktor-Anmeldung und Einladungen. Offen: Nutzerrezensionen, Trailer aus dem Netz, Serienmelodien.
