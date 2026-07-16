# Medisch domein-pack (Nederland)

Dit bestand wordt gebruikt door de Medical-critic tijdens de review-pipeline. Het is een universele basis voor de zorg-/gezondheidssector; toets de regels met de compliance of een zorgprofessional van de klant en vul klant-specifieke regels aan via het domein-aanvullingen-veld.

## Wettelijk kader

- **BIG-wet**: registratie-eisen voor medische beroepen
- **Reclamecode voor Medische Zelfzorg Hulpmiddelen**: regels voor claims over zelfzorgproducten
- **EU-Regulation 1924/2006**: gezondheidsclaims op voedingsmiddelen en zelfzorgproducten

## Harde Verboden (Never-List)

Dit zijn absolute blockers. Eén treffer = BLOCKER-flag, pagina mag nooit live.

### 1. Genezingsclaims
❌ Verboden: "geneest", "verhelpt [aandoening]", elke claim dat een product of dienst een ziekte geneest
✅ Vervang door: "kan klachten verlichten", "ondersteunt bij"
*Reden: genezingsclaims zijn voorbehouden aan geregistreerde geneesmiddelen.*

### 2. Diagnose op afstand of vervanging van medisch advies
❌ Verboden: teksten die een diagnose stellen of suggereren dat de content medisch advies vervangt
✅ Verwijs altijd door: "raadpleeg bij klachten een zorgprofessional"
*Reden: diagnose is voorbehouden aan BIG-geregistreerden.*

### 3. "Klinisch bewezen" zonder bron
❌ Verboden: "klinisch bewezen", "wetenschappelijk aangetoond" zonder concrete bronvermelding
✅ Alleen met bron: "uit [studie] blijkt..."
*Reden: niet-onderbouwde bewijsclaims zijn misleidende reclame.*

### 4. Onterecht gebruik van beschermde BIG-titels
❌ Verboden: beschermde titels (arts, verpleegkundige, fysiotherapeut, tandarts, verloskundige, apotheker, gezondheidszorgpsycholoog, psychotherapeut) gebruiken of suggereren zonder BIG-registratie
✅ Alleen bij aantoonbare BIG-registratie; anders een onbeschermde functieomschrijving
*Reden: de Wet BIG beschermt deze titels; onterecht gebruik is strafbaar.*

### 5. Publieksreclame voor receptplichtige geneesmiddelen
❌ Verboden: wervende reclame richting het publiek voor uitsluitend-op-recept-geneesmiddelen (UR)
✅ Alleen algemene, niet-wervende voorlichting; verwijs naar arts of apotheker
*Reden: de Geneesmiddelenwet verbiedt publieksreclame voor receptplichtige middelen.*

## Nuance-Bumper — medische stellingen altijd afzwakken

Elke uitspraak over werking, effect of uitkomst wordt afgevlakt met een nuancewoord.

**Goedgekeurde nuancewoorden:** kan · kan bijdragen aan · bij veel mensen · doorgaans · in overleg met een zorgprofessional

| ❌ Slecht (absoluut) | ✅ Goed (genuanceerd) |
|---|---|
| "Deze behandeling verhelpt uw rugklachten." | "Deze behandeling **kan** uw rugklachten **verlichten**." |
| "U herstelt binnen zes weken." | "Veel mensen herstellen **doorgaans** binnen enkele weken; dit verschilt per situatie." |

**Uitzondering:** feitelijke proces-informatie behoeft geen nuance ("u kunt zonder verwijzing een afspraak maken" — mits waar).

## Casuïstiek-eisen

Bij het noemen van patiënt- of cliëntverhalen:
- Geen namen, geboortedata of andere herleidbare gegevens (AVG + medisch beroepsgeheim)
- Geen specifieke locaties of afdelingen als die herleidbaar zijn
- Gezondheidstoestand generiek beschrijven, alleen met expliciete toestemming citeren

## Standaard-disclaimers

- "Deze informatie vervangt geen medisch advies. Raadpleeg bij klachten altijd een zorgprofessional."
- "Individuele resultaten kunnen afwijken."
- "Bij aanhoudende klachten: neem contact op met uw huisarts."

## Terminologie

- **Symptoom**: waarneembaar teken (mag benoemd worden)
- **Aandoening**: medisch gedefinieerde toestand (terughoudend benoemen)
- **Diagnose**: formele vaststelling door BIG-geregistreerde (nooit claimen zonder BIG-context)

## Klant-specifieke notities

_Vul hier regels toe die specifiek zijn voor deze klant._
