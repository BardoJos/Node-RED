
# Node-RED EML to PDF

Een custom Node-RED-node voor het automatisch en recursief converteren van `.eml`- e-mailbestanden naar PDF.

De node gebruikt lokale Chromium via Playwright. Er is dus geen Gotenberg-server of Docker-container nodig.

## Functionaliteit

- Recursief scannen van bronmappen.
- Automatische scan via interne timer.
- Handmatig starten en scannen.
- Stoppen, pauzeren en hervatten.
- Batchverwerking van meerdere e-mails.
- HTML- en platte-tekst-e-mails verwerken.
- Inline afbeeldingen (CID) verwerken.
- Afbeeldingsbijlagen opnemen in de PDF.
- PDF-bijlagen samenvoegen met de e-mail-PDF.
- Overige bijlagen apart opslaan.
- Behoud van de oorspronkelijke mappenstructuur.
- Dashboardstatus met voortgang en statistieken.
- Afzonderlijke data- en erroruitgangen.

## Installatie

### 1. Mapstructuur

Maak de volgende map aan:

```text
C:\NodeRED-EML\node-red-contrib-eml-pdf\
```

Plaats hierin:

```text
node-red-contrib-eml-pdf/
├── package.json
├── eml-pdf.js
├── eml-pdf.html
└── README.md
```

### 2. Installatie in Node-RED

Open PowerShell:

```powershell
cd $env:USERPROFILE\.node-red
```

Installeer de custom module:

```powershell
npm install C:\NodeRED-EML\node-red-contrib-eml-pdf
```

### 3. Installeer Chromium

Installeer de benodigde Playwright-browser:

```powershell
npx playwright install chromium
```

Let op: voer dit uit in de omgeving waarin Playwright is geïnstalleerd.

### 4. Herstart Node-RED

Herstart Node-RED.

De node verschijnt in de categorie:

**Function → EML to PDF**

---

## Configuratie

Sleep de node EML to PDF naar je flow en open de configuratie.

| Instelling | Standaardwaarde | Omschrijving |
|---|---|---|
| Naam | EML to PDF | Naam van de node |
| Bronmap | C:\EML\Inbox | Map met EML-bestanden |
| Doelmap | C:\PDF\Inbox | Map voor PDF-bestanden |
| Scaninterval | 86400 | Interval in seconden |
| Automatisch starten | Aan | Start bij deploy |
| Bestand rusttijd | 3000 | Minimale leeftijd van een bestand in milliseconden |
| Max. batch | 0 | Maximum aantal bestanden, 0 = onbeperkt |
| PDF-formaat | A4 | A4, A3, Letter of Legal |

### Voorbeeld mappenstructuur

Bron:

```text
C:\EML\Inbox\
├── Klanten\
│   ├── klant1.eml
│   └── klant2.eml
├── Facturen\
│   └── factuur.eml
└── Projecten\
    └── project.eml
```

Resultaat:

```text
C:\PDF\Inbox\
├── Klanten\
│   ├── klant1.pdf
│   └── klant2.pdf
├── Facturen\
│   └── factuur.pdf
└── Projecten\
    └── project.pdf
```

De oorspronkelijke mapstructuur blijft behouden.

---

## Besturing via de ingang

De node heeft één ingang.

Stuur een van de volgende commando's via `msg.payload`.

| Commando | Functie |
|---|---|
| `start` | Start een nieuwe scan en verwerking |
| `scan` | Zoek nieuwe EML-bestanden |
| `stop` | Stop de batch en annuleer resterende bestanden |
| `pause` | Pauzeer na verwerking van het huidige bestand |
| `resume` | Hervat de bestaande wachtrij |
| `status` | Vraag de actuele status op |

### Voorbeeld Inject-nodes

Gebruik zes Inject-nodes:

```text
Inject: start
msg.payload = "start"

Inject: scan
msg.payload = "scan"

Inject: pause
msg.payload = "pause"

Inject: resume
msg.payload = "resume"

Inject: stop
msg.payload = "stop"

Inject: status
msg.payload = "status"
```

Verbind deze Inject-nodes met de ingang van EML to PDF.

---

## De drie uitgangen

De node beschikt over drie afzonderlijke uitgangen.

### Uitgang 1: Dashboard

Bevat de actuele verwerkingsstatus.

Voorbeeld:

```json
{
  "status": "processing",
  "total": 25,
  "processed": 10,
  "errors": 1,
  "skipped": 0,
  "remaining": 15,
  "currentFile": "C:\\EML\\Inbox\\mail.eml",
  "progress": 40,
  "paused": false,
  "busy": true
}
```

