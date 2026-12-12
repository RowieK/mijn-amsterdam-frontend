import type {
  GemeenteKlantcontactConfig,
  KlantcontactBackend,
  ProfielserviceBackend,
} from './klantcontact-backend-types.ts';
import {
  getAllByContactgegevenType,
  getMostRecentByContactgegevenType,
  getThemaId,
  getThemaKanaalVoorkeuren,
  getThemaKeuzeThemaIds,
  getValidZaakReferentie,
  getZaakKanaalVoorkeuren,
  isValidEmail,
  isZaakContactgegeven,
  transformContactgegevenSource,
  withoutThemaContactgegevens,
} from './klantcontact-helpers.ts';
import type {
  CommunicatievoorkeurenResponseFrontend,
  ContactgegevenType,
  ThemaKanaalVoorkeurFrontend,
  ThemaKanaalVoorkeurPayloadFrontend,
  ZaakKanaalVoorkeurFrontend,
  ZaakKanaalVoorkeurPayloadFrontend,
} from './klantcontact-profieldienst-types.ts';
import { normalizeTelefoonnummer } from './klantcontact-profieldienst.ts';
import {
  featureToggle,
  getKlantcontactConfigVoorZaken,
} from './klantcontact-service-config.ts';
import { validateThemaKeuze } from './klantcontact-thema-voorkeur.ts';
import {
  apiErrorResult,
  apiPostponeResult,
  type ApiResponse,
  apiSuccessResult,
} from '../../../universal/helpers/api.ts';
import { getFullAddress } from '../../../universal/helpers/brp.ts';
import type { AuthProfileAndToken } from '../../auth/auth-types.ts';
import { logger } from '../../logging.ts';
import { fetchMyLocations } from '../bag/my-locations.ts';
import type {
  EmailBericht,
  NotifyClient,
  SmsBericht,
} from '../notifynl/notifynl-client.ts';
import type { SjabloonNaam } from '../notifynl/notifynl-sjablonen.ts';

// Een mislukte bevestigingsmail mag de al uitgevoerde wijziging niet ongedaan maken of als fout melden.
// Daarom alleen loggen, met het sjabloon en de foutmelding van de client en zonder het e-mailadres.
async function stuurBevestigingsmail(
  notifyClient: NotifyClient,
  sjabloon: SjabloonNaam,
  bericht: EmailBericht
): Promise<void> {
  try {
    await notifyClient.verstuurEmail(sjabloon, bericht);
  } catch (fout) {
    logger.error(
      `Bevestigingsmail (sjabloon ${sjabloon}) versturen mislukt: ${fout instanceof Error ? fout.message : 'onbekende fout'}`
    );
  }
}

// Hetzelfde als bij de bevestigingsmail: een mislukte sms maakt de al opgeslagen voorkeur niet ongedaan.
// Alleen het sjabloon en de foutmelding van de client worden gelogd, nooit het telefoonnummer.
async function stuurBevestigingssms(
  notifyClient: NotifyClient,
  sjabloon: SjabloonNaam,
  bericht: SmsBericht
): Promise<void> {
  try {
    await notifyClient.verstuurSms(sjabloon, bericht);
  } catch (fout) {
    logger.error(
      `Bevestigingssms (sjabloon ${sjabloon}) versturen mislukt: ${fout instanceof Error ? fout.message : 'onbekende fout'}`
    );
  }
}

const CONTACTGEGEVEN_OMSCHRIJVING: Partial<Record<ContactgegevenType, string>> =
  { Email: 'e-mailadres', Telefoonnummer: 'telefoonnummer' };

