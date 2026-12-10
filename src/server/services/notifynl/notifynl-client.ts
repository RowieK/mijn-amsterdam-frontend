// De NotifyNL-client: de API-sleutel verwerken, de JWT maken waarmee de API wordt aangeroepen, en een
// bericht versturen. Verplaatst uit src/scripts/zgw-demo-mail-notifynl.ts zodat de live BFF-code hier ook
// gebruik van kan maken (de scripts-map is alleen voor losse CLI-tools, niet voor code die de server importeert).
import axios from 'axios';
import { SignJWT } from 'jose';

import { SJABLONEN, type SjabloonNaam, type Sjablonen } from './notifynl-sjablonen.ts';
import { joinApiUrl } from '../../helpers/zgw-api-helpers.ts';

export type NotifyApiKey = {
  naam: string;
  serviceId: string;
  secret: string;
};

// Een sleutel heeft het formaat {naam}-{service-id}-{geheim}. Service-id en geheim zijn een UUID.
const NOTIFY_API_KEY_PATTERN =
  /^(.+)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function parseNotifyApiKey(apiKey: string): NotifyApiKey | null {
  const match = NOTIFY_API_KEY_PATTERN.exec(apiKey);

  if (!match) {
    return null;
  }

  const [, naam, serviceId, secret] = match;

  return { naam, serviceId, secret };
}

// De JWT is 30 seconden geldig, dus maak hem vlak voor elke aanroep. De foutmelding bevat de sleutel niet.
export async function maakNotifyJwt(apiKey: string): Promise<string> {
  const notifyApiKey = parseNotifyApiKey(apiKey);

  if (!notifyApiKey) {
    throw new Error('Ongeldige NotifyNL API-sleutel');
  }

  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(notifyApiKey.serviceId)
    .setIssuedAt()
    .sign(new TextEncoder().encode(notifyApiKey.secret));
}

export type NotifyConfig = {
  baseUrl: string;
  apiKey: string;
};

// Eén verzending: de verbinding plus het sjabloon voor de gebeurtenis die is gebeurd.
export type VerstuurConfig = NotifyConfig & { templateId: string };

export type EmailBericht = {
  emailAdres: string;
  personalisation: Record<string, string>;
};

// Het telefoonnummer is internationaal (E.164, bijvoorbeeld +31612345678). Het nummer komt nooit in een
// foutmelding of log terecht.
export type SmsBericht = {
  telefoonnummer: string;
  personalisation: Record<string, string>;
};

const TIMEOUT_MS = 15_000;

// NotifyNL antwoordt bij een fout met { status_code, errors: [{ error, message }] }. Daar staat het adres niet in.
function formatNotifyFout(status: number, data: unknown): string {
  const { errors } = (data ?? {}) as {
    errors?: { error?: string; message?: string }[];
  };

  return [
    `HTTP ${status}`,
    ...(errors ?? []).map(({ error, message }) =>
      [error, message].filter(Boolean).join(': ')
    ),
  ]
    .filter(Boolean)
    .join(' | ');
}

// Draagt de HTTP-statuscode mee, zodat de retry hieronder onderscheid kan maken tussen een tijdelijke
// storing (de moeite van opnieuw proberen waard) en een blijvende fout zoals een foute sleutel of een
// afgewezen e-mailadres (die blijft bij een volgende poging precies dezelfde fout geven).
export class NotifyVerzendFout extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'NotifyVerzendFout';
  }
}

const EMAIL_PAD = '/v2/notifications/email';
const SMS_PAD = '/v2/notifications/sms';

