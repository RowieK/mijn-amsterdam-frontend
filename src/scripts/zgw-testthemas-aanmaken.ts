/**
 * Zet op de testomgeving thema's met realistische namen klaar voor een testpersoon. Een thema op Mijn contact is een
 * zaaktype in Open Zaak. Het script maakt daarom in een catalogus van Open Zaak een paar zaaktypen aan (zoals
 * "Melding openbare ruimte"), en per zaaktype een paar zaken met het BSN als initiator.
 *
 * De zaaktypen blijven een concept. Open Zaak op de testomgeving accepteert zaken bij een concept, net als bij het
 * zaaktype "whitelisted", en de BFF toont ook een concept als thema. Een gepubliceerd zaaktype is niet meer te
 * verwijderen; een concept wel, als er geen zaken meer naar verwijzen. Elk zaaktype krijgt een roltype "initiator",
 * drie statustypen en een resultaattype. Mislukt een van die stappen, dan verwijdert het script het concept weer en
 * stopt het: de volgende zaaktypen zouden op dezelfde manier mislukken.
 *
 * De zaaktypen hebben een identificatie die begint met MA-TEST-. De OMC stuurt pas een bericht als er een status op een
 * zaak komt, en alleen als het zaaktype in zijn whitelist staat. Het script zet geen status. Twee keer draaien is veilig: een zaaktype met dezelfde identificatie (concept
 * of gepubliceerd) en een open zaak met dezelfde omschrijving worden hergebruikt.
 *
 * Gebruik
 * =======
 * pnpm zgw:testthemas-aanmaken --bsn=<bsn> --dry-run                     toont de catalogussen als er meer zijn
 * pnpm zgw:testthemas-aanmaken --bsn=<bsn> --catalogus=<url> --dry-run   laat zien wat het script zou doen
 * pnpm zgw:testthemas-aanmaken --bsn=<bsn> --catalogus=<url>             voert het uit
 *
 * Het script draait alleen in de ontwikkelomgeving en weigert het BSN van de OMC-producttests.
 */
import '../server/helpers/load-env.ts';

import { parseArgs } from 'node:util';

import {
  type ConfiguredOpenZaakConfig,
  type RoltypeSource,
  type TeMakenZaak,
  fetchAllePaginas,
  isConfigured,
  maakZakenAan,
  openZaakRequest,
  vandaag,
} from './zgw-openzaak-script-helpers.ts';
import {
  OMC_PRODUCTTEST_BSN,
  foutmelding,
  getAuth,
  regel,
} from './zgw-script-helpers.ts';
import { joinApiUrl } from '../server/helpers/zgw-api-helpers.ts';
import { fetchZakenVanGebruiker } from '../server/services/openzaak/openzaak-api-service.ts';
import {
  ROL_OMSCHRIJVING_GENERIEK_INITIATOR,
  getOpenZaakConfig,
} from '../server/services/openzaak/openzaak-service-config.ts';
import { IS_DEVELOPMENT } from '../universal/config/env.ts';

type TestThema = {
  identificatie: string; // maximaal 50 tekens
  omschrijving: string; // de titel van het thema op Mijn contact
  onderwerp: string;
  handelingInitiator: string; // maximaal 20 tekens
  initiator: string; // de omschrijving van het roltype, maximaal 20 tekens
  doorlooptijd: string; // ISO 8601-duur in dagen
  zaken: string[];
};

type ZaaktypeSource = {
  url: string;
  identificatie: string;
  omschrijving: string;
  concept: boolean;
  beginGeldigheid: string;
};

type CatalogusSource = {
  url: string;
  naam: string;
  domein: string;
};

type ThemaPlan = {
  thema: TestThema;
  zaaktype:
    { soort: 'aanmaken' } | { soort: 'bestaat'; url: string; concept: boolean };
  zaken: { omschrijving: string; bestaat: boolean }[];
};

type Plan = {
  bsn: string;
  catalogus: CatalogusSource;
  themas: ThemaPlan[];
};

const IDENTIFICATIE_PREFIX = 'MA-TEST-';
const TOELICHTING =
  'Aangemaakt door zgw:testthemas-aanmaken voor de koppeling met Mijn Amsterdam.';