// Meldt dat de klant een e-mailadres of telefoonnummer heeft toegevoegd of verwijderd. De mail gaat naar een
// bestaand geverifieerd e-mailadres van de klant (het standaardadres als dat er is), nooit naar het nieuwe
// of verwijderde adres zelf: dat bereikt de eigenaar niet als iemand anders het account gebruikt, en een
// nieuw adres is nog niet geverifieerd, dus daar mail je niet zomaar naartoe. Zonder zo'n adres komt er geen
// mail. Een fout hier maakt de wijziging zelf nooit mislukt.
export async function meldContactgegevenWijziging(
  authProfileAndToken: AuthProfileAndToken,
  backend: KlantcontactBackend,
  config: GemeenteKlantcontactConfig,
  notifyClient: NotifyClient | undefined,
  {
    gebeurtenis,
    type,
    id,
  }: {
    gebeurtenis: 'toegevoegd' | 'verwijderd';
    type: ContactgegevenType;
    id: string;
  }
): Promise<void> {
  const omschrijving = CONTACTGEGEVEN_OMSCHRIJVING[type];

  if (!notifyClient || !omschrijving) {
    return;
  }

  const contactgegevens =
    await backend.fetchContactgegevens(authProfileAndToken);

  if (contactgegevens.status !== 'OK') {
    return;
  }

  const ontvangers = contactgegevens.content.filter(
    (contactgegeven) =>
      contactgegeven.id !== id &&
      contactgegeven.type === ContactgegevenTypes.Email &&
      contactgegeven.isGeverifieerd &&
      !isZaakContactgegeven(contactgegeven) &&
      !getThemaId(config, contactgegeven)
  );
  const ontvanger =
    ontvangers.find(({ isDefault }) => isDefault) ?? ontvangers[0];

  if (!ontvanger) {
    return;
  }

  await stuurBevestigingsmail(
    notifyClient,
    gebeurtenis === 'toegevoegd'
      ? 'contactgegevenToegevoegdEmail'
      : 'contactgegevenVerwijderdEmail',
    {
      emailAdres: ontvanger.waarde,
      personalisation: { contactgegeven: omschrijving },
    }
  );
}

export const ContactgegevenTypes = {
  Email: 'Email',
  Telefoonnummer: 'Telefoonnummer',
  ApplicatieId: 'ApplicatieId',
  Berichtenbox: 'Berichtenbox',
  Postadres: 'Postadres',
} as const satisfies Record<ContactgegevenType, ContactgegevenType>;

export const ContactgegevenTypeValues = Object.values(
  ContactgegevenTypes
) as readonly (typeof ContactgegevenTypes)[keyof typeof ContactgegevenTypes][];

