import { createHash } from 'node:crypto';

import { HttpStatusCode } from 'axios';

import type {
  CreateContactgegevenOptions,
  GemeenteKlantcontactConfig,
  ProfielserviceBackend,
  VerifyVerificationRequestProps,
} from './klantcontact-backend-types.ts';
import {
  fetchZaakVoorkeurZaken,
  getIdentificatieType,
  transformContactgegevenSource,
} from './klantcontact-helpers.ts';
import type {
  DigitaalAdresPayloadSource,
  DigitaalAdresSource,
  PartijSource,
} from './klantcontact-openklant-types.ts';
import type {
  ContactGegevenScopeSource,
  ContactgegevenFrontend,
  ContactgegevenSource,
  ContactgegevenType,
  DienstverlenerSource,
  VerifyVerificationRequestResponse,
} from './klantcontact-profieldienst-types.ts';
import { normalizeTelefoonnummer } from './klantcontact-profieldienst.ts';
import {
  createVerificatieDienst,
  notConfiguredResult as verificatieNotConfiguredResult,
  type VerificatieDienst,
} from './klantcontact-verificatie.ts';
import {
  apiErrorResult,
  apiSuccessResult,
  type ApiResponse,
} from '../../../universal/helpers/api.ts';
import type { AuthProfileAndToken } from '../../auth/auth-types.ts';
import { getCustomApiConfig } from '../../helpers/source-api-helpers.ts';
import { requestData } from '../../helpers/source-api-request.ts';
import { joinApiUrl, requestAllPages } from '../../helpers/zgw-api-helpers.ts';
import {
  createNotifyNlClient,
  type NotifyClient,
} from '../notifynl/notifynl-client.ts';
import { zaakIsVanGebruiker as zaakIsVanGebruikerInOpenZaak } from '../openzaak/openzaak-api-service.ts';

type OpenKlantConfig = NonNullable<GemeenteKlantcontactConfig['openKlant']>;
type ConfiguredOpenKlantConfig = { url: string; token: string };

const DEFAULT_DIENSTVERLENER = 'openklant';
const THEMA_REFERENTIE_PREFIX = 'THEMA_';
const THEMA_REFERENTIE_PATTERN = new RegExp(
  `^${THEMA_REFERENTIE_PREFIX}[A-Za-z0-9_-]{43}$`
);

// OpenKlant bewaart de scope in de referentie. Met de base64url-hash past elk zaaktype binnen de limiet van 50 tekens.
function getThemaReferentie({
  dienstverlenerNaam,
  dienstNaam,
}: ContactGegevenScopeSource): string {
  const hash = createHash('sha256')
    .update(JSON.stringify([dienstverlenerNaam, dienstNaam]))
    .digest('base64url');

  return `${THEMA_REFERENTIE_PREFIX}${hash}`;
}

// Hoe Open Klant een BSN of KVK-nummer van een partij vastlegt (`partijIdentificatoren`).
const PARTIJ_IDENTIFICATOR_BY_PROFILE_TYPE: Record<
  ProfileType,
  { codeObjecttype: string; codeSoortObjectId: string }
> = {
  private: { codeObjecttype: 'natuurlijk_persoon', codeSoortObjectId: 'bsn' },
  'private-attributes': {
    codeObjecttype: 'natuurlijk_persoon',
    codeSoortObjectId: 'bsn',
  },
  commercial: {
    codeObjecttype: 'niet_natuurlijk_persoon',
    codeSoortObjectId: 'kvk_nummer',
  },
};

const SOORT_DIGITAAL_ADRES_BY_TYPE: Partial<
  Record<ContactgegevenType, DigitaalAdresPayloadSource['soortDigitaalAdres']>
> = {
  Email: 'email',
  Telefoonnummer: 'telefoonnummer',
};

const TYPE_BY_SOORT_DIGITAAL_ADRES: Partial<
  Record<DigitaalAdresSource['soortDigitaalAdres'], ContactgegevenType>
> = {
  email: 'Email',
  telefoonnummer: 'Telefoonnummer',
};

function isConfigured(
  config: OpenKlantConfig
): config is ConfiguredOpenKlantConfig {
  return !!config.url && !!config.token;
}

function notConfiguredResult() {
  return apiErrorResult(
    'Open Klant is niet geconfigureerd',
    null,
    HttpStatusCode.ServiceUnavailable
  );
}

