# Realistische thema's op de testomgeving

Dit document beschrijft hoe het dev-account `lucaskluft_test` op Mijn contact thema's met een echte naam kreeg, zoals "Parkeervergunning voor bewoners", in plaats van alleen "test new" en "test zaaktype". Het laat de code zien die de lijst ophaalt, verandert en aanvult. Onderaan staan de zaaktypen die de OMC moet whitelisten om er een bericht via NotifyNL voor te sturen.

Uitgevoerd op 11 december 2026. Zie [mvp-koppeling-testomgeving.md](mvp-koppeling-testomgeving.md) voor de koppeling zelf en [omc.md](omc.md) voor hoe de OMC beslist of hij een bericht stuurt.

## Wat een thema is

Een thema op Mijn contact is een **zaaktype in OpenZaak**, niet iets in OpenKlant. OpenKlant bewaart alleen per zaak het gekozen adres (`referentie = zaak.identificatie`).

```
OpenZaak: zaken van de burger + hun zaaktype
   → BFF: fetchZaakVoorkeurZaken        (klantcontact-helpers.ts)
   → frontend: useZaakVoorkeurThemas     (één rij per zaaktype)
   → tabel "Communicatievoorkeuren" op Mijn contact
```

Een burger ziet een thema alleen als die **initiator is van een open zaak** met dat zaaktype. Een zaaktype in de catalogus is dus niet genoeg: er moeten zaken bij komen met het BSN van de testpersoon als initiator.

## Wat er al op de testomgeving stond

| Catalogus | Domein | Zaaktypen |
|---|---|---|
| `test` | `TESTA` | 642 |
| `Worth Test Catalog` | `TEST` | 11 |

Van de 653 zaaktypen zijn er 6 definitief ("test" en "test new") en 647 een concept, vrijwel allemaal "test zaaktype". Vier hebben een echte naam. Ze staan in `Worth Test Catalog` en zijn op 25 november 2026 aangemaakt met `zgw:testthemas-aanmaken`:

| Identificatie | Thema op Mijn contact | Initiator | Statustypen (alle `informeren = true`) |
|---|---|---|---|
| `MA-TEST-MELDING-OPENBARE-RUIMTE` | Melding openbare ruimte | Melder | 1 Ontvangen, 2 In behandeling, 3 Afgehandeld |
| `MA-TEST-PARKEERVERGUNNING` | Parkeervergunning voor bewoners | Aanvrager | idem |
| `MA-TEST-OMGEVINGSVERGUNNING` | Omgevingsvergunning | Aanvrager | idem |
| `MA-TEST-BEZWAAR-WOZ` | Bezwaar WOZ-beschikking | Bezwaarmaker | idem |

Die zaaktypen hadden alleen zaken voor BSN `999973794` (account `lucas-test-account`, `ZAAK-2026-0000000182` t/m `…0189`), niet voor `lucaskluft_test`.

`pnpm zgw:check --zaaktypen` toont deze vier niet. De Catalogi API geeft zonder `status=alles` alleen definitieve zaaktypen, en de vier zijn concepten. Ze werken wel: OpenZaak accepteert zaken bij een concept en de BFF toont het concept als thema.

## Stappen

### 1. Het BSN van het dev-account opzoeken

Het BSN staat in `MA_TEST_ACCOUNTS` in `.env.local`. Draait de BFF, dan kun je het opvragen zonder dat bestand te openen:

```sh
curl -s http://localhost:5000/api/v1/test-accounts/digid | tr ',' '\n' | grep lucaskluft
# lucaskluft_test=534730103
```

`534730103` is dezelfde testpersoon als in [mvp-koppeling-testomgeving.md](mvp-koppeling-testomgeving.md).

### 2. Het script op deze branch zetten

`zgw:testthemas-aanmaken` stond alleen op `hva/koppeling-openzaak-openklant-opennotificaties`, en het stond op geen enkele branch in `package.json`. Overgenomen met:

```sh
git checkout hva/koppeling-openzaak-openklant-opennotificaties -- \
  src/scripts/zgw-openzaak-script-helpers.ts \
  src/scripts/zgw-testthemas-aanmaken.ts \
  src/scripts/zgw-testthemas-aanmaken.test.ts
```

En in `package.json`:

```json
"zgw:testthemas-aanmaken": "ts-node ./src/scripts/zgw-testthemas-aanmaken.ts",
```