export async function fetchCommunicatievoorkeuren(
  authProfileAndToken: AuthProfileAndToken,
  backend: ProfielserviceBackend,
  basisConfig?: GemeenteKlantcontactConfig
): Promise<ApiResponse<CommunicatievoorkeurenResponseFrontend>> {
  if (!featureToggle.communicatievoorkeuren) {
    return apiPostponeResult(null);
  }

  const leesThemasUitOpenZaak =
    featureToggle.themavoorkeuren && basisConfig?.themaVoorkeurUitOpenZaak;
  const zakenPromise =
    featureToggle.zaakvoorkeuren || leesThemasUitOpenZaak
      ? backend.fetchZaken(authProfileAndToken)
      : Promise.resolve(apiSuccessResult([]));
  const configPromise = leesThemasUitOpenZaak
    ? zakenPromise.then(({ content }) =>
        getKlantcontactConfigVoorZaken(basisConfig, content ?? [])
      )
    : Promise.resolve(basisConfig);

  const [
    locationsResponse,
    contactgegevens,
    dienstverlenerResponse,
    zakenResponse,
    config,
  ] = await Promise.all([
    fetchMyLocations(authProfileAndToken),
    configPromise.then((config) =>
      backend.fetchContactgegevens(authProfileAndToken, config?.themaVoorkeur)
    ),
    backend.fetchDienstverlener(authProfileAndToken),
    zakenPromise,
    configPromise,
  ]);

  if (
    locationsResponse.status !== 'OK' &&
    contactgegevens.status !== 'OK' &&
    dienstverlenerResponse.status !== 'OK'
  ) {
    return apiErrorResult(
      'Ophalen van alle communicatievoorkeuren mislukt',
      null
    );
  }

  // Zonder profiel kunnen we geen betrouwbare voorkeuren tonen. Een lege lijst
  // zou voor de burger lijken alsof er geen zaakvoorkeuren zijn.
  if (contactgegevens.status !== 'OK') {
    return apiErrorResult('Ophalen van het communicatieprofiel mislukt', null);
  }

  // Een keuze voor een thema is geen standaardadres van de klant.
  const standaardBron = config
    ? withoutThemaContactgegevens(config, contactgegevens)
    : contactgegevens;

  const email = getMostRecentByContactgegevenType(
    standaardBron,
    ContactgegevenTypes.Email
  );
  const phone = getMostRecentByContactgegevenType(
    standaardBron,
    ContactgegevenTypes.Telefoonnummer
  );
  const app = getMostRecentByContactgegevenType(
    standaardBron,
    ContactgegevenTypes.ApplicatieId
  );

  const standaardContactgegevens = {
    [ContactgegevenTypes.Email]: email,
    [ContactgegevenTypes.Telefoonnummer]: phone,
    [ContactgegevenTypes.ApplicatieId]: app,
    [ContactgegevenTypes.Postadres]: {
      id: null,
      type: ContactgegevenTypes.Postadres,
      dateModified: null,
      value: locationsResponse.content?.[0]?.address
        ? getFullAddress(locationsResponse.content?.[0]?.address)
        : null,
      dateModifiedFormatted: null,
    },
    // Berichtenbox wordt nog niet ondersteund in de profieldienst.
    [ContactgegevenTypes.Berichtenbox]: {
      id: null,
      type: ContactgegevenTypes.Berichtenbox,
      value: null,
      dateModified: null,
      dateModifiedFormatted: null,
      disabled: true,
    },
  };

  const aangeslotenDiensten = (
    dienstverlenerResponse.content?.diensten ?? []
  ).filter((dienst) => dienst.beschrijving !== 'Alles');

  return apiSuccessResult({
    aangeslotenDiensten,
    standaardContactgegevens,
    emailadressen: getAllByContactgegevenType(
      standaardBron,
      ContactgegevenTypes.Email
    ),
    zaakKanaalVoorkeuren: featureToggle.zaakvoorkeuren
      ? getZaakKanaalVoorkeuren(contactgegevens)
      : [],
    themaKanaalVoorkeuren: config
      ? getThemaKanaalVoorkeuren(config, contactgegevens)
      : [],
    themaKeuzeThemaIds: config ? getThemaKeuzeThemaIds(config) : [],
    // Zonder zaken uit Open Zaak blijft de rest van de voorkeuren bruikbaar.
    zaken: zakenResponse.status === 'OK' ? zakenResponse.content : [],
  });
}

// Het thema waarvoor de gemeente een themakeuze kent, met de scope waaronder die wordt bewaard.
// Een onbekend thema (ook een naam als `constructor`) levert null op: privacy by default.
function getThemaScope(config: GemeenteKlantcontactConfig, themaId: unknown) {
  const themaVoorkeur = config.themaVoorkeur;

  return themaVoorkeur &&
    typeof themaId === 'string' &&
    Object.hasOwn(themaVoorkeur.scopes, themaId)
    ? themaVoorkeur.scopes[themaId]
    : null;
}