const TEST_THEMAS: TestThema[] = [
  {
    identificatie: `${IDENTIFICATIE_PREFIX}MELDING-OPENBARE-RUIMTE`,
    omschrijving: 'Melding openbare ruimte',
    onderwerp: 'Openbare ruimte',
    handelingInitiator: 'Melden',
    initiator: 'Melder',
    doorlooptijd: 'P5D',
    zaken: [
      'Losliggende stoeptegels Dapperstraat',
      'Volle afvalcontainer Javaplein',
    ],
  },
  {
    identificatie: `${IDENTIFICATIE_PREFIX}PARKEERVERGUNNING`,
    omschrijving: 'Parkeervergunning voor bewoners',
    onderwerp: 'Parkeervergunning',
    handelingInitiator: 'Aanvragen',
    initiator: 'Aanvrager',
    doorlooptijd: 'P56D',
    zaken: [
      'Aanvraag parkeervergunning Oud-West',
      'Wijziging kenteken parkeervergunning',
    ],
  },
  {
    identificatie: `${IDENTIFICATIE_PREFIX}OMGEVINGSVERGUNNING`,
    omschrijving: 'Omgevingsvergunning',
    onderwerp: 'Omgevingsvergunning',
    handelingInitiator: 'Aanvragen',
    initiator: 'Aanvrager',
    doorlooptijd: 'P56D',
    zaken: [
      'Dakkapel plaatsen Ruysdaelkade',
      'Kozijnen vervangen Van Woustraat',
    ],
  },
  {
    identificatie: `${IDENTIFICATIE_PREFIX}BEZWAAR-WOZ`,
    omschrijving: 'Bezwaar WOZ-beschikking',
    onderwerp: 'WOZ-beschikking',
    handelingInitiator: 'Indienen',
    initiator: 'Bezwaarmaker',
    doorlooptijd: 'P42D',
    zaken: ['Bezwaar WOZ-waarde 2026', 'Bezwaar WOZ-waarde garagebox'],
  },
];

const STATUSTYPEN = [
  {
    omschrijving: 'Ontvangen',
    statustekst: 'Wij hebben uw verzoek ontvangen.',
  },
  { omschrijving: 'In behandeling', statustekst: 'Wij behandelen uw verzoek.' },
  {
    omschrijving: 'Afgehandeld',
    statustekst: 'Wij hebben uw verzoek afgehandeld.',
  },
];

// Hetzelfde procestype en dezelfde selectielijstklasse ("Ingericht", procestermijn nihil) als het zaaktype "test new"
// op de testomgeving. Open Zaak controleert dat de klasse bij het procestype van het zaaktype hoort.
const SELECTIELIJST = 'https://selectielijst.openzaak.nl/api/v1';
const SELECTIELIJST_PROCESTYPE = `${SELECTIELIJST}/procestypen/aa8aa2fd-b9c6-4e34-9a6c-58a677f60ea0`;
const SELECTIELIJST_KLASSE = `${SELECTIELIJST}/resultaten/afa30940-855b-4a7e-aa21-9e15a8078814`;
const RESULTAATTYPEOMSCHRIJVING = `${SELECTIELIJST}/resultaattypeomschrijvingen/7cb315fb-4f7b-4a43-aca1-e4522e4c73b3`;

// …/catalogi/api/v1/catalogussen/<uuid> geeft …/catalogi/api/v1.
function getCatalogiUrl(catalogus: string): string | null {
  const index = catalogus.indexOf('/catalogussen/');
  return /^https?:\/\//.test(catalogus) && index > 0
    ? catalogus.slice(0, index)
    : null;
}

// De Catalogi API van hetzelfde Open Zaak: …/zaken/api/v1/ geeft …/catalogi/api/v1/.
function getCatalogiUrlVanOpenZaak(config: ConfiguredOpenZaakConfig): string {
  return config.url.replace('/zaken/api/', '/catalogi/api/');
}