De bestanden waar het script van afhangt (`zgw-api-helpers.ts`, `openzaak-api-service.ts`, `openzaak-service-config.ts`, `openzaak-types.ts`, `zgw-script-helpers.ts`) zijn op beide branches gelijk. De tests slagen (13/13):

```sh
CI=1 pnpm run bff-api:test:dirs src/scripts/zgw-testthemas-aanmaken.test.ts -- --run --reporter=verbose
```

### 3. Dry-run

Er zijn twee catalogussen, dus `--catalogus` is verplicht. Kies `Worth Test Catalog`: daar staan de vier zaaktypen.

```sh
pnpm zgw:testthemas-aanmaken --bsn=534730103 \
  --catalogus=https://openzaak.test.notifynl.nl/catalogi/api/v1/catalogussen/34061b3c-cc85-4572-ba27-e286c279fb40 \
  --dry-run
```

```
Plan voor 534730103 in catalogus "Worth Test Catalog" (…):
  - thema "Melding openbare ruimte" (MA-TEST-MELDING-OPENBARE-RUIMTE): zaaktype bestaat al (concept)
      zaak aanmaken: Losliggende stoeptegels Dapperstraat
      zaak aanmaken: Volle afvalcontainer Javaplein
  - thema "Parkeervergunning voor bewoners" (MA-TEST-PARKEERVERGUNNING): zaaktype bestaat al (concept)
  …
Dry-run: er is niets geschreven.
```

Alle vier de zaaktypen bestaan al en worden hergebruikt. Het script maakt alleen zaken.

### 4. Uitvoeren

Hetzelfde commando zonder `--dry-run`:

```
  + ZAAK-2026-0000000190  Losliggende stoeptegels Dapperstraat
  + ZAAK-2026-0000000191  Volle afvalcontainer Javaplein
  + ZAAK-2026-0000000192  Aanvraag parkeervergunning Oud-West
  + ZAAK-2026-0000000193  Wijziging kenteken parkeervergunning
  + ZAAK-2026-0000000194  Dakkapel plaatsen Ruysdaelkade
  + ZAAK-2026-0000000195  Kozijnen vervangen Van Woustraat
  + ZAAK-2026-0000000196  Bezwaar WOZ-waarde 2026
  + ZAAK-2026-0000000197  Bezwaar WOZ-waarde garagebox

8 zaak/zaken aangemaakt met 534730103 als initiator.
```

Nog een keer draaien kan geen kwaad: een open zaak met dezelfde omschrijving wordt overgeslagen.

### 5. Controleren

```sh
pnpm zgw:check --bsn=534730103
```

Dit toont bij OpenZaak de zaken van het BSN per thema, met dezelfde servicecode als de BFF. Ook via de BFF zelf gecontroleerd: na het inloggen als `lucaskluft_test` geeft `GET /api/v1/services/all` bij `KLANT_CONTACT.content.communicatievoorkeuren.zaken` de vier nieuwe thema's met elk twee zaken.

## De code

### Ophalen

**BFF: de zaken van de ingelogde burger.** `src/server/services/openzaak/openzaak-api-service.ts` (`fetchZakenVanGebruiker`). Het filter op BSN kijkt naar alle rollen van een zaak. Daarom komen de rollen mee en controleert de BFF zelf dat de burger de initiator is:

```ts
params: {
  bronorganisatie: config.bronorganisatie,
  rol__betrokkeneIdentificatie__natuurlijkPersoon__inpBsn: profile.id,
  rol__omschrijvingGeneriek: ROL_OMSCHRIJVING_GENERIEK_INITIATOR,
  expand: 'rollen',
},
// …
const zaken = await requestAllPages<ZaakMetRollenSource>(apiConfig);
// …
return apiSuccessResult(
  zaken.content.filter(
    (zaak) =>
      zaak.bronorganisatie === config.bronorganisatie &&
      (zaak._expand?.rollen ?? []).some((rol) => rolIsVanProfiel(rol, profile))
  )
);
```

**BFF: het zaaktype van elke zaak.** `src/server/services/klantcontact/klantcontact-helpers.ts` (`fetchZaakVoorkeurZaken`). Per zaaktype-URL één aanroep naar de Catalogi API, alleen voor open zaken:

```ts
export async function fetchZaakVoorkeurZaken(openZaak, authProfileAndToken) {
  const zaken = await fetchZakenVanGebruiker(openZaak, authProfileAndToken);

  if (zaken.status !== 'OK') {
    return zaken;
  }

  const zaaktypen = await fetchZaaktypen(
    openZaak,
    zaken.content.filter(isOpenZaak).map((zaak) => zaak.zaaktype)
  );

  // Per zaak: { zaakIdentificatie, omschrijving, zaaktype: { identificatie, omschrijving } | null }
  return toZaakVoorkeurZaken(zaken, zaaktypen);
}
```

**Script: wat er al is.** `src/scripts/zgw-testthemas-aanmaken.ts` (`maakPlan`). Doet alleen GET-aanroepen. Het haalt de zaken op met dezelfde functie als de BFF, en zoekt per thema het zaaktype op identificatie. `status: 'alles'` is nodig, anders ziet het script de concepten niet:

```ts
// Dezelfde aanroep als de BFF: wat hier staat, ziet de testpersoon na het inloggen.
const zaken = await fetchZakenVanGebruiker(config, getAuth({ bsn })!);

const bestaandeOmschrijvingen = new Set(
  zaken.content.filter((zaak) => !zaak.einddatum).map((zaak) => zaak.omschrijving)
);

for (const thema of themas) {
  const zaaktypen = await fetchAllePaginas<ZaaktypeSource>(
    config,
    joinApiUrl(catalogiUrl, 'zaaktypen'),
    { catalogus: catalogus.url, identificatie: thema.identificatie, status: 'alles' }
  );

  plannen.push({
    thema,
    zaaktype: getZaaktypeActie(zaaktypen),
    zaken: thema.zaken.map((omschrijving) => ({
      omschrijving,
      bestaat: bestaandeOmschrijvingen.has(omschrijving),
    })),
  });
}
```

`fetchAllePaginas` (`src/scripts/zgw-openzaak-script-helpers.ts`) volgt `next` tot de laatste pagina, met een grens van 20 pagina's.

### Veranderen

**Script: hergebruiken of aanmaken.** `getZaaktypeActie` kiest een bestaand zaaktype als dat er is, het liefst een gepubliceerde versie, en anders de nieuwste. Alleen als er geen is, maakt het script er een aan. Een zaak met dezelfde omschrijving slaat het over (`bestaat: true`). Daardoor kan het script veilig vaker draaien:

```ts
function getZaaktypeActie(zaaktypen: ZaaktypeSource[]): ThemaPlan['zaaktype'] {
  const nieuwste = zaaktypen.toSorted((a, b) =>
    b.beginGeldigheid.localeCompare(a.beginGeldigheid)
  );
  const gepubliceerd = nieuwste.find((zaaktype) => !zaaktype.concept);

  const bestaand = gepubliceerd ?? nieuwste[0];

  return bestaand
    ? { soort: 'bestaat', url: bestaand.url, concept: bestaand.concept }
    : { soort: 'aanmaken' };
}
```

**Frontend: zaken worden thema's.** `src/client/apps/bob/pages/Thema/KlantContact/Communicatievoorkeuren/useZaakVoorkeurThemas.ts`. De BFF kent geen thema's. De hook groepeert de zaken op `zaaktype.identificatie`, zodat versies van een zaaktype onder één thema vallen. De titel is de omschrijving van het zaaktype. Een zaak zonder bekend zaaktype komt onder "Zaken":

```ts
openZaakZaken.forEach(({ zaakIdentificatie, omschrijving, zaaktype }) => {
  const id = zaaktype
    ? `${OPENZAAK_ZAKEN_THEMA_ID}_${zaaktype.identificatie}`
    : OPENZAAK_ZAKEN_THEMA_ID;
  const thema = themas.get(id) ?? {
    id,
    title: zaaktype?.omschrijving ?? OPENZAAK_ZAKEN_THEMA_TITLE,
    route: klantContactThemaConfig.route.path,
    zaken: [],
  };

  thema.zaken.push({ zaakIdentificatie, omschrijving });
  themas.set(id, thema);
});
```

**De lijst met thema's aanpassen.** De thema's en zaken staan in `TEST_THEMAS` in `zgw-testthemas-aanmaken.ts`. Een thema toevoegen is een element erbij met een nieuwe identificatie (prefix `MA-TEST-`, maximaal 50 tekens):