// Koppel het gekozen adres aan het thema. Bewaar eerst de nieuwe koppeling en verwijder daarna de oude.
// Contactgegevens (waarde) komen niet in foutmeldingen of logs.
export async function setThemaKanaalVoorkeur(
  authProfileAndToken: AuthProfileAndToken,
  backend: KlantcontactBackend,
  config: GemeenteKlantcontactConfig,
  { themaId, kanaal, value }: ThemaKanaalVoorkeurPayloadFrontend,
  notifyClient?: NotifyClient
): Promise<ApiResponse<ThemaKanaalVoorkeurFrontend>> {
  const scope = getThemaScope(config, themaId);

  if (!config.themaVoorkeur || !scope) {
    return apiErrorResult('Onbekend thema', null);
  }

  if (
    !config.zaakVoorkeur.kanalen.includes(kanaal) ||
    !validateThemaKeuze(config.themaVoorkeur.kanalen, themaId, kanaal).valid
  ) {
    return apiErrorResult('Kanaal is niet toegestaan voor dit thema', null);
  }

  const contactgegevens = await backend.fetchContactgegevens(
    authProfileAndToken,
    config.themaVoorkeur
  );

  if (contactgegevens.status !== 'OK') {
    return apiErrorResult('Ophalen van de contactgegevens mislukt', null);
  }

  const oudeContactgegevens = contactgegevens.content.filter(
    (contactgegeven) => getThemaId(config, contactgegeven) === themaId
  );
  const [huidigeVoorkeur] = oudeContactgegevens;
  const telefoonnummer =
    kanaal === ContactgegevenTypes.Telefoonnummer
      ? normalizeTelefoonnummer(value).content
      : null;

  // Een herhaald verzoek voor dezelfde geverifieerde keuze levert de opgeslagen voorkeur op.
  if (
    oudeContactgegevens.length === 1 &&
    huidigeVoorkeur.isGeverifieerd &&
    huidigeVoorkeur.type === kanaal &&
    (huidigeVoorkeur.waarde === value ||
      huidigeVoorkeur.waarde === telefoonnummer)
  ) {
    return apiSuccessResult({
      themaId,
      contactgegeven: transformContactgegevenSource(huidigeVoorkeur, kanaal),
    });
  }

  const nieuwContactgegeven = await backend.createContactgegeven(
    authProfileAndToken,
    kanaal,
    value,
    { isDefault: false, scope }
  );

  if (nieuwContactgegeven.status !== 'OK') {
    return apiErrorResult('Aanmaken van de themavoorkeur mislukt', null);
  }

  const deleteResponses = await Promise.all(
    oudeContactgegevens.map((oud) =>
      backend.deleteContactgegeven(authProfileAndToken, oud.id)
    )
  );

  if (deleteResponses.some((response) => response.status !== 'OK')) {
    return apiErrorResult(
      'Verwijderen van de oude themavoorkeur mislukt',
      null
    );
  }

  if (kanaal === ContactgegevenTypes.Email && notifyClient) {
    await stuurBevestigingsmail(notifyClient, 'themavoorkeurEmail', {
      emailAdres: value,
      personalisation: {
        thema: config.themaVoorkeur.titels?.[themaId] ?? themaId,
        kanaal: 'e-mail',
      },
    });
  }

  if (telefoonnummer && notifyClient) {
    await stuurBevestigingssms(notifyClient, 'themavoorkeurSms', {
      telefoonnummer,
      personalisation: {
        thema: config.themaVoorkeur.titels?.[themaId] ?? themaId,
      },
    });
  }

  return apiSuccessResult({
    themaId,
    contactgegeven: nieuwContactgegeven.content,
  });
}

// Verwijdert de keuze voor een thema. Zaken zonder eigen keuze volgen daarna weer het standaardadres.
// Een keuze voor een zaak blijft staan. Is er geen themakeuze, dan is het resultaat een succes.
export async function deleteThemaKanaalVoorkeur(
  authProfileAndToken: AuthProfileAndToken,
  backend: KlantcontactBackend,
  config: GemeenteKlantcontactConfig,
  themaId: string,
  notifyClient?: NotifyClient
): Promise<ApiResponse<null>> {
  if (!getThemaScope(config, themaId)) {
    return apiErrorResult('Onbekend thema', null);
  }

  const contactgegevens = await backend.fetchContactgegevens(
    authProfileAndToken,
    config.themaVoorkeur
  );

  if (contactgegevens.status !== 'OK') {
    return apiErrorResult('Ophalen van de contactgegevens mislukt', null);
  }

  const themaContactgegevens = contactgegevens.content.filter(
    (contactgegeven) => getThemaId(config, contactgegeven) === themaId
  );

  const deleteResponses = await Promise.all(
    themaContactgegevens.map((contactgegeven) =>
      backend.deleteContactgegeven(authProfileAndToken, contactgegeven.id)
    )
  );

  if (deleteResponses.some((response) => response.status !== 'OK')) {
    return apiErrorResult('Verwijderen van de themavoorkeur mislukt', null);
  }

  if (notifyClient) {
    await Promise.all(
      themaContactgegevens
        .filter(({ type }) => type === ContactgegevenTypes.Email)
        .map(({ waarde }) =>
          stuurBevestigingsmail(notifyClient, 'themavoorkeurVerwijderdEmail', {
            emailAdres: waarde,
            personalisation: {
              thema: config.themaVoorkeur?.titels?.[themaId] ?? themaId,
            },
          })
        )
    );
  }

  return apiSuccessResult(null);
}

