import { HttpStatusCode } from 'axios';

import type {
  CreateContactgegevenOptions,
  GemeenteKlantcontactConfig,
  ProfielserviceBackend,
  VerifyVerificationRequestProps,
} from './klantcontact-backend-types.ts';
import {
  fetchZaakVoorkeurZaken,
  getThemaReferentie,
  heeftVoorkeurReferentie,
  transformContactgegevenSource,
} from './klantcontact-helpers.ts';
import type {
  DigitaalAdresPayloadSource,
  DigitaalAdresSource,
  PartijSource,
} from './klantcontact-openklant-types.ts';
import type {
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
  authProfileAndToken: AuthProfileAndToken
): Promise<ApiResponse<ContactgegevenSource[]>> {
  const partij = await fetchPartij(config, authProfileAndToken);

  if (partij.status !== 'OK') {
    return partij;
  }

  if (!partij.content) {
    return apiSuccessResult([]);
  }

  return apiSuccessResult(
    getDigitaleAdressen(partij.content)
      .map(toContactgegevenSource)
      .filter((contactgegeven) => contactgegeven !== null)
  );
}

// Een wijziging is pas bevestigd als het juiste, geverifieerde themaadres terugkomt.
function isBevestigdThemaAdres(
  adres: DigitaalAdresSource,
  verwacht: DigitaalAdresPayloadSource
): boolean {
  return (
    !!adres?.uuid &&
    adres.referentie === verwacht.referentie &&
    adres.soortDigitaalAdres === verwacht.soortDigitaalAdres &&
    adres.adres === verwacht.adres &&
    !!adres.verificatieDatum &&
    !adres.isStandaardAdres &&
    (!adres.verstrektDoorPartij ||
      adres.verstrektDoorPartij.uuid === verwacht.verstrektDoorPartij.uuid)
  );
}

// Lees uitsluitend de verwachte themareferentie bij dezelfde, ingelogde partij.
async function leesThemaAdressen(
  config: ConfiguredOpenKlantConfig,
  auth: AuthProfileAndToken,
  verwacht: DigitaalAdresPayloadSource
): Promise<DigitaalAdresSource[] | null> {
  const partij = await fetchPartij(config, auth);
  if (
    partij.status !== 'OK' ||
    partij.content?.uuid !== verwacht.verstrektDoorPartij.uuid ||
    !verwacht.referentie
  ) {
    return null;
  }
  return getDigitaleAdressen(partij.content).filter(
    (item) => item.referentie === verwacht.referentie
  );
}

// Behoud de partij, de UUID en de themareferentie. Bij een onduidelijk
// antwoord controleren we de opgeslagen voorkeur zonder opnieuw te schrijven.
async function wijzigThemaAdres(
  config: ConfiguredOpenKlantConfig,
  auth: AuthProfileAndToken,
  id: string,
  payload: DigitaalAdresPayloadSource
): Promise<ApiResponse<DigitaalAdresSource>> {
  const apiConfig = getCustomApiConfig(
    { url: config.url },
    {
      method: 'PATCH',
      headers: getHeaders(config),
      formatUrl: ({ url }) => joinApiUrl(String(url), `digitaleadressen/${id}`),
      data: {
        adres: payload.adres,
        soortDigitaalAdres: payload.soortDigitaalAdres,
        verificatieDatum: payload.verificatieDatum,
      },
      enableCache: false,
    }
  );
  const response = await requestData<DigitaalAdresSource>(apiConfig);
  if (
    response.status === 'POSTPONE' ||
    (response.status === 'ERROR' && response.code && response.code < 500) ||
    (response.status === 'OK' &&
      response.content?.uuid === id &&
      isBevestigdThemaAdres(response.content, payload))
  ) {
    return response;
  }
  const opgeslagen = await leesThemaAdressen(config, auth, payload);
  if (
    opgeslagen?.length === 1 &&
    opgeslagen[0].uuid === id &&
    isBevestigdThemaAdres(opgeslagen[0], payload)
  ) {
    return apiSuccessResult(opgeslagen[0]);
  }
  return response.status === 'ERROR'
    ? response
    : apiErrorResult(
        'Onverwacht antwoord bij wijzigen van de themavoorkeur',
        null,
        HttpStatusCode.BadGateway
      );
}