function checkInvoer(
  { bsn, catalogus }: { bsn?: string; catalogus?: string },
  openZaakUrl: string
) {
  return [
    !bsn && '--bsn ontbreekt',
    bsn && !/^\d{9}$/.test(bsn) && 'Een BSN heeft 9 cijfers',
    bsn === OMC_PRODUCTTEST_BSN &&
      `${OMC_PRODUCTTEST_BSN} gebruiken de producttests van de OMC. Kies een ander BSN.`,
    catalogus !== undefined &&
      !getCatalogiUrl(catalogus) &&
      '--catalogus moet de URL van een catalogus zijn (…/catalogi/api/v1/catalogussen/<uuid>)',
    // Het token van Open Zaak gaat alleen naar de host van Open Zaak.
    catalogus !== undefined &&
      getCatalogiUrl(catalogus) &&
      new URL(catalogus).host !== new URL(openZaakUrl).host &&
      '--catalogus moet bij hetzelfde Open Zaak horen als BFF_OPENZAAK_BASE_URL',
  ].filter((probleem): probleem is string => !!probleem);
}

// Zonder --catalogus gebruikt het script de enige catalogus. Zijn er meer, dan moet je er een kiezen.
async function kiesCatalogus(
  config: ConfiguredOpenZaakConfig,
  catalogus?: string
): Promise<CatalogusSource | CatalogusSource[]> {
  if (catalogus) {
    return openZaakRequest<CatalogusSource>(config, 'GET', catalogus);
  }

  const catalogussen = await fetchAllePaginas<CatalogusSource>(
    config,
    joinApiUrl(getCatalogiUrlVanOpenZaak(config), 'catalogussen'),
    {}
  );

  return catalogussen.length === 1 ? catalogussen[0] : catalogussen;
}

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