```ts
{
  identificatie: `${IDENTIFICATIE_PREFIX}PARKEERVERGUNNING`, // = MA-TEST-PARKEERVERGUNNING
  omschrijving: 'Parkeervergunning voor bewoners',           // de titel van het thema op Mijn contact
  onderwerp: 'Parkeervergunning',
  handelingInitiator: 'Aanvragen',                           // maximaal 20 tekens
  initiator: 'Aanvrager',                                    // omschrijving van het roltype, maximaal 20 tekens
  doorlooptijd: 'P56D',
  zaken: [
    'Aanvraag parkeervergunning Oud-West',
    'Wijziging kenteken parkeervergunning',
  ],
},
```

Een andere `omschrijving` bij een bestaande identificatie verandert het zaaktype in OpenZaak niet, want het script hergebruikt het. Kies dan een nieuwe identificatie. Een nieuwe omschrijving bij `zaken` geeft bij de volgende run een extra zaak.

### Toevoegen

**Een zaaktype (alleen als het nog niet bestaat).** `maakZaaktype` maakt een concept met alles wat de OMC en Mijn Amsterdam nodig hebben: een roltype "initiator", drie statustypen met `informeren: true` en een resultaattype. Mislukt een stap, dan verwijdert het script het concept weer:

```ts
const zaaktype = await openZaakRequest<ZaaktypeSource>(
  config, 'POST', joinApiUrl(catalogiUrl, 'zaaktypen'),
  { data: getZaaktypePayload(thema, catalogus) }
);

try {
  roltype = await openZaakRequest<RoltypeSource>(
    config, 'POST', joinApiUrl(catalogiUrl, 'roltypen'),
    { data: { zaaktype: zaaktype.url, omschrijving: thema.initiator,
              omschrijvingGeneriek: ROL_OMSCHRIJVING_GENERIEK_INITIATOR } }
  );

  for (const [index, statustype] of STATUSTYPEN.entries()) {
    await openZaakRequest(config, 'POST', joinApiUrl(catalogiUrl, 'statustypen'), {
      data: { zaaktype: zaaktype.url, volgnummer: index + 1, informeren: true, ...statustype },
    });
  }

  await openZaakRequest(config, 'POST', joinApiUrl(catalogiUrl, 'resultaattypen'), { data: { … } });
} catch (error) {
  const verwijderd = await verwijderConcept(config, zaaktype.url);
  // …
}
```

**Een zaak met de testpersoon als initiator.** `maakZakenAan` in `src/scripts/zgw-openzaak-script-helpers.ts`. Per zaak twee aanroepen naar de Zaken API: eerst de zaak, dan de rol met het BSN. Een fout bij één zaak stopt de rest niet:

```ts
zaak = await openZaakRequest<ZaakSource>(config, 'POST', joinApiUrl(config.url, 'zaken'), {
  data: {
    bronorganisatie: config.bronorganisatie,
    verantwoordelijkeOrganisatie: config.bronorganisatie,
    zaaktype,
    startdatum,
    omschrijving,
    toelichting,
  },
});

await openZaakRequest(config, 'POST', joinApiUrl(config.url, 'rollen'), {
  data: {
    zaak: zaak.url,
    betrokkeneType: 'natuurlijk_persoon',
    roltype: roltype.url,
    roltoelichting: ROLTOELICHTING,
    betrokkeneIdentificatie: { inpBsn: bsn },
  },
});
```

Mislukt de rol, dan staat er een zaak zonder initiator. Die ziet niemand in Mijn Amsterdam, en het script meldt het met de identificatie.

`openZaakRequest` zet bij elke aanroep een nieuwe JWT in de header (`createZgwJwt`), en bij een POST ook `Content-Crs: EPSG:4326`, want de Zaken API vraagt daarom.

## Resultaat: de thema's van `lucaskluft_test`

| Thema op Mijn contact | Zaaktype | Zaken |
|---|---|---|
| Bezwaar WOZ-beschikking | `MA-TEST-BEZWAAR-WOZ` | `ZAAK-2026-0000000196` Bezwaar WOZ-waarde 2026<br>`ZAAK-2026-0000000197` Bezwaar WOZ-waarde garagebox |
| Melding openbare ruimte | `MA-TEST-MELDING-OPENBARE-RUIMTE` | `ZAAK-2026-0000000190` Losliggende stoeptegels Dapperstraat<br>`ZAAK-2026-0000000191` Volle afvalcontainer Javaplein |
| Omgevingsvergunning | `MA-TEST-OMGEVINGSVERGUNNING` | `ZAAK-2026-0000000194` Dakkapel plaatsen Ruysdaelkade<br>`ZAAK-2026-0000000195` Kozijnen vervangen Van Woustraat |
| Parkeervergunning voor bewoners | `MA-TEST-PARKEERVERGUNNING` | `ZAAK-2026-0000000192` Aanvraag parkeervergunning Oud-West<br>`ZAAK-2026-0000000193` Wijziging kenteken parkeervergunning |
| test new | `1` | `ZAAK-2026-0000000172` t/m `…0178` (al aanwezig) |
| test zaaktype | `whitelisted` | `ZAAK-2026-0000000162`, `…0166` (al aanwezig) |

