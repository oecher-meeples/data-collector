# Spiele-Erfassung

Offline-PWA zum Erfassen von Brettspiel-Exemplaren: Inventar-QR-Code, EAN, Fotos, Notiz. Kein Backend, keine externen Anfragen; alle Daten bleiben bis zum Export auf dem Gerät.

## Entwickeln

```sh
npm install
npm run dev       # lokaler Server (Kamera nur auf localhost oder HTTPS)
npm test          # Unit-Tests: QR, EAN, Manifest, Speicher, ZIP
npm run build     # Typprüfung und Build nach dist/
npm run e2e       # nach dem Build: Browser-Prüfung in Chrome mit simulierter Kamera
```

## Veröffentlichen (GitHub Pages)

Der Workflow `.github/workflows/deploy.yml` läuft **nur manuell**:

1. Stand nach `main` pushen.
2. Repo → Settings → Pages → Source: **GitHub Actions**.
3. Actions → „Deploy GitHub Pages“ → **Run workflow**.

Die Pfade sind relativ, die App läuft unter jedem Unterverzeichnis.

## Bedienung

| Schritt | Normalfall | Ersatzwege |
|---|---|---|
| 1 QR | Aufkleber scannen | Nummer eintippen, „Ohne Nummer“ |
| 2 EAN | Barcode scannen (Foto entsteht automatisch) | „Nur Foto“, „Keine EAN“, eintippen |
| 3 Cover | „Cover → Fertig“ | „Cover + weitere“, „＋ Zusatzfoto“, Notiz, „Überspringen“ |

- Jeder Schritt wird sofort gespeichert. Nach Neuladen oder Absturz geht es an derselben Stelle weiter.
- Ein Eintrag erscheint erst im Export, wenn er abgeschlossen ist.
- Export in ZIPs mit höchstens 75 Einträgen. Der Export markiert nur; gelöscht wird ausschließlich über „Löschen“ mit doppelter Rückfrage.
- Updates werden nur nach Tipp auf „Jetzt aktualisieren“ geladen.
- 12-stellige UPC-A-Codes werden als EAN-13 mit führender 0 gespeichert.

## Exportformat

Jedes ZIP enthält `manifest.json` (`schemaVersion` 1), `photos/<entryId>-<ean|cover|extra-n>.jpg` und `diagnostics.json` (Gerät, Browser, alle Scan-Versuche und Fehler). Jedes ZIP eines Exports enthält das vollständige Diagnose-Log, aber nur seine eigenen Einträge.

## Checkliste für den Test am Handy

**Installation (mit Netz)**
- [ ] Seite öffnen. Android: Chrome-Menü → „App installieren“. iPhone: Safari → Teilen → „Zum Home-Bildschirm“.
- [ ] **Nur noch über das Symbol auf dem Startbildschirm arbeiten.** Auf dem iPhone haben Safari und die installierte App getrennte Speicher.
- [ ] Kamerazugriff erlauben.
- [ ] „Export ⇪“: „offline bereit: ja“, Version notieren, Speicherstatus ansehen.

**Flugmodus**
- [ ] App vollständig schließen, Flugmodus an, neu öffnen: Oberfläche und Kamera laufen.

**10 Spiele (im Flugmodus)**
- [ ] 4 Spiele normal: QR → EAN → Cover. Wie schnell wird erkannt? Auch bei schlechtem Licht, glänzender Folie, kleinem Barcode.
- [ ] Ton, Farbblitz, Vibration (nur Android) kommen an. iPhone: Stummschalter schaltet den Ton ab.
- [ ] Taschenlampe, Zoom und Kamerawechsel ausprobieren, soweit angezeigt. Ist das Bild scharf?
- [ ] 1 × Nummer eintippen, 1 × „Ohne Nummer“.
- [ ] 1 × „Nur Foto“, 1 × „Keine EAN“, 1 × EAN eintippen.
- [ ] 1 × Zusatzfoto (Rückseite) und Notiz.
- [ ] Kisten- oder Regalcode scannen: wird abgelehnt.
- [ ] Ein erfasstes Spiel erneut scannen: „Ersetzen / Zusätzlich / Abbrechen“.
- [ ] Mitten in einem Eintrag Bildschirm sperren, entsperren: Kamera läuft wieder.
- [ ] Mitten in einem Eintrag die App wegwischen, neu öffnen: Eintrag ist noch da.
- [ ] Bildschirm bleibt beim Liegenlassen an.

**Export und Rechner**
- [ ] „Export ⇪“ → „Nur neue“ → „Teilen“. Klappt das nicht: „Herunterladen“.
- [ ] ZIP auf den Rechner übertragen und entpacken.
- [ ] `manifest.json`: Anzahl und Nummern stimmen; Fotos öffnen sich, EAN-Ziffern und Coverschrift sind lesbar.
- [ ] `diagnostics.json` ist dabei.
- [ ] Erst danach in der App „Exportierte löschen“ testen.

**Während der Veranstaltung**
- Regelmäßig exportieren (etwa alle 75 Spiele) und die ZIPs vom Handy wegsichern.
- Browserdaten bzw. App nicht löschen, kein privater Modus.