// Doet alleen GET-aanroepen.
async function maakPlan(
  config: ConfiguredOpenZaakConfig,
  {
    bsn,
    catalogus,
    themas = TEST_THEMAS,
  }: { bsn: string; catalogus: CatalogusSource; themas?: TestThema[] }
): Promise<Plan> {
  const catalogiUrl = getCatalogiUrl(catalogus.url);

  if (!catalogiUrl) {
    throw new Error(`Geen URL van een catalogus: ${catalogus.url}`);
  }

  // Dezelfde aanroep als de BFF: wat hier staat, ziet de testpersoon na het inloggen.
  const zaken = await fetchZakenVanGebruiker(config, getAuth({ bsn })!);

  if (zaken.status !== 'OK') {
    throw new Error(`Zaken van ${bsn} ophalen: ${foutmelding(zaken)}`);
  }

  const bestaandeOmschrijvingen = new Set(
    zaken.content
      .filter((zaak) => !zaak.einddatum)
      .map((zaak) => zaak.omschrijving)
  );

  const plannen: ThemaPlan[] = [];

  for (const thema of themas) {
    const zaaktypen = await fetchAllePaginas<ZaaktypeSource>(
      config,
      joinApiUrl(catalogiUrl, 'zaaktypen'),
      {
        catalogus: catalogus.url,
        identificatie: thema.identificatie,
        status: 'alles',
      }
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

  return { bsn, catalogus, themas: plannen };
}

function getZaaktypePayload(thema: TestThema, catalogus: string) {
  const datum = vandaag();

  return {
    identificatie: thema.identificatie,
    omschrijving: thema.omschrijving,
    omschrijvingGeneriek: thema.omschrijving,
    vertrouwelijkheidaanduiding: 'openbaar',
    doel: `Testzaaktype voor Mijn Amsterdam: ${thema.omschrijving}.`,
    aanleiding: `Een burger wil: ${thema.handelingInitiator.toLowerCase()} (${thema.onderwerp}).`,
    toelichting: TOELICHTING,
    indicatieInternOfExtern: 'extern',
    handelingInitiator: thema.handelingInitiator,
    onderwerp: thema.onderwerp,
    handelingBehandelaar: 'Behandelen',
    doorlooptijd: thema.doorlooptijd,
    opschortingEnAanhoudingMogelijk: false,
    verlengingMogelijk: false,
    trefwoorden: ['Mijn Amsterdam', 'test'],
    publicatieIndicatie: false,
    verantwoordingsrelatie: [],
    productenOfDiensten: [],
    selectielijstProcestype: SELECTIELIJST_PROCESTYPE,
    referentieproces: { naam: thema.omschrijving, link: '' },
    verantwoordelijke: 'Gemeente Amsterdam',
    beginGeldigheid: datum,
    versiedatum: datum,
    catalogus,
    besluittypen: [],
    deelzaaktypen: [],
    gerelateerdeZaaktypen: [],
  };
}

async function fetchInitiatorRoltype(
  config: ConfiguredOpenZaakConfig,
  catalogiUrl: string,
  zaaktype: string
): Promise<RoltypeSource | null> {
  const roltypen = await fetchAllePaginas<RoltypeSource>(
    config,
    joinApiUrl(catalogiUrl, 'roltypen'),
    // Het roltype van een concept is zelf ook een concept; zonder `status` geeft de API alleen definitieve typen.
    {
      zaaktype,
      omschrijvingGeneriek: ROL_OMSCHRIJVING_GENERIEK_INITIATOR,
      status: 'alles',
    }
  );

  return (
    roltypen.find(
      (roltype) =>
        roltype.omschrijvingGeneriek === ROL_OMSCHRIJVING_GENERIEK_INITIATOR
    ) ?? null
  );
}

async function verwijderConcept(
  config: ConfiguredOpenZaakConfig,
  zaaktype: string
): Promise<boolean> {
  try {
    await openZaakRequest(config, 'DELETE', zaaktype);
    return true;
  } catch {
    return false;
  }
}

// Het concept met een roltype, statustypen en een resultaattype. Mislukt een stap, dan verwijdert het script het
// concept; met het zaaktype verdwijnen ook de typen eronder.
async function maakZaaktype(
  config: ConfiguredOpenZaakConfig,
  catalogiUrl: string,
  catalogus: string,
  thema: TestThema
): Promise<{ zaaktype: string; roltype: RoltypeSource }> {
  const zaaktype = await openZaakRequest<ZaaktypeSource>(
    config,
    'POST',
    joinApiUrl(catalogiUrl, 'zaaktypen'),
    { data: getZaaktypePayload(thema, catalogus) }
  );

  let roltype: RoltypeSource;

  try {
    roltype = await openZaakRequest<RoltypeSource>(
      config,
      'POST',
      joinApiUrl(catalogiUrl, 'roltypen'),
      {
        data: {
          zaaktype: zaaktype.url,
          omschrijving: thema.initiator,
          omschrijvingGeneriek: ROL_OMSCHRIJVING_GENERIEK_INITIATOR,
        },
      }
    );

    for (const [index, statustype] of STATUSTYPEN.entries()) {
      await openZaakRequest(
        config,
        'POST',
        joinApiUrl(catalogiUrl, 'statustypen'),
        {
          data: {
            zaaktype: zaaktype.url,
            volgnummer: index + 1,
            informeren: true,
            ...statustype,
          },
        }
      );
    }

    await openZaakRequest(
      config,
      'POST',
      joinApiUrl(catalogiUrl, 'resultaattypen'),
      {
        data: {
          zaaktype: zaaktype.url,
          omschrijving: 'Afgehandeld',
          resultaattypeomschrijving: RESULTAATTYPEOMSCHRIJVING,
          selectielijstklasse: SELECTIELIJST_KLASSE,
          archiefnominatie: 'vernietigen',
          archiefactietermijn: 'P10Y',
          brondatumArchiefprocedure: {
            afleidingswijze: 'afgehandeld',
            datumkenmerk: '',
            einddatumBekend: false,
            objecttype: '',
            registratie: '',
            procestermijn: null,
          },
        },
      }
    );
  } catch (error) {
    const verwijderd = await verwijderConcept(config, zaaktype.url);

    throw new Error(
      `${(error as Error).message} Het concept is ${verwijderd ? 'weer verwijderd' : `niet verwijderd: ${zaaktype.url}`}.`
    );
  }

  return { zaaktype: zaaktype.url, roltype };
}

function toonPlan(plan: Plan) {
  regel(
    `Plan voor ${plan.bsn} in catalogus "${plan.catalogus.naam}" (${plan.catalogus.url}):`
  );
  plan.themas.forEach(({ thema, zaaktype, zaken }) => {
    regel(
      `  - thema "${thema.omschrijving}" (${thema.identificatie}): ${
        zaaktype.soort === 'aanmaken'
          ? 'zaaktype aanmaken (concept)'
          : `zaaktype bestaat al${zaaktype.concept ? ' (concept)' : ''}`
      }`
    );
    zaken.forEach(({ omschrijving, bestaat }) =>
      regel(
        `      ${bestaat ? 'zaak bestaat al' : 'zaak aanmaken'}: ${omschrijving}`
      )
    );
  });
}

async function voerPlanUit(
  config: ConfiguredOpenZaakConfig,
  plan: Plan
): Promise<{ aangemaakt: string[]; fouten: string[] }> {
  const catalogiUrl = getCatalogiUrl(plan.catalogus.url)!;
  const fouten: string[] = [];
  const zaken: TeMakenZaak[] = [];

  for (const { thema, zaaktype, zaken: themaZaken } of plan.themas) {
    let gekozen: { zaaktype: string; roltype: RoltypeSource | null };

    try {
      switch (zaaktype.soort) {
        case 'bestaat':
          gekozen = {
            zaaktype: zaaktype.url,
            roltype: await fetchInitiatorRoltype(
              config,
              catalogiUrl,
              zaaktype.url
            ),
          };
          break;
        case 'aanmaken':
          gekozen = await maakZaaktype(
            config,
            catalogiUrl,
            plan.catalogus.url,
            thema
          );
          regel(`  + zaaktype ${thema.identificatie}  ${thema.omschrijving}`);
          break;
      }
    } catch (error) {
      fouten.push(`${thema.identificatie}: ${(error as Error).message}`);
      regel(`  x zaaktype ${thema.identificatie}  ${thema.omschrijving}`);
      break;
    }

    const { roltype } = gekozen;

    if (!roltype) {
      fouten.push(`${thema.identificatie}: geen roltype "initiator".`);
      break;
    }

    themaZaken
      .filter(({ bestaat }) => !bestaat)
      .forEach(({ omschrijving }) =>
        zaken.push({ zaaktype: gekozen.zaaktype, roltype, omschrijving })
      );
  }

  const resultaat = await maakZakenAan(
    config,
    { bsn: plan.bsn, zaken },
    TOELICHTING
  );

  return {
    aangemaakt: resultaat.aangemaakt,
    fouten: [...fouten, ...resultaat.fouten],
  };
}

async function main() {
  const { values: args } = parseArgs({
    options: {
      bsn: { type: 'string' },
      catalogus: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
  });

  if (!IS_DEVELOPMENT) {
    regel('Dit script draait alleen in de ontwikkelomgeving.');
    process.exitCode = 1;
    return;
  }

  const config = getOpenZaakConfig();

  if (!isConfigured(config)) {
    regel(
      'FOUT BFF_OPENZAAK_BASE_URL, BFF_OPENZAAK_CLIENT_ID, BFF_OPENZAAK_JWT_SECRET of BFF_OPENZAAK_BRONORGANISATIE ontbreekt'
    );
    process.exitCode = 1;
    return;
  }

  const problemen = checkInvoer(args, config.url);

  if (problemen.length || !args.bsn) {
    problemen.forEach((probleem) => regel(`FOUT ${probleem}`));
    process.exitCode = 1;
    return;
  }

  try {
    const catalogus = await kiesCatalogus(config, args.catalogus);

    if (Array.isArray(catalogus)) {
      regel(
        `FOUT Er zijn ${catalogus.length} catalogussen. Kies er een met --catalogus=<url>:`
      );
      catalogus.forEach(({ naam, domein, url }) =>
        regel(`  ${naam} (${domein})  ${url}`)
      );
      process.exitCode = 1;
      return;
    }

    const plan = await maakPlan(config, { bsn: args.bsn, catalogus });
    toonPlan(plan);

    if (args['dry-run']) {
      regel('\nDry-run: er is niets geschreven.');
      return;
    }

    regel('');
    const { aangemaakt, fouten } = await voerPlanUit(config, plan);

    regel(
      `\n${aangemaakt.length} zaak/zaken aangemaakt met ${plan.bsn} als initiator.`
    );
    fouten.forEach((fout) => regel(`FOUT ${fout}`));
    regel(
      `\nControleer met: pnpm zgw:check --bsn=${plan.bsn}\nLog daarna in met het dev-account van dit BSN en ga naar Mijn contact.`
    );

    process.exitCode = fouten.length ? 1 : 0;
  } catch (error) {
    regel(`FOUT ${(error as Error).message}`);
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  await main();
}

export const forTesting = {
  TEST_THEMAS,
  checkInvoer,
  kiesCatalogus,
  maakPlan,
  voerPlanUit,
};
