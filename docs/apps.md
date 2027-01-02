# Jellyfin-Apps verbinden

Sonovavi bildet die Schnittstelle eines Jellyfin-Servers nach. So lassen sich Apps für Jellyfin mit deiner Mediathek nutzen. Sonovavi ist ein eigenes Projekt und steht in keiner Verbindung zu Jellyfin.

## Was geprüft ist

| App oder Weg                           | Stand                                              |
| :------------------------------------- | :------------------------------------------------- |
| Offizielle Jellyfin-Weboberfläche 12.4 | geprüft                                            |
| Swiftfin (Apple TV, iPhone)            | gegen den Quelltext abgeglichen, nicht auf Geräten |
| Andere Jellyfin-Apps                   | nicht geprüft                                      |

Wenn etwas auf deinem Gerät nicht funktioniert, liegt das also nicht unbedingt an deiner Einrichtung.

## Was du brauchst

- Sonovavi läuft und ist eingerichtet.
- Gerät und Server sind im selben Netz, oder du erreichst den Server über ein VPN oder einen Reverse Proxy.
- Die Adresse des Servers, zum Beispiel `http://192.168.1.20:8096`. „localhost“ funktioniert nur auf dem Server selbst. In der Web-App zeigt die Seite „Gerät verbinden“ die Adresse, unter der du sie gerade geöffnet hast.

## Swiftfin auf dem Apple TV

Die Bezeichnungen stammen aus der deutschen Übersetzung von Swiftfin. Der Quelltext, gegen den abgeglichen wurde, verlangt mindestens tvOS 26.1 bzw. iOS 18.6.

### 1. Server wählen

Auf dem Bildschirm „Mit Server verbinden“ hast du zwei Wege:

- Unter „Lokale Server“ den Eintrag von Sonovavi wählen. Swiftfin sucht dafür im Netz über UDP 7359.
- Die Adresse `http://<IP-des-Servers>:8096` in das Feld „URL“ tippen und „Verbinden“ wählen.

### 2. Anmelden

**Mit Name und Passwort:** „Benutzername“ und „Passwort“ eingeben, dann „Anmelden“. Hat dein Konto nur eine PIN, ist die PIN das Passwort. Hat es weder noch, bleibt das Passwort leer.

**Mit Quick Connect:** Spart das Tippen auf dem Fernseher.

1. In Swiftfin „Schnellverbindung“ wählen. Die App zeigt einen sechsstelligen Code.
2. Am Handy oder Rechner die Web-App von Sonovavi öffnen und anmelden.
3. Oben rechts auf dein Profil tippen, dann „Geräte“ → „Gerät verbinden“. Direkt geht es unter `http://<IP-des-Servers>:8096/verbinden`.
4. Den Code eingeben. Er ist 15 Minuten gültig.

Das Gerät ist dann mit dem Konto angemeldet, mit dem du den Code eingegeben hast.

## Konten mit Zwei-Faktor-Anmeldung

Jellyfin-Apps können keinen Code abfragen. Für solche Konten lehnt der Server Name und Passwort in Apps deshalb ab: Nimm „Quick Connect“ und bestätige den sechsstelligen Code in der Web-App unter „Gerät verbinden“, zusammen mit dem Code aus deiner Authenticator-App. Beim Einschalten werden alle anderen Geräte abgemeldet.

Handy weg? Ein Wiederherstellungscode geht überall, wo der App-Code gefragt wird. Sonst setzt die Verwaltung den zweiten Faktor unter „Konten“ zurück. Sperrt sich die einzige Verwaltung aus, hilft auf dem Server `node packages/server/dist/bin.js reset-2fa <Name>` (mit Docker per `docker compose exec`). API-Schlüssel gelten unabhängig vom zweiten Faktor. Die Geheimnisse liegen in der Datenbank, also auch in ihren Sicherungen.

## Andere Apps

Apps wie „Jellyfin for Android TV“ oder „Jellyfin“ für Android sollten sich genauso verbinden lassen: Serveradresse eingeben, dann mit Name und Passwort oder Quick Connect anmelden. Ausprobiert wurde das nicht.

## Was in Apps nicht geht

- **Gemeinsam schauen** gibt es nur im Saal der Web-App, nicht über SyncPlay.
- **Wiedergabelisten** und **Live-TV** gibt es nicht.
- **Konten, Bibliotheken, Angaben und Bilder** bearbeitest du in der Web-App, nicht in der App.
- **Die Gestaltung von Sonovavi** (Lichtspur, Archiv, Abendprogramm, Karten) gehört zur Web-App. Jellyfin-Apps zeigen ihre eigene Oberfläche.
- **Der Vorspann** erscheint nur in Apps, die vor einem Film nach Vorfilmen fragen. Im Quelltext von Swiftfin kommt diese Abfrage nicht vor.

## Wenn es nicht klappt

**Der Server erscheint nicht unter „Lokale Server“.** Tippe die Adresse selbst ein. Die Suche braucht `DISCOVERY_ENABLED="true"`, UDP 7359 muss in der Firewall offen sein, und in Docker braucht der Container das Netzwerk des Hosts (`network_mode: host`). Über VPN oder Netzgrenzen hinweg findet die Suche nichts.

**Die Verbindung scheitert.** Öffne die Adresse auf einem anderen Gerät im Browser. Erscheint die Web-App nicht, prüfe Server, Port und Firewall. Läuft auf demselben Rechner auch Jellyfin, muss einer der beiden einen anderen Port nutzen.

**Ein Video startet nicht oder stockt.** Kann das Gerät die Datei nicht direkt abspielen, wandelt Sonovavi sie um, und das braucht viel Rechenleistung. Unter „Verwaltung“ → „Betrieb“ steht, was gerade läuft und warum umgewandelt wird.
