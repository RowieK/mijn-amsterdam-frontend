import { HttpStatusCode } from 'axios';
import type { Request } from 'express';

import type { GemeenteKlantcontactConfig } from './klantcontact-backend-types.ts';
import {
  klantcontactBackend,
  klantcontactConfig,
  notifyClient,
} from './klantcontact-backend.ts';
import {
  ContactgegevenTypes,
  ContactgegevenTypeValues,
  deleteThemaKanaalVoorkeur,
  deleteZaakKanaalVoorkeur,
  fetchCommunicatievoorkeuren,
  meldContactgegevenWijziging,
  setThemaKanaalVoorkeur,
  setZaakKanaalVoorkeur,
} from './klantcontact-communicatievoorkeuren.ts';
import {
  getThemaId,
  getValidZaakReferentie,
  isValidEmail,
  isZaakContactgegeven,
} from './klantcontact-helpers.ts';
import { normalizeDutchMobileNumber } from './klantcontact-profieldienst.ts';
import { getKlantcontactConfigVoorZaken } from './klantcontact-service-config.ts';
import {
  apiErrorResult,
  apiSuccessResult,
} from '../../../universal/helpers/api.ts';
import type { AuthProfileAndToken } from '../../auth/auth-types.ts';
import {
  sendBadRequest,
  sendBadRequestInvalidInput,
  sendInternalServerError,
  sendResponse,
  sendServiceUnavailable,
  type ResponseAuthenticated,
} from '../../routing/route-helpers.ts';

export async function handleVerifyContactgegeven(
  req: Request,
  res: ResponseAuthenticated
) {
  // Let op: geen logregels met req.body, dat bevat contactgegevens.
  const { value, code, type } = req.body;

  const isSupportedType =
    type === ContactgegevenTypes.Email ||
    type === ContactgegevenTypes.Telefoonnummer;

  if (
    typeof value !== 'string' ||
    !value.trim() ||
    typeof code !== 'string' ||
    !code.trim() ||
    !isSupportedType
  ) {
    return sendBadRequest(res, 'A valid value, type and code are required');
  }

  let normalizedValue = value;

  if (type === ContactgegevenTypes.Telefoonnummer) {
    try {
      normalizedValue = normalizeDutchMobileNumber(value);
    } catch {
      return sendBadRequest(
        res,
        'Voer een geldig Nederlands mobiel telefoonnummer in'
      );
    }
  }

  const response = await klantcontactBackend.verifyContactgegeven(
    res.locals.authProfileAndToken,
    {
      type,
      value: normalizedValue,
      code,
    }
  );

  return sendResponse(res, response);
}

export async function handleFetchCommunicatievoorkeuren(
  _req: Request,
  res: ResponseAuthenticated
) {
  const communicatievoorkeurenResponse = await fetchCommunicatievoorkeuren(
    res.locals.authProfileAndToken,
    klantcontactBackend,
    klantcontactConfig
  );

  return sendResponse(res, communicatievoorkeurenResponse);
}

