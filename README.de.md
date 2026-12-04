# cap-secure-starter

Gehärtetes Starter-Template für das [SAP Cloud Application Programming Model](https://cap.cloud.sap) (CAP, Node.js) mit einer kleinen, realistischen Bestellanforderungs-Anwendung (Purchase Requisition).

> Inoffizielles Community-Template, nicht mit SAP SE verbunden und nicht von SAP SE unterstützt. SAP, SAP BTP, CAP usw. sind Marken der SAP SE.
> Keine zertifizierte Referenzarchitektur: Bitte vor dem Einsatz gegen das eigene Bedrohungsmodell prüfen. HANA/XSUAA und ein echtes BTP-Deployment wurden **nicht** getestet.

## Inhalt

- Rollen `Requester` (eigene Anträge anlegen/lesen), `Approver` (Anträge der eigenen Abteilung lesen, genehmigen/ablehnen), `Admin` (alles inkl. Löschen)
- Instanzbasierte Berechtigung (`createdBy = $user`, `department = $user.department`), Status-Automat `DRAFT -> SUBMITTED -> APPROVED | REJECTED`, Vier-Augen-Prinzip
- Eingabevalidierung (`@mandatory`, `@assert.range`, Längen, Enum für Währung), `@cds.query.limit` (max. 50)
- helmet-Header, CORS-Allow-List (`CORS_ORIGINS`), kleiner In-Memory-Rate-Limiter (in Produktion Plattform nutzen), Logging ohne Tokens/personenbezogene Daten, zentraler Error-Handler ohne Stacktraces
- Produktionsprofil (`xsuaa`, `hana`), `xs-security.json`, `mta.yaml`, Approuter-Konfiguration, Dockerfile, GitHub-Workflows, Dependabot
- 31 Tests gegen den echten Server (`node:test`)

## Schnellstart

```bash
npm install
npm test
npm start      # http://localhost:4004, SQLite im Speicher, Mock-Benutzer
```

Mock-Benutzer (nur im `development`-Profil, `.cdsrc.json`; Passwort = Benutzername): `alice`, `bob` (Requester, SALES), `carol` (Approver, SALES), `dave` (Approver, IT), `frank` (Requester + Approver, SALES), `erin` (Admin).

```bash
curl -s -u alice:alice -H 'Content-Type: application/json' \
  -d '{"title":"Laptops","amount":1500.5,"currency":"EUR"}' localhost:4004/requisitions/Requisitions
```

Weitere Beispiele (submit, approve, reject, delete) stehen in der englischen [README.md](README.md).

## Sicherheitsentscheidungen

Die Tabelle "was / warum / wo im Code" steht in [README.md](README.md#security-decisions). Das Bedrohungsmodell (STRIDE-light): [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md).

## Docker und BTP

Das Image nutzt das Produktionsprofil und startet ohne Service-Bindings bewusst nicht (fail closed). Für Build und Deployment nach Cloud Foundry (`mbt`, `cf deploy`, Rollenzuweisung im BTP-Cockpit) siehe die SAP-Dokumentation; `mta.yaml` wurde nicht real deployt.

## Lizenz

MIT, siehe [LICENSE](LICENSE).
