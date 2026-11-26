# Rundenquiz

Eine kleine Live-Quiz-Webseite für bis zu sechs Personen. Die statische Oberfläche kann auf GitHub Pages laufen; ein kleiner Node-WebSocket-Server hält die Gruppen synchron. Gruppen sind kurzlebig und werden gelöscht, wenn alle die Seite verlassen oder der Server neu startet.

## Was enthalten ist

- Neue Gruppe erstellen und mit einem Link einladen
- Bis zu sechs Mitspieler mit Anzeigenamen
- Gruppenleitung kann die Leitung übertragen und einen Fragensteller auswählen
- Fragensteller kann bis zu 50 Fragen mit je zwei oder vier Antworten erstellen und eine richtige Antwort markieren
- Gruppenleitung startet das Quiz; alle beantworten dieselben Fragen live und sehen danach den Punktestand
- Mobil nutzbares Layout, ohne Anmeldung oder Passwort

## Auf GitHub Pages und Render veröffentlichen

1. Lade den Inhalt dieses Ordners in ein neues GitHub-Repository hoch und nenne den Hauptbranch `main`. Der Workflow unter `.github/workflows/pages.yml` veröffentlicht die Webseite automatisch unter **Settings → Pages → GitHub Actions**.
2. Erstelle bei Render einen neuen **Web Service** aus demselben Repository. Setze als **Root Directory** `server`, als **Build Command** `npm install` und als **Start Command** `npm start`. Node 20 oder neuer wird verwendet.
3. Kopiere die öffentliche `wss://`-Adresse des Render-Dienstes in `config.js`:

   ```js
   window.RUNDENQUIZ_SERVER = "wss://DEIN-DIENST.onrender.com";
   ```

4. Committe die Änderung an `config.js`. GitHub Pages veröffentlicht die neue Version automatisch. Öffne danach die Pages-Adresse und erstelle eine Gruppe.

Render kann kostenlose Dienste nach Inaktivität schlafen legen. Die erste Verbindung nach einer Pause kann deshalb etwas dauern. Der Server speichert Räume nur im Arbeitsspeicher; nach einem Neustart enden aktive Runden. Teile Links nur mit Leuten, die mitspielen sollen. Verwende für dieses Projekt keine echten Passwörter oder privaten Daten.

## Schnell vom eigenen PC teilen

Du kannst Seite und Spielserver gemeinsam vom PC aus öffentlich erreichbar machen. Dafür müssen Node.js, der Server und LocalTunnel laufen. Jeder mit dem öffentlichen Link kann beitreten; dein PC muss eingeschaltet und online bleiben. Die zufällige Adresse ist nur aktiv, solange der Tunnel läuft, und ändert sich beim Neustart.

1. In PowerShell im Ordner `server`: `npm install` und danach `npm start` ausführen. Der Server liefert die Webseite auf `http://localhost:9127` aus.
2. In einem zweiten PowerShell-Fenster ausführen: `npx --yes localtunnel --port 9127`.
3. Die `https://…`-Adresse aus der Ausgabe an Mitspieler schicken. Die WebSocket-Verbindung wird automatisch über dieselbe Adresse hergestellt.

Zum Beenden schließt du beide Fenster. LocalTunnel ist ein Community-Dienst; verwende für das Quiz keine echten Passwörter oder privaten Daten. [LocalTunnel-Anleitung](https://github.com/localtunnel/localtunnel).

## Lokal ausprobieren

Im Ordner `server`:

```sh
npm install
npm start
```

Setze in `config.js` für die lokale Nutzung `window.RUNDENQUIZ_SERVER = "ws://localhost:8080";` und öffne `index.html` über einen lokalen Webserver. Beispiel aus dem Projektordner: `npx serve .`.