## Whitelist voor de OMC

De OMC stuurt alleen een bericht als `zaaktype.identificatie` in de whitelist van het scenario staat. Hij kijkt naar de identificatie, niet naar de URL of de uuid van het zaaktype. Aan te vragen bij de beheerder van de testomgeving, voor alle drie de scenario's:

```
ZGW_WHITELIST_ZAAKCREATE_IDS  += MA-TEST-MELDING-OPENBARE-RUIMTE,MA-TEST-PARKEERVERGUNNING,MA-TEST-OMGEVINGSVERGUNNING,MA-TEST-BEZWAAR-WOZ
ZGW_WHITELIST_ZAAKUPDATE_IDS  += (dezelfde vier)
ZGW_WHITELIST_ZAAKCLOSE_IDS   += (dezelfde vier)
```

| Identificatie | Zaaktype in OpenZaak |
|---|---|
| `MA-TEST-MELDING-OPENBARE-RUIMTE` | `…/catalogi/api/v1/zaaktypen/84ece04b-3c44-4840-8309-3b245dde4251` |
| `MA-TEST-PARKEERVERGUNNING` | `…/catalogi/api/v1/zaaktypen/e153792d-3996-41f2-94d8-55c52c239d34` |
| `MA-TEST-OMGEVINGSVERGUNNING` | `…/catalogi/api/v1/zaaktypen/fe67c5db-fe8f-444c-bde3-c5aea15344f0` |
| `MA-TEST-BEZWAAR-WOZ` | `…/catalogi/api/v1/zaaktypen/74191671-0662-4f3e-ade4-21e5c3e28385` |

Welke status welk scenario start:

| Status | Volgnummer | Scenario van de OMC | Whitelist |
|---|---|---|---|
| Ontvangen | 1 | Zaak aangemaakt | `ZGW_WHITELIST_ZAAKCREATE_IDS` |
| In behandeling | 2 | Zaak gewijzigd | `ZGW_WHITELIST_ZAAKUPDATE_IDS` |
| Afgehandeld | 3 (eindstatus) | Zaak afgesloten | `ZGW_WHITELIST_ZAAKCLOSE_IDS` |

Na de whitelist is er nog iets nodig voor een bericht:

- **Er moet een status op de zaak komen.** Het script zet geen status, en de nieuwe zaken hebben er nog geen. Een nieuwe zaak alleen start geen scenario: de OMC reageert op een nieuwe status (`resource = status`, `actie = create`). Iemand moet de status zetten: de beheerder, of wij met het recht `zaken.statussen.toevoegen` (zie [Openstaande aanvragen](mvp-koppeling-testomgeving.md#openstaande-aanvragen)).
- **`informeren = true`** staat al op alle drie de statustypen.
- **Concept.** De vier zaaktypen zijn concepten. Bij het concept `whitelisted` werkte de OMC wel (`ZAAK-2026-0000000162`, 10 november), dus dat is waarschijnlijk geen probleem. Voor de `MA-TEST`-zaaktypen is het niet getest.
- **Ook voor de andere testpersoon.** De whitelist geldt voor alle zaken van deze zaaktypen, dus ook voor `ZAAK-2026-0000000182` t/m `…0189` van `999973794` (`lucas-test-account`). Die krijgt pas een bericht als iemand op die zaken een status zet.

## Om op te letten

- **De testomgeving is gedeeld.** Het script schrijft echte zaken in OpenZaak en ruimt niets op. Zaken verwijderen vraagt het recht `zaken.verwijderen`. Een concept-zaaktype is alleen te verwijderen als er geen zaken meer naar verwijzen.
- **Het script draait alleen in de ontwikkelomgeving** en weigert BSN `999993653` (producttests van de OMC).
- **De naam van het dev-account** is `lucaskluft_test`, met een underscore. Inloggen: `http://localhost:5000/api/v1/auth/digid/login?username=lucaskluft_test`.
