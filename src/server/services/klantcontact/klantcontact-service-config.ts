import type { GemeenteKlantcontactConfig } from './klantcontact-backend-types.ts';
import { zaakIdentificatieAlsReferentie } from './klantcontact-helpers.ts';
import type { ZaakVoorkeurZaakFrontend } from './klantcontact-profieldienst-types.ts';
import { getOpenZaakThemaId } from './klantcontact-thema-voorkeur.ts';
import { isEnabled } from '../../config/azure-appconfiguration.ts';
import { getFromEnv } from '../../helpers/env.ts';
import { logger } from '../../logging.ts';
import { leesSjablonen } from '../notifynl/notifynl-sjablonen.ts';
import { getOpenZaakConfig } from '../openzaak/openzaak-service-config.ts';

const themavoorkeurenActief = isEnabled('KLANT_CONTACT.themavoorkeuren');

export const featureToggle = {
  afspraken: isEnabled('KLANT_CONTACT.afspraken'),
  communicatievoorkeuren: isEnabled('KLANT_CONTACT.communicatievoorkeuren'),
  zaakvoorkeuren:
    !themavoorkeurenActief && isEnabled('KLANT_CONTACT.zaakvoorkeuren'),
  themavoorkeuren: themavoorkeurenActief,
};

export const KLANTCONTACT_BACKENDS = ['profielservice', 'openklant'] as const;
export type KlantcontactBackendNaam = (typeof KLANTCONTACT_BACKENDS)[number];
const DEFAULT_KLANTCONTACT_BACKEND: KlantcontactBackendNaam = 'profielservice';

// Leeg of niet gezet geeft de profielservice. Een onbekende waarde (een typefout) laat de BFF niet
// stilletjes op de standaard terugvallen, maar stopt bij het opstarten.
export function getKlantcontactBackendNaam(
  waarde: string | undefined = getFromEnv('BFF_KLANTCONTACT_BACKEND', false)
): KlantcontactBackendNaam {
  const naam = waarde?.trim().toLowerCase() || DEFAULT_KLANTCONTACT_BACKEND;

  if (!(KLANTCONTACT_BACKENDS as readonly string[]).includes(naam)) {
    throw new Error(
      `BFF_KLANTCONTACT_BACKEND heeft een onbekende waarde: "${naam}". Kies uit: ${KLANTCONTACT_BACKENDS.join(', ')}.`
    );
  }

  return naam as KlantcontactBackendNaam;
}

const BASE_ROUTE = '/services/klantcontact';

export const routes = {
  BASE: BASE_ROUTE,
  CONTACTGEGEVEN_VERIFY: `${BASE_ROUTE}/contactgegeven/verify`,
  CONTACTGEGEVEN_CREATE: `${BASE_ROUTE}/contactgegeven/create`,
  CONTACTGEGEVEN_DELETE: `${BASE_ROUTE}/contactgegeven/delete`,
  ZAAKVOORKEUR_SET: `${BASE_ROUTE}/zaakvoorkeur/set`,
  ZAAKVOORKEUR_DELETE: `${BASE_ROUTE}/zaakvoorkeur/delete`,
  THEMAVOORKEUR_SET: `${BASE_ROUTE}/themavoorkeur/set`,
  THEMAVOORKEUR_DELETE: `${BASE_ROUTE}/themavoorkeur/delete`,
} as const;

export const salesforceDataRequestConfig = {
  // contactmomenten and afspraken are fetched from the same API, so we can use the same config for both.
  url: getFromEnv('BFF_CONTACTMOMENTEN_BASE_URL'),
  headers: {
    apiKey: getFromEnv('BFF_ENABLEU_API_KEY'),
  },
};

// Meld ontbrekende sjablonen bij het opstarten. Zonder sleutel slaan we verzending over.
function getNotifyNlConfig() {
  const apiKey = getFromEnv('BFF_NOTIFYNL_API_KEY', false);

  if (!apiKey) {
    return undefined;
  }

  const baseUrl =
    getFromEnv('BFF_NOTIFYNL_BASE_URL', false) || 'https://api.notifynl.nl';
  const { sjablonen, problemen } = leesSjablonen(process.env);

  for (const probleem of problemen) {
    logger.error(`NotifyNL: ${probleem}`);
  }

  return { baseUrl, apiKey, sjablonen };
}

export function getAmsterdamKlantcontactConfig(): GemeenteKlantcontactConfig {
  return {
    profielservice: {
      url: getFromEnv('BFF_PROFIEL_API_BASE_URL'),
    },
    // Niet verplicht: alleen de `openklant`-backend en de zaakcontrole gebruiken deze configuratie.
    openKlant: {
      url: getFromEnv('BFF_OPENKLANT_BASE_URL', false),
      token: getFromEnv('BFF_OPENKLANT_TOKEN', false),
    },
    openZaak: getOpenZaakConfig(),
    notifyNl: getNotifyNlConfig(),
    verificatie: { secret: getFromEnv('BFF_VERIFICATION_SECRET', false) },
    zaakVoorkeur: {
      referentie: zaakIdentificatieAlsReferentie,
      kanalen: ['Email', 'Telefoonnummer'],
    },
    themaVoorkeurUitOpenZaak: getKlantcontactBackendNaam() === 'openklant',
  };
}

// Alle versies van een zaaktype gebruiken dezelfde scope. Ook zgw:check toont
// deze koppeling zodat een tester de referentie in OpenKlant kan controleren.
export function getOpenZaakScope(identificatie: string) {
  return { dienstverlenerNaam: 'openzaak', dienstNaam: identificatie };
}

export function getKlantcontactConfigVoorZaken(
  config: GemeenteKlantcontactConfig,
  zaken: ZaakVoorkeurZaakFrontend[]
) {
  const themaVoorkeur: Required<
    NonNullable<GemeenteKlantcontactConfig['themaVoorkeur']>
  > = {
    kanalen: {},
    scopes: {},
    titels: {},
  };

  // Alleen zaaktypen uit de eigen zaken van de gebruiker krijgen een keuze.
  for (const { zaaktype } of zaken) {
    if (zaaktype?.identificatie) {
      const themaId = getOpenZaakThemaId(zaaktype.identificatie);
      themaVoorkeur.titels[themaId] ??=
        zaaktype.omschrijving || zaaktype.identificatie;
      themaVoorkeur.kanalen[themaId] = ['Email', 'Sms'];
      themaVoorkeur.scopes[themaId] = getOpenZaakScope(zaaktype.identificatie);
    }
  }

  return { ...config, themaVoorkeur };
}