Mogelijke statussen:

- idle
- processing
- paused
- stopping
- stopped
- completed
- error

Deze uitgang kan worden verbonden met Dashboard 2.0, bijvoorbeeld met een tekstwidget, voortgangsbalk en statistieken.

### Uitgang 2: Data

Wordt aangeroepen na een succesvolle conversie.

Voorbeeld:

```json
{
  "status": "success",
  "eml": "C:\\EML\\Inbox\\mail.eml",
  "pdf": "C:\\PDF\\Inbox\\mail.pdf",
  "size": 125000,
  "attachments": [
    "foto.jpg",
    "document.pdf"
  ],
  "attachmentCount": 2,
  "pages": 5,
  "subject": "Voorbeeld e-mail",
  "from": "afzender@example.com",
  "to": "ontvanger@example.com"
}
```

Je kunt deze uitgang gebruiken voor logging, rapportages of verdere automatisering.

### Uitgang 3: Errors

Bevat fouten en waarschuwingen.

Voorbeeld:

```json
{
  "status": "error",
  "file": "C:\\EML\\Inbox\\mail.eml",
  "message": "PDF conversion failed",
  "timestamp": "2026-12-08T10:00:00.000Z"
}
```

Mogelijke waarden:

- error
- warning

---

## Verwerking van bijlagen

| Bestandstype | Verwerking |
|---|---|
| Inline afbeeldingen | In de e-mail opgenomen |
| JPG / PNG / GIF | Als extra pagina in PDF |
| PDF | Pagina's toegevoegd aan de eind-PDF |
| DOCX | Apart opgeslagen |
| XLSX | Apart opgeslagen |
| ZIP | Apart opgeslagen |
| Overige bestanden | Apart opgeslagen |

Overige bijlagen worden opgeslagen in een map naast de PDF.

Voorbeeld:

```text
C:\PDF\Inbox\
├── factuur.pdf
└── factuur_bijlagen\
    ├── document.docx
    └── spreadsheet.xlsx
```

---

## Technische afhankelijkheden

De module gebruikt:

| Package | Functie |
|---|---|
| mailparser | EML-bestanden uitlezen |
| playwright | HTML naar PDF converteren |
| pdf-lib | PDF-documenten samenvoegen |

Node.js en Node-RED moeten op Windows zijn geïnstalleerd.

Chromium wordt lokaal uitgevoerd.

Er is geen externe conversieserver nodig.

---

## Belangrijke aandachtspunten

### 1. Dubbele verwerking

De node controleert of de doel-PDF al bestaat.

Bestaande PDF-bestanden worden overgeslagen.

### 2. Pauzeren

Bij pauzeren wordt het huidige EML-bestand eerst afgerond. Daarna stopt de verwerking.

### 3. Stoppen

Bij stoppen wordt het huidige EML-bestand afgerond. De resterende wachtrij wordt verwijderd.

### 4. Herstart

De wachtrij wordt momenteel in het geheugen bewaard.

Na een herstart wordt opnieuw gescand. PDF-bestanden die al bestaan, worden overgeslagen.

### 5. Beschadigde bijlagen

Niet-leesbare PDF-bijlagen kunnen worden overgeslagen. Dit wordt via de errors-uitgang gemeld.

### 6. Externe afbeeldingen

Externe netwerkresources worden door de Chromium-conversie geblokkeerd. Afbeeldingen die als CID of data-URI in de e-mail aanwezig zijn, kunnen wel worden verwerkt.

---

## Problemen oplossen

### Node verschijnt niet in Node-RED

Controleer:

```powershell
cd $env:USERPROFILE\.node-red
npm list node-red-contrib-eml-pdf
```

Herstart Node-RED na installatie.

### Chromium wordt niet gevonden

Voer uit:

```powershell
npx playwright install chromium
```

Controleer ook of Node-RED onder dezelfde Windows-gebruiker draait.

### Geen PDF-bestanden

Controleer:

- Bestaat de bronmap?
- Heeft Node-RED leesrechten?
- Heeft Node-RED schrijfrechten op de doelmap?
- Zijn de EML-bestanden ouder dan de ingestelde rusttijd?
- Zijn de benodigde packages geïnstalleerd?

### Fout bij het samenvoegen van PDF-bijlagen

Controleer of de betreffende PDF-bijlage niet beschadigd of versleuteld is.

---

## Licentie

MIT (indien de module onder deze licentie wordt gepubliceerd).

## Versie

1.0.0

## Module

node-red-contrib-eml-pdf
