// Alle NotifyNL-sjablonen van de BFF op één plek (story #82). Elke gebeurtenis heeft een eigen sjabloon in
// NotifyNL en een eigen variabele voor het template-id, zodat de inhoud van een bericht klopt met wat er is gebeurd.
// Een nieuwe gebeurtenis toevoegen: een regel hieronder, een variabele in .env.local.template en een sjabloon in NotifyNL.
export const SJABLONEN = {
  zaakvoorkeurEmail: {
    kanaal: 'email',
    envNaam: 'BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_EMAIL',
  },
  zaakvoorkeurSms: {
    kanaal: 'sms',
    envNaam: 'BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_SMS',
  },
  zaakvoorkeurVerwijderdEmail: {
    kanaal: 'email',
    envNaam: 'BFF_NOTIFYNL_TEMPLATE_ZAAKVOORKEUR_VERWIJDERD_EMAIL',
  },
  themavoorkeurEmail: {
    kanaal: 'email',
    envNaam: 'BFF_NOTIFYNL_TEMPLATE_THEMAVOORKEUR_EMAIL',
  },
  themavoorkeurSms: {
    kanaal: 'sms',
    envNaam: 'BFF_NOTIFYNL_TEMPLATE_THEMAVOORKEUR_SMS',
  },
  themaUpdateSms: {
    kanaal: 'sms',
    envNaam: 'BFF_NOTIFYNL_TEMPLATE_THEMAUPDATE_SMS',
  },
  themavoorkeurVerwijderdEmail: {
    kanaal: 'email',
    envNaam: 'BFF_NOTIFYNL_TEMPLATE_THEMAVOORKEUR_VERWIJDERD_EMAIL',
  },
  contactgegevenToegevoegdEmail: {
    kanaal: 'email',
    envNaam: 'BFF_NOTIFYNL_TEMPLATE_CONTACTGEGEVEN_TOEGEVOEGD_EMAIL',
  },
  contactgegevenVerwijderdEmail: {
    kanaal: 'email',
    envNaam: 'BFF_NOTIFYNL_TEMPLATE_CONTACTGEGEVEN_VERWIJDERD_EMAIL',
  },
  verificatieSms: {
    kanaal: 'sms',
    envNaam: 'BFF_NOTIFYNL_TEMPLATE_VERIFICATIE_SMS',
  },
  verificatieEmail: {
    kanaal: 'email',
    envNaam: 'BFF_NOTIFYNL_TEMPLATE_VERIFICATIE_EMAIL',
  },
} as const;

export type SjabloonNaam = keyof typeof SJABLONEN;
export type Sjablonen = Partial<Record<SjabloonNaam, string>>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Een ontbrekend of ongeldig template-id blokkeert de andere sjablonen niet: dat sjabloon ontbreekt dan in
// `sjablonen` en staat met een melding in `problemen`. De meldingen noemen de variabele en nooit de waarde,
// want een verkeerd geplakte waarde kan een API-sleutel zijn.
export function leesSjablonen(env: Record<string, string | undefined>): {
  sjablonen: Sjablonen;
  problemen: string[];
} {
  const sjablonen: Sjablonen = {};
  const problemen: string[] = [];

  for (const [naam, { envNaam }] of Object.entries(SJABLONEN) as [
    SjabloonNaam,
    (typeof SJABLONEN)[SjabloonNaam],
  ][]) {
    const waarde = env[envNaam]?.trim();

    if (!waarde) {
      problemen.push(`Sjabloon ${naam}: ${envNaam} ontbreekt`);
    } else if (!UUID_PATTERN.test(waarde)) {
      problemen.push(
        `Sjabloon ${naam}: ${envNaam} is geen geldig template-id (UUID)`
      );
    } else {
      sjablonen[naam] = waarde;
    }
  }

  return { sjablonen, problemen };
}
