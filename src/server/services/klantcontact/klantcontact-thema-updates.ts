import type {
  GemeenteKlantcontactConfig,
  KlantcontactBackend,
} from './klantcontact-backend-types.ts';
import {
  getThemaReferentie,
  heeftVoorkeurReferentie,
} from './klantcontact-helpers.ts';
import { normalizeTelefoonnummer } from './klantcontact-profieldienst.ts';
import {
  featureToggle,
  getKlantcontactConfigVoorZaken,
} from './klantcontact-service-config.ts';
import {
  apiErrorResult,
  apiSuccessResult,
  type ApiResponse,
} from '../../../universal/helpers/api.ts';
import type { AuthProfileAndToken } from '../../auth/auth-types.ts';
import type { NotifyClient } from '../notifynl/notifynl-client.ts';

type ThemaUpdate = {
  thema: string;
  status: 'proef' | 'aangeboden' | 'mislukt';
};

// De aanroeper bundelt de voor berichtgeving vrijgegeven statuswijzigingen van één
// gebruiker. Alleen de eigen zaken uit OpenZaak tellen mee. De ontvanger en
// themanaam komen altijd uit de bronsystemen, nooit uit het aangeleverde bericht.
export async function verwerkThemaUpdates(
  auth: AuthProfileAndToken,
  backend: KlantcontactBackend,
  config: GemeenteKlantcontactConfig,
  zaakIdentificaties: string[],
  verzending: { proef: true } | { proef: false; client: NotifyClient }
): Promise<ApiResponse<ThemaUpdate[]>> {
  if (!featureToggle.themavoorkeuren || !config.themaVoorkeurUitOpenZaak) {
    return apiErrorResult('Themavoorkeuren zijn niet actief', null, 503);
  }

  const wijzigingen = new Set(zaakIdentificaties);
  const zaken = await backend.fetchZaken(auth, wijzigingen);
  if (zaken.status !== 'OK') {
    return apiErrorResult('Ophalen van zaken mislukt', null, 503);
  }

  if (
    !wijzigingen.size ||
    zaken.content.length !== wijzigingen.size ||
    zaken.content.some(
      ({ zaakIdentificatie, zaaktype }) =>
        !wijzigingen.has(zaakIdentificatie) || !zaaktype?.identificatie
    )
  ) {
    return apiErrorResult('Onbekende zaak of onbekend thema', null, 400);
  }

  const contactgegevens = await backend.fetchContactgegevens(auth);
  if (contactgegevens.status !== 'OK') {
    return apiErrorResult('Ophalen van de voorkeuren mislukt', null, 503);
  }

  // De configuratie bevat één ingang per zaaktype, ook bij meerdere versies.
  const { themaVoorkeur } = getKlantcontactConfigVoorZaken(
    config,
    zaken.content
  );
  const resultaten: ThemaUpdate[] = [];
  for (const [themaId, thema] of Object.entries(themaVoorkeur.titels)) {
    const referentie = getThemaReferentie(themaVoorkeur.scopes[themaId]);
    const adressen = contactgegevens.content.filter(
      (adres) => adres.referentie === referentie
    );
    const [voorkeur] = adressen;
    // Geen impliciete sms via een standaardnummer, oude zaakkeuze of tegenstrijdige voorkeuren.
    if (
      adressen.length !== 1 ||
      voorkeur.type !== 'Telefoonnummer' ||
      !voorkeur.isGeverifieerd
    ) {
      continue;
    }
    const telefoonnummer = normalizeTelefoonnummer(voorkeur.waarde).content;
    if (
      !telefoonnummer ||
      !contactgegevens.content.some(
        (adres) =>
          adres.type === 'Telefoonnummer' &&
          adres.isGeverifieerd &&
          !heeftVoorkeurReferentie(adres) &&
          normalizeTelefoonnummer(adres.waarde).content === telefoonnummer
      )
    ) {
      continue;
    }

    if (verzending.proef) {
      resultaten.push({ thema, status: 'proef' });
      continue;
    }

    try {
      await verzending.client.verstuurSms('themaUpdateSms', {
        telefoonnummer,
        personalisation: { thema },
      });
      resultaten.push({ thema, status: 'aangeboden' });
    } catch {
      resultaten.push({ thema, status: 'mislukt' });
    }
  }

  return apiSuccessResult(resultaten);
}