// Open Klant kent geen verificatie van een adres, alleen een `verificatieDatum`. Een zaakadres met dezelfde waarde
// als een al geverifieerd adres van dezelfde partij erft die datum. Anders is het nieuwe adres ongeverifieerd.
// Bij een telefoonnummer of e-mailadres dat nog niet geverifieerd is, wordt eerst een code per sms of e-mail
// verstuurd (zie verifyContactgegeven).
async function bewaarContactgegeven(
  config: OpenKlantConfig,
  verificatie: VerificatieDienst | null,
  authProfileAndToken: AuthProfileAndToken,
  contactgegevenType: ContactgegevenType,
  contactgegevenWaarde: string,
  { referentie, scope, isDefault = true }: CreateContactgegevenOptions = {},
  themaAdresId?: string,
  anderKanaalId?: string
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

  // Een zaak- of themakeuze kiest een adres dat al gevalideerd is en erft die datum. Bij het instellen, wijzigen
  // of opnieuw valideren van een standaardadres erft het adres niets en vraagt de BFF altijd een nieuwe code, ook
  // als hetzelfde adres al gevalideerd is.
  const isStandaardAdres = !scope && isDefault;
  const adressen = getDigitaleAdressen(partij.content);
  const geverifieerdAdres = isStandaardAdres
    ? undefined
    : adressen.find(
        (digitaalAdres) =>
          digitaalAdres.soortDigitaalAdres === soortDigitaalAdres &&
          !!digitaalAdres.verificatieDatum &&
          !heeftVoorkeurReferentie(digitaalAdres) &&
          (contactgegevenType === 'Telefoonnummer'
            ? normalizeTelefoonnummer(digitaalAdres.adres).content ===
              adres.content
            : digitaalAdres.adres === adres.content)
      );

  // Een themakeuze mag nooit zelf een verificatie starten. Controleer het bronadres
  // opnieuw, voor het geval dit intussen is verwijderd of gewijzigd.
  if (scope && !geverifieerdAdres) {
    return apiErrorResult(
      'Kies een geverifieerd contactgegeven',
      null,
      HttpStatusCode.BadRequest
    );
  }

  const adresReferentie = scope ? getThemaReferentie(scope) : referentie;
  const payload: DigitaalAdresPayloadSource = {
    verstrektDoorPartij: { uuid: partij.content.uuid, url: partij.content.url },
    adres: adres.content,
    soortDigitaalAdres,
    isStandaardAdres,
    ...(adresReferentie && { referentie: adresReferentie }),
    ...(geverifieerdAdres?.verificatieDatum && {
      verificatieDatum: geverifieerdAdres.verificatieDatum,
    }),
  };
  let teVervangen: DigitaalAdresSource | undefined;
  if (themaAdresId !== undefined) {
    // Controleer vlak voor de PATCH opnieuw de eigenaar, referentie en bron.
    // Laat het profieladres en de adressen voor andere thema's ongemoeid.
    const themaAdressen = adressen.filter(
      (item) => item.referentie === adresReferentie
    );
    const oud = themaAdressen.find((item) => item.uuid === themaAdresId);
    const anderKanaal = themaAdressen.find(
      (item) => item.uuid === anderKanaalId
    );
    if (
      !scope ||
      !themaAdresId ||
      !geverifieerdAdres?.verificatieDatum ||
      !oud ||
      oud.isStandaardAdres ||
      themaAdressen.length !== (anderKanaalId ? 2 : 1) ||
      (anderKanaalId &&
        (!anderKanaal ||
          anderKanaal.isStandaardAdres ||
          anderKanaal.soortDigitaalAdres === soortDigitaalAdres ||
          oud.soortDigitaalAdres !== soortDigitaalAdres))
    ) {
      return apiErrorResult(
        'De themavoorkeur is intussen gewijzigd',
        null,
        HttpStatusCode.Conflict
      );
    }

    const response = isBevestigdThemaAdres(oud, payload)
      ? apiSuccessResult(oud)
      : await wijzigThemaAdres(
          config,
          authProfileAndToken,
          themaAdresId,
          payload
        );
    if (response.status === 'OK') {
      if (anderKanaal) {
        const wissel = await rondKanaalwisselAf(
          config,
          authProfileAndToken,
          anderKanaal,
          response.content,
          payload,
          false
        );
        if (wissel.status !== 'OK') {
          return wissel;
        }
      }
      return apiSuccessResult(
        toContactgegevenFrontend(response.content, contactgegevenType)
      );
    }
    if (
      response.status !== 'ERROR' ||
      (response.code !== HttpStatusCode.BadRequest &&
        response.code !== HttpStatusCode.UnprocessableEntity) ||
      oud.soortDigitaalAdres === soortDigitaalAdres
    ) {
      return response;
    }
    // Alleen na expliciete afwijzing van een kanaalwissel. OpenKlant
    // staat dezelfde referentie toe voor een ander soort digitaal adres.
    teVervangen = oud;
  }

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

  const apiConfig = getCustomApiConfig(
    { url: config.url },
    {
      method: 'POST',
      data: payload,
      headers: getHeaders(config),
      formatUrl: ({ url }) => joinApiUrl(String(url), 'digitaleadressen'),
      enableCache: false,
    }
  );

  const response = await requestData<DigitaalAdresSource>(apiConfig);
  if (response.status !== 'OK') {
    return response;
  }
  const nieuw = response.content;
  if (
    scope &&
    (!isBevestigdThemaAdres(nieuw, payload) ||
      adressen.some(({ uuid }) => uuid === nieuw.uuid))
  ) {
    return apiErrorResult(
      'Onverwacht antwoord bij aanmaken van de themavoorkeur',
      null,
      HttpStatusCode.BadGateway
    );
  }
  if (teVervangen) {
    const wissel = await rondKanaalwisselAf(
      config,
      authProfileAndToken,
      teVervangen,
      nieuw,
      payload,
      true
    );
    if (wissel.status !== 'OK') {
      return wissel;
    }
  }
  return apiSuccessResult(toContactgegevenFrontend(nieuw, contactgegevenType));
}