// Vervangt de voorkeur voor één zaak. Eerst het nieuwe adres aanmaken en dan pas de oude
// verwijderen, zodat er nooit een moment is zonder zaakadres en een fout het oude adres laat staan.
// Faalt het verwijderen van een oud adres, dan wordt het nieuwe adres weer verwijderd (terugdraaien).
// Faalt ook dat, dan volgt een foutresultaat; de volgende keuze voor dezelfde zaak ruimt alle adressen
// met die referentie op.
// Het nieuwe adres is ongeverifieerd (createContactgegeven stuurt een verificatiecode).
// Contactgegevens (waarde) komen niet in foutmeldingen of logs.
export async function setZaakKanaalVoorkeur(
  authProfileAndToken: AuthProfileAndToken,
  backend: KlantcontactBackend,
  config: GemeenteKlantcontactConfig,
  { zaakIdentificatie, kanaal, value }: ZaakKanaalVoorkeurPayloadFrontend,
  notifyClient?: NotifyClient
): Promise<ApiResponse<ZaakKanaalVoorkeurFrontend>> {
  if (!config.zaakVoorkeur.kanalen.includes(kanaal)) {
    return apiErrorResult(
      'Kanaal is niet toegestaan voor een zaakvoorkeur',
      null
    );
  }

  // AC #79: een ongeldig e-mailadres geeft een duidelijke foutmelding, vóór er iets wordt opgeslagen.
  if (kanaal === ContactgegevenTypes.Email && !isValidEmail(value.trim())) {
    return apiErrorResult('Voer een geldig e-mailadres in', null, 400);
  }

  // Sms-story, AC2: een ongeldig telefoonnummer geeft een duidelijke foutmelding, vóór er iets wordt
  // opgeslagen of verstuurd. NotifyNL krijgt het nummer internationaal (+316...).
  const telefoonnummer =
    kanaal === ContactgegevenTypes.Telefoonnummer
      ? normalizeTelefoonnummer(value)
      : null;

  if (telefoonnummer && telefoonnummer.status !== 'OK') {
    return apiErrorResult(
      'Voer een geldig Nederlands mobiel telefoonnummer in',
      null,
      400
    );
  }

  const referentie = getValidZaakReferentie(config, zaakIdentificatie);

  if (!referentie) {
    return apiErrorResult('Ongeldige zaakidentificatie', null);
  }

  const contactgegevens =
    await backend.fetchContactgegevens(authProfileAndToken);

  if (contactgegevens.status !== 'OK') {
    return apiErrorResult('Ophalen van de contactgegevens mislukt', null);
  }

  // Er is geen uniciteit op referentie in OpenKlant: ook duplicaten worden opgeruimd.
  const oudeContactgegevens = contactgegevens.content.filter(
    (contactgegeven) => contactgegeven.referentie === referentie
  );

  const nieuwContactgegeven = await backend.createContactgegeven(
    authProfileAndToken,
    kanaal,
    value,
    { referentie, isDefault: false }
  );

  if (nieuwContactgegeven.status !== 'OK') {
    return apiErrorResult('Aanmaken van de zaakvoorkeur mislukt', null);
  }

  const deleteResponses = await Promise.all(
    oudeContactgegevens.map((oud) =>
      backend.deleteContactgegeven(authProfileAndToken, oud.id)
    )
  );

  if (deleteResponses.some((response) => response.status !== 'OK')) {
    // Terugdraaien: anders staan er twee adressen met dezelfde referentie en kiest de OMC er onvoorspelbaar
    // een van. Het oude adres of de oude adressen blijven dan de keuze.
    const nieuwId = nieuwContactgegeven.content.id;
    const terugdraaien = nieuwId
      ? await backend.deleteContactgegeven(authProfileAndToken, nieuwId)
      : null;

    if (terugdraaien?.status !== 'OK') {
      return apiErrorResult(
        'Wijzigen van de zaakvoorkeur mislukt en terugdraaien is niet gelukt. Probeer het later opnieuw',
        null
      );
    }

    return apiErrorResult('Verwijderen van de oude zaakvoorkeur mislukt', null);
  }

  // Een mislukte bevestigingsmail mag de zojuist opgeslagen voorkeur niet ongedaan maken: die staat al goed.
  if (kanaal === ContactgegevenTypes.Email && notifyClient) {
    await stuurBevestigingsmail(notifyClient, 'zaakvoorkeurEmail', {
      emailAdres: value,
      personalisation: { zaak: zaakIdentificatie },
    });
  }

  // Sms-story: bij het kanaal Telefoonnummer gaat de bevestiging per sms, met hetzelfde gedrag als de mail:
  // een mislukte sms wordt alleen gelogd en maakt de opgeslagen voorkeur niet ongedaan.
  if (telefoonnummer?.content && notifyClient) {
    await stuurBevestigingssms(notifyClient, 'zaakvoorkeurSms', {
      telefoonnummer: telefoonnummer.content,
      personalisation: { zaak: zaakIdentificatie },
    });
  }

  return apiSuccessResult({
    zaakIdentificatie,
    contactgegeven: nieuwContactgegeven.content,
  });
}