function getHeaders({ token }: ConfiguredOpenKlantConfig) {
  return {
    Authorization: `Token ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

// Een DigitaalAdres heeft geen aanmaak- of wijzigingsdatum, dus `createdAt` is leeg. De verificatiedatum is de
// datum van de laatste validatie en staat in `lastUpdated`, zodat de frontend die kan tonen.
// `overig` (geen e-mail of telefoon) heeft geen equivalent in de frontend en wordt overgeslagen.
function toContactgegevenSource(
  digitaalAdres: DigitaalAdresSource
): ContactgegevenSource | null {
  const type = TYPE_BY_SOORT_DIGITAAL_ADRES[digitaalAdres.soortDigitaalAdres];

  if (!type) {
    return null;
  }

  return {
    id: digitaalAdres.uuid,
    type,
    waarde: digitaalAdres.adres,
    isGeverifieerd: !!digitaalAdres.verificatieDatum,
    isDefault: !!digitaalAdres.isStandaardAdres,
    referentie: digitaalAdres.referentie || null,
    createdAt: null,
    lastUpdated: digitaalAdres.verificatieDatum ?? null,
    scopes: [],
  };
}

function toContactgegevenFrontend(
  digitaalAdres: DigitaalAdresSource,
  contactgegevenType: ContactgegevenType
): ContactgegevenFrontend {
  return transformContactgegevenSource(
    toContactgegevenSource(digitaalAdres),
    contactgegevenType
  );
}

export function getDigitaleAdressen(
  partij: PartijSource
): DigitaalAdresSource[] {
  return (
    partij._expand?.digitaleAdressen ?? partij._expand?.digitale_adressen ?? []
  );
}

// De filters van Open Klant negeren onbekende queryparameters. Daarom controleren we zelf dat de partij echt
// bij de ingelogde gebruiker hoort: een partij van iemand anders mag nooit het uitgangspunt van een wijziging zijn.
function partijHoortBijProfiel(
  partij: PartijSource,
  profile: AuthProfileAndToken['profile']
): boolean {
  const { codeObjecttype, codeSoortObjectId } =
    PARTIJ_IDENTIFICATOR_BY_PROFILE_TYPE[profile.profileType];

  return !!partij.partijIdentificatoren?.some(
    ({ partijIdentificator }) =>
      partijIdentificator.codeObjecttype === codeObjecttype &&
      partijIdentificator.codeSoortObjectId === codeSoortObjectId &&
      partijIdentificator.objectId === profile.id
  );
}

// Geeft de partij van de ingelogde gebruiker, inclusief de digitale adressen, of `null` als er geen partij is.
// Ook gebruikt door het seedscript (zgw:seed).
export async function fetchPartij(
  config: OpenKlantConfig,
  authProfileAndToken: AuthProfileAndToken
): Promise<ApiResponse<PartijSource | null>> {
  if (!isConfigured(config)) {
    return notConfiguredResult();
  }

  const { profile } = authProfileAndToken;

  if (!profile.id) {
    return apiErrorResult(
      'Geen identificatie van de gebruiker',
      null,
      HttpStatusCode.BadRequest
    );
  }

  const { codeObjecttype, codeSoortObjectId } =
    PARTIJ_IDENTIFICATOR_BY_PROFILE_TYPE[profile.profileType];

  const apiConfig = getCustomApiConfig(
    { url: config.url },
    {
      method: 'GET',
      headers: getHeaders(config),
      params: {
        partijIdentificator__objectId: profile.id,
        partijIdentificator__codeObjecttype: codeObjecttype,
        partijIdentificator__codeSoortObjectId: codeSoortObjectId,
        expand: 'digitaleAdressen',
      },
      formatUrl: ({ url }) => joinApiUrl(String(url), 'partijen'),
      enableCache: false,
    }
  );

  // Alle pagina's: negeert Open Klant een filter, dan kan de partij van de gebruiker op een latere pagina staan.
  const response = await requestAllPages<PartijSource>(apiConfig);

  if (response.status !== 'OK') {
    return response;
  }

  const partijen = response.content.filter((partij) =>
    partijHoortBijProfiel(partij, profile)
  );

  if (partijen.length > 1) {
    return apiErrorResult(
      'Meerdere partijen gevonden voor dezelfde identificatie',
      null,
      HttpStatusCode.Conflict
    );
  }

  const partij = partijen[0] ?? null;

  // Staan er adressen op de partij, maar kwamen ze niet mee, dan zouden we ten onrechte een lege lijst tonen.
  if (partij && !partij._expand && partij.digitaleAdressen?.length) {
    return apiErrorResult(
      'De digitale adressen van de partij konden niet worden opgehaald',
      null,
      HttpStatusCode.BadGateway
    );
  }

  return apiSuccessResult(partij);
}

async function fetchContactgegevens(
  config: OpenKlantConfig,
  authProfileAndToken: AuthProfileAndToken,
  dienstPerThemaReferentie: ReadonlyMap<string, string>
): Promise<ApiResponse<ContactgegevenSource[]>> {
  const partij = await fetchPartij(config, authProfileAndToken);

  if (partij.status !== 'OK') {
    return partij;
  }

  if (!partij.content) {
    return apiSuccessResult([]);
  }

  const { profile } = authProfileAndToken;
  const partijIdentificatie = {
    identificatieType: getIdentificatieType(profile.profileType),
    identificatieNummer: profile.id,
  };
  const contactgegevens = getDigitaleAdressen(partij.content)
    .map((digitaalAdres) => {
      const contactgegeven = toContactgegevenSource(digitaalAdres);
      const referentie = contactgegeven?.referentie;

      if (!referentie || !THEMA_REFERENTIE_PATTERN.test(referentie)) {
        return contactgegeven;
      }

      const dienstNaam = dienstPerThemaReferentie.get(referentie);

      // Een uitgeschakeld thema verschijnt ook niet tussen de standaard- of zaakadressen.
      if (!dienstNaam) {
        return null;
      }

      return {
        ...contactgegeven,
        referentie: null,
        scopes: [
          {
            partij: partijIdentificatie,
            dienst: { id: dienstNaam, beschrijving: dienstNaam },
          },
        ],
      };
    })
    .filter((contactgegeven) => contactgegeven !== null);

  return apiSuccessResult(contactgegevens);
}

// Open Klant kent geen verificatie van een adres, alleen een `verificatieDatum`. Een zaakadres met dezelfde waarde
// als een al geverifieerd adres van dezelfde partij erft die datum. Anders is het nieuwe adres ongeverifieerd.
// Bij een telefoonnummer of e-mailadres dat nog niet geverifieerd is, wordt eerst een code per sms of e-mail
// verstuurd (zie verifyContactgegeven).
async function createContactgegeven(
  config: OpenKlantConfig,
  verificatie: VerificatieDienst | null,
  authProfileAndToken: AuthProfileAndToken,
  contactgegevenType: ContactgegevenType,
  contactgegevenWaarde: string,
  { referentie, scope, isDefault = true }: CreateContactgegevenOptions = {}
): Promise<ApiResponse<ContactgegevenFrontend>> {
  if (!isConfigured(config)) {
    return notConfiguredResult();
  }

  const soortDigitaalAdres = SOORT_DIGITAAL_ADRES_BY_TYPE[contactgegevenType];

  if (!soortDigitaalAdres) {
    return apiErrorResult(
      'Dit type contactgegeven wordt niet ondersteund door Open Klant',
      null,
      HttpStatusCode.BadRequest
    );
  }

  const adres =
    contactgegevenType === 'Telefoonnummer'
      ? normalizeTelefoonnummer(contactgegevenWaarde)
      : apiSuccessResult(contactgegevenWaarde);

  if (adres.status !== 'OK') {
    return adres;
  }

  const partij = await fetchPartij(config, authProfileAndToken);

  if (partij.status !== 'OK') {
    return partij;
  }

  if (!partij.content) {
    return apiErrorResult(
      'Geen partij gevonden voor de ingelogde gebruiker',
      null,
      HttpStatusCode.NotFound
    );
  }

  const geverifieerdAdres = getDigitaleAdressen(partij.content).find(
    (digitaalAdres) =>
      digitaalAdres.soortDigitaalAdres === soortDigitaalAdres &&
      !!digitaalAdres.verificatieDatum &&
      (digitaalAdres.adres === adres.content ||
        digitaalAdres.adres === contactgegevenWaarde)
  );

  // Een adres dat nog niet geverifieerd is krijgt eerst een code (sms of e-mail). Lukt dat niet, of is
  // verificatie niet geconfigureerd, dan wordt er geen adres aangemaakt.
  if (!geverifieerdAdres) {
    if (!verificatie) {
      return verificatieNotConfiguredResult();
    }

    const codeVerstuurd = await verificatie.stuurCode(
      authProfileAndToken,
      adres.content,
      contactgegevenType === 'Email' ? 'email' : 'sms'
    );

    if (codeVerstuurd.status !== 'OK') {
      return codeVerstuurd;
    }
  }

  const adresReferentie = scope ? getThemaReferentie(scope) : referentie;
  const payload: DigitaalAdresPayloadSource = {
    verstrektDoorPartij: { uuid: partij.content.uuid, url: partij.content.url },
    adres: adres.content,
    soortDigitaalAdres,
    isStandaardAdres: isDefault && !scope,
    ...(adresReferentie && { referentie: adresReferentie }),
    ...(geverifieerdAdres?.verificatieDatum && {
      verificatieDatum: geverifieerdAdres.verificatieDatum,
    }),
  };

  const apiConfig = getCustomApiConfig(
    { url: config.url },
    {
      method: 'POST',
      data: payload,
      headers: getHeaders(config),
      formatUrl: ({ url }) => joinApiUrl(String(url), 'digitaleadressen'),
      transformResponse: (response: DigitaalAdresSource) =>
        toContactgegevenFrontend(response, contactgegevenType),
      enableCache: false,
    }
  );

  return requestData<ContactgegevenFrontend>(apiConfig);
}

// Het id komt uit een request van de gebruiker. Een digitaal adres wordt daarom alleen verwijderd als het
// bij de partij van de ingelogde gebruiker hoort; Open Klant zelf kent geen eigenaarschap per gebruiker.
async function deleteContactgegeven(
  config: OpenKlantConfig,
  authProfileAndToken: AuthProfileAndToken,
  contactgegevenId: ContactgegevenSource['id']
): Promise<ApiResponse<null>> {
  if (!isConfigured(config)) {
    return notConfiguredResult();
  }

  const partij = await fetchPartij(config, authProfileAndToken);

  if (partij.status !== 'OK') {
    return partij;
  }

  const isAdresVanPartij =
    !!partij.content &&
    getDigitaleAdressen(partij.content).some(
      (digitaalAdres) => digitaalAdres.uuid === contactgegevenId
    );

  if (!isAdresVanPartij) {
    return apiErrorResult(
      'Contactgegeven niet gevonden',
      null,
      HttpStatusCode.NotFound
    );
  }

  const apiConfig = getCustomApiConfig(
    { url: config.url },
    {
      method: 'DELETE',
      headers: getHeaders(config),
      formatUrl: ({ url }) =>
        joinApiUrl(String(url), `digitaleadressen/${contactgegevenId}`),
      transformResponse: () => null,
      enableCache: false,
    }
  );

  return requestData<null>(apiConfig);
}

// Open Klant kent geen verificatie van een adres, alleen een `verificatieDatum`. De code wordt door de BFF gemaakt en
// per sms of e-mail verstuurd (zie klantcontact-verificatie.ts). Bij een juiste code krijgt het adres een
// `verificatieDatum`. Alleen een adres dat bij de partij van de ingelogde gebruiker hoort kan geverifieerd worden.
// Het adres en de code komen niet in foutmeldingen of logs.
async function verifyContactgegeven(
  config: OpenKlantConfig,
  verificatie: VerificatieDienst | null,
  authProfileAndToken: AuthProfileAndToken,
  { value, code, type }: VerifyVerificationRequestProps
): Promise<ApiResponse<VerifyVerificationRequestResponse>> {
  const soortDigitaalAdres = SOORT_DIGITAAL_ADRES_BY_TYPE[type];

  if (!soortDigitaalAdres) {
    return apiErrorResult(
      'Verificatie van dit type contactgegeven wordt niet ondersteund door de Open Klant-backend',
      null,
      HttpStatusCode.NotImplemented
    );
  }

  if (!isConfigured(config)) {
    return notConfiguredResult();
  }

  if (!verificatie) {
    return verificatieNotConfiguredResult();
  }

  const adres =
    type === 'Telefoonnummer'
      ? normalizeTelefoonnummer(value)
      : apiSuccessResult(value.trim());

  if (adres.status !== 'OK') {
    return adres;
  }

  const partij = await fetchPartij(config, authProfileAndToken);

  if (partij.status !== 'OK') {
    return partij;
  }

  const adressen = partij.content
    ? getDigitaleAdressen(partij.content).filter(
        (digitaalAdres) =>
          digitaalAdres.soortDigitaalAdres === soortDigitaalAdres &&
          (digitaalAdres.adres.toLowerCase() === adres.content.toLowerCase() ||
            digitaalAdres.adres === value)
      )
    : [];

  if (adressen.length === 0) {
    return apiErrorResult(
      'Contactgegeven niet gevonden',
      null,
      HttpStatusCode.NotFound
    );
  }

  const teVerifierenAdressen = adressen.filter(
    (digitaalAdres) => !digitaalAdres.verificatieDatum
  );

  // Alles is al geverifieerd: de code hoeft niet meer gecontroleerd te worden.
  if (teVerifierenAdressen.length === 0) {
    return apiSuccessResult({ verified: true });
  }

  const controle = verificatie.controleerCode(
    authProfileAndToken,
    adres.content,
    code
  );

  if (controle.status !== 'OK') {
    return controle;
  }

  if (!controle.content.verified) {
    return apiSuccessResult({ verified: false });
  }

  // Open Klant bewaart een datum zonder tijdstip.
  const verificatieDatum = new Date().toISOString().slice(0, 10);

  // Meerdere ongeverifieerde adressen met hetzelfde nummer (bijvoorbeeld na opnieuw invoeren) krijgen dezelfde datum.
  for (const digitaalAdres of teVerifierenAdressen) {
    const apiConfig = getCustomApiConfig(
      { url: config.url },
      {
        method: 'PATCH',
        data: { verificatieDatum },
        headers: getHeaders(config),
        formatUrl: ({ url }) =>
          joinApiUrl(String(url), `digitaleadressen/${digitaalAdres.uuid}`),
        transformResponse: () => null,
        enableCache: false,
      }
    );

    const patchResponse = await requestData<null>(apiConfig);

    if (patchResponse.status !== 'OK') {
      return patchResponse;
    }
  }

  return apiSuccessResult({ verified: true });
}

// De verificatie gebruikt dezelfde NotifyNL-client als de bevestigingsberichten. Een andere client is alleen voor
// tests nodig.
export function createOpenKlantBackend(
  {
    openKlant = {},
    openZaak = {},
    themaVoorkeur,
    notifyNl,
    verificatie: verificatieConfig,
  }: GemeenteKlantcontactConfig,
  notifyClient: NotifyClient | undefined = notifyNl
    ? createNotifyNlClient(notifyNl, notifyNl.sjablonen)
    : undefined
): ProfielserviceBackend {
  const verificatie = createVerificatieDienst({
    notifyClient,
    secret: verificatieConfig?.secret,
  });
  const dienstPerThemaReferentie = new Map(
    Object.values(themaVoorkeur?.scopes ?? {}).map((scope) => [
      getThemaReferentie(scope),
      scope.dienstNaam,
    ])
  );

  return {
    fetchContactgegevens: (authProfileAndToken) =>
      fetchContactgegevens(
        openKlant,
        authProfileAndToken,
        dienstPerThemaReferentie
      ),
    createContactgegeven: (
      authProfileAndToken,
      contactgegevenType,
      contactgegevenWaarde,
      options
    ) =>
      createContactgegeven(
        openKlant,
        verificatie,
        authProfileAndToken,
        contactgegevenType,
        contactgegevenWaarde,
        options
      ),
    deleteContactgegeven: (authProfileAndToken, contactgegevenId) =>
      deleteContactgegeven(openKlant, authProfileAndToken, contactgegevenId),
    verifyContactgegeven: (authProfileAndToken, props) =>
      verifyContactgegeven(openKlant, verificatie, authProfileAndToken, props),
    zaakIsVanGebruiker: (authProfileAndToken, zaakIdentificatie) =>
      zaakIsVanGebruikerInOpenZaak(
        openZaak,
        authProfileAndToken,
        zaakIdentificatie
      ),
    fetchZaken: (authProfileAndToken) =>
      fetchZaakVoorkeurZaken(openZaak, authProfileAndToken),
    // Open Klant kent geen diensten waarop een gebruiker is aangesloten.
    fetchDienstverlener: (_authProfileAndToken, dienstverlenerNaam) =>
      Promise.resolve(
        apiSuccessResult<DienstverlenerSource>({
          naam: dienstverlenerNaam ?? DEFAULT_DIENSTVERLENER,
          diensten: [],
        })
      ),
  };
}