// Controleer de twee records opnieuw vóór elke verwijdering. Bij een verloren
// DELETE-antwoord kan het oude adres al weg zijn. Laat het nieuwe dan staan.
async function rondKanaalwisselAf(
  config: ConfiguredOpenKlantConfig,
  auth: AuthProfileAndToken,
  oud: DigitaalAdresSource,
  nieuw: DigitaalAdresSource,
  verwacht: DigitaalAdresPayloadSource,
  zojuistAangemaakt: boolean
): Promise<ApiResponse<null>> {
  async function leesWissel() {
    const thema = await leesThemaAdressen(config, auth, verwacht);
    if (
      !thema?.some(
        (item) =>
          item.uuid === nieuw.uuid && isBevestigdThemaAdres(item, verwacht)
      )
    ) {
      return 'onbekend';
    }
    if (thema.length === 1) {
      return 'voltooid';
    }
    return thema.length === 2 &&
      thema.some(
        (item) =>
          item.uuid === oud.uuid &&
          item.adres === oud.adres &&
          item.soortDigitaalAdres === oud.soortDigitaalAdres &&
          !item.isStandaardAdres
      )
      ? 'beide'
      : 'onbekend';
  }

  const stand = await leesWissel();
  if (stand === 'voltooid') {
    return apiSuccessResult(null);
  }
  if (stand !== 'beide') {
    return apiErrorResult(
      'De themavoorkeur is intussen gewijzigd',
      null,
      HttpStatusCode.Conflict
    );
  }
  const verwijderd = await verwijderDigitaalAdres(config, oud.uuid);
  if (verwijderd.status === 'OK') {
    return verwijderd;
  }
  const naFout = await leesWissel();
  if (naFout === 'voltooid') {
    return apiSuccessResult(null);
  }
  if (naFout === 'beide' && zojuistAangemaakt) {
    const herstel = await verwijderDigitaalAdres(config, nieuw.uuid);
    if (herstel.status === 'OK') {
      return verwijderd;
    }
  }
  return apiErrorResult(
    'Kanaalwissel niet bevestigd',
    null,
    HttpStatusCode.BadGateway
  );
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

  return verwijderDigitaalAdres(config, contactgegevenId);
}

// Alleen aanroepen na controle van de partij en het adres.
async function verwijderDigitaalAdres(
  config: ConfiguredOpenKlantConfig,
  contactgegevenId: string
): Promise<ApiResponse<null>> {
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

  return {
    fetchContactgegevens: (authProfileAndToken) =>
      fetchContactgegevens(openKlant, authProfileAndToken),
    createContactgegeven: (
      authProfileAndToken,
      contactgegevenType,
      contactgegevenWaarde,
      options
    ) =>
      bewaarContactgegeven(
        openKlant,
        verificatie,
        authProfileAndToken,
        contactgegevenType,
        contactgegevenWaarde,
        options
      ),
    updateThemaContactgegeven: (
      auth,
      id,
      scope,
      kanaal,
      waarde,
      anderKanaalId
    ) =>
      bewaarContactgegeven(
        openKlant,
        null,
        auth,
        kanaal,
        waarde,
        { scope },
        id,
        anderKanaalId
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
    fetchZaken: (authProfileAndToken, gewijzigdeZaken) =>
      fetchZaakVoorkeurZaken(openZaak, authProfileAndToken, gewijzigdeZaken),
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