function isZelfdeWaarde(type: string, a: string, b: string): boolean {
  if (type === ContactgegevenTypes.Telefoonnummer) {
    try {
      return normalizeDutchMobileNumber(a) === normalizeDutchMobileNumber(b);
    } catch {
      return a === b;
    }
  }

  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

// Met `toevoegen` (formulier: de tekst 'true') voegt de klant een extra adres toe. Dan controleren we op een dubbel adres en wordt het
// adres alleen het standaardadres als er nog geen is. Zonder `toevoegen` (valideer opnieuw, wijzig) verandert
// er niets aan dat gedrag. Contactgegevens (value) komen niet in foutmeldingen of logs.
export async function handleCreateContactgegeven(
  req: Request,
  res: ResponseAuthenticated
) {
  const { value, type, toevoegen } = req.body;

  if (
    !ContactgegevenTypeValues.includes(type) ||
    typeof value !== 'string' ||
    !value.trim()
  ) {
    return sendBadRequestInvalidInput(
      res,
      `payloadType ${type} is not supported or value is invalid`
    );
  }

  if (type === ContactgegevenTypes.Telefoonnummer) {
    try {
      normalizeDutchMobileNumber(value);
    } catch {
      return sendBadRequest(
        res,
        'Voer een geldig Nederlands mobiel telefoonnummer in'
      );
    }
  }

  if (type === ContactgegevenTypes.Email && !isValidEmail(value.trim())) {
    return sendBadRequest(res, 'Voer een geldig e-mailadres in');
  }

  let options: { isDefault: boolean } | undefined;

  const kanToevoegen =
    type === ContactgegevenTypes.Email ||
    type === ContactgegevenTypes.Telefoonnummer;

  if ((toevoegen === true || toevoegen === 'true') && kanToevoegen) {
    const contactgegevens = await klantcontactBackend.fetchContactgegevens(
      res.locals.authProfileAndToken
    );

    if (contactgegevens.status !== 'OK') {
      return sendInternalServerError(
        res,
        'Ophalen van de contactgegevens mislukt'
      );
    }

    // Zaakadressen en themakeuzes zijn kopieën van een eigen adres en tellen niet mee.
    const eigenAdressen = contactgegevens.content.filter(
      (contactgegeven) =>
        contactgegeven.type === type &&
        !isZaakContactgegeven(contactgegeven) &&
        !getThemaId(klantcontactConfig, contactgegeven)
    );

    if (
      eigenAdressen.some((contactgegeven) =>
        isZelfdeWaarde(type, contactgegeven.waarde, value)
      )
    ) {
      return sendResponse(
        res,
        apiErrorResult(
          type === ContactgegevenTypes.Email
            ? 'Dit e-mailadres is al toegevoegd'
            : 'Dit telefoonnummer is al toegevoegd',
          null,
          HttpStatusCode.Conflict
        )
      );
    }

    options = { isDefault: eigenAdressen.length === 0 };
  }

  const response = options
    ? await klantcontactBackend.createContactgegeven(
        res.locals.authProfileAndToken,
        type,
        value,
        options
      )
    : await klantcontactBackend.createContactgegeven(
        res.locals.authProfileAndToken,
        type,
        value
      );

  if (response.status === 'OK') {
    await meldContactgegevenWijziging(
      res.locals.authProfileAndToken,
      klantcontactBackend,
      klantcontactConfig,
      notifyClient,
      { gebeurtenis: 'toegevoegd', type, id: response.content.id ?? '' }
    );
  }

  return sendResponse(res, response);
}

export async function handleDeleteContactgegeven(
  req: Request,
  res: ResponseAuthenticated
) {
  const { id } = req.body ?? {};

  if (typeof id !== 'string' || !id) {
    return sendBadRequest(res, 'Contactgegeven ID is required');
  }

  // Alleen adressen uit het eigen profiel mogen worden verwijderd. Lukt het ophalen niet, dan verwijderen
  // we niets (fail closed).
  const contactgegevens = await klantcontactBackend.fetchContactgegevens(
    res.locals.authProfileAndToken
  );

  if (contactgegevens.status !== 'OK') {
    return sendInternalServerError(
      res,
      'Ophalen van de contactgegevens mislukt'
    );
  }

  const teVerwijderen = contactgegevens.content.find(
    (contactgegeven) => contactgegeven.id === id
  );

  if (!teVerwijderen) {
    return sendResponse(
      res,
      apiErrorResult(
        'Forbidden: het contactgegeven hoort niet bij de ingelogde gebruiker',
        null,
        HttpStatusCode.Forbidden
      )
    );
  }

  const response = await klantcontactBackend.deleteContactgegeven(
    res.locals.authProfileAndToken,
    id
  );

  if (response.status === 'OK') {
    await meldContactgegevenWijziging(
      res.locals.authProfileAndToken,
      klantcontactBackend,
      klantcontactConfig,
      notifyClient,
      { gebeurtenis: 'verwijderd', type: teVerwijderen.type, id }
    );
  }

  return sendResponse(res, response);
}

export async function handleFetchDienstverlener(
  req: Request,
  res: ResponseAuthenticated
) {
  const { naam } = req.params as { naam?: string };
  const response = await klantcontactBackend.fetchDienstverlener(
    res.locals.authProfileAndToken,
    naam
  );
  return sendResponse(res, response);
}

// Zet de voorkeur voor één zaak. Alleen een geverifieerd adres van de klant zelf mag gekozen worden,
// en alleen voor een zaak van de klant zelf (anders kan iemand het kanaal van andermans zaak omleiden).
// Kan het eigenaarschap niet worden vastgesteld, dan weigeren we ook.
// Contactgegevens (value) komen niet in foutmeldingen of logs.
export async function handleSetZaakKanaalVoorkeur(
  req: Request,
  res: ResponseAuthenticated
) {
  const { zaakIdentificatie, kanaal, value } = req.body ?? {};

  if (!klantcontactConfig.zaakVoorkeur.kanalen.includes(kanaal)) {
    return sendBadRequest(res, 'kanaal is not supported for a zaakvoorkeur');
  }

  if (!value || typeof value !== 'string') {
    return sendBadRequest(res, 'value is required');
  }

  if (!getValidZaakReferentie(klantcontactConfig, zaakIdentificatie)) {
    return sendBadRequest(res, 'zaakIdentificatie is not valid');
  }

  const zaakIsVanGebruiker = await klantcontactBackend.zaakIsVanGebruiker(
    res.locals.authProfileAndToken,
    zaakIdentificatie
  );

  if (zaakIsVanGebruiker.status !== 'OK') {
    return sendServiceUnavailable(res, 'Controleren van de zaak mislukt');
  }

  if (!zaakIsVanGebruiker.content) {
    return sendResponse(
      res,
      apiErrorResult(
        'Forbidden: de zaak hoort niet bij de ingelogde gebruiker',
        null,
        HttpStatusCode.Forbidden
      )
    );
  }

  const contactgegevens = await klantcontactBackend.fetchContactgegevens(
    res.locals.authProfileAndToken
  );

  if (contactgegevens.status !== 'OK') {
    return sendInternalServerError(
      res,
      'Ophalen van de contactgegevens mislukt'
    );
  }

  // Een zaakadres telt niet: de klant kiest uit zijn eigen, al geverifieerde adressen.
  const isGeverifieerdAdresVanKlant = contactgegevens.content.some(
    (contactgegeven) =>
      !isZaakContactgegeven(contactgegeven) &&
      contactgegeven.type === kanaal &&
      contactgegeven.waarde === value &&
      contactgegeven.isGeverifieerd
  );

  if (!isGeverifieerdAdresVanKlant) {
    return sendBadRequest(
      res,
      'Only a verified contactgegeven of the user can be chosen'
    );
  }

  const response = await setZaakKanaalVoorkeur(
    res.locals.authProfileAndToken,
    klantcontactBackend,
    klantcontactConfig,
    { zaakIdentificatie, kanaal, value },
    notifyClient
  );

  return sendResponse(res, response);
}

// Verwijdert de voorkeur voor één zaak. Dit raakt alleen adressen in het eigen profiel van de klant,
// dus anders dan bij het zetten is een controle op eigenaarschap van de zaak niet nodig.
export async function handleDeleteZaakKanaalVoorkeur(
  req: Request,
  res: ResponseAuthenticated
) {
  const { zaakIdentificatie } = req.body ?? {};

  if (!getValidZaakReferentie(klantcontactConfig, zaakIdentificatie)) {
    return sendBadRequest(res, 'zaakIdentificatie is not valid');
  }

  const response = await deleteZaakKanaalVoorkeur(
    res.locals.authProfileAndToken,
    klantcontactBackend,
    klantcontactConfig,
    zaakIdentificatie,
    notifyClient
  );

  return sendResponse(res, response);
}

async function getConfigVoorThemavoorkeur(
  authProfileAndToken: AuthProfileAndToken
) {
  if (!klantcontactConfig.themaVoorkeurUitOpenZaak) {
    return apiSuccessResult(klantcontactConfig);
  }

  const zaken = await klantcontactBackend.fetchZaken(authProfileAndToken);

  return zaken.status === 'OK'
    ? apiSuccessResult(
        getKlantcontactConfigVoorZaken(klantcontactConfig, zaken.content)
      )
    : zaken;
}

function isThemaBekend(
  { themaVoorkeur }: GemeenteKlantcontactConfig,
  themaId: string
): boolean {
  return !!themaVoorkeur && Object.hasOwn(themaVoorkeur.scopes, themaId);
}

// Koppel een geverifieerd e-mailadres of mobiel nummer aan een thema uit de eigen zaken van de klant.
// Contactgegevens (value) komen niet in foutmeldingen of logs.
export async function handleSetThemaKanaalVoorkeur(
  req: Request,
  res: ResponseAuthenticated
) {
  const { themaId, kanaal, value } = req.body ?? {};

  if (typeof themaId !== 'string' || !themaId) {
    return sendBadRequest(res, 'themaId is not supported');
  }

  if (
    kanaal !== ContactgegevenTypes.Email &&
    kanaal !== ContactgegevenTypes.Telefoonnummer
  ) {
    return sendBadRequest(res, 'kanaal is not supported for a themavoorkeur');
  }

  if (!value || typeof value !== 'string') {
    return sendBadRequest(res, 'value is required');
  }

  if (kanaal === ContactgegevenTypes.Telefoonnummer) {
    try {
      normalizeDutchMobileNumber(value);
    } catch {
      return sendBadRequest(
        res,
        'Voer een geldig Nederlands mobiel telefoonnummer in'
      );
    }
  }

  const { authProfileAndToken } = res.locals;
  const themaConfig = await getConfigVoorThemavoorkeur(authProfileAndToken);

  if (themaConfig.status !== 'OK') {
    return sendServiceUnavailable(res, 'Ophalen van de thema’s mislukt');
  }

  const config = themaConfig.content;

  if (!isThemaBekend(config, themaId)) {
    return sendBadRequest(res, 'themaId is not supported');
  }

  const contactgegevens = await klantcontactBackend.fetchContactgegevens(
    authProfileAndToken,
    config.themaVoorkeur
  );

  if (contactgegevens.status !== 'OK') {
    return sendInternalServerError(
      res,
      'Ophalen van de contactgegevens mislukt'
    );
  }

  // Een zaakadres of themaadres telt niet: de klant kiest uit zijn eigen, al geverifieerde standaardadressen.
  const isGeverifieerdAdresVanKlant = contactgegevens.content.some(
    (contactgegeven) =>
      !isZaakContactgegeven(contactgegeven) &&
      !getThemaId(config, contactgegeven) &&
      contactgegeven.type === kanaal &&
      contactgegeven.waarde === value &&
      contactgegeven.isGeverifieerd
  );

  if (!isGeverifieerdAdresVanKlant) {
    return sendBadRequest(
      res,
      'Only a verified contactgegeven of the user can be chosen'
    );
  }

  const response = await setThemaKanaalVoorkeur(
    authProfileAndToken,
    klantcontactBackend,
    config,
    { themaId, kanaal, value },
    notifyClient
  );

  return sendResponse(res, response);
}

// Verwijdert de themavoorkeur voor de ingelogde klant.
export async function handleDeleteThemaKanaalVoorkeur(
  req: Request,
  res: ResponseAuthenticated
) {
  const { themaId } = req.body ?? {};

  if (typeof themaId !== 'string' || !themaId) {
    return sendBadRequest(res, 'themaId is not supported');
  }

  const { authProfileAndToken } = res.locals;
  const themaConfig = await getConfigVoorThemavoorkeur(authProfileAndToken);

  if (themaConfig.status !== 'OK') {
    return sendServiceUnavailable(res, 'Ophalen van de thema’s mislukt');
  }

  const config = themaConfig.content;

  if (!isThemaBekend(config, themaId)) {
    return sendBadRequest(res, 'themaId is not supported');
  }

  const response = await deleteThemaKanaalVoorkeur(
    authProfileAndToken,
    klantcontactBackend,
    config,
    themaId,
    notifyClient
  );

  return sendResponse(res, response);
}