// Eén aanroep naar NotifyNL: de JWT maken en het bericht posten. E-mail en sms gebruiken dezelfde functie
// en verschillen alleen in het pad en in de velden van de body.
async function verstuurEenmalig(
  { baseUrl, apiKey }: NotifyConfig,
  pad: string,
  data: Record<string, unknown>
): Promise<{ id: string }> {
  const jwt = await maakNotifyJwt(apiKey);

  const response = await axios.request({
    method: 'POST',
    url: joinApiUrl(baseUrl, pad),
    data,
    headers: {
      Authorization: `Bearer ${jwt}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    timeout: TIMEOUT_MS,
    validateStatus: () => true,
  });

  if (response.status >= 300) {
    throw new NotifyVerzendFout(
      response.status,
      formatNotifyFout(response.status, response.data)
    );
  }

  return { id: (response.data as { id: string }).id };
}

// Geen HTTP-respons (timeout, verbinding geweigerd) of een 5xx: waarschijnlijk tijdelijk, de moeite van
// opnieuw proberen waard. Een 4xx (foute sleutel, ongeldig e-mailadres, team-only-key) is een blijvende
// fout: een volgende poging geeft hetzelfde resultaat, dus dan niet opnieuw proberen.
function isTijdelijkeStoring(fout: unknown): boolean {
  if (fout instanceof NotifyVerzendFout) {
    return fout.status >= 500;
  }

  return axios.isAxiosError(fout) && !fout.response;
}

function wacht(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type VerstuurOpties = {
  maxPogingen?: number;
  wachttijdMs?: number;
};

// Probeert bij een tijdelijke storing opnieuw, met een maximum aantal pogingen (story #79, AC3).
// Zowel e-mail als sms gebruiken dit, zodat ze zich bij storingen hetzelfde gedragen.
async function metHerhaling(
  verstuur: () => Promise<{ id: string }>,
  { maxPogingen = 3, wachttijdMs = 250 }: VerstuurOpties
): Promise<{ id: string }> {
  for (let poging = 1; poging <= maxPogingen; poging++) {
    try {
      return await verstuur();
    } catch (fout) {
      if (poging === maxPogingen || !isTijdelijkeStoring(fout)) {
        throw fout;
      }

      await wacht(wachttijdMs);
    }
  }

  // Onbereikbaar: de lus eindigt altijd via return of throw. Alleen om TypeScript gerust te stellen.
  throw new Error('NotifyNL: geen pogingen gedaan');
}

export function verstuurEmail(
  { templateId, ...config }: VerstuurConfig,
  { emailAdres, personalisation }: EmailBericht,
  opties: VerstuurOpties = {}
): Promise<{ id: string }> {
  return metHerhaling(
    () =>
      verstuurEenmalig(config, EMAIL_PAD, {
        email_address: emailAdres,
        template_id: templateId,
        personalisation,
      }),
    opties
  );
}

// Sms-story: een sms via NotifyNL (/v2/notifications/sms), met dezelfde JWT, dezelfde aanroep en dezelfde
// herhaling als e-mail. Een ongeldig telefoonnummer geeft een 400 van NotifyNL en wordt niet herhaald.
export function verstuurSms(
  { templateId, ...config }: VerstuurConfig,
  { telefoonnummer, personalisation }: SmsBericht,
  opties: VerstuurOpties = {}
): Promise<{ id: string }> {
  return metHerhaling(
    () =>
      verstuurEenmalig(config, SMS_PAD, {
        phone_number: telefoonnummer,
        template_id: templateId,
        personalisation,
      }),
    opties
  );
}

// De meldingen noemen alleen de naam van de variabele en nooit de waarde.
export function checkNotifyConfig({
  apiKey,
  templateId,
}: {
  apiKey?: string;
  templateId?: string;
}): string[] {
  return [
    !apiKey && 'BFF_NOTIFYNL_API_KEY ontbreekt',
    apiKey &&
      !parseNotifyApiKey(apiKey) &&
      'BFF_NOTIFYNL_API_KEY heeft niet het formaat {naam}-{service-id}-{geheim}',
    !templateId && 'BFF_NOTIFYNL_TEMPLATE_ID ontbreekt',
  ].filter((probleem): probleem is string => !!probleem);
}

// Client die de config al vastzet, zodat aanroepers (bijvoorbeeld setZaakKanaalVoorkeur) geen config hoeven
// door te geven of te kennen. Injecteerbaar voor tests via de NotifyClient-type.
export type NotifyClient = {
  verstuurEmail: (
    sjabloon: SjabloonNaam,
    bericht: EmailBericht
  ) => Promise<{ id: string }>;
  verstuurSms: (
    sjabloon: SjabloonNaam,
    bericht: SmsBericht
  ) => Promise<{ id: string }>;
};

export function createNotifyNlClient(
  config: NotifyConfig,
  sjablonen: Sjablonen
): NotifyClient {
  function getTemplateId(sjabloon: SjabloonNaam): string {
    const templateId = sjablonen[sjabloon];

    if (!templateId) {
      throw new Error(
        `Sjabloon ${sjabloon}: ${SJABLONEN[sjabloon].envNaam} ontbreekt of is ongeldig`
      );
    }

    return templateId;
  }

  return {
    verstuurEmail: (sjabloon, bericht) =>
      verstuurEmail(
        { ...config, templateId: getTemplateId(sjabloon) },
        bericht
      ),
    verstuurSms: (sjabloon, bericht) =>
      verstuurSms(
        { ...config, templateId: getTemplateId(sjabloon) },
        bericht
      ),
  };
}
