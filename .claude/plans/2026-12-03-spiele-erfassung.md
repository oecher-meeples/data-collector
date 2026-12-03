# Plan: PWA Spiele-Erfassung

1. Vite + TS ohne Framework; `base: './'` (läuft unter jedem Pages-Unterpfad).
2. `src/domain`: QR-Parser, EAN-Prüfziffer, Manifest (rein, getestet).
3. `src/data`: IndexedDB (Fotos als ArrayBuffer, atomare Transaktionen, Zeiger `activeId` für Wiederaufnahme), ZIP-Export in Blöcken ≤75.
4. `src/device`: Kamera (Neustart, Watchdog, Torch/Zoom), Decoder (BarcodeDetector falls vorhanden, sonst ZXing), Feedback, Wake Lock, Diagnose, Update.
5. `src/ui`: Erfassungsschleife, Liste, Export, Dialoge.
6. Eigener Service Worker (Precache, Update nur auf Tipp).
7. Vitest + Browser-Smoke-Test mit simulierter Kamera (Chrome).
8. Pages-Workflow nur manuell auslösbar; kein Push.