// Verwijdert de voorkeur voor één zaak. De OMC valt daarna terug op het standaardadres van de klant.
// Alle adressen met dezelfde referentie gaan weg, ook duplicaten: de OMC pakt het eerste adres met een
// overeenkomende referentie, dus een achtergebleven duplicaat houdt de oude keuze actief.
// Is er geen zaakadres, dan is er niets te verwijderen en is het resultaat een succes.
// Faalt een delete, dan volgt een foutresultaat; opnieuw proberen ruimt de rest op.
// Contactgegevens (waarde) komen niet in foutmeldingen of logs.
// Was het verwijderde adres een e-mailadres, dan krijgt dat adres een bevestigingsmail (story #82). Een
// mislukte mail wordt gelogd en maakt het resultaat niet fout: de voorkeur is dan al verwijderd.
export async function deleteZaakKanaalVoorkeur(
  authProfileAndToken: AuthProfileAndToken,
  backend: KlantcontactBackend,
  config: GemeenteKlantcontactConfig,
  zaakIdentificatie: string,
  notifyClient?: NotifyClient
): Promise<ApiResponse<null>> {
  const referentie = getValidZaakReferentie(config, zaakIdentificatie);

  if (!referentie) {
    return apiErrorResult('Ongeldige zaakidentificatie', null);
  }

  const contactgegevens =
    await backend.fetchContactgegevens(authProfileAndToken);

  if (contactgegevens.status !== 'OK') {
    return apiErrorResult('Ophalen van de contactgegevens mislukt', null);
  }

  const zaakContactgegevens = contactgegevens.content.filter(
    (contactgegeven) => contactgegeven.referentie === referentie
  );

  const deleteResponses = await Promise.all(
    zaakContactgegevens.map((contactgegeven) =>
      backend.deleteContactgegeven(authProfileAndToken, contactgegeven.id)
    )
  );

  if (deleteResponses.some((response) => response.status !== 'OK')) {
    return apiErrorResult('Verwijderen van de zaakvoorkeur mislukt', null);
  }

  if (notifyClient) {
    const verwijderdeAdressen = zaakContactgegevens.filter(
      ({ type }) => type === ContactgegevenTypes.Email
    );

    await Promise.all(
      verwijderdeAdressen.map(async ({ waarde }) => {
        await stuurBevestigingsmail(
          notifyClient,
          'zaakvoorkeurVerwijderdEmail',
          { emailAdres: waarde, personalisation: { zaak: zaakIdentificatie } }
        );
      })
    );
  }

  return apiSuccessResult(null);
}
